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
