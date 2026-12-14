"""Single-example CPU DistilBERT, uncased WordPiece, no padding or dropout."""
import json
import sys
from pathlib import Path

import numpy as np
from safetensors.numpy import load_file
from tokenizers import BertWordPieceTokenizer


def softmax(x):
    exp = np.exp(x - x.max(axis=-1, keepdims=True))
    return exp / exp.sum(axis=-1, keepdims=True)


class Model:
    def __init__(self, paths):
        config = json.loads(Path(paths["config.json"]).read_text())
        if config["model_type"] != "distilbert" or config["activation"] != "gelu":
            raise ValueError("Unsupported architecture")
        self.layers = config["n_layers"]
        self.heads = config["n_heads"]
        self.labels = config["id2label"]
        self.tokenizer = BertWordPieceTokenizer(paths["vocab.txt"])
        self.tokenizer.enable_truncation(max_length=128)
        self.weights = load_file(paths["model.safetensors"])
        if "classifier.safetensors" in paths:
            self.weights.update(load_file(paths["classifier.safetensors"]))

    def linear(self, name, x):
        return x @ self.weights[name + ".weight"].T + self.weights[name + ".bias"]

    def norm(self, name, x):
        centered = x - x.mean(-1, keepdims=True)
        scaled = centered / np.sqrt((centered ** 2).mean(-1, keepdims=True) + 1e-12)
        return scaled * self.weights[name + ".weight"] + self.weights[name + ".bias"]

    def features(self, text):
        ids = self.tokenizer.encode(text).ids
        n = len(ids)
        emb = "distilbert.embeddings."
        x = self.norm(emb + "LayerNorm", self.weights[emb + "word_embeddings.weight"][ids]
                      + self.weights[emb + "position_embeddings.weight"][:n])
        for i in range(self.layers):
            layer = f"distilbert.transformer.layer.{i}."
            att = layer + "attention."
            q, k, v = (self.linear(att + key + "_lin", x).reshape(n, self.heads, -1).transpose(1, 0, 2)
                       for key in "qkv")
            probs = softmax(q @ k.transpose(0, 2, 1) / (q.shape[-1] ** 0.5))
            context = (probs @ v).transpose(1, 0, 2).reshape(n, -1)
            x = self.norm(layer + "sa_layer_norm", x + self.linear(att + "out_lin", context))
            h = self.linear(layer + "ffn.lin1", x)
            # Standard tanh approximation to GELU.
            h = .5 * h * (1 + np.tanh(.79788456 * (h + .044715 * h ** 3)))
            x = self.norm(layer + "output_layer_norm", x + self.linear(layer + "ffn.lin2", h))
        return np.maximum(0, self.linear("pre_classifier", x[0]))

    def predict(self, text):
        scores = softmax(self.linear("classifier", self.features(text)))
        return [{"label": self.labels[str(i)], "score": float(scores[i])}
                for i in scores.argsort()[::-1]]


if __name__ == "__main__":
    model = None
    for line in sys.stdin:
        request = json.loads(line)
        if "paths" in request:
            model = Model(request["paths"])
        print(json.dumps(model.predict(request["text"])), flush=True)
