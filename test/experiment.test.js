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
