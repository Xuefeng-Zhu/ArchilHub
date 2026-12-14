import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("public Git refs, rolling quota, sandbox cap and expiry", async t => {
  const dir = await mkdtemp(join(tmpdir(), "ahub-public-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  Object.assign(process.env, {
    AHUB_DATA_DIR: dir, AHUB_GIT_DIR: join(dir, ".git"), ARCHILHUB_PUBLIC: "1",
    ARCHILHUB_ALLOW_DUPLICATE: "1", ARCHILHUB_MAX_SPACES: "10", ARCHIL_API_KEY: "mock",
  });
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-qb", "hf-app");
  await writeFile(join(dir, "README.md"), "demo");
  git("add", "README.md");
  git("-c", "user.name=Hub", "-c", "user.email=hub@example.org", "commit", "-qm", "demo");
  const head = git("rev-parse", "HEAD");
  await writeFile(join(dir, "state.json"), JSON.stringify({
    owner: "demo", repos: { "hf-model": { name: "hf-model", type: "model", backend: "disk", head }, "hf-app": { name: "hf-app", type: "space", backend: "disk", head } },
    spaces: { "hf-app": { name: "hf-app", repo: "hf-app", sandboxName: "hf-source", sandboxId: "hf-source" } },
  }));
  const hub = await import("../src/hub.js");
  const { archil } = await import("../src/archil-storage.js");
  const boxes = new Map();
  function create({ name }) {
    const box = {
      id: name, name, labels: { archilhub: "demo" }, status: "running", fork: create,
      listPorts: async () => [], exposePort: async () => "example.invalid",
      stop: async () => {}, delete: async () => boxes.delete(name),
    };
    boxes.set(name, box);
    return box;
  }
  t.mock.method(archil.sandboxes, "list", async () => [...boxes.values()]);
  t.mock.method(globalThis, "fetch", async () => new Response("ok"));
  create({ name: "archilhub-web" });
  create({ name: "hf-source" });
  for (let i = 0; i < 8; i++) await hub.duplicateSpace("app");
  await assert.rejects(hub.duplicateSpace("app"), /Space limit/);
  const model = await hub.forkRepo("model", "note");
  const files = [{ path: "notes/experiment.md", content: "Ada's first test" }];
  await assert.rejects(hub.uploadFiles("model", files, "note", true), { status: 403 });
  await hub.uploadFiles(model.name, files, "note", true);
  await assert.rejects(hub.uploadFiles(model.name, files, "note", true), { status: 409 });
  assert.equal(git("show", model.name + ":notes/experiment.md"), files[0].content);
  assert.equal(git("ls-tree", head, "notes"), "");
  const tree = await hub.lineage(model.name);
  assert.equal(tree.name, "hf-model");
  assert.deepEqual(tree.children[0].changes, [{ path: "notes/experiment.md", bytes: 16, deleted: false }]);
  assert.equal(await hub.card(model.name), "demo");
  const restarted = await import("../src/hub.js?restart");
  for (let i = 0; i < 19; i++) {
    const fork = await hub.forkRepo("app", "app");
    assert.match(fork.name, /^hf-public-/);
    assert.equal(git("rev-parse", fork.name), head);
    assert.equal((await hub.readFile(fork.name, "README.md")).toString(), "demo");
  }
  await assert.rejects(restarted.forkRepo("app", "app"), { status: 429 });
  await hub.reapPublic(Date.now() + 900001);
  assert.deepEqual([...boxes.keys()], ["archilhub-web", "hf-source"]);
  assert.equal(git("branch", "--list").split("\n").length, 21);
  await hub.reapPublic(Date.now() + 7200001);
  assert.equal(git("branch", "--list"), "* hf-app");
  assert.equal(hub.listRepos().length, 2);
});
