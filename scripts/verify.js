// Exercise a seeded hub. Reuse dedicated test branches on subsequent runs.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { archil } from "../src/archil-storage.js";

const base = "http://127.0.0.1:" + (process.env.PORT || 4500);
async function request(path, body) {
  const response = await fetch(base + path, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  } : {});
  assert.ok(response.ok, `${path} returned ${response.status}`);
  return response;
}
const api = async (path, body) => (await request("/api/repos" + path, body)).json();

async function verifySpaces() {
  const space = async (name, operation = "") =>
    (await request("/api/spaces/" + name + operation, operation ? {} : undefined)).json();
  async function count(url, query = "", expected) {
    const response = await fetch(url + "/" + query, { signal: AbortSignal.timeout(10000) });
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /<title>Mood Meter<\/title>/);
    if (expected) assert.ok(html.includes(`<h2>${expected}</h2>`));
    return Number(html.match(/Predictions since launch: <strong>(\d+)/)[1]);
  }

  let original = await space("mood-meter");
  if (original.status === "stopped") original = await space("mood-meter", "/up");
  assert.equal(original.status, "running");
  const before = await count(original.url, "?text=great%20amazing", "Positive · +2");
  const copy = await space("mood-meter", "/duplicate");
  try {
    assert.notEqual(copy.url, original.url);
    assert.equal((await space(copy.name)).status, "running");
    assert.equal(await count(copy.url), before);
    assert.equal(await count(copy.url, "?text=bad%20awful", "Negative · -2"), before + 1);
    assert.equal(await count(original.url), before);
    const { logs } = await (await request("/api/spaces/mood-meter/logs")).json();
    assert.ok(logs.includes(`Prediction ${before}`));
    console.log("Mood Meter startup", original.readyMs, "ms, duplicate", copy.readyMs, "ms, independent counters", before, before + 1);
  } finally {
    await space(copy.name, "/down");
  }
  assert.equal((await space(copy.name)).status, "stopped");
  assert.equal((await space("mood-meter")).status, "running");
}

async function verify() {
  if (process.argv.includes("--spaces-only")) return verifySpaces();
  assert.match(await (await request("/")).text(), /ArchilHub/);
  const repos = await api("");
  const original = repos.find(r => r.name === "hf-signal-mini");
  const fork = repos.find(r => r.name === "hf-signal-branch") || await api("/signal-mini/fork", { name: "signal-branch" });
  assert.equal(fork.forkedFrom, original.name);
  console.log(fork.backend, "fork", fork.forkMs, "ms");
  const file = "model.safetensors";
  const entry = async name => (await api(`/${name}/tree`)).find(f => f.path === file);
  assert.equal((await entry(original.name)).oid, (await entry(fork.name)).oid);
  const response = await request("/api/repos/signal-branch/download?path=" + file);
  const hash = createHash("sha256");
  let bytes = 0;
  for await (const chunk of response.body) { hash.update(chunk); bytes += chunk.length; }
  assert.equal(bytes, 267832558);
  assert.equal(hash.digest("hex"), "7c3919835e442510166d267fe7cbe847e0c51cd26d9ba07b89a57b952b49b8aa");
  console.log(bytes, "bytes verified");
  const note = "notes/experiment.md";
  const write = (repo, content) => api(`/${repo.name}/upload`, { files: [{ path: note, content }] });
  const read = async repo => (await request(`/api/repos/${repo.name}/download?path=${note}`)).text();
  if (fork.backend === "disk") {
    assert.equal(fork.diskId, original.diskId);
    assert.equal(fork.branch, fork.name);
    const disk = await archil.disks.get(fork.diskId);
    await disk.getBranch(fork.branch);
    const child = repos.find(r => r.name === "hf-signal-child") ||
      await api(`/${fork.name}/fork`, { name: "signal-child" });
    assert.equal(child.forkedFrom, fork.name);
    assert.equal(child.diskId, fork.diskId);
    assert.equal(child.branch, child.name);
    await disk.getBranch(child.branch);
    const run = Date.now();
    await write(child, `child ${run}`);
    assert.equal((await api(`/${fork.name}/commits`))[0].oid, fork.head);
    await write(fork, `parent ${run}`);
    assert.equal(await read(child), `child ${run}`);
    assert.equal(await read(fork), `parent ${run}`);
    console.log("Independent parent and child writes verified");
    const large = repos.find(r => r.forkedFrom === "hf-weights-2g" && r.branch);
    if (large) {
      const weights = async name => (await api(`/${name}/tree`)).find(f => f.name === "model-00001-of-00001.safetensors");
      const blob = await weights(large.name);
      assert.equal(blob.size, 2147483648);
      assert.deepEqual(blob, await weights(large.forkedFrom));
      console.log("2 GiB fork", large.forkMs, "ms");
    }
  } else {
    await write(fork, "Experiment");
  }
  assert.equal((await api("/signal-branch/tree?path=notes"))[0].name, "experiment.md");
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
  await verifySpaces();
}

verify().catch(error => {
  console.error("Verification failed", error.name, error.code, error.stack?.split("\n").find(line => line.includes("scripts/verify.js")));
  process.exitCode = 1;
});
