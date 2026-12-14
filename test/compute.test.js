import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("public compute endpoints", async t => {
  const dir = await mkdtemp(join(tmpdir(), "hub-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: dir, encoding: "utf8" }).trim();
  git("init", "-q");
  await writeFile(join(dir, "a.csv"), "price\n2\n3\n");
  await writeFile(join(dir, "b.jsonl"), '{"price":7}\n');
  git("add", ".");
  git("-c", "user.name=Hub", "-c", "user.email=test@example.org", "commit", "-qm", "seed");
  const head = git("rev-parse", "HEAD");
  await writeFile(join(dir, "state.json"), JSON.stringify({ spaces: {}, repos: {
    "hf-model": { head, name: "hf-model", type: "model", task: "Text classification" },
    "hf-data": { head, name: "hf-data", type: "dataset" },
  } }));
  const port = 15000 + process.pid % 20000;
  const server = spawn(process.execPath, ["src/server.js"], { env: {
    PATH: process.env.PATH, PORT: port, AHUB_DATA_DIR: dir, AHUB_GIT_DIR: join(dir, ".git"), ARCHILHUB_PUBLIC: "1",
  } });
  t.after(() => server.kill());
  await once(server.stdout, "data");
  const post = (path, body) => fetch(`http://127.0.0.1:${port}/api/repos/${path}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
  });
  assert.equal((await post("model/finetune", {})).status, 403);
  for (let i = 0; i < 30; i++) assert.equal((await post("model/inference", { text: "x".repeat(1001) })).status, 400);
  assert.equal((await post("model/inference", { text: "test" })).status, 429);
});
