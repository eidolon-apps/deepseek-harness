"""Prepare and recheck one licensed UCI review sample for both supervised methods.

    eidolon python prepare.py <uci-sentiment.zip> <installed plugin> <new directory>

Kotzias (2015), Sentiment Labelled Sentences, UCI, doi:10.24432/C57604, CC BY 4.0.
Normalize whitespace, remove repeated inputs, and sample equal class counts by text digest.
"""

import csv
import hashlib
import json
import re
import sys
from pathlib import Path
from zipfile import ZipFile


ARCHIVE = "afc26626d710899948693e1a61405dce197f57ffa719fa1130d346b4cc095343"
MODEL = "Qwen/Qwen2.5-1.5B-Instruct"
REVISION = "989aa7980e4cf806f80c7fef2b1adb7bc71aa306"
INSTRUCTION = "Classify the sentiment of the product review as positive or negative."


def sha(data):
    return hashlib.sha256(data).hexdigest()


def sample(archive, name, per_class):
    lines = archive.read("sentiment labelled sentences/" + name + "_labelled.txt").decode().splitlines()
    rows = {}
    for line in lines:
        raw, number = line.rsplit("\t", 1)
        text = " ".join(raw.split())
        label = {"0": "negative", "1": "positive"}[number]
        rows.setdefault(text.casefold(), (text, label))
    ranked = sorted(rows.values(), key=lambda item: sha(item[0].encode()))
    selected = []
    for label in ("positive", "negative"):
        selected.extend([item for item in ranked if item[1] == label][:per_class])
    assert len(selected) == 2 * per_class
    return sorted(selected, key=lambda item: sha(item[0].encode()))


def baseline(text):
    """A frozen rule independent of the reference labels and predicted classes."""
    positive = re.search(r"\b(good|great|love|loved|excellent|amazing|delicious|perfect|fantastic)\b", text, re.I)
    negative = re.search(r"\b(bad|not|no|never|awful|terrible|poor|worst|rude|horrible)\b", text, re.I)
    return ["positive" if positive and not negative else "negative"]


def fixture(path):
    """Verify the public source before sending any rows or evaluating any result."""
    if sha(path.read_bytes()) != ARCHIVE:
        raise ValueError("Expected the original UCI Sentiment Labelled Sentences archive")
    with ZipFile(path) as archive:
        inputs = sample(archive, "amazon_cells", 256)
        reserved = sample(archive, "yelp", 50)
    assert {t.casefold() for t, _ in inputs}.isdisjoint(t.casefold() for t, _ in reserved)
    request = dict(
        model=MODEL, revision=REVISION, instruction=INSTRUCTION, fields={"sentiment": ["positive", "negative"]},
        inputs=[{"text": text, "current": [answer]} for text, answer in inputs],
    )
    labels = ["sentiment"]
    queries = [text for text, _ in reserved]
    expected = [[label] for _, label in reserved]
    current = [baseline(text) for text in queries]
    from verification import holdout_digest

    challenge = dict(
        fields=labels, queries=queries, expected=expected, baseline=current,
        gate={"field": "sentiment", "falsePositive": "positive", "maxErrors": 5},
        holdoutDigest=holdout_digest(labels, queries, expected, current),
    )
    return request, challenge


def main(source, plugin, folder):
    teacher = plugin / "skills/eidolon-training/teacher"
    sys.path[:0] = [str(teacher), str(plugin / "train")]
    from identity import identity
    from llm import propose, validate

    workspace = sha(json.dumps(identity(), sort_keys=True).encode())
    archive = folder / "uci.zip"
    proposals = folder / "proposals.csv"
    holdout = folder / "holdout.json"
    result = folder / "teacher.json"
    checking = source == "--check"
    if not checking:
        folder.mkdir(mode=0o700)
        archive.write_bytes(Path(source).read_bytes())
    request, challenge = fixture(archive)
    if checking:
        receipt = json.loads(result.read_bytes())
    else:
        holdout.write_text(json.dumps(challenge))
        receipt = propose(request, proposals)
        receipt.update(workspaceDigest=workspace, holdoutDigest=challenge["holdoutDigest"])
        result.write_text(json.dumps(receipt))
    assert json.loads(holdout.read_bytes()) == challenge
    assert receipt["workspaceDigest"] == workspace and receipt["holdoutDigest"] == challenge["holdoutDigest"]
    assert receipt["programDigest"] == sha((teacher / "llm.py").read_bytes())
    assert receipt["model"] == MODEL + "@" + REVISION and receipt["instruction"] == INSTRUCTION
    assert receipt["sourceDigest"] == sha(json.dumps(validate(request)).encode())
    assert receipt["outputDigest"] == sha(proposals.read_bytes())
    assert receipt["gpu"] and receipt["state"] == "STOPPED" and receipt["tasks"] == 0
    assert re.fullmatch("[0-9a-f]{64}", receipt["callDigest"])
    with proposals.open(encoding="utf-8", newline="") as file:
        rows = list(csv.DictReader(file))
    assert len(rows) == len(request["inputs"]) == receipt["rows"]
    for row, expected in zip(rows, request["inputs"], strict=True):
        assert row["text"] == expected["text"] and row["current"] == expected["current"][0]
        assert row["label"] in request["fields"]["sentiment"]
    print(json.dumps({**receipt, "disagreements": sum(row["label"] != row["current"] for row in rows)}))


if __name__ == "__main__":
    main(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]))
