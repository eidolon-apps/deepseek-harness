"""Prepare and recheck public review samples for supervised tuning.

    eidolon python prepare.py <uci-sentiment.zip> <installed plugin> <new directory>
    eidolon python prepare.py <amazon directory> <installed plugin> <new directory>
    python3.13 prepare.py --report <amazon directory> <new CSV>

Kotzias (2015), Sentiment Labelled Sentences, UCI, doi:10.24432/C57604, CC BY 4.0.
For a larger Web run, take the first 112 MiB of train.jsonl and 5 MiB of test.jsonl
from https://huggingface.co/datasets/mteb/amazon_polarity at the revision below.
Normalize whitespace, remove repeated inputs, and sample equal class counts by text digest.
"""

import csv
import hashlib
import json
import re
import shutil
import sys
from pathlib import Path
from zipfile import ZipFile


ARCHIVE = "afc26626d710899948693e1a61405dce197f57ffa719fa1130d346b4cc095343"
AMAZON_REVISION = "ec149c1fe36043668a50804214d4597804001f6f"
PREFIXES = {
    "train.jsonl": "b430fd13683a47e5905f4a4761ea8751f88fa77ea80f1711eb9586ee731e5daa",
    "test.jsonl": "4ebea5333aede5a9b494f524ddfede8bcca6348dbb5583b979d56cc3e0b343e0",
}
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
    return balanced(rows, per_class)


def balanced(rows, per_class):
    """Select a stable, equal number of distinct items of each polarity."""
    ranked = sorted(rows.values(), key=lambda item: sha(item[0].encode()))
    selected = []
    for label in ("positive", "negative"):
        selected.extend([item for item in ranked if item[1] == label][:per_class])
    if len(selected) != 2 * per_class:
        raise ValueError("Insufficient distinct reviews in one class")
    return sorted(selected, key=lambda item: sha(item[0].encode()))


def amazon(path, per_class, excluded):
    """Keep complete short ASCII reviews from a known byte range, excluding contact patterns."""
    rows = {}
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != PREFIXES[path.name]:
            raise ValueError(f"Expected the original {path.name} prefix from mteb/amazon_polarity@{AMAZON_REVISION}")
        stream.seek(0)
        for line in stream:
            if not line.endswith(b"\n"):
                break
            record = json.loads(line)
            text = " ".join(record["text"].split())
            if not 80 <= len(text) <= 182 or not text.isascii() or not text.isprintable():
                continue
            if re.search(r"@|https?://|www\.|(?:\d[. ()+-]*){7}|^[=+@-]", text, re.I):
                continue
            label = {0: "negative", 1: "positive"}[record["label"]]
            if label != record["label_text"]:
                raise ValueError("Conflicting polarity labels")
            key = text.casefold()
            if key not in excluded:
                rows.setdefault(key, (text, label))
    return balanced(rows, per_class)


def amazon_reviews(directory):
    """The report and the teacher consume exactly the same public reviews."""
    return amazon(directory / "train.jsonl", 8000, set())


def baseline(text):
    """A frozen rule independent of the reference labels and predicted classes."""
    positive = re.search(r"\b(good|great|love|loved|excellent|amazing|delicious|perfect|fantastic)\b", text, re.I)
    negative = re.search(r"\b(bad|not|no|never|awful|terrible|poor|worst|rude|horrible)\b", text, re.I)
    return ["positive" if positive and not negative else "negative"]


def report(directory, output):
    """Prepare a baseline-only workspace table without contacting a model or the site."""
    rows = amazon_reviews(directory)
    with output.open("x", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream, lineterminator="\n")
        writer.writerow(["text", "label", "baseline"])
        writer.writerows((text, label, baseline(text)[0]) for text, label in rows)


def fixture(path):
    """Verify the public source before sending any rows or evaluating any result."""
    if path.is_dir():
        inputs = amazon_reviews(path)
        reserved = amazon(path / "test.jsonl", 500, {text.casefold() for text, _ in inputs})
    else:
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
    negative_count = sum(label == "negative" for _, label in reserved)
    current = [baseline(text) for text in queries]
    from verification import holdout_digest

    challenge = dict(
        fields=labels, queries=queries, expected=expected, baseline=current,
        gate={"field": "sentiment", "falsePositive": "positive", "maxErrors": negative_count // 10},
        holdoutDigest=holdout_digest(labels, queries, expected, current),
    )
    return request, challenge


def main(source, plugin, folder):
    teacher = plugin / "skills/eidolon-training/teacher"
    sys.path[:0] = [str(teacher), str(plugin / "train")]
    from identity import identity
    from llm import propose, validate

    workspace = sha(json.dumps(identity(), sort_keys=True).encode())
    proposals = folder / "proposals.csv"
    holdout = folder / "holdout.json"
    result = folder / "teacher.json"
    checking = source == "--check"
    if not checking:
        folder.mkdir(mode=0o700)
        if Path(source).is_dir():
            for name in PREFIXES:
                shutil.copyfile(Path(source) / name, folder / name)
        else:
            shutil.copyfile(source, folder / "uci.zip")
    archive = folder / "uci.zip"
    if not archive.exists():
        archive = folder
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
    if archive.is_dir():
        dataset = "amazon_polarity"
        source_name = f"mteb/amazon_polarity · train · {AMAZON_REVISION} · dataset card Apache-2.0"
    else:
        dataset = "uci"
        source_name = "UCI Sentiment Labelled Sentences · Amazon · Kotzias (2015) · CC BY 4.0 · doi:10.24432/C57604"
    print(json.dumps({
        **receipt, "inputSource": source_name, "dataset": dataset,
        "disagreements": sum(row["label"] != row["current"] for row in rows),
    }))


if __name__ == "__main__":
    if sys.argv[1] == "--report":
        report(Path(sys.argv[2]), Path(sys.argv[3]))
    else:
        main(sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3]))
