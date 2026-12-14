import { EnvHttpProxyAgent, fetch as proxyFetch } from "undici";
import * as demo from "./demo-git.js";
import { ArchilGit } from "@archildata/git";
import { Archil } from "disk";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { performance } from "node:perf_hooks";

// The workspace proxy adds the account header only when the SDK leaves it absent.
class HubArchil extends Archil {
  #proxyGit;
  get git() {
    if (process.env.ARCHIL_GIT_PROXY_AUTH !== "1") return super.git;
    if (this.#proxyGit) return this.#proxyGit;
    const dispatcher = new EnvHttpProxyAgent();
    return this.#proxyGit = new ArchilGit({
      apiKey: "injected",
      fetch(url, init) {
        const headers = new Headers(init.headers);
        headers.delete("authorization");
        return proxyFetch(url, { ...init, headers, dispatcher });
      },
    });
  }
}

export const archil = new HubArchil({
  apiKey: process.env.ARCHIL_API_KEY || "injected",
  region: process.env.ARCHIL_REGION || "aws-us-east-1",
  timeout: 75,
});

const run = promisify(execFile);
const identity = { name: "ArchilHub", email: "hub@archilhub.local" };
const gitEnv = {
  GIT_AUTHOR_NAME: identity.name, GIT_AUTHOR_EMAIL: identity.email,
  GIT_COMMITTER_NAME: identity.name, GIT_COMMITTER_EMAIL: identity.email,
};
const oidOf = (bytes) => createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
export const elapsed = (start) => Math.round(performance.now() - start);
export const quote = (value) => "'" + String(value).replaceAll("'", "'\\''") + "'";
export const fail = (message, status = 400) => Object.assign(new Error(message), { status });

export async function git(args, { cwd, env } = {}) {
  try {
    const childEnv = { ...process.env, ...gitEnv, ...env, GIT_TERMINAL_PROMPT: "0" };
    delete childEnv.ARCHIL_API_KEY;
    delete childEnv.ARCHILHUB_ADMIN_TOKEN;
    return await run("git", ["-c", "credential.helper=", ...args], {
      cwd,
      env: childEnv,
      timeout: 600_000,
    });
  } catch (error) {
    throw fail(`Git ${args[0]} failed${error.killed ? " (timed out)" : ""}. Check access and Git/LFS availability.`, 502);
  }
}

async function withTemp(fn) {
  const directory = await mkdtemp(resolve(tmpdir(), "ahub-"));
  try {
    return await fn(directory);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

const ref = (repo) => `refs/heads/${demo.mounted ? repo.name : repo.gitRef || repo.name}`;
const gitDir = "git -c user.name=ArchilHub -c user.email=hub@archilhub.local --git-dir=hub.git";
const diskKey = (oid) => `files/${oid}`;
const getDisk = (repo) => archil.disks.get(repo.diskId);
const getRepo = (repo) => archil.git.repos.get(repo.id);
// Object APIs only address the root. Branch transfers use temporary files on
// a separate disk mounted at /mnt/archil, never the source disk's root.
const transferDisk = (repo) => archil.disks.get(repo.branch ? repo.transferDiskId : repo.diskId);
async function diskExec(repo, command) {
  const runCommand = async (id, script) => {
    const result = await archil.disks.exec(id, script);
    if (result.exitCode !== 0) throw fail("Archil disk command failed.", 502);
    return result.stdout;
  };
  if (!repo.branch) return runCommand(repo.diskId, command);

  const disk = await getDisk(repo);
  const token = await disk.createToken(`ahub-${randomUUID()}`);
  try {
    // Only the default serverless image ships the Archil CLI. Run in a
    // subshell so even an explicit exit cannot bypass the flushing unmount.
    return await runCommand(repo.transferDiskId, `set -eu
branch_dir=$(mktemp -d)
ARCHIL_MOUNT_TOKEN=${quote(token.token)} archil -q mount ${quote(repo.diskId)} "$branch_dir" --branch ${quote(repo.branch)} --region ${quote(disk.region)}
trap 'archil -q unmount "$branch_dir"' EXIT
(
cd "$branch_dir"
${command}
)
archil -q unmount "$branch_dir"
trap - EXIT`);
  } finally {
    await disk.removeTokenUser(token.identifier);
  }
}

export function validateRemote(remoteUrl) {
  const endpoint = process.env.ARCHIL_GIT_URL;
  if (!/^https:\/\/[a-z0-9.-]+$/.test(endpoint) || !remoteUrl?.startsWith(endpoint + "/") ||
      !/^[a-zA-Z0-9._/-]+$/.test(remoteUrl.slice(endpoint.length)) || new URL(remoteUrl).href !== remoteUrl) {
    throw fail("Invalid hosted Git remote.", 502);
  }
  return remoteUrl;
}

export async function createStorage(name, existingDiskId, diskOnly = false) {
  if (process.env.ARCHIL_GIT_URL && !existingDiskId && !diskOnly) {
    const { id, diskId, defaultBranch, remoteUrl } = await archil.git.repos.create({ name });
    return { backend: "hosted", id, diskId, defaultBranch, remoteUrl: validateRemote(remoteUrl) };
  }
  const disk = existingDiskId
    ? await archil.disks.get(existingDiskId)
    : (await archil.disks.create({ name })).disk;
  await diskExec({ diskId: disk.id }, "git init --bare hub.git");
  return { backend: "disk", id: name, diskId: disk.id, defaultBranch: "main" };
}

export async function commitStorage(repo, files, message) {
  if (repo.backend === "hosted") {
    const remote = await getRepo(repo);
    const bytes = files.reduce((size, file) => size + Math.ceil(file.content.length * 4 / 3) + Buffer.byteLength(file.path) * 6 + 100, 0);
    const large = files.some(file => file.content.length >= 32 * 1024 ** 2);
    if (!large && bytes < 60 * 1024 * 1024) {
      try {
        return await remote.commit({ branch: repo.defaultBranch, author: identity, files, message });
      } catch (error) {
        if (error.status !== 413) throw error;
      }
    }
    return withTemp(async (cwd) => {
      const creds = await archil.git.tokens.credentials(remote, { scope: "write", ttlSeconds: 900 });
      const env = { ...creds.env, GIT_LFS_SKIP_SMUDGE: "1" };
      await git(["clone", "--depth", "1", creds.remoteUrl, "."], { cwd, env });
      if (large) await git(["lfs", "install", "--local"], { cwd });
      for (const file of files) {
        const destination = resolve(cwd, file.path);
        await mkdir(dirname(destination), { recursive: true });
        await writeFile(destination, file.content, { mode: file.mode === "100755" ? 0o755 : 0o644 });
        if (file.content.length >= 32 * 1024 * 1024) {
          await git(["lfs", "track", "--filename", "--", file.path], { cwd });
        }
      }
      await git(["add", "--all"], { cwd });
      await git(["commit", "--allow-empty", "-m", message], { cwd });
      await git(["push", "origin", `HEAD:${repo.defaultBranch}`], { cwd, env });
      return { commit: (await git(["rev-parse", "HEAD"], { cwd, env })).stdout.trim() };
    });
  }
  const disk = await transferDisk(repo);
  const changes = [];
  const staged = [];
  try {
    for (const file of files) {
      const oid = oidOf(file.content);
      const key = repo.branch ? randomUUID() : diskKey(oid);
      if (repo.branch) staged.push(key);
      if (repo.branch || !await disk.objectExists(key)) await disk.putObject(key, file.content);
      changes.push({ path: file.path, oid, mode: file.mode || "100644" });
    }
    const prepare = staged.map((key, i) =>
      `cp /mnt/archil/${key} files/${changes[i].oid}`).join("\n");
    return await commitDisk(repo, changes, message, prepare);
  } finally {
    await Promise.all(staged.map(key => disk.deleteObject(key)));
  }
}

export async function generateWeights(repo) {
  if (repo.backend !== "disk" || repo.type !== "model" || repo.branch || repo.head) {
    throw fail("Generate benchmark weights on a fresh disk model only.");
  }
  const path = "model-00001-of-00001.safetensors";
  const oid = (await diskExec(repo, `set -eu
mkdir -p files
trap 'rm -f ${path}' EXIT
head -c 2G /dev/urandom > ${path}
test "$(stat -c %s ${path})" = 2147483648
oid=$(${gitDir} -c core.compression=0 hash-object -w ${path})
mv ${path} "files/$oid"
printf '%s' "$oid"`)).trim();
  if (!/^[a-f0-9]{40}$/.test(oid)) throw fail("Invalid benchmark blob.", 502);
  return commitDisk(repo, [{ path, oid, mode: "100644" }], "Generate 2 GiB of random benchmark data");
}

async function commitDisk(repo, changes, message, prepare = "") {
  const manifest = Buffer.from(JSON.stringify(changes)).toString("base64");
  const command = `set -eu
mkdir -p files
${prepare}
export GIT_INDEX_FILE=$(mktemp)
rm -f "$GIT_INDEX_FILE"
trap 'rm -f "$GIT_INDEX_FILE"' EXIT
parent=$(${gitDir} rev-parse --verify ${quote(ref(repo))} 2>/dev/null || true)
if [ -n "$parent" ]; then ${gitDir} read-tree "$parent"; fi
node -e 'for (const f of JSON.parse(Buffer.from(process.argv[1], "base64"))) process.stdout.write(f.mode+" "+f.oid+"\\t"+f.path+"\\0");' ${quote(manifest)} > "$GIT_INDEX_FILE.changes"
trap 'rm -f "$GIT_INDEX_FILE" "$GIT_INDEX_FILE.changes"' EXIT
for oid in ${changes.map(({ oid }) => oid).join(" ")}; do
  ${gitDir} cat-file -e "$oid" 2>/dev/null || ${gitDir} hash-object -w "files/$oid" >/dev/null
done
${gitDir} update-index -z --index-info < "$GIT_INDEX_FILE.changes"
tree=$(${gitDir} write-tree)
if [ -n "$parent" ]; then
  commit=$(${gitDir} commit-tree "$tree" -p "$parent" -m ${quote(message)})
else
  commit=$(${gitDir} commit-tree "$tree" -m ${quote(message)})
fi
${gitDir} update-ref ${quote(ref(repo))} "$commit" "$parent"
printf '%s' "$commit"`;
  if (Buffer.byteLength(command) > 95 * 1024) throw fail("Upload fewer paths in one commit.", 413);
  return { commit: (await diskExec(repo, command)).trim() };
}

// Import only branch objects missing from the read-only root mount.
export async function branchPack(repo, base) {
  return diskExec(repo, `set -e
printf '%s\\n' ${quote(repo.head)} ${quote("^" + base)} | ${gitDir} pack-objects --stdout --revs | base64 -w0`);
}

export async function treeStorage(repo, folder = "") {
  if (repo.backend === "hosted" && !demo.mounted) {
    try {
      const remote = await getRepo(repo);
      const { entries, commit } = await remote.tree(repo.head || repo.defaultBranch, folder || undefined);
      return resolvePointers(entries, entry => remote.blob(commit, entry.path));
    } catch (error) {
      if (error.status === 404) return [];
      throw error;
    }
  }
  const treeish = `${repo.head || ref(repo)}${folder ? `:${folder}` : ""}`;
  const output = demo.mounted
    ? await demo.query("ls-tree", "-z", "-l", treeish)
    : Buffer.from(await diskExec(repo, `if ${gitDir} cat-file -e ${quote(treeish)} 2>/dev/null; then ${gitDir} ls-tree -z -l ${quote(treeish)} | base64 -w0; fi`), "base64");
  const entries = output.toString().split("\0").filter(Boolean).map((line) => {
    const tab = line.indexOf("\t");
    const [mode, kind, oid, size] = line.slice(0, tab).split(/\s+/);
    const name = line.slice(tab + 1);
    return { mode, type: kind, oid, name, path: folder ? `${folder}/${name}` : name, size: size === "-" ? null : Number(size) };
  });
  return repo.backend === "hosted"
    ? resolvePointers(entries, entry => demo.query("cat-file", "blob", entry.oid))
    : entries;
}

// Git tree sizes describe pointer blobs. HEAD and the Files view need the resolved length.
async function resolvePointers(entries, read) {
  for (const entry of entries) {
    if (entry.type === "blob" && entry.size >= 120 && entry.size <= 140) {
      Object.assign(entry, demo.lfsPointer(Buffer.from(await read(entry))));
    }
  }
  return entries;
}

export async function logStorage(repo) {
  if (repo.backend === "hosted" && !demo.mounted) {
    try {
      const { commits } = await (await getRepo(repo)).log({ ref: repo.defaultBranch, limit: 30 });
      return commits.map((commit) => ({
        oid: commit.oid, message: [commit.subject, commit.body].filter(Boolean).join("\n\n"),
        author: commit.author.name, date: commit.author.date,
      }));
    } catch (error) {
      if (error.status === 404) return [];
      throw error;
    }
  }
  const format = "%H%x00%an%x00%aI%x00%B%x00";
  const output = demo.mounted
    ? await demo.query("log", "-30", "--format=" + format, ref(repo))
    : Buffer.from(await diskExec(repo, `if ${gitDir} rev-parse --verify ${quote(ref(repo))} >/dev/null 2>&1; then ${gitDir} log -30 --format=${quote(format)} ${quote(ref(repo))} | base64 -w0; fi`), "base64");
  const fields = output.toString().split("\0");
  const commits = [];
  for (let index = 0; index + 4 < fields.length; index += 4) {
    const [oid, author, date, message] = fields.slice(index, index + 4);
    commits.push({ oid: oid.trim(), author, date, message: message.trim() });
  }
  return commits;
}

async function diskFile(repo, path) {
  const disk = await transferDisk(repo);
  const key = `exports/${randomUUID()}`;
  // Reap expired transfers left by a previous server shutdown.
  const exportFile = `mkdir -p /mnt/archil/exports
find /mnt/archil/exports -maxdepth 1 -type f -mmin +10 -delete 2>/dev/null || true
cp "files/$oid" /mnt/archil/${key}`;
  const output = await diskExec(repo, `set -eu
oid=$(${gitDir} rev-parse --verify ${quote(`${repo.head || ref(repo)}:${path}`)} 2>/dev/null || true)
[ -f "files/$oid" ] || exit 0
${repo.branch ? exportFile : ""}
printf '%s' "$oid"`);
  if (!/^[a-f0-9]{40}$/.test(output)) throw fail("File not found.", 404);
  return { disk, key: repo.branch ? key : diskKey(output) };
}

async function bounded(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.byteLength;
    if (size > limit) throw fail("Preview byte limit exceeded.", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

export async function readStorage(repo, path, limit = 16 * 1024 ** 2) {
  if (demo.mounted) return bounded((await demo.blob(repo, path)).stream, limit);
  if (repo.backend === "hosted") {
    return bounded(await (await getRepo(repo)).blobStream(repo.head || repo.defaultBranch, path, { lfs: "resolve" }), limit);
  }
  const { disk, key } = await diskFile(repo, path);
  try {
    const { url } = await disk.share(key, { expiresIn: 90 });
    const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw fail("Preview fetch failed.", 502);
    return await bounded(response.body, limit);
  } finally {
    if (repo.branch) await disk.deleteObject(key);
  }
}

export async function downloadStorage(repo, path) {
  if (demo.mounted) return demo.blob(repo, path);
  if (repo.backend === "hosted") {
    return { stream: await (await getRepo(repo)).blobStream(repo.head || repo.defaultBranch, path, { lfs: "resolve" }) };
  }
  const { disk, key } = await diskFile(repo, path);
  try {
    return { url: (await disk.share(key, { expiresIn: 90 })).url };
  } finally {
    // Keep the export available throughout the signed link's lifetime.
    if (repo.branch) setTimeout(() => disk.deleteObject(key).catch(() => {}), 120_000).unref();
  }
}

export async function forkStorage(repo, name, transferDiskId) {
  if (repo.backend === "hosted") {
    const remote = await getRepo(repo);
    const start = performance.now();
    const { id, diskId, defaultBranch, remoteUrl } = await remote.fork({ name });
    return { backend: "hosted", id, diskId, defaultBranch, remoteUrl: validateRemote(remoteUrl), forkMs: elapsed(start) };
  }
  const disk = await getDisk(repo);
  const checkpoint = `fork-${randomUUID()}`;
  const start = performance.now();
  await diskExec(repo, `archil -q checkpoints create "$PWD" ${checkpoint}`);
  await disk.createBranch({ name, fromCheckpoint: checkpoint, fromBranch: repo.branch });
  return {
    backend: "disk", id: name, diskId: repo.diskId, branch: name, checkpoint,
    gitRef: repo.gitRef || repo.name, transferDiskId, defaultBranch: repo.defaultBranch, forkMs: elapsed(start),
  };
}

export async function withBundle(repo, fn) {
  const key = `bundles/${randomUUID()}.bundle`;
  const disk = await transferDisk(repo);
  try {
    await diskExec(repo, `mkdir -p /mnt/archil/bundles && ${gitDir} bundle create /mnt/archil/${key} ${quote(ref(repo))}`);
    const { url } = await disk.share(key, { expiresIn: 180 });
    return await fn(url);
  } finally {
    await disk.deleteObject(key).catch(() => {});
  }
}

export async function cloneStorage(repo, destination) {
  if (repo.backend === "hosted") {
    const creds = await archil.git.tokens.credentials(await getRepo(repo), { scope: "read", ttlSeconds: 600 });
    await git(["clone", "--", creds.remoteUrl, destination], { env: creds.env });
    if (await git(["lfs", "version"]).then(() => true, () => false)) {
      await git(["lfs", "install", "--local"], { cwd: destination });
      // git-lfs treats a newly created repository with an unborn HEAD as an error.
      const hasHead = await git(["rev-parse", "--verify", "HEAD"], { cwd: destination }).then(() => true, () => false);
      if (hasHead) await git(["lfs", "pull"], { cwd: destination, env: creds.env });
    }
    return;
  }
  await withBundle(repo, (url) => withTemp(async (cwd) => {
    const { createWriteStream } = await import("node:fs");
    const { pipeline } = await import("node:stream/promises");
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) }).catch(() => null);
    if (!response?.ok) throw fail("Could not fetch the Archil Git bundle.", 502);
    const bundle = resolve(cwd, "repo.bundle");
    await pipeline(response.body, createWriteStream(bundle, { mode: 0o600 }));
    await git(["clone", "--branch", repo.gitRef || repo.name, "--", bundle, destination]);
    await git(["remote", "remove", "origin"], { cwd: destination });
    await git(["branch", "-m", repo.defaultBranch], { cwd: destination });
  }));
}

export async function pushStorage(repo, cwd) {
  if (repo.backend !== "hosted") throw fail("HTTPS push requires Archil Git hosting. Use ahub upload for this disk-backed repo.");
  const creds = await archil.git.tokens.credentials(await getRepo(repo), { scope: "write", ttlSeconds: 900 });
  await git(["push", "--", creds.remoteUrl, `HEAD:${repo.defaultBranch}`], { cwd, env: creds.env });
  return (await git(["rev-parse", "HEAD"], { cwd })).stdout.trim();
}

// Only the bundled demo can run with access to the repository disk.
export async function previewMoodMeter(repo, text) {
  if (repo.backend !== "disk" || repo.type !== "space" || repo.name !== "hf-mood-meter") {
    throw fail("Serverless preview is available for the disk-backed Mood Meter demo only.", 404);
  }
  const { readFile } = await import("node:fs/promises");
  const digest = createHash("sha256").update(await readFile(new URL("../scripts/app.py", import.meta.url))).digest("hex");
  const query = text === undefined ? "" : "?" + new URLSearchParams({ text: String(text).slice(0, 500) });
  return diskExec(repo, `set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
${gitDir} show ${quote(ref(repo) + ":app.py")} > "$work/app.py"
cd "$work"
echo "${digest}  app.py" | sha256sum -c - >/dev/null
PORT=8080 python3 -I app.py &
pid=$!
trap 'kill "$pid" || true; rm -rf "$work"' EXIT
for i in $(seq 1 30); do
  curl -fs --max-time 2 ${quote("http://127.0.0.1:8080/" + query)} && exit 0
  sleep 0.1
done
exit 1`);
}

// Only our training code runs in the disposable exec. No repository Python is imported.
export async function trainHead(repo, rate) {
  if (![0.001, 0.01, 0.05].includes(rate)) throw fail("Invalid learning rate.");
  if (!repo.branch || !/^[a-f0-9]{40}$/.test(repo.head)) throw fail("Expected a committed disk branch.");
  const { readFile } = await import("node:fs/promises");
  const encode = async file => (await readFile(new URL(file, import.meta.url))).toString("base64");
  const output = await diskExec(repo, `set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
printf %s ${await encode("model.py")} | base64 -d > "$work/model.py"
printf %s ${await encode("training.json")} | base64 -d > "$work/training.json"
printf %s ${await encode("heldout.json")} | base64 -d > "$work/heldout.json"
printf %s ${await encode("train.py")} | base64 -d > "$work/train.py"
printf %s ${await encode("requirements.txt")} | base64 -d | grep -v '^duckdb' > "$work/requirements.txt"
python3 -m pip install --no-deps --only-binary=:all: --target "$work" -r "$work/requirements.txt" >/dev/null
OPENBLAS_NUM_THREADS=1 python3 -E -s "$work/train.py" ${repo.head} ${rate}`);
  return JSON.parse(output);
}
