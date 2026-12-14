import { infer, throttle, queryDataset } from "./compute.js";
import express from "express";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";
import * as hub from "./hub.js";
import { previewMoodMeter } from "./archil-storage.js";

import { timingSafeEqual } from "node:crypto";

const app = express();
const api = express.Router();
const web = fileURLToPath(new URL("../web/dist/", import.meta.url));
const port = Number(process.env.PORT || 4500);
const host = process.env.AHUB_HOST || "127.0.0.1";
const route = (handler) => (req, res, next) => Promise.resolve().then(() => handler(req, res)).catch(next);
const badRequest = (message) => Object.assign(new Error(message), { status: 400 });

const exposed = hub.isPublic || !["127.0.0.1", "::1", "localhost"].includes(host);
const admin = process.env.ARCHILHUB_ADMIN_TOKEN;
const parsePublic = express.json({ limit: "4kb" });
const parseAdmin = express.json({ limit: "64mb" });
let exportsActive = 0;
if (hub.isPublic) app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use("/api", (req, res, next) => {
  res.set("Cache-Control", "no-store");
  const supplied = Buffer.from(req.get("authorization") || "");
  const expected = Buffer.from("Bearer " + admin);
  req.operator = !exposed || Boolean(admin && supplied.length === expected.length && timingSafeEqual(supplied, expected));
  if (!req.operator) {
    const read = ["GET", "HEAD"].includes(req.method) && !/\/(logs|preview)\/?$/i.test(req.path);
    const write = hub.isPublic && req.method === "POST" && (/^\/repos\/[^/]+\/(like|fork|upload|inference|sql)$/.test(req.path) ||
      (hub.canDuplicate && /^\/spaces\/[^/]+\/duplicate$/.test(req.path)));
    if (!read && !write) return res.status(403).json({ error: "Disabled in the public demo." });
  }
  const origin = req.get("origin");
  if (req.method !== "GET" && req.method !== "HEAD" && origin) {
    try {
      if (new URL(origin).host !== req.get("host")) throw new Error();
    } catch {
      return res.status(403).json({ error: "Cross-origin changes are disabled." });
    }
  }
  next();
}, (req, res, next) => (req.operator ? parseAdmin : parsePublic)(req, res, next), api);

api.get("/health", (_req, res) => res.json({ ok: true }));
api.get("/repos", route((req, res) => res.json(hub.listRepos({ type: req.query.type, query: req.query.q }))));
api.post("/repos", route(async ({ body }, res) => {
  const { type, name, ...metadata } = body || {};
  res.status(201).json(await hub.createRepo(type, name, metadata));
}));
api.get("/repos/:name", route(({ params }, res) => res.json({ ...hub.getRepo(params.name), publicDemo: hub.isPublic })));
api.post("/repos/hf-signal-mini/experiment", route(async (req, res) => {
  if (!req.operator || hub.isPublic) return res.status(403).json({ error: "Operator workspace required." });
  res.type("application/x-ndjson");
  const send = event => { if (!res.destroyed) res.write(JSON.stringify(event) + "\n"); };
  try {
    send({ run: await hub.experiment(send) });
  } catch (error) {
    if (!res.headersSent) throw error;
    send({ error: errorMessage(error, error.status) });
  }
  res.end();
}));
api.get("/repos/:name/lineage", route(async ({ params }, res) => res.json(await hub.lineage(params.name))));
api.get("/repos/:name/tree", route(async ({ params, query }, res) => res.json(await hub.listTree(params.name, query.path))));
api.get("/repos/:name/commits", route(async ({ params }, res) => res.json(await hub.listCommits(params.name))));
api.get("/repos/:name/card", route(async ({ params }, res) => {
  res.json({ markdown: await hub.card(params.name) });
}));
api.post("/repos/:name/upload", route(async ({ params, body, operator }, res) => {
  if (!operator) {
    const note = body?.files?.[0];
    if (!Array.isArray(body?.files) || body.files.length !== 1 || note?.path !== "notes/experiment.md" ||
        typeof note.content !== "string" || !note.content.trim() || note.content.length > 500 || note.mode || note.base64 != null) {
      return res.status(403).json({ error: "Only one short experiment note is allowed." });
    }
    return res.status(201).json(await hub.uploadFiles(params.name, [{ path: note.path, content: note.content }], "Add experiment note", true));
  }
  if (!Array.isArray(body?.files)) throw badRequest("Supply an array of files.");
  const files = body.files.map((file) => {
    if (!file || typeof file !== "object") throw badRequest("Supply a path and contents for each file.");
    if (typeof file.base64 === "string") {
      if (file.base64.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(file.base64)) throw badRequest("Invalid base64 file data.");
      return { ...file, content: Buffer.from(file.base64, "base64") };
    }
    return file;
  });
  res.status(201).json(await hub.uploadFiles(params.name, files, body.message));
}));
api.get("/repos/:name/download", route(async ({ params, query, method }, res) => {
  const file = hub.repoPath(query.path);
  res.attachment(posix.basename(file));
  if (method === "HEAD") {
    const folder = posix.dirname(file);
    const entry = (await hub.listTree(params.name, folder === "." ? "" : folder)).find(item => item.path === file && item.type === "blob");
    if (!entry) throw Object.assign(Error("File not found."), { status: 404 });
    if (entry.size != null) res.set("Content-Length", String(entry.size));
    return res.end();
  }
  if (exportsActive >= 4) throw Object.assign(Error("Download capacity reached."), { status: 429 });
  exportsActive++;
  try {
    const { url, stream } = await hub.download(params.name, file);
    if (url) return res.redirect(302, url);
    await pipeline(stream, res);
  } finally {
    exportsActive--;
  }
}));
api.get("/repos/:name/dataset", route(async ({ params, query }, res) => {
  const { file, page, limit, q: queryText } = query;
  res.json(await hub.viewDataset(params.name, { file, page, limit, query: queryText }));
}));
api.post("/repos/:name/sql", throttle, route(async ({ params, body }, res) => {
  res.json(await queryDataset(hub.getRepo(params.name), body?.sql));
}));
api.post("/repos/:name/inference", throttle, route(async ({ params, body }, res) => {
  res.json(await infer(hub.getRepo(params.name), body?.text));
}));
api.post("/repos/:name/like", route(async ({ params }, res) => res.json({ likes: await hub.likeRepo(params.name) })));
api.post("/repos/:name/fork", route(async ({ params, body }, res) => res.status(201).json(await hub.forkRepo(params.name, body?.name))));

api.get("/spaces/:name", route(async ({ params }, res) => res.json({ ...await hub.spaceStatus(params.name), publicDemo: hub.isPublic, canDuplicate: hub.canDuplicate })));
api.get("/spaces/:name/preview", route(async ({ params, query }, res) => {
  res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox allow-forms");
  res.type("html").send(await previewMoodMeter(hub.getRepo(params.name), query.text));
}));
api.get("/spaces/:name/logs", route(async ({ params }, res) => res.json({ logs: await hub.spaceLogs(params.name) })));
api.post("/spaces/:name/up", route(async ({ params }, res) => res.status(201).json(await hub.startSpace(params.name))));
api.post("/spaces/:name/duplicate", route(async ({ params, body }, res) => {
  res.status(201).json(await hub.duplicateSpace(params.name, { name: body?.name }));
}));
api.post("/spaces/:name/down", route(async ({ params }, res) => res.json(await hub.stopSpace(params.name))));
api.use((_req, res) => res.status(404).json({ error: "API route not found." }));

app.use(express.static(web));
// Give command-line clients the same credential-free clone command as the SPA.
app.get("/repo/:name", (req, res, next) => {
  const index = `${web}index.html`;
  if (!existsSync(index)) return next();
  let repo;
  try { repo = hub.getRepo(req.params.name); } catch { return next(); }
  if (!repo.remoteUrl) return next();
  const url = repo.remoteUrl.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  res.send(readFileSync(index, "utf8").replace('<div id="root"></div>',
    () => `<div id="root"><p>Archil Git · Hosted</p><h2>Use with git</h2><code>git clone ${url}</code></div>`));
});
app.get("*", (_req, res) => {
  const index = `${web}index.html`;
  if (existsSync(index)) return res.sendFile(index);
  res.status(503).type("text").send("Build the web UI with npm --prefix web run build.");
});

function errorMessage(error, status) {
  if (error.code === "not_configured") return "Set ARCHIL_GIT_URL to the Git gateway shown in the Archil console.";
  if (error.type === "entity.parse.failed") return "Send valid JSON.";
  if (error.type === "entity.too.large") return "Upload exceeds the HTTP limit. Use the CLI for large files.";
  if (error.constructor === Error && error.status) return error.message;
  if (status === 404) return "The requested Archil resource was not found.";
  return "The request could not be completed. Check Archil connectivity and configuration.";
}
app.use((error, _req, res, next) => {
  if (res.headersSent) return next(new Error("Response stream failed."));
  const status = error.status >= 400 && error.status < 600 ? error.status : 502;
  if (status >= 500) console.error("ArchilHub request failed", { status, kind: error.name, code: error.code });
  res.status(status).json({ error: errorMessage(error, status) });
});

if (hub.isPublic) {
  const cleanup = () => hub.reapPublic().catch(() => console.error("Demo cleanup will retry."));
  cleanup();
  setInterval(cleanup, 30000).unref();
}
app.listen(port, host, () => console.log(`ArchilHub listening on http://${host}:${port}`));
