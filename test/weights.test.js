import test from "node:test";
import assert from "node:assert/strict";
import { compareWeights } from "../web/src/weights.js";

test("an added head cannot displace the matching model blob", () => {
  const blob = (path, oid) => ({ type: "blob", path, oid });
  const model = blob("model.safetensors", "a");
  const rows = compareWeights([model, blob("old.bin", "b"), blob("x.gguf", "c")],
    [blob("classifier.safetensors", "b"), model, blob("x.gguf", "d"), blob("README.md", "e")]);
  assert.deepEqual(rows.map(r => [r.path, r.status]), [
    ["classifier.safetensors", "added"], ["model.safetensors", "same"],
    ["old.bin", "removed"], ["x.gguf", "changed"],
  ]);
});
