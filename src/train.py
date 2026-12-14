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

examples = [
    ("A slow start, but the ending won me over.", 1),
    ("Messy, inventive and surprisingly moving.", 1),
    ("I expected much worse. Worth the ticket.", 1),
    ("The awkward jokes were part of the charm.", 1),
    ("Beautiful scenes can't save this dull story.", 0),
    ("I wanted to love it, but I walked out.", 0),
    ("Great cast, wasted on a predictable script.", 0),
    ("The trailer was the only good part.", 0),
]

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
steps = 8
loss = []
for step in range(steps + 1):
    probabilities = softmax(x @ weight.T + bias)
    loss.append(float(-np.log(probabilities[np.arange(len(y)), y]).mean()))
    if step < steps:
        grad = (probabilities - np.eye(2)[y]) / len(y)
        weight -= .01 * grad.T @ x
        bias -= .01 * grad.sum(axis=0)
overlay = save({"classifier.weight": weight, "classifier.bias": bias})
print(json.dumps(dict(weights=base64.b64encode(overlay).decode(), examples=examples,
                      steps=steps, before=loss[0], after=loss[-1],
                      trainMs=round((time.perf_counter() - start) * 1000))))
