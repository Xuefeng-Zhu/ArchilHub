"""Train only the final linear layer and export a small safetensors overlay."""
import base64
import json
import subprocess
import sys
import time
from pathlib import Path

import numpy as np
from safetensors.numpy import save
from model import Model, softmax

def read_split(name):
    rows = json.loads(Path(__file__).with_name(name + ".json").read_text())
    if not rows or any(type(y) is not int or y not in (0, 1) for _, y in rows):
        raise ValueError("Expected binary review labels")
    return rows


rate = float(sys.argv[2])
examples = read_split("training")
heldout = read_split("heldout")
texts = ["".join(c for c in text.casefold() if c.isalnum()) for text, _ in examples + heldout]
if "" in texts or len(set(texts)) != len(texts):
    raise ValueError("Expected unique, disjoint reviews")

paths = {}
for name in ["config.json", "vocab.txt", "model.safetensors", "classifier.safetensors"]:
    oid = subprocess.run(["git", "--git-dir=hub.git", "rev-parse", "--verify", "-q",
                          sys.argv[1] + ":" + name], capture_output=True, text=True, check=False)
    if oid.returncode == 0:
        paths[name] = str(Path("files") / oid.stdout.strip())

start = time.perf_counter()
model = Model(paths)
x = np.stack([model.features(text) for text, _ in examples])
y = np.array([label for _, label in examples])
weight = model.weights["classifier.weight"].copy()
bias = model.weights["classifier.bias"].copy()
steps = 100
loss = []
for step in range(steps + 1):
    probabilities = softmax(x @ weight.T + bias)
    loss.append(float(-np.log(probabilities[np.arange(len(y)), y]).mean()))
    if step < steps:
        grad = (probabilities - np.eye(2)[y]) / len(y)
        weight -= rate * grad.T @ x
        bias -= rate * grad.sum(axis=0)
train_ms = round((time.perf_counter() - start) * 1000)
start = time.perf_counter()
features = np.stack([model.features(text) for text, _ in heldout])
labels = np.array([label for _, label in heldout])


def correct(w, b):
    return int(((features @ w.T + b).argmax(axis=1) == labels).sum())


base = correct(model.weights["classifier.weight"], model.weights["classifier.bias"])
score = correct(weight, bias)
eval_ms = round((time.perf_counter() - start) * 1000)
overlay = save({"classifier.weight": weight, "classifier.bias": bias})
print(json.dumps(dict(weights=base64.b64encode(overlay).decode(), trainCount=len(examples),
                      steps=steps, before=loss[0], after=loss[-1],
                      trainMs=train_ms, evalMs=eval_ms, total=len(labels), base=base, correct=score)))
