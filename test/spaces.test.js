import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { archil } from "../src/archil-storage.js";

test("Space ownership, capacity and cleanup with a simulated account", async t => {
  const dir = await mkdtemp(join(tmpdir(), "ahub-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  process.env.AHUB_DATA_DIR = dir;
  const hub = await import("../src/hub.js");
  const repo = { type: "space", name: "hf-app", backend: "hosted" };
  await writeFile(join(dir, "state.json"), JSON.stringify({ owner: "test", repos: { "hf-app": repo }, spaces: {} }));
  const owned = new Map();
  let others = 5;
  let failHealth = false;
  function create({ name, labels }) {
    const sandbox = {
      id: name, name, labels, status: "running", fork: create,
      exec: async () => ({ exitCode: failHealth ? 1 : 0 }),
      listPorts: async () => [], exposePort: async () => "example.invalid",
      stop: async () => { sandbox.status = "stopped"; },
      delete: async () => { owned.delete(name); },
    };
    owned.set(name, sandbox);
    return sandbox;
  }
  t.mock.method(archil.sandboxes, "list", async () => [...owned.values(), ...Array(others).fill({ status: "running" })]);
  t.mock.method(archil.sandboxes, "get", async id => owned.get(id));
  t.mock.method(archil.sandboxes, "create", create);
  t.mock.method(archil.git.repos, "get", async () => ({}));
  t.mock.method(archil.git.tokens, "credentials", async () => ({ remoteUrl: "https://example.invalid", env: {} }));
  await assert.rejects(hub.startSpace("app"), /capacity/);
  others = 4;
  const original = await hub.startSpace("app");
  await assert.rejects(hub.duplicateSpace("app"), /explicit permission/);
  await assert.rejects(hub.duplicateSpace("app", { allowSecond: true }), /capacity/);
  others = 3;
  const copy = await hub.duplicateSpace("app", { allowSecond: true });
  assert.equal(owned.size, 2);
  await assert.rejects(hub.duplicateSpace("app", { allowSecond: true }), /already owns/);
  await hub.stopSpace(copy.name);
  failHealth = true;
  await assert.rejects(hub.duplicateSpace("app", { allowSecond: true }), /health check/);
  assert.equal(owned.size, 1);
  owned.get(original.sandboxId).labels.archilhub = "different";
  await assert.rejects(hub.stopSpace("app"), /ownership/);
  assert.equal(owned.size, 1);
  owned.get(original.sandboxId).labels.archilhub = "test";
  await hub.stopSpace("app");
  assert.equal(owned.size, 0);
});
