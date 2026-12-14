import { createReadStream } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { performance } from "node:perf_hooks";
import { Readable } from "node:stream";

const run = promisify(execFile);
// Git subprocesses only need access to the mounted object stores.
const env = { PATH: process.env.PATH };
const args = (...command) => ["--git-dir=" + process.env.AHUB_GIT_DIR, ...command];
const ref = name => "refs/heads/" + name;
export const mounted = Boolean(process.env.AHUB_GIT_DIR);

export async function fork(source, name) {
  const start = performance.now();
  await run("git", args("update-ref", ref(name), source.head, ""), { env });
  return { id: name, gitRef: name, forkMs: Math.round(performance.now() - start) };
}

export async function remove(repo) {
  await run("git", args("update-ref", "-d", ref(repo.name)), { env });
}

export async function query(command, ...options) {
  const { stdout } = await run("git", args(command, ...options), { env, encoding: "buffer", maxBuffer: 16 * 1024 ** 2 });
  return stdout;
}

export function lfsPointer(bytes) {
  const match = /^version https:\/\/git-lfs\.github\.com\/spec\/v1\noid sha256:([a-f0-9]{64})\nsize (\d+)\n?$/.exec(bytes.toString());
  return match && { lfs: match[1], size: Number(match[2]) };
}

export async function blob(repo, file) {
  const spec = (repo.head || ref(repo.name)) + ":" + file;
  const type = await query("cat-file", "-t", spec).catch(() => null);
  if (type?.toString().trim() !== "blob") throw Object.assign(Error("File not found."), { status: 404 });
  if (repo.backend === "hosted" && Number(await query("cat-file", "-s", spec)) <= 1024) {
    const pointer = lfsPointer(await query("cat-file", "blob", spec));
    if (pointer) {
      const oid = pointer.lfs;
      const path = join(process.env.AHUB_GIT_DIR, "lfs/objects", oid.slice(0, 2), oid.slice(2, 4), oid);
      return { stream: Readable.toWeb(createReadStream(path)) };
    }
  }
  const child = spawn("git", args("cat-file", "blob", spec), { env, stdio: ["ignore", "pipe", "ignore"] });
  child.on("error", error => child.stdout.destroy(error));
  child.stdout.on("close", () => child.kill());
  return { stream: Readable.toWeb(child.stdout) };
}

// A private index keeps the inherited trees intact and never checks out weights.
export async function commit(repo, files, message, noteOnly) {
  const dir = await mkdtemp(join(tmpdir(), "hub-index-"));
  const git = async (...command) => (await run("git", args(...command), {
    env: { ...env, GIT_INDEX_FILE: join(dir, "index"), GIT_AUTHOR_NAME: "ArchilHub",
      GIT_AUTHOR_EMAIL: "hub@example.org", GIT_COMMITTER_NAME: "ArchilHub", GIT_COMMITTER_EMAIL: "hub@example.org" },
  })).stdout.trim();
  try {
    await git("read-tree", repo.head);
    for (const { path, content, mode } of files) {
      if (noteOnly && (await git("ls-files", "--", path) || (await git("ls-files", "--stage", "--", "notes")).endsWith("\tnotes"))) {
        throw Object.assign(Error("Note path already occupied."), { status: 409 });
      }
      const file = join(dir, "blob");
      await writeFile(file, content);
      const oid = await git("hash-object", "-w", file);
      await git("update-index", "--add", "--cacheinfo", mode || "100644", oid, path);
    }
    const commit = await git("commit-tree", await git("write-tree"), "-p", repo.head, "-m", message);
    await git("update-ref", ref(repo.name), commit, repo.head);
    return { commit };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
