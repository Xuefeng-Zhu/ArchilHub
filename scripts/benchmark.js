import assert from "node:assert/strict";
import { createRepo, forkRepo, listRepos, listTree, seedWeights } from "../src/hub.js";

async function benchmark() {
  const name = "hf-weights-2g";
  const weights = listRepos().find(repo => repo.name === name) || await createRepo("model", name, {
    title: "Random weights · 2 GiB", task: "Storage benchmark",
    description: "Random bytes for measuring disk forks. This file cannot be loaded as a model.",
  }, { disk: true });
  if (!weights.head) await seedWeights(name);
  for (const [source, path, bytes] of [
    ["hf-signal-mini", "model.safetensors", 267832558],
    [name, "model-00001-of-00001.safetensors", 2147483648],
  ]) {
    const file = async repo => (await listTree(repo)).find(entry => entry.path === path);
    const original = await file(source);
    assert.equal(original.size, bytes);
    const fork = await forkRepo(source, `${source}-bench-${Date.now()}`);
    assert.ok(fork.branch);
    console.log(source, bytes, "bytes →", fork.name, fork.forkMs, "ms");
    assert.deepEqual(await file(fork.name), original);
  }
}

benchmark().catch(error => {
  console.error("Benchmark failed", error.name, error.status, error.code);
  process.exitCode = 1;
});
