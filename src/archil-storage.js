import { Archil } from "disk";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile, mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { promisify } from "node:util";
import { performance } from "node:perf_hooks";

export const archil = new Archil({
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
    return await run("git", ["-c", "credential.helper=", ...args], {
      cwd,
      env: { ...process.env, ...gitEnv, ...env, GIT_TERMINAL_PROMPT: "0" },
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

const ref = (repo) => `refs/heads/${repo.name}`;
const gitDir = "git -c user.name=ArchilHub -c user.email=hub@archilhub.local --git-dir=hub.git";
const diskKey = (oid) => `files/${oid}`;
const getDisk = (repo) => archil.disks.get(repo.diskId);
const getRepo = (repo) => archil.git.repos.get(repo.id);
const diskExec = async (repo, command) => {
  const result = await archil.disks.exec(repo.diskId, command, {
    baseImage: "node:24-bookworm", timeoutSeconds: 180,
  });
  if (result.exitCode !== 0) throw fail("Archil disk Git command failed.", 502);
  return result.stdout;
};

export async function createStorage(name, existingDiskId) {
  if (process.env.ARCHIL_GIT_URL) {
    const { id, diskId, defaultBranch, remoteUrl } = await archil.git.repos.create({ name });
    return { backend: "hosted", id, diskId, defaultBranch, remoteUrl };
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
    if (bytes < 60 * 1024 * 1024) {
      try {
        return await remote.commit({ branch: repo.defaultBranch, author: identity, files, message });
      } catch (error) {
        if (error.status !== 413) throw error;
      }
    }
    return withTemp(async (cwd) => {
      const creds = await archil.git.tokens.credentials(remote, { scope: "write", ttlSeconds: 900 });
      const env = creds.env;
      await git(["clone", "--depth", "1", creds.remoteUrl, "."], { cwd, env });
      let lfs = false;
      try {
        await git(["lfs", "install", "--local"], { cwd, env });
        lfs = true;
      } catch {
        // Plain Git is supported when the local git-lfs executable is absent.
      }
      for (const file of files) {
        const destination = resolve(cwd, file.path);
        await mkdir(dirname(destination), { recursive: true });
        await writeFile(destination, file.content, { mode: file.mode === "100755" ? 0o755 : 0o644 });
        if (lfs && file.content.length >= 32 * 1024 * 1024) {
          await git(["lfs", "track", "--filename", "--", file.path], { cwd, env });
        }
      }
      await git(["add", "--all"], { cwd, env });
      await git(["commit", "--allow-empty", "-m", message], { cwd, env });
      await git(["push", "origin", `HEAD:${repo.defaultBranch}`], { cwd, env });
      return { commit: (await git(["rev-parse", "HEAD"], { cwd, env })).stdout.trim() };
    });
  }
  const disk = await getDisk(repo);
  const changes = [];
  for (const file of files) {
    const oid = oidOf(file.content);
    if (!await disk.objectExists(diskKey(oid))) await disk.putObject(diskKey(oid), file.content);
    changes.push({ path: file.path, oid, mode: file.mode || "100644" });
  }
  const manifest = Buffer.from(JSON.stringify(changes)).toString("base64");
  const command = `set -eu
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

export async function treeStorage(repo, folder = "") {
  if (repo.backend === "hosted") {
    try {
      return (await (await getRepo(repo)).tree(repo.defaultBranch, folder || undefined)).entries;
    } catch (error) {
      if (error.status === 404) return [];
      throw error;
    }
  }
  const treeish = `${ref(repo)}${folder ? `:${folder}` : ""}`;
  const output = await diskExec(repo, `if ${gitDir} cat-file -e ${quote(treeish)} 2>/dev/null; then ${gitDir} ls-tree -z -l ${quote(treeish)} | base64 -w0; fi`);
  return Buffer.from(output.trim(), "base64").toString().split("\0").filter(Boolean).map((line) => {
    const tab = line.indexOf("\t");
    const [mode, kind, oid, size] = line.slice(0, tab).split(/\s+/);
    const name = line.slice(tab + 1);
    return { mode, type: kind, oid, name, path: folder ? `${folder}/${name}` : name, size: size === "-" ? null : Number(size) };
  });
}

export async function logStorage(repo) {
  if (repo.backend === "hosted") {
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
  const output = await diskExec(repo, `if ${gitDir} rev-parse --verify ${quote(ref(repo))} >/dev/null 2>&1; then ${gitDir} log -30 --format=${quote(format)} ${quote(ref(repo))} | base64 -w0; fi`);
  const fields = Buffer.from(output.trim(), "base64").toString().split("\0");
  const commits = [];
  for (let index = 0; index + 4 < fields.length; index += 4) {
    const [oid, author, date, message] = fields.slice(index, index + 4);
    commits.push({ oid: oid.trim(), author, date, message: message.trim() });
  }
  return commits;
}

async function diskFile(repo, path) {
  const oid = (await diskExec(repo, `${gitDir} rev-parse --verify ${quote(`${ref(repo)}:${path}`)} 2>/dev/null || true`)).trim();
  if (!/^[a-f0-9]{40}$/.test(oid)) throw fail("File not found.", 404);
  const disk = await getDisk(repo);
  if (!await disk.objectExists(diskKey(oid))) throw fail("File not found.", 404);
  return { disk, key: diskKey(oid) };
}

export async function readStorage(repo, path) {
  if (repo.backend === "hosted") return Buffer.from(await (await getRepo(repo)).blob(repo.defaultBranch, path, { lfs: "resolve" }));
  const { disk, key } = await diskFile(repo, path);
  return Buffer.from(await disk.getObject(key));
}

export async function downloadStorage(repo, path) {
  if (repo.backend === "hosted") {
    return { stream: await (await getRepo(repo)).blobStream(repo.defaultBranch, path, { lfs: "resolve" }) };
  }
  const { disk, key } = await diskFile(repo, path);
  return { url: (await disk.share(key, { expiresIn: 90 })).url };
}

export async function forkStorage(repo, name) {
  if (repo.backend === "hosted") {
    const remote = await getRepo(repo);
    const start = performance.now();
    const { id, diskId, defaultBranch, remoteUrl } = await remote.fork({ name });
    return { backend: "hosted", id, diskId, defaultBranch, remoteUrl, forkMs: elapsed(start) };
  }
  const start = performance.now();
  await diskExec(repo, `${gitDir} branch ${quote(name)} ${quote(ref(repo))}`);
  return { backend: "disk", id: name, diskId: repo.diskId, defaultBranch: "main", forkMs: elapsed(start) };
}

export async function withBundle(repo, fn) {
  const key = `bundles/${randomUUID()}.bundle`;
  const disk = await getDisk(repo);
  try {
    await diskExec(repo, `mkdir -p bundles && ${gitDir} bundle create ${quote(key)} ${quote(ref(repo))}`);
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
    return;
  }
  await withBundle(repo, (url) => withTemp(async (cwd) => {
    const { createWriteStream } = await import("node:fs");
    const { pipeline } = await import("node:stream/promises");
    const response = await fetch(url, { signal: AbortSignal.timeout(180_000) }).catch(() => null);
    if (!response?.ok) throw fail("Could not fetch the Archil Git bundle.", 502);
    const bundle = resolve(cwd, "repo.bundle");
    await pipeline(response.body, createWriteStream(bundle, { mode: 0o600 }));
    await git(["clone", "--branch", repo.name, "--", bundle, destination]);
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
