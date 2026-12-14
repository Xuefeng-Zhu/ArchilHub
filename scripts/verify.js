// Exercise a seeded hub. Reuse one dedicated test fork on subsequent runs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { sandboxCapacity, startSpace, duplicateSpace, stopSpace } from "../src/hub.js";

const base = "http://127.0.0.1:" + (process.env.PORT || 4500);
async function request(path, body) {
  const response = await fetch(base + path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : {});
  assert.ok(response.ok, `${path} returned ${response.status}`);
  return response;
}
const api = async (path, body) => (await request("/api/repos" + path, body)).json();

async function verify() {
  assert.match(await (await request("/")).text(), /ArchilHub/);
  const repos = await api("");
  const original = repos.find(r => r.name === "hf-signal-mini");
  const fork = repos.find(r => r.name === "hf-signal-lab") || await api("/signal-mini/fork", { name: "signal-lab" });
  assert.equal(fork.forkedFrom, original.name);
  console.log(fork.backend, "fork", fork.forkMs, "ms");
  const file = "model.safetensors";
  const entry = async name => (await api(`/${name}/tree`)).find(f => f.path === file);
  assert.equal((await entry(original.name)).oid, (await entry(fork.name)).oid);
  const response = await request("/api/repos/signal-lab/download?path=" + file);
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of response.body) { hash.update(chunk); bytes += chunk.length; }
  assert.equal(bytes, 267832558);
  assert.equal(hash.digest("hex"), "7c3919835e442510166d267fe7cbe847e0c51cd26d9ba07b89a57b952b49b8aa");
  console.log(bytes, "bytes verified");
  if (fork.head === original.head) {
    await api("/signal-lab/upload", { files: [{ path: "notes/experiment.md", content: "Compare sentiment predictions on short reviews." }], message: "Plan a sentiment experiment" });
  }
  assert.equal((await api("/signal-lab/tree?path=notes"))[0].name, "experiment.md");
  assert.ok(!(await api("/signal-mini/tree")).some(entry => entry.name === "notes"));
  assert.equal((await api("/signal-mini/commits"))[0].oid, original.head);
  assert.match((await api("/signal-mini/card")).markdown, /DistilBERT/);
  const start = performance.now();
  const page = await api("/diamonds/dataset?page=2&limit=2");
  assert.equal(page.total, 53940);
  assert.equal(page.rows[0].price, "327");
  assert.equal(page.stats.find(s => s.name === "price").max, 18823);
  console.log("Dataset page", Math.round(performance.now() - start), "ms");
  const result = await api("/diamonds/dataset?q=ideal");
  assert.equal(result.total, 21551);
  assert.ok(result.rows.every(row => row.cut === "Ideal"));
  if (repos.find(r => r.name === "hf-mood-meter").backend === "disk") {
    const preview = await request("/api/spaces/mood-meter/preview?text=bad%20awful");
    assert.match(await preview.text(), /Negative · -2/);
    console.log("Serverless Space preview passed");
  }
  const name = "mood-meter";
  const capacity = await sandboxCapacity();
  console.log("Account capacity", capacity);
  if (capacity.active >= 5) return console.log("Skipping sandbox tests at capacity");
  const space = await startSpace(name);
  try {
    console.log("Space ready", space.readyMs, "ms");
    assert.match(await (await fetch(space.url)).text(), /Mood Meter/);
    if ((await sandboxCapacity()).total > 4) return console.log("No room for duplicate");
    const copy = await duplicateSpace(name, { allowSecond: true });
    try {
      console.log("Duplicate", copy.computeMs, "ms, ready", copy.readyMs, "ms");
      assert.match(await (await fetch(copy.url, { signal: AbortSignal.timeout(10000) })).text(), /Mood Meter/);
    } finally {
      await stopSpace(copy.name);
    }
  } finally {
    await stopSpace(name);
  }
}

verify().catch(error => {
  console.error("Verification failed", error.name, error.code, error.stack?.split("\n").find(line => line.includes("scripts/verify.js")));
  process.exitCode = 1;
});
