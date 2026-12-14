import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archil } from "../src/archil-storage.js";

test("Space ownership, capacity and cleanup with a simulated account", async t => {
  const dir = await mkdtemp(join(tmpdir(), "ahub-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  for (const key of ["AHUB_DATA_DIR", "ARCHILHUB_MAX_SPACES", "ARCHILHUB_SANDBOX_CAP"]) {
    const previous = process.env[key];
    delete process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
  process.env.AHUB_DATA_DIR = dir;
  const hub = await import("../src/hub.js");
  for (let n = 45; n <= 48; n++) {
    const bare = "x".repeat(n);
    if (n > 45) assert.throws(() => hub.repoName(bare));
    else assert.equal(hub.repoName(hub.repoName(bare)), "hf-" + bare);
    const canonical = "hf-" + bare.slice(3);
    assert.equal(hub.repoName(hub.repoName(canonical)), canonical);
  }
  const repo = { type: "space", name: "hf-app", backend: "hosted" };
  await writeFile(join(dir, "state.json"), JSON.stringify({ owner: "test", repos: { "hf-app": repo, "hf-other": { ...repo, name: "hf-other" } }, spaces: {} }));
  const owned = new Map();
  let others = 20;
  let failDelete = false;
  let failSetup = false;
  function create({ name, labels }) {
    const sandbox = {
      id: name, name, labels, status: "running", fork: create,
      exec: async () => ({ exitCode: failSetup ? 1 : 0 }),
      listPorts: async () => [], exposePort: async () => "example.invalid",
      stop: async () => { sandbox.status = "stopped"; },
      delete: async () => { if (failDelete) throw Error(); owned.delete(name); },
    };
    owned.set(name, sandbox);
    return sandbox;
  }
  t.mock.method(archil.sandboxes, "list", async () => [...owned.values(), { status: "paused" }, { status: "stopped" }, ...Array(others).fill({ status: "running" })]);
  t.mock.method(archil.sandboxes, "get", async id => owned.get(id));
  t.mock.method(archil.sandboxes, "create", create);
  t.mock.method(globalThis, "fetch", async () => new Response("OK"));
  t.mock.method(archil.git.repos, "get", async () => ({}));
  t.mock.method(archil.git.tokens, "credentials", async () => ({ remoteUrl: "https://example.invalid", env: {} }));
  await assert.rejects(hub.startSpace("app"), /capacity/);
  others = 19;
  const original = await hub.startSpace("app");
  await assert.rejects(hub.duplicateSpace("app"), /capacity/);
  others = 6;
  process.env.ARCHILHUB_SANDBOX_CAP = "7";
  await assert.rejects(hub.duplicateSpace("app"), /capacity/);
  delete process.env.ARCHILHUB_SANDBOX_CAP;
  const copy = await hub.duplicateSpace("app");
  process.env.ARCHILHUB_MAX_SPACES = "2";
  await assert.rejects(hub.duplicateSpace("app"), /Space limit/);
  process.env.ARCHILHUB_MAX_SPACES = "invalid";
  await assert.rejects(hub.duplicateSpace("app"), /Invalid ARCHILHUB_MAX_SPACES/);
  delete process.env.ARCHILHUB_MAX_SPACES;
  const third = await hub.duplicateSpace("app");
  const fourth = await hub.duplicateSpace("app");
  process.env.ARCHILHUB_MAX_SPACES = "4";
  await assert.rejects(hub.duplicateSpace("app"), /Space limit/);
  delete process.env.ARCHILHUB_MAX_SPACES;
  owned.delete(third.sandboxId);
  const status = await hub.spaceStatus("app");
  assert.equal(status.duplicates.find(s => s.name === third.name).status, "missing");
  for (const space of [copy, third, fourth]) await hub.stopSpace(space.name);
  await assert.rejects(hub.createRepo("space", copy.name), { status: 409 });
  await assert.rejects(hub.forkRepo("app", copy.name), { status: 409 });
  failSetup = true;
  await assert.rejects(hub.startSpace("other"), /health check/);
  assert.equal(owned.size, 1);
  await assert.rejects(hub.spaceLogs("app"), /read Space logs/);
  failDelete = true;
  await assert.rejects(hub.startSpace("other"), /cleanup failed/);
  assert.equal((await hub.spaceStatus("other")).cleanupFailed, true);
  failDelete = false;
  await hub.stopSpace("other");
  owned.get(original.sandboxId).labels.archilhub = "different";
  await assert.rejects(hub.duplicateSpace("app"), /ownership/);
  await assert.rejects(hub.spaceLogs("app"), /ownership/);
  await assert.rejects(hub.stopSpace("app"), /ownership/);
  assert.equal(owned.size, 1);
  owned.get(original.sandboxId).labels.archilhub = "test";
  await hub.stopSpace("app");
  assert.equal(owned.size, 0);
});
