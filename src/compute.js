import { spawn } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { elapsed, fail, readStorage, treeStorage } from "./archil-storage.js";
import { mounted } from "./demo-git.js";

const clients = new Map();
export function throttle(req, res, next) {
  const now = Date.now();
  for (const [ip, times] of clients) if (times.at(-1) <= now - 60000) clients.delete(ip);
  const recent = (clients.get(req.ip) || []).filter(t => t > now - 60000);
  if (recent.length >= 30 || (!recent.length && clients.size >= 10000)) {
    return res.status(429).json({ error: "Compute limit reached. Try again in a minute." });
  }
  clients.set(req.ip, [...recent, now]);
  next();
}

export function python(script) {
  return spawn("python3", [fileURLToPath(new URL(script, import.meta.url))], {
    env: { PATH: process.env.PATH, PYTHONPATH: process.env.AHUB_PYTHONPATH || "", OPENBLAS_NUM_THREADS: "1" },
    stdio: ["pipe", "pipe", "ignore"],
  });
}

async function modelPaths(repo, dir) {
  const entries = await treeStorage(repo);
  const paths = {};
  for (const name of ["config.json", "vocab.txt", "model.safetensors", "classifier.safetensors"]) {
    const file = entries.find(f => f.type === "blob" && f.name === name);
    if (!file && name === "classifier.safetensors") continue;
    const max = name === "model.safetensors" ? 300000000 : 2000000;
    if (!file || file.size > max) throw fail("Expected a DistilBERT checkpoint and vocabulary.");
    // Resolve the immutable object at this head. Branch-only blobs live in the catalog pack.
    if (mounted && /^dsk-[a-f0-9]+$/.test(repo.diskId) && /^[a-f0-9]{40}$/.test(file.oid)) {
      const path = join("/mnt", repo.diskId, "files", file.oid);
      if (await access(path).then(() => true, () => false)) {
        paths[name] = path;
        continue;
      }
    }
    paths[name] = join(dir, name);
    await writeFile(paths[name], await readStorage(repo, name, max));
  }
  return paths;
}

let worker, busy = false;
function startWorker(head) {
  const child = python("model.py");
  const lines = createInterface({ input: child.stdout });
  const instance = { head, child, lines };
  const reset = () => {
    if (worker === instance) worker = null;
    lines.close();
    child.kill("SIGKILL");
  };
  child.on("error", reset);
  child.stdin.on("error", reset);
  child.on("exit", reset);
  return instance;
}

export async function infer(repo, text) {
  if (repo.type !== "model" || repo.task !== "Text classification" || !repo.head) throw fail("Expected a text classification model.");
  if (typeof text !== "string" || !text.trim() || text.length > 1000) throw fail("Enter 1 to 1,000 characters.");
  if (busy) throw fail("The CPU worker is busy. Retry shortly.", 429);
  busy = true;
  const start = performance.now();
  const cold = worker?.head !== repo.head;
  let dir, timer;
  try {
    const run = async () => {
      let paths;
      if (cold) {
        worker?.child.kill("SIGKILL");
        dir = await mkdtemp(join(tmpdir(), "hub-model-"));
        paths = await modelPaths(repo, dir);
        if (elapsed(start) >= 60000) throw fail("Model load timed out.", 504);
        worker = startWorker(repo.head);
      }
      const { lines, child } = worker;
      const results = await new Promise((resolve, reject) => {
        const closed = () => reject(fail("Model worker unavailable.", 503));
        lines.once("close", closed);
        lines.once("line", line => {
          lines.off("close", closed);
          try { resolve(JSON.parse(line)); } catch { closed(); }
        });
        child.stdin.write(JSON.stringify({ paths, text }) + "\n");
      });
      return { results, cold, ms: elapsed(start), revision: repo.head };
    };
    return await Promise.race([run(), new Promise((_, reject) => {
      timer = setTimeout(() => {
        worker?.child.kill("SIGKILL");
        reject(fail("Inference timed out.", 504));
      }, 60000);
    })]);
  } finally {
    clearTimeout(timer);
    busy = false;
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}

function executeSql(files, sql) {
  return new Promise((resolve, reject) => {
    const child = python("sql.py");
    const timer = setTimeout(() => {
      reject(fail("Query exceeded five seconds.", 408));
      child.kill("SIGKILL");
    }, 5000);
    const chunks = [];
    let bytes = 0;
    child.stdout.on("data", chunk => {
      if ((bytes += chunk.length) > 4 * 1024 ** 2) {
        reject(fail("Result exceeds 4 MiB.", 413));
        child.kill("SIGKILL");
      } else chunks.push(chunk);
    });
    child.on("error", () => reject(fail("DuckDB unavailable.", 503)));
    child.stdin.on("error", () => {}); // close handles early termination
    child.on("close", () => {
      clearTimeout(timer);
      try {
        const result = JSON.parse(Buffer.concat(chunks));
        if (result.error) reject(fail(result.error));
        else resolve(result);
      } catch { reject(fail("DuckDB could not complete this query.", 503)); }
    });
    child.stdin.end(JSON.stringify({ files, sql }));
  });
}

let querying = false;
export async function queryDataset(repo, sql) {
  if (repo.type !== "dataset" || !repo.head) throw fail("Select a committed dataset.");
  if (typeof sql !== "string" || !sql.trim() || sql.length > 3000 || sql.includes("\0")) throw fail("Enter up to 3,000 characters of SQL.");
  if (querying) throw fail("SQL console busy. Retry shortly.", 429);
  querying = true;
  let dir;
  try {
    dir = await mkdtemp(join(tmpdir(), "hub-sql-"));
    const files = [], views = [], folders = [""];
    let remaining = 16 * 1024 ** 2;
    for (const folder of folders) {
      for (const entry of await treeStorage(repo, folder)) {
        if (entry.type === "tree") folders.push(entry.path);
        if (folders.length > 100) throw fail("Too many directories.", 413);
        if (entry.type !== "blob" || !/\.(csv|jsonl|ndjson)$/i.test(entry.path)) continue;
        if (files.length >= 32 || entry.size > remaining) throw fail("SQL supports 32 files and 16 MiB total.", 413);
        const path = join(dir, files.length + (/\.csv$/i.test(entry.path) ? ".csv" : ".jsonl"));
        const bytes = await readStorage(repo, entry.path, remaining);
        remaining -= bytes.length;
        await writeFile(path, bytes);
        files.push(path);
        views.push({ name: "file_" + files.length, path: entry.path });
      }
    }
    if (!files.length) throw fail("No CSV or JSONL files found.", 404);
    return { ...await executeSql(files, sql), views };
  } finally {
    querying = false;
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}
