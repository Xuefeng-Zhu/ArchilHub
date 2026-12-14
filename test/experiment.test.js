import { readFile } from "node:fs/promises";
import test from "node:test";
import assert from "node:assert/strict";
import { recommend } from "../src/hub.js";

test("retain the base on ties and select the first highest scoring improvement", () => {
  const base = { name: "base", correct: 6 };
  const trials = [{ name: "low", correct: 5 }, { name: "mid", correct: 6 }, { name: "high", correct: 6 }];
  assert.equal(recommend(base, trials), "base");
  trials[2].correct = 7;
  assert.equal(recommend(base, trials), "high");
  trials[1].correct = 7;
  assert.equal(recommend(base, trials), "mid");
});

test("Amazon splits are balanced and disjoint after normalization", async () => {
  const seen = new Set();
  for (const name of ["training", "heldout"]) {
    const rows = JSON.parse(await readFile(new URL(`../src/${name}.json`, import.meta.url), "utf8"));
    assert.equal(rows.length, 160);
    for (const label of [0, 1]) assert.equal(rows.filter(([, y]) => y === label).length, 80);
    for (const [text] of rows) {
      const key = text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
      assert.ok(key && !seen.has(key), text);
      seen.add(key);
    }
  }
});
