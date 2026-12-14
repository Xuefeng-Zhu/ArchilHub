import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRepo, listRepos, listTree, uploadFiles } from "../src/hub.js";

const model = "distilbert/distilbert-base-uncased-finetuned-sst-2-english";
const revision = "714eb0fa89d2f80546fda750413ed43d93601a13";
const weights = "model.safetensors";
const csv = "https://raw.githubusercontent.com/mwaskom/seaborn-data/master/diamonds.csv";

async function fetchBytes(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180000) });
  if (response.status !== 200) throw new Error(`Source download failed (HTTP ${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

async function seed(type, name, meta, marker, prepare) {
  const repo = listRepos().find(r => r.name === name) || await createRepo(type, name, meta, { disk: true });
  if (repo.type !== type) throw new Error(`Unexpected type for ${name}`);
  if (repo.head && (await listTree(name)).some(file => file.path === marker)) {
    console.log(`${name} already seeded`);
    return;
  }
  console.log(`Preparing ${name}`);
  const files = Object.entries(await prepare()).map(([path, content]) => ({ path, content }));
  const result = await uploadFiles(name, files, `Publish ${meta.title} demo`);
  console.log(name, result.commit.slice(0, 10));
}

async function main() {
  await seed("model", "hf-signal-mini", {
    title: "Signal Mini", task: "Text classification",
    description: "DistilBERT fine-tuned on English movie reviews from SST-2.",
  }, weights, async () => {
    const source = `https://huggingface.co/${model}/resolve/${revision}/`;
    const data = await fetchBytes(source + weights);
    if (createHash("sha256").update(data).digest("hex") !== "7c3919835e442510166d267fe7cbe847e0c51cd26d9ba07b89a57b952b49b8aa") {
      throw new Error("Unexpected weights checksum");
    }
    const files = { [weights]: data };
    for (const path of ["config.json", "vocab.txt", "tokenizer_config.json"]) files[path] = await fetchBytes(source + path);
    files.LICENSE = await fetchBytes("https://www.apache.org/licenses/LICENSE-2.0.txt");
    files["README.md"] = `---
language: en
license: apache-2.0
pipeline_tag: text-classification
datasets: [sst2]
---
# Signal Mini

Classify the sentiment of an English movie review as **positive** or **negative**. This is an unmodified [DistilBERT SST-2 checkpoint](https://huggingface.co/${model}/tree/${revision}) with its tokenizer and configuration.

## Try a local clone

With PyTorch and Transformers installed, run this inside the cloned directory.

\`\`\`python
from transformers import pipeline
classify = pipeline("text-classification", model=".", tokenizer=".")
print(classify("A witty, beautifully acted comedy."))
\`\`\`

## Limits

The binary labels leave no room for neutral reactions. Review language can differ from everyday speech, and predictions can reflect training biases. See the [original model card](https://huggingface.co/${model}) for evaluation and bias examples.
`;
    return files;
  });

  await seed("dataset", "hf-diamonds", {
    title: "Diamonds", task: "Tabular regression", description: "Cut, clarity and price for 53,940 diamonds.",
  }, "diamonds.csv", async () => {
    const data = await fetchBytes(csv);
    if (data.toString().trim().split("\n").length !== 53941) throw new Error("Incomplete CSV");
    return { "diamonds.csv": data, "README.md": `---
task_categories: [tabular-regression]
format: csv
---
# Diamonds

Explore 53,940 observations from the [ggplot2 diamonds dataset](https://ggplot2.tidyverse.org/reference/diamonds.html), distributed via [seaborn-data](${csv}).

Search for **Ideal** to isolate a cut grade. Compare price in US dollars, weight in carats and dimensions (x, y, z) in millimeters. Check for zero dimensions before fitting a model.
` };
  });

  await seed("space", "hf-mood-meter", {
    title: "Mood Meter", task: "Sentiment analysis", description: "Try a tiny word-based sentiment scorer in Python.",
  }, "app.py", async () => ({
    "app.py": await readFile(new URL("./app.py", import.meta.url)),
    "README.md": `---
sdk: python
---
# Mood Meter

Enter a sentence and inspect which words tipped the score. Each positive word adds one and each negative word subtracts one. This rule-based demo uses only the Python standard library. It misses negation and irony and runs independently of Signal Mini.
`,
  }));
}

main().catch(error => {
  console.error("Seed failed", error.constructor === Error ? error.message : error.code || error.name, error.status || "");
  process.exitCode = 1;
});
