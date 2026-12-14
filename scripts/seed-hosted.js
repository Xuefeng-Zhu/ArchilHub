import { sandboxGit } from "./hosted-git.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archil, git } from "../src/archil-storage.js";
import { refreshHostedHead, cloneRepo, createRepo, download, forkRepo, listCommits, listRepos, listTree, pushRepo, readFile as readBlob, uploadFiles } from "../src/hub.js";

const name = "hf-signal-mini-hosted";
const weights = "model.safetensors";
const digest = "7c3919835e442510166d267fe7cbe847e0c51cd26d9ba07b89a57b952b49b8aa";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const find = id => listRepos().find(repo => repo.name === id);

async function timed(label, fn) {
  const start = performance.now();
  const result = await fn();
  console.log(label, Math.round(performance.now() - start), "ms");
  return result;
}

async function seedDiamonds() {
  const id = "hf-diamonds-hosted";
  const repo = find(id) || await timed("Diamonds create", () => createRepo("dataset", id, {
    title: "Diamonds · Hosted Git", task: "Tabular regression",
    description: "Cut, clarity and price for 53,940 diamonds on Archil Git.",
  }));
  assert.equal(repo.backend, "hosted");
  if (!repo.head) {
    const files = await Promise.all(["README.md", "diamonds.csv"]
      .map(async path => ({ path, content: await readBlob("hf-diamonds", path) })));
    await timed("Diamonds commit API upload", () => uploadFiles(id, files, "Publish Diamonds dataset"));
  }
  assert.equal((await listCommits(id))[0].oid, find(id).head);
  assert.ok((await listTree(id)).some(entry => entry.name === "diamonds.csv"));
  assert.equal((await readBlob(id, "diamonds.csv")).toString().trim().split("\n").length, 53941);
}

async function seed(dir) {
  if (!process.env.ARCHIL_GIT_URL || !find("hf-signal-mini")) throw Error("Prepare the disk demo and configure Git first.");
  await git(["lfs", "version"]);
  await archil.git.repos.listPage({ limit: 1 });
  await seedDiamonds();
  const repo = find(name) || await timed("Create", () => createRepo("model", name, {
    title: "Signal Mini · Hosted Git", task: "Text classification",
    description: "DistilBERT on Archil Git with Git LFS.",
  }));
  assert.equal(repo.backend, "hosted");
  if (!repo.head) {
    const files = await Promise.all(["README.md", "LICENSE", "config.json", "tokenizer_config.json", "vocab.txt"]
      .map(async path => ({ path, content: await readBlob("hf-signal-mini", path) })));
    await timed("Commit API upload", () => uploadFiles(name, files, "Publish Signal Mini card and tokenizer"));
  }
  const remote = await archil.git.repos.get(repo.id);
  const sandbox = process.argv.includes("--sandbox");
  await refreshHostedHead(name);
  if (!(await listTree(name)).some(entry => entry.name === weights)) {
    if (sandbox) {
      await sandboxGit(remote, digest, true);
      await refreshHostedHead(name);
    } else {
      const { url } = await download("hf-signal-mini", weights, { count: false });
      const response = await fetch(url);
      assert.equal(response.status, 200);
      const data = Buffer.from(await response.arrayBuffer());
      assert.equal(hash(data), digest);
      const cwd = join(dir, "upload");
      await cloneRepo(name, cwd);
      await writeFile(join(cwd, weights), data);
      await git(["lfs", "track", "--filename", "--", weights], { cwd });
      await git(["add", ".gitattributes", weights], { cwd });
      await git(["commit", "-m", "Track Signal Mini weights with Git LFS"], { cwd });
      await timed(`Push ${data.length} bytes`, () => pushRepo(name, cwd));
    }
  }
  const head = find(name).head;
  assert.equal((await listCommits(name))[0].oid, head);
  const pointer = Buffer.from(await remote.blob(head, weights)).toString();
  assert.ok(pointer.includes("oid sha256:" + digest));
  assert.equal(hash(await remote.blob(head, weights, { lfs: "resolve" })), digest);
  assert.ok((await readBlob(name, "README.md")).includes("Signal Mini"));
  if (sandbox) {
    await sandboxGit(remote, digest, false);
  } else {
    const cwd = join(dir, "download");
    await timed("Clone including LFS", () => cloneRepo(name, cwd));
    assert.equal(hash(await readFile(join(cwd, weights))), digest);
  }
  const forkName = name + "-fork";
  const fork = find(forkName) || await forkRepo(name, forkName);
  console.log("Recorded repo.fork", fork.forkMs, "ms");
  assert.equal((await listCommits(forkName))[0].oid, head);
  assert.deepEqual(await listTree(forkName), await listTree(name));
  console.log("Verified hosted tree, history, card, LFS pointer, resolved SHA-256 and fork head");
}

const dir = await mkdtemp(join(tmpdir(), "ahub-hosted-"));
try {
  await seed(dir);
} catch (error) {
  console.error("Hosted verification failed", error.status, error.code || error.name,
    error.constructor === Error ? error.message : "");
  process.exitCode = 1;
} finally {
  await rm(dir, { recursive: true, force: true });
}
