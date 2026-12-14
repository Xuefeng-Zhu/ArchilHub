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

export async function blob(repo, file) {
  const spec = ref(repo.name) + ":" + file;
  const type = await query("cat-file", "-t", spec).catch(() => null);
  if (type?.toString().trim() !== "blob") throw Object.assign(Error("File not found."), { status: 404 });
  const child = spawn("git", args("cat-file", "blob", spec), { env, stdio: ["ignore", "pipe", "ignore"] });
  child.on("error", error => child.stdout.destroy(error));
  child.stdout.on("close", () => child.kill());
  return { stream: Readable.toWeb(child.stdout) };
}
