"""A portable multinomial text classifier. Only feature hashes and learned coefficients leave training."""
import hashlib
import json
import math
import random
import re
import unicodedata
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def vector(text):
    """Normalize short messages and combine character, word and length features."""
    text = " ".join(unicodedata.normalize("NFKC", text[:8192]).casefold().split())
    words = re.findall(r"\w+|[^\w\s]", text)
    features = Counter("w:" + word for word in words)
    features.update("b:" + a + " " + b for a, b in zip(words, words[1:]))
    features.update("c:" + text[i:i+3] for i in range(len(text)-2))
    result = {}
    for key, count in features.items():
        index = hashlib.blake2b(key.encode(), digest_size=8).hexdigest()
        result[index] = (1 + math.log(count)) * (2 if key.startswith("w:") else 1)
    norm = math.sqrt(sum(v*v for v in result.values())) or 1
    result = {k: v/norm for k, v in result.items()}
    result["length"] = (math.log1p(len(words)) - 2.5) / 6
    result["bias"] = 0.12
    return result


def logits(model, x):
    return [sum(weights.get(k, 0) * v for k, v in x.items()) for weights in model["weights"]]


def fit(rows, args):
    """Train using only the assigned training rows. Each epoch has a repeatable shuffle."""
    labels = args["classes"]
    model = dict(labels=labels, weights=[{} for _ in labels],
                 priority=args.get("priority_label"), cost=args.get("miss_cost", 1))
    samples = [(vector(row["input"]), labels.index(row["answer"])) for row in rows]
    rng = random.Random(42)
    for epoch in range(args.get("epochs", 12)):
        rng.shuffle(samples)
        for x, target in samples:
            scores = logits(model, x)
            top = max(scores)
            exp = [math.exp(s - top) for s in scores]
            total = sum(exp)
            for i, weights in enumerate(model["weights"]):
                update = ((i == target) - exp[i]/total) / math.sqrt(1 + epoch * 0.3)
                for k, v in x.items():
                    weights[k] = weights.get(k, 0) + update*v
    return model


def predict(model, text):
    """The same decision rule applies to self-test, acceptance and service calls."""
    scores = logits(model, vector(text))
    if model["priority"] is not None:
        scores[model["labels"].index(model["priority"])] += math.log(model["cost"])
    return model["labels"][scores.index(max(scores))]


def read(name):
    return [json.loads(line) for line in (ROOT / "inputs" / name).read_text().splitlines()]


def write(model, source, target):
    with (ROOT / "outputs" / target).open("w", encoding="utf-8") as stream:
        for row in read(source):
            print(json.dumps(dict(id=row["id"], output=predict(model, row["input"]))), file=stream)
