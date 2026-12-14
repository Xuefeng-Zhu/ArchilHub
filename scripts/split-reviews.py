"""Split UCI Sentiment Labelled Sentences (Kotzias, 2015), CC BY 4.0.
Pass the original ZIP from https://doi.org/10.24432/C57604 as argument.
"""
import json
import sys
from pathlib import Path
from zipfile import ZipFile

with ZipFile(sys.argv[1]) as archive:
    lines = archive.read("sentiment labelled sentences/amazon_cells_labelled.txt").decode().splitlines()

seen = set()
reviews = [[], []]
for line in lines:
    text, label = line.strip().rsplit("\t", 1)
    key = "".join(c for c in text.casefold() if c.isalnum())
    if key and key not in seen:
        seen.add(key)
        reviews[int(label)].append(text)

# Favor longer, multi-clause examples. Alternate ranks to match lengths.
for group in reviews:
    group.sort(key=lambda text: -len(text.split()))
for offset, name in enumerate(["training", "heldout"]):
    rows = [[group[i], label] for i in range(offset, 160, 2)
            for label, group in enumerate(reviews)]
    path = Path(__file__).resolve().parents[1] / "src" / (name + ".json")
    path.write_text("[\n  " + ",\n  ".join(map(json.dumps, rows)) + "\n]\n")
