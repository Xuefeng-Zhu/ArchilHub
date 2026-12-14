import test from "node:test";
import assert from "node:assert/strict";
import { parseDataset, datasetPage } from "../src/dataset.js";

test("page changes reuse filtered statistics and slice matching rows", () => {
  const data = parseDataset(Buffer.from("cut,n\nIdeal,1\nFair,2\nIdeal,3"), "d.csv");
  const get = page => datasetPage(data, { file: "d.csv", query: "Ideal", limit: 1, page });
  assert.equal(get(1).stats, get(2).stats);
  assert.equal(get(2).rows[0].n, "3");
  assert.equal(get(2).total, 2);
});

test("wide, oversized and sparse previews are rejected", () => {
  assert.throws(() => parseDataset(Buffer.from(",".repeat(128)), "a.csv"), { status: 413 });
  assert.throws(() => parseDataset(Buffer.from("a".repeat(65538)), "a.csv"), { status: 413 });
  const sparse = Array.from({ length: 129 }, (_, i) => JSON.stringify({ [i]: i }));
  assert.throws(() => parseDataset(Buffer.from(sparse.join("\n")), "a.jsonl"), { status: 413 });
  assert.throws(() => parseDataset(Buffer.from(sparse.slice(0, 128).join("\n") + "\n{}\n".repeat(16000)), "a.jsonl"), { status: 413 });
});
