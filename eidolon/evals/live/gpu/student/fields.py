"""Tiny, deterministic token and token-pair features. No model or network dependency during inference."""

import hashlib
import json
import re
from pathlib import Path

J = Path("/job")
STATUS = ["paid", "pending", "unknown"]
ROUTE = ["card", "wallet", "unknown"]
W = 192


def features(text):
    tokens = [word for word in re.findall(r"[a-z]+", text.lower())]
    terms = tokens + [a + "_" + b for a, b in zip(tokens, tokens[1:])]
    return sorted(
        set(
            1 + int.from_bytes(hashlib.sha256(word.encode()).digest()[:3], "little") % (W - 1)
            for word in terms
        )
        | {0}
    )


def predict(model, text):
    ids = features(text)
    scores = [sum(row[i] for i in ids) for row in model["merged"]]
    return (
        STATUS[max(range(3), key=scores.__getitem__)]
        + "|"
        + ROUTE[max(range(3), key=scores[3:].__getitem__)]
    )


def infer(model, src, dst):
    with (J / "outputs" / dst).open("w") as out:
        for line in (J / "inputs" / src).read_text().splitlines():
            row = json.loads(line)
            out.write(json.dumps({"id": row["id"], "output": predict(model, row["input"])}) + "\n")
