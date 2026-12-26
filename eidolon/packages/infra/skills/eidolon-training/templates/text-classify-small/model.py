"""Shared by train.py and predict.py."""

import json
from pathlib import Path

JOB = Path("/job")


def rows(path):
    with path.open(encoding="utf-8") as file:
        return [json.loads(line) for line in file if line.strip()]


def write(path, items):
    with path.open("w", encoding="utf-8") as file:
        file.writelines(json.dumps(item, ensure_ascii=False) + "\n" for item in items)


def answers(model, items):
    """The likeliest class of each row, with its probability as the confidence."""
    if not items:
        return []
    shares = model.predict_proba([item["input"] for item in items])
    return [
        {"id": item["id"], "output": str(model.classes_[row.argmax()]), "confidence": round(float(row.max()), 4)}
        for item, row in zip(items, shares, strict=True)
    ]
