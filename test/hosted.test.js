import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { archil, cloneStorage, commitStorage, git, pushStorage, validateRemote } from "../src/archil-storage.js";
import { checkCatalog } from "../scripts/deploy.js";

// Keep SDK fixtures isolated even when the developer shell enables proxy auth.
process.env.ARCHIL_GIT_PROXY_AUTH = "0";
process.env.ARCHIL_GIT_URL = "https://git.example.invalid";

test("catalog accepts credential-free hosted remotes on the configured gateway only", () => {
  const endpoint = process.env.ARCHIL_GIT_URL || "https://git.example.invalid";
  process.env.ARCHIL_GIT_URL = endpoint;
  const remoteUrl = endpoint + "/account/hf-demo.git";
  const repo = { name: "hf-demo", head: "a".repeat(40), backend: "hosted", remoteUrl };
  checkCatalog({ owner: randomUUID(), repos: { "hf-demo": repo } });
  const hosted = { ...repo, remoteUrl: endpoint + "/user_" + "a".repeat(36) + "/hf-demo.git" };
  const catalog = { owner: randomUUID(), repos: { "hf-demo": hosted } };
  checkCatalog(catalog);
  hosted.remoteUrl = hosted.remoteUrl.replace("hf-demo", "hf-other");
  assert.throws(() => checkCatalog(catalog));
  for (const bad of [remoteUrl + "?q=1", remoteUrl + "#x", remoteUrl.replace("//", "//user@"),
    endpoint + ".example.org/repo", endpoint + "/../repo", remoteUrl + " && echo"]) {
    assert.throws(() => validateRemote(bad));
  }
});

test("Git LFS upload, clone, push and keyless public snapshot using a local remote", async t => {
  try { await git(["lfs", "version"]); } catch { return t.skip("Git LFS unavailable"); }
  const dir = await mkdtemp(join(tmpdir(), "hub-lfs-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const origin = join(dir, "origin.git");
  const remoteUrl = pathToFileURL(origin).href;
  const repo = { name: "hf-demo", id: "demo", backend: "hosted", defaultBranch: "main" };
  await git(["init", "--bare", "--initial-branch=main", origin]);
  const scopes = [];
  t.mock.method(archil.git.repos, "get", async () => repo);
  t.mock.method(archil.git.tokens, "credentials", async (_, { scope }) => {
    scopes.push(scope);
    return { remoteUrl, env: {} };
  });
  await cloneStorage(repo, join(dir, "empty"));
  const content = Buffer.alloc(32 * 1024 ** 2, 42);
  const path = "weights.bin";
  const { commit } = await commitStorage(repo, [{ path, content }], "weights");
  const pointer = await git(["show", commit + ":" + path], { cwd: origin });
  assert.match(pointer.stdout, /oid sha256:[0-9a-f]{64}/);
  const cwd = join(dir, "clone");
  await cloneStorage(repo, cwd);
  assert.ok((await readFile(join(cwd, path))).equals(content));
  await writeFile(join(cwd, "README.md"), "Example");
  await git(["add", "README.md"], { cwd });
  await git(["commit", "-m", "card"], { cwd });
  repo.head = await pushStorage(repo, cwd);
  assert.deepEqual(scopes, ["read", "write", "read", "write"]);

  const catalog = join(dir, "catalog.git");
  await git(["init", "--bare", catalog]);
  await git(["fetch", "--no-tags", remoteUrl, repo.head], { cwd: catalog });
  await git(["-c", "remote.origin.url=" + remoteUrl, "lfs", "fetch", "origin", repo.head], { cwd: catalog });
  await git(["update-ref", "refs/heads/hf-demo", repo.head], { cwd: catalog });
  const env = { ...process.env, AHUB_GIT_DIR: catalog, AHUB_DATA_DIR: dir, ARCHILHUB_PUBLIC: "1" };
  repo.remoteUrl = process.env.ARCHIL_GIT_URL + "/account/hf-demo.git";
  await writeFile(join(dir, "state.json"), JSON.stringify({ repos: { "hf-demo": repo }, spaces: {} }));
  // Run in a new process so mounted mode is determined at module load.
  execFileSync(process.execPath, ["--input-type=module", "-e", `
    import assert from "node:assert/strict";
    import * as hub from "./src/hub.js";
    assert.equal(await hub.card("demo"), "Example");
    assert.equal((await hub.listCommits("demo")).length, 2);
    const entry = (await hub.listTree("demo")).find(f => f.name === "weights.bin");
    assert.equal(entry.size, 32 * 1024 ** 2);
    const { stream } = await hub.download("demo", entry.name, { count: false });
    const data = Buffer.from(await new Response(stream).arrayBuffer());
    assert.ok(data.equals(Buffer.alloc(entry.size, 42)));
    await assert.rejects(hub.forkRepo("demo", "copy"), { status: 403 });
    await assert.rejects(hub.uploadFiles("demo", [{path:"README.md", content:"x"}]), {status:403});
  `], { env });
  const port = 35000 + process.pid % 15000;
  const server = spawn(process.execPath, ["src/server.js"], { env: { ...env, PORT: port } });
  t.after(() => server.kill());
  await once(server.stdout, "data");
  const base = `http://127.0.0.1:${port}`;
  const curl = (...args) => execFileSync("curl", ["--noproxy", "*", "-sS", ...args], { encoding: "utf8" });
  const html = curl(base + "/repo/hf-demo");
  if (html.includes("Build the web UI")) t.diagnostic("Run the Vite build to check the HTML snippet");
  else assert.ok(html.includes("git clone " + repo.remoteUrl));
  assert.equal(JSON.parse(curl(base + "/api/repos/hf-demo")).remoteUrl, repo.remoteUrl);
  assert.equal(curl("-o", "/dev/null", "-w", "%{http_code}", "-d", "{}", base + "/api/repos/hf-demo/upload"), "403");
});

test("hosted storage uses the SDK commit, tree, history, blob and fork endpoints", async t => {
  const { createStorage, forkStorage, treeStorage, readStorage, logStorage } = await import("../src/archil-storage.js");
  const head = "1".repeat(40);
  const stub = name => ({
    name, id: name, disk_id: "dsk-123", remote_url: process.env.ARCHIL_GIT_URL + "/account/" + name + ".git",
  });
  const main = stub("hf-example");
  const pointer = `version https://git-lfs.github.com/spec/v1\noid sha256:${"a".repeat(64)}\nsize 267832558\n`;
  t.mock.method(globalThis, "fetch", async (url, options) => {
    const path = new URL(url).pathname;
    const body = options.body && JSON.parse(options.body);
    if (path === "/v1/repos") return Response.json(stub(body.name));
    const base = "/v1/repos/hf-example";
    if (path === base) return Response.json(main);
    if (path === base + "/commits") {
      assert.equal(Buffer.from(body.files[0].content, body.files[0].encoding).toString(), "Card");
      return Response.json({ commit: head });
    }
    if (path === base + "/fork") return Response.json(stub(body.name));
    if (path === base + "/log") return Response.json({ commits: [{ oid: head, subject: "Seed", author: { name: "Hub" } }] });
    if (path.startsWith(base + "/tree/")) return Response.json({ commit: head, entries: [
      { type: "blob", name: "model.bin", path: "model.bin", size: pointer.length },
    ] });
    if (path.endsWith("/model.bin")) return new Response(pointer);
    if (path.endsWith("/README.md")) return new Response("Card");
    throw Error("Unexpected request");
  });
  const repo = await createStorage(main.name);
  assert.equal(repo.remoteUrl, main.remote_url);
  repo.head = (await commitStorage(repo, [{ path: "README.md", content: Buffer.from("Card") }], "Seed")).commit;
  assert.equal(repo.head, head);
  assert.equal((await treeStorage(repo))[0].size, 267832558);
  assert.equal((await readStorage(repo, "README.md")).toString(), "Card");
  assert.equal((await logStorage(repo))[0].oid, head);
  const fork = await forkStorage(repo, "hf-copy");
  assert.equal(fork.remoteUrl, stub("hf-copy").remote_url);
  assert.ok(Number.isFinite(fork.forkMs));
});
