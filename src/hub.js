import * as demo from "./demo-git.js";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import {
  archil, cloneStorage, commitStorage, createStorage, downloadStorage, elapsed, fail,
  forkStorage, generateWeights, logStorage, pushStorage, quote, readStorage, treeStorage, withBundle, trainHead,
} from "./archil-storage.js";
import { datasetPage, parseDataset } from "./dataset.js";

export const isPublic = process.env.ARCHILHUB_PUBLIC === "1";
export const canDuplicate = !isPublic || (process.env.ARCHILHUB_ALLOW_DUPLICATE === "1" && Boolean(process.env.ARCHIL_API_KEY));
const dir = resolve(process.env.AHUB_DATA_DIR || ".hf-data");
const stateFile = resolve(dir, "state.json");
const lock = resolve(dir, "write.lock");
const now = () => new Date().toISOString();
const port = 8080;
const inactive = new Set(["stopped", "paused", "exited", "failed", "deleted"]);
export const types = ["model", "dataset", "space"];

function state() {
  try {
    return JSON.parse(readFileSync(stateFile, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return { repos: {}, spaces: {}, owner: randomUUID() };
  }
}

function save(current) {
  const temporary = `${stateFile}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, JSON.stringify(current, null, 2) + "\n", { mode: 0o600 });
    renameSync(temporary, stateFile);
  } finally {
    rmSync(temporary, { force: true });
  }
}

async function change(fn) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    mkdirSync(lock, { mode: 0o700 });
  } catch (error) {
    if (error.code === "EEXIST") throw fail("Another ArchilHub write is in progress. Retry in a moment.", 409);
    throw error;
  }
  try {
    const current = state();
    const result = await fn(current);
    save(current);
    return result;
  } finally {
    rmSync(lock, { recursive: true });
  }
}

export function repoName(name) {
  if (typeof name !== "string" || (!name.startsWith("hf-") && name.length > 45) || !/^[a-z0-9](?:[a-z0-9-]{0,46}[a-z0-9])?$/.test(name)) {
    throw fail("Use a repo name of up to 48 lowercase letters, digits or hyphens including hf-.");
  }
  return name.startsWith("hf-") ? name : `hf-${name}`;
}

export function repoPath(path) {
  if (typeof path !== "string" || !path || Buffer.byteLength(path) > 4096 || /[\\\x00-\x1f\x7f]/.test(path)
      || path.split("/").some((part) => !part || part === "." || part === ".." || part.toLowerCase() === ".git")) {
    throw fail("Use a relative repository file path.");
  }
  return path;
}

function lookup(name, current = state()) {
  const repo = current.repos[repoName(name)];
  if (!repo) throw fail("Repository not found.", 404);
  return repo;
}

export function listRepos({ type, query = "" } = {}) {
  const search = String(query).trim().toLowerCase();
  const { repos } = state();
  // Backfill the known seed license for catalogs created before card indexing.
  return Object.values(repos).map(repo => {
    let source = repo;
    while (source.forkedFrom && source.license === undefined && repos[source.forkedFrom]) source = repos[source.forkedFrom];
    return { ...repo, license: source.license ?? (source.name === "hf-signal-mini" ? "apache-2.0" : "") };
  }).filter((repo) =>
    (!type || repo.type === type) &&
    [repo.name, repo.title, repo.description, repo.task].some((value) => value?.toLowerCase().includes(search)))
    .sort((left, right) => (right.updatedAt || "").localeCompare(left.updatedAt || ""));
}

export const getRepo = lookup;

function charge(current, field, max) {
  current[field] = (current[field] || []).filter(t => t > Date.now() - 3600000);
  if (current[field].length >= max) throw fail("Hourly operation limit reached. Try again later.", 429);
  current[field].push(Date.now());
  save(current);
}

export function createRepo(type, input, meta = {}, { existingDiskId, disk = false } = {}) {
  const name = repoName(input);
  if (!types.includes(type)) throw fail("Choose model, dataset, or space.");
  const text = (key, max) => typeof meta[key] === "string" ? meta[key].trim().slice(0, max) : "";
  return change(async (current) => {
    if (current.repos[name] || current.spaces[name]) throw fail("That name is already in use.", 409);
    charge(current, "createTimes", 20);
    const storage = await createStorage(name, existingDiskId, disk);
    const repo = {
      ...storage, name, type, title: text("title", 80) || name, description: text("description", 360),
      task: text("task", 45), createdAt: now(), updatedAt: now(), likes: 0, downloads: 0,
    };
    current.repos[name] = repo;
    return repo;
  });
}

export function seedWeights(input) {
  return change(async current => {
    const repo = lookup(input, current);
    repo.head = (await generateWeights(repo)).commit;
    repo.updatedAt = now();
  });
}

export function uploadFiles(input, files, message = "Upload files", noteOnly = false) {
  if (!Array.isArray(files) || !files.length || files.length > 1000) throw fail("Supply 1–1,000 files.");
  const paths = new Set();
  const changes = files.map(({ path, content, mode }) => {
    repoPath(path);
    if (paths.has(path)) throw fail(`Duplicate path: ${path}`);
    paths.add(path);
    if (typeof content !== "string" && !(content instanceof Uint8Array)) throw fail("Supply file bytes or text.");
    return { path, content: Buffer.from(content), ...(mode === "100755" ? { mode } : {}) };
  });
  if (typeof message !== "string" || !message.trim() || message.length > 500 || message.includes("\0")) throw fail("Use a commit message of 1–500 characters.");
  return change(async (current) => {
    const repo = lookup(input, current);
    if (demo.mounted && repo.backend === "hosted") throw fail("Hosted snapshots are read-only.", 403);
    if (noteOnly && (!isPublic || !demo.mounted || !repo.name.startsWith("hf-public-") || !repo.forkedFrom ||
        !(repo.expiresAt > Date.now()) || repo.type !== "model")) throw fail("Choose a temporary public model fork.", 403);
    const commit = demo.mounted ? await demo.commit(repo, changes, message, noteOnly) : await commitStorage(repo, changes, message);
    repo.updatedAt = now();
    repo.head = commit.commit;
    const cardFile = changes.find(file => /^readme[.]md$/i.test(file.path));
    if (cardFile) {
      const header = /^---\r?\n([\s\S]*?)\r?\n---/.exec(cardFile.content.subarray(0, 262144).toString())?.[1] || "";
      repo.license = /^license:\s*([a-z0-9.-]+)\s*$/im.exec(header)?.[1] || "";
      repo.task ||= /^pipeline_tag:\s*([a-z0-9.-]+)\s*$/im.exec(header)?.[1] || "";
    }
    return commit;
  });
}

export const listTree = (name, folder = "") => treeStorage(lookup(name), folder ? repoPath(folder) : "");
export const listCommits = (name) => logStorage(lookup(name));
export const readFile = (name, file) => readStorage(lookup(name), repoPath(file));
export const cloneRepo = (name, destination) => cloneStorage(lookup(name), resolve(destination || repoName(name)));

export function refreshHostedHead(name) {
  return change(async current => {
    const repo = lookup(name, current);
    if (repo.backend !== "hosted" || demo.mounted) throw fail("Operator hosted repository required.");
    const head = (await logStorage(repo))[0]?.oid;
    if (!head) throw fail("Hosted branch is empty.");
    if (repo.head !== head) {
      repo.head = head;
      repo.updatedAt = now();
    }
  });
}

export function pushRepo(name, directory = ".") {
  return change(async (current) => {
    const repo = lookup(name, current);
    const commit = await pushStorage(repo, resolve(directory));
    repo.updatedAt = now();
    repo.head = commit;
    return commit;
  });
}

export async function download(name, file, { count = true } = {}) {
  const result = await downloadStorage(lookup(name), repoPath(file));
  if (!count) return result;
  try {
    await change((current) => ++lookup(name, current).downloads);
  } catch (error) {
    if (error.status !== 409) throw error;
  }
  return result;
}

export const likeRepo = (name) => change((current) => ++lookup(name, current).likes);

async function forkWithTransferDisk(current, source, name) {
  if (source.backend === "disk" && !current.transferDiskId) {
    current.transferDiskId = (await archil.disks.create({ name: `hf-transfer-${current.owner.slice(0, 12)}` })).disk.id;
    save(current);
  }
  return forkStorage(source, name, current.transferDiskId);
}

// Snapshot the legacy fork's own ref, which may have diverged from its parent.
export function migrateFork(input) {
  return change(async current => {
    const repo = lookup(input, current);
    if (repo.backend !== "disk" || !repo.forkedFrom || repo.branch) return;
    const storage = await forkWithTransferDisk(current, repo, repo.name);
    const migrated = { ...repo, ...storage };
    if ((await logStorage(migrated))[0]?.oid !== repo.head) throw fail("Migrated fork head differs.", 502);
    current.repos[repo.name] = migrated;
    return migrated;
  });
}

export function forkRepo(input, newName) {
  let name = repoName(newName);
  if (isPublic) name = `hf-public-${randomUUID().slice(0, 8)}-${name.slice(3, 32).replace(/-+$/, "")}`;
  return change(async (current) => {
    const source = lookup(input, current);
    if (current.repos[name] || current.spaces[name]) throw fail("That name is already in use.", 409);
    if (isPublic) {
      if (source.backend === "hosted") throw fail("Hosted forks require the operator workspace.", 403);
      if (!demo.mounted) throw fail("Demo storage unavailable.", 503);
    }
    charge(current, "forkTimes", 20);
    const storage = isPublic ? await demo.fork(source, name) : await forkWithTransferDisk(current, source, name);
    const fork = {
      ...source, ...storage, name, title: name, forkedFrom: source.name, forkHead: source.head,
      createdAt: now(), updatedAt: now(), likes: 0, downloads: 0,
    };
    if (isPublic) {
      delete fork.branch;
      delete fork.checkpoint;
      fork.expiresAt = Date.now() + 7200000;
    }
    delete fork.experiment;
    delete fork.trial;
    current.repos[name] = fork;
    return fork;
  });
}

async function snapshot(name) {
  const repo = lookup(name);
  repo.head ||= (await logStorage(repo))[0]?.oid;
  return repo;
}

export async function card(name) {
  const repo = await snapshot(name);
  if (!repo.head) return "";
  const entry = (await treeStorage(repo)).find(item => item.type === "blob" && /^readme[.]md$/i.test(item.name));
  if (!entry) return "";
  const limit = 256 * 1024;
  if (entry.size > limit) throw fail("The card exceeds the 256 KiB preview limit.", 413);
  return (await readStorage(repo, entry.path, limit)).toString("utf8");
}

const datasetFiles = /\.(?:csv|jsonl|ndjson)$/i;
const datasetCache = new Map();
const maxPreviewBytes = 16 * 1024 * 1024;

const resolutions = new Map();
async function resolveDataset(repo, file) {
  const found = [];
  const queue = [""];
  if (file) queue[0] = posix.dirname(file) === "." ? "" : posix.dirname(file);
  for (let index = 0; index < queue.length && index < 100; index++) {
    const entries = await treeStorage(repo, queue[index]);
    for (const entry of entries) {
      if (entry.type === "tree" && !file) queue.push(entry.path);
      if (entry.type === "blob" && datasetFiles.test(entry.path) && (!file || file === entry.path)) found.push(entry);
    }
    if (!file && found.length) break;
  }
  const entry = found[0];
  if (!entry) throw fail("No CSV or JSONL file found.", 404);
  return entry;
}

export async function viewDataset(name, { file, page = 1, limit = 25, query = "" } = {}) {
  const repo = await snapshot(name);
  if (!repo.head) throw fail("No dataset committed.", 404);
  if (repo.type !== "dataset") throw fail("This repository has no dataset viewer.");
  page = Number(page);
  limit = Number(limit);
  if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(limit) || limit < 1 || limit > 200 || typeof query !== "string") {
    throw fail("Use a positive page and a page size from 1 to 200.");
  }
  if (file) repoPath(file);
  if (query.length > 256) throw fail("Search supports up to 256 characters.");
  const key = JSON.stringify([repo.name, repo.head || repo.updatedAt, file || ""]);
  let entry = resolutions.get(key);
  if (!entry) {
    entry = await resolveDataset(repo, file);
    if (resolutions.size >= 128) resolutions.delete(resolutions.keys().next().value);
    resolutions.set(key, entry);
  }
  if (entry.size > maxPreviewBytes) throw fail("The dataset preview supports files up to 16 MiB.", 413);
  const blob = JSON.stringify([entry.oid || key, posix.extname(entry.path)]);
  if (!datasetCache.has(blob)) {
    const bytes = await readStorage(repo, entry.path, maxPreviewBytes);
    if (bytes.length > maxPreviewBytes) throw fail("The dataset preview supports files up to 16 MiB.", 413);
    if (datasetCache.size >= 2) datasetCache.delete(datasetCache.keys().next().value);
    datasetCache.set(blob, parseDataset(bytes, entry.path));
  }
  return datasetPage(datasetCache.get(blob), { file: entry.path, page, limit, query });
}

function limit(key, fallback) {
  const value = Number(process.env[key] ?? fallback);
  if (!Number.isSafeInteger(value) || value < 0) throw fail(`Invalid ${key}.`);
  return value;
}

export async function sandboxCapacity(current = state()) {
  if (!current.owner) throw fail("Missing ArchilHub owner.", 409);
  const sandboxes = (await archil.sandboxes.list()).filter(s => s.status !== "deleted");
  const names = new Set(Object.values(current.spaces).filter(s => s.sandboxId || s.reserved).map(s => s.sandboxName));
  for (const sandbox of sandboxes) {
    if (sandbox.labels?.archilhub === current.owner) names.add(sandbox.name);
  }
  const active = sandboxes.filter(s => !inactive.has(s.status)).length;
  const cap = limit("ARCHILHUB_SANDBOX_CAP", 20);
  const maxSpaces = limit("ARCHILHUB_MAX_SPACES", 10);
  return { total: sandboxes.length, active, cap, owned: names.size, maxSpaces };
}

async function capacity(current) {
  const { active, cap, owned, maxSpaces } = await sandboxCapacity(current);
  if (active >= cap) throw fail(`Archil sandbox capacity is full (${active}/${cap} active).`, 409);
  if (owned >= maxSpaces) throw fail(`ArchilHub Space limit reached (${owned}/${maxSpaces}).`, 409);
}

function verifyOwner(sandbox, space, current) {
  if (!sandbox.name?.startsWith("hf-") || !current.owner || sandbox.labels?.archilhub !== current.owner || sandbox.name !== space.sandboxName) {
    throw fail("Sandbox ownership could not be verified.", 409);
  }
}

async function findOwned(space, current) {
  if (!space?.sandboxId && !space?.reserved) return null;
  try {
    if (!space.sandboxName?.startsWith("hf-") || !current.owner) throw fail("Invalid Space.", 409);
    const sandbox = (await archil.sandboxes.list({ name: space.sandboxName, labels: { archilhub: current.owner } }))
      .find(s => space.sandboxId ? s.id === space.sandboxId : s.name === space.sandboxName);
    if (!sandbox && space.sandboxId) {
      const exists = (await archil.sandboxes.list()).some(s => s.id === space.sandboxId && s.status !== "deleted");
      if (exists) throw fail("Sandbox ownership could not be verified.", 409);
    }
    if (!sandbox || sandbox.status === "deleted") return null;
    verifyOwner(sandbox, space, current);
    return sandbox;
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

async function removeOwned(space, current) {
  if (!space) return;
  const sandbox = await findOwned(space, current);
  if (sandbox) {
    if (!inactive.has(sandbox.status)) await sandbox.stop();
    await sandbox.delete();
  }
  delete space.sandboxId;
  delete space.reserved;
  delete space.url;
  delete space.cleanupFailed;
}

function reserve(current, name, repo, extra = {}) {
  const space = {
    name, repo, status: "starting", sandboxName: `hf-${randomUUID()}`, reserved: true, ...extra,
  };
  current.spaces[name] = space;
  save(current);
  return space;
}

async function attachSandbox(current, space, start, create) {
  try {
    const sandbox = await create();
    verifyOwner(sandbox, space, current);
    space.sandboxId = sandbox.id;
    delete space.reserved;
    save(current);
    for (let attempt = 0; sandbox.status === "pending" && attempt < 80; attempt++) {
      await delay(500);
      await sandbox.refresh();
      verifyOwner(sandbox, space, current);
    }
    if (sandbox.status !== "running") throw fail(`Sandbox entered status ${sandbox.status}.`, 502);
    space.computeMs = elapsed(start);
    return sandbox;
  } catch (error) {
    await cleanupFailed(current, space);
    throw error;
  }
}

async function cleanupFailed(current, space) {
  space.status = "failed";
  try {
    await removeOwned(space, current);
  } catch {
    space.cleanupFailed = true;
    save(current);
    throw fail(`Setup and cleanup failed for ${space.name}. Retry cleanup from the Space page.`, 502);
  }
  save(current);
}

async function checkedExec(sandbox, command, env, timeoutSeconds = 60) {
  const result = await sandbox.exec(command, { env, timeoutSeconds });
  if (result.exitCode !== 0) throw fail("Space setup or health check failed. Verify the repo has app.py, app.js, or a package.json start script listening on PORT.", 502);
  return result.stdout;
}

async function ready(sandbox, space, start) {
  const ports = await sandbox.listPorts();
  const host = ports.find((entry) => entry.port === port)?.hostname || await sandbox.exposePort(port);
  const url = `https://${host}`;
  for (let attempt = 0; attempt < 30; attempt++) {
    const response = await fetch(url, { signal: AbortSignal.timeout(3000), redirect: "manual" }).catch(() => null);
    await response?.body?.cancel();
    if (response?.ok) {
      Object.assign(space, { status: "running", url, readyMs: elapsed(start), updatedAt: now() });
      return space;
    }
    await delay(500);
  }
  throw fail("Public Space health check failed.", 502);
}

export function startSpace(input) {
  return change(async (current) => {
    const repo = lookup(input, current);
    if (repo.type !== "space") throw fail("Choose a Space repository.");
    const existing = current.spaces[repo.name];
    if (existing?.sandboxId || existing?.reserved) throw fail("This Space already has a sandbox. Stop it before starting again.", 409);
    await capacity(current);
    charge(current, "launchTimes", 30);
    const space = reserve(current, repo.name, repo.name);
    const start = performance.now();
    const sb = await attachSandbox(current, space, start, () => archil.sandboxes.create({
      name: space.sandboxName, labels: { archilhub: current.owner },
      baseImage: "node:24-bookworm", vcpuCount: 1, memSizeMiB: 1024, maxTtlSeconds: 43200, idleTtlSeconds: 7200,
    }, { wait: false }));
    try {
      if (repo.backend === "hosted") {
        const remote = await archil.git.repos.get(repo.id);
        const { remoteUrl, env } = await archil.git.tokens.credentials(remote, { scope: "read", ttlSeconds: 300 });
        await checkedExec(sb, `GIT_TERMINAL_PROMPT=0 git -c credential.helper= clone --depth 1 -- ${quote(remoteUrl)} /app`, env);
      } else {
        await withBundle(repo, (url) => checkedExec(sb,
          `set -eu
          trap 'rm -f /tmp/ahub.bundle' EXIT
          curl -fsS "$BUNDLE_URL" -o /tmp/ahub.bundle
          git clone --branch ${quote(repo.gitRef || repo.name)} /tmp/ahub.bundle /app
          git -C /app remote remove origin`, { BUNDLE_URL: url }));
      }
      const command = 'cd /app && export PORT=8080 && if [ -f app.py ]; then exec python3 -u app.py; elif [ -f package.json ]; then exec npm start; else exec node app.js; fi';
      await checkedExec(sb, `archil-sandbox services create web --tcp-port ${port} -- bash -c ${quote(command)}`);
      return await ready(sb, space, start);
    } catch (error) {
      await cleanupFailed(current, space);
      throw error;
    }
  });
}

export function duplicateSpace(input, { name: requestedName } = {}) {
  return change(async (current) => {
    const source = current.spaces[repoName(input)];
    if (isPublic && (!canDuplicate || source?.duplicatedFrom)) throw fail("Duplication unavailable.", 403);
    const original = await findOwned(source, current);
    if (original?.status !== "running") throw fail("Start the Space before duplicating it.", 409);
    const name = repoName(requestedName || `${source.name.slice(0, 32)}-copy-${randomUUID().slice(0, 6)}`);
    if (current.spaces[name] || current.repos[name]) throw fail("That name is already in use.", 409);
    await capacity(current);
    charge(current, "launchTimes", 30);
    const space = reserve(current, name, source.repo, { duplicatedFrom: source.name, ...(isPublic && { expiresAt: Date.now() + 900000 }) });
    const start = performance.now();
    const fork = await attachSandbox(current, space, start, () => original.fork({
      name: space.sandboxName, labels: { archilhub: current.owner }, wait: false,
    }));
    try {
      return await ready(fork, space, start);
    } catch (error) {
      await cleanupFailed(current, space);
      throw error;
    }
  });
}

export function stopSpace(input) {
  return change(async (current) => {
    const name = repoName(input);
    const space = current.spaces[name];
    if (!space) {
      if (lookup(name, current).type !== "space") throw fail("Choose a Space repository.");
      return { name, status: "stopped" };
    }
    await removeOwned(space, current);
    space.status = "stopped";
    space.updatedAt = now();
    return space;
  });
}

export async function spaceStatus(input) {
  const current = state();
  const name = repoName(input);
  const space = current.spaces[name];
  if (!space) {
    if (lookup(name, current).type !== "space") throw fail("Choose a Space repository.");
    return { name, status: "stopped", duplicates: [] };
  }
  async function live(entry) {
    let status = entry.status;
    if (isPublic && !canDuplicate) {
      // The keyless deployment can check its recorded HTTPS endpoint only.
      if (status === "running") {
        const response = await fetch(entry.url, { signal: AbortSignal.timeout(4000), redirect: "manual" }).catch(() => null);
        await response?.body?.cancel();
        if (!response?.ok) status = "unreachable";
      }
    } else {
      const sandbox = await findOwned(entry, current);
      status = sandbox?.status || (entry.sandboxId ? "missing" : entry.status);
    }
    return { ...entry, status, url: status === "running" ? entry.url : undefined };
  }
  const copies = Object.values(current.spaces).filter(entry =>
    entry.duplicatedFrom === name && (entry.sandboxId || entry.reserved));
  const [original, ...duplicates] = await Promise.all([space, ...copies].map(live));
  return { ...original, duplicates };
}

export async function spaceLogs(input) {
  const current = state();
  const sandbox = await findOwned(current.spaces[repoName(input)], current);
  if (sandbox?.status !== "running") throw fail("Start the Space to read its logs.", 409);
  const result = await sandbox.exec("bash -o pipefail -c 'archil-sandbox services logs web 2>&1 | tail -c 16384 | tail -100'", { timeoutSeconds: 15 });
  if (result.exitCode !== 0) throw fail("Could not read Space logs.", 502);
  return result.stdout.slice(-16384).split("\n").slice(-100).map(line =>
    /authorization|bearer|token|secret|password|api.?key|cookie|key-|[A-Za-z0-9_+/-]{32,}/i.test(line) ||
    [process.env.ARCHIL_API_KEY, process.env.ARCHILHUB_ADMIN_TOKEN].some(key => key && line.includes(key))
      ? "[redacted]" : line).join("\n");
}

export async function reapPublic(now = Date.now()) {
  if (!isPublic) return;
  const expired = item => item.expiresAt && item.expiresAt <= now;
  const snapshot = state();
  if (![...Object.values(snapshot.repos), ...Object.values(snapshot.spaces)].some(expired)) return;
  await change(async current => {
    for (const repo of Object.values(current.repos)) {
      if (expired(repo) && repo.name.startsWith("hf-public-")) {
        await demo.remove(repo);
        delete current.repos[repo.name];
        save(current);
      }
    }
    for (const space of Object.values(current.spaces)) {
      if (expired(space) && space.duplicatedFrom) {
        await removeOwned(space, current);
        delete current.spaces[space.name];
        save(current);
      }
    }
  });
}

export function recommend(base, trials) {
  // Keep the original on a tie. Trials are ordered by increasing learning rate.
  return trials.reduce((best, trial) => trial.correct > best.correct ? trial : best, base).name;
}

const signal = "hf-signal-mini";
let running = false;
export async function experiment(progress = () => {}) {
  if (isPublic || demo.mounted) throw fail("Training requires an operator workspace.", 403);
  if (running) throw fail("An experiment is already running.", 409);
  running = true;
  const start = performance.now();
  try {
    const parent = lookup(signal);
    async function verify() {
      if (!parent.head || lookup(signal).head !== parent.head || (await logStorage(parent))[0]?.oid !== parent.head) {
        throw fail("Signal Mini revision changed.", 409);
      }
    }
    progress({ message: "Checking the original Git revision" });
    await verify();
    const trials = [];
    for (const rate of [0.001, 0.01, 0.05]) {
      progress({ message: `Forking Signal Mini for learning rate ${rate}` });
      const trial = await fineTune(signal, rate, parent.head, progress);
      if (trials.length && (trial.base !== trials[0].base || trial.total !== trials[0].total)) {
        throw fail("Inconsistent evaluation baseline.");
      }
      trials.push(trial);
      progress({ trial });
    }
    progress({ message: "Verifying the original Git revision" });
    await verify();
    const best = recommend({ name: signal, correct: trials[0].base }, trials);
    const run = { head: parent.head, trials, best, elapsedMs: elapsed(start), createdAt: now() };
    await change(current => {
      const source = lookup(signal, current);
      if (source.head !== parent.head) throw fail("Signal Mini revision changed.", 409);
      source.experiment = run;
    });
    return run;
  } finally {
    running = false;
  }
}

export async function fineTune(input, rate = 0.01, expectedHead, progress = () => {}) {
  const parent = lookup(input);
  if (isPublic || demo.mounted) throw fail("Training requires an operator workspace.", 403);
  if (parent.type !== "model" || parent.backend !== "disk" || parent.task !== "Text classification" || !parent.head) {
    throw fail("Choose a committed disk-backed DistilBERT classifier.");
  }
  const name = parent.name.slice(0, 33) + "-tune-" + randomUUID().slice(0, 8);
  const child = await forkRepo(input, name);
  if (expectedHead && child.head !== expectedHead) throw fail("Signal Mini revision changed.", 409);
  progress({ message: `Training and evaluating ${child.name}` });
  const { weights, trainCount, steps, before, after, trainMs, evalMs, base, correct, total } = await trainHead(child, rate);
  const metrics = { rate, trainMs, evalMs, base, correct, total };
  const markdown = `---
license: ${child.license || "apache-2.0"}
pipeline_tag: text-classification
---
# Product review fine-tune

Parent [${parent.name}](/repo/${parent.name}) at \`${child.head}\`. The encoder is frozen.
The hub loads the updated linear head from \`classifier.safetensors\` over the original checkpoint.

## Training

${steps} full-batch SGD steps at learning rate ${rate} on ${trainCount} Amazon product reviews.
Training cross-entropy changed from ${before.toFixed(5)} to ${after.toFixed(5)}. Held-out reviews correct — original ${base}/${total}, fine-tuned ${correct}/${total}.
The Archil branch took ${child.forkMs} ms and CPU training including feature extraction took ${trainMs} ms.

## Data

D. Kotzias (2015), [Sentiment Labelled Sentences](https://doi.org/10.24432/C57604), UCI, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
After deduplication, the longest 160 Amazon reviews per label were split by alternating rank into training and validation sets.
`;
  progress({ message: "Committing the classifier and model card" });
  const start = performance.now();
  const result = await change(async current => {
    const repo = lookup(name, current);
    if (repo.head !== child.head) throw fail("Training branch changed.", 409);
    const { commit } = await commitStorage(repo, [
      { path: "classifier.safetensors", content: Buffer.from(weights, "base64") },
      { path: "README.md", content: Buffer.from(markdown) },
    ], "Fine-tune sentiment classifier on Amazon product reviews");
    repo.head = commit;
    repo.updatedAt = now();
    if (expectedHead) repo.trial = metrics;
    repo.description = "Sentiment classifier fine-tuned on Amazon product reviews.";
    return { commit, commitMs: elapsed(start) };
  });
  return { name, forkMs: child.forkMs, ...metrics, steps, before, after, ...result };
}

// Only descend into changed trees. No blob contents are needed, even for large models.
export async function lineage(input) {
  const current = state();
  const repos = Object.values(current.repos);
  let root = lookup(input, current);
  while (current.repos[root.forkedFrom]) root = current.repos[root.forkedFrom];
  const trees = new Map();
  function tree(repo, folder) {
    if (!repo?.head) return [];
    const key = repo.head + ":" + folder;
    if (!trees.has(key)) trees.set(key, treeStorage(repo, folder));
    return trees.get(key);
  }
  async function compare(before, after, folder, changes) {
    if (before?.head === after?.head) return;
    const [left, right] = await Promise.all([tree(before, folder), tree(after, folder)]);
    const old = new Map(left.map(f => [f.path, f]));
    const next = new Map(right.map(f => [f.path, f]));
    for (const path of new Set([...old.keys(), ...next.keys()])) {
      const a = old.get(path), b = next.get(path);
      if (a?.oid && a.oid === b?.oid && a.mode === b.mode) continue;
      if (a?.type === "tree" || b?.type === "tree") {
        await compare(a?.type === "tree" ? before : null, b?.type === "tree" ? after : null, path, changes);
      }
      if (a?.type === "blob" || b?.type === "blob") {
        changes.push({ path, bytes: b?.size ?? a?.size, deleted: b?.type !== "blob" });
      }
    }
  }
  async function build(repo, parent) {
    const changes = [];
    if (parent) await compare(repo.forkHead ? { ...repo, head: repo.forkHead } : parent, repo, "", changes);
    const children = [];
    for (const child of repos.filter(r => r.forkedFrom === repo.name).reverse()) children.push(await build(child, repo));
    return { name: repo.name, forkMs: repo.forkMs, createdAt: repo.createdAt, trial: repo.trial, changes, children };
  }
  return build(root);
}
