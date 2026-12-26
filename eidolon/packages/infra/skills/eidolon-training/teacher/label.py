"""Fit a small text teacher on Eidolon Infra and export its predictions for review.

    eidolon python label.py request.json proposals.csv

The instruction describes this label set for reviewers. Only the examples supervise the classifier.
"""

import csv
import hashlib
import json
import sys
import time
import uuid
from pathlib import Path


def digest(value):
    return hashlib.sha256(value).hexdigest()


def proposals(seeds, texts):
    """Fit a multinomial Naive Bayes head per field, then infer on unlabeled text."""
    import math
    import re
    from collections import Counter, defaultdict

    def features(text):
        words = re.findall(r"\w+|[^\w\s]", text.casefold())
        return words + [a + "_" + b for a, b in zip(words, words[1:])]

    def fit(field):
        counts = defaultdict(Counter)
        priors = Counter()
        for example in seeds:
            label = example["answers"][field]
            counts[label].update(features(example["text"]))
            priors[label] += 1
        vocabulary = set().union(*counts.values())
        if len(counts) < 2 or not vocabulary:
            raise ValueError("Each field needs examples of at least two classes")
        return {
            label: (
                math.log(priors[label] / len(seeds)),
                {
                    token: math.log((freq[token] + 1) / (freq.total() + len(vocabulary)))
                    for token in sorted(vocabulary)
                },
            )
            for label, freq in counts.items()
        }

    def classify(weights, tokens):
        return max(
            weights, key=lambda label: weights[label][0] + sum(weights[label][1].get(t, 0) for t in tokens)
        )

    heads = [fit(i) for i in range(len(seeds[0]["answers"]))]
    labels = ["|".join(classify(head, features(text)) for head in heads) for text in texts]
    return labels, digest(json.dumps(heads, sort_keys=True).encode())


def read_request(path):
    """Reject extra columns and overlapping examples before contacting a site."""
    request = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(request, dict) or set(request) != {"instruction", "fields", "seeds", "inputs"}:
        raise ValueError("Expected instruction, fields, seeds and inputs")
    fields, seeds, inputs = request["fields"], request["seeds"], request["inputs"]
    if not all(isinstance(values, list) and values for values in [fields, seeds, inputs]):
        raise ValueError("Fields, seeds and inputs must be nonempty lists")

    def valid(text):
        return isinstance(text, str) and text.strip() and "\n" not in text and "\r" not in text

    if not valid(request["instruction"]) or not all(map(valid, fields)) or len(set(fields)) != len(fields):
        raise ValueError("Specify an instruction and unique field names")
    current = isinstance(inputs[0], dict) and "current" in inputs[0]
    for rows, column in [(seeds, "answers"), (inputs, "current" if current else None)]:
        keys = {"text", column} if column else {"text"}
        for row in rows:
            if not isinstance(row, dict) or set(row) != keys or not valid(row["text"]):
                raise ValueError(f"Expected only {sorted(keys)} with nonempty single-line text")
            if column:
                answers = row[column]
                if (
                    not isinstance(answers, list)
                    or len(answers) != len(fields)
                    or not all(valid(a) and "|" not in a for a in answers)
                ):
                    raise ValueError("Expected one label without pipe characters per field")
    if {row["text"] for row in seeds}.intersection(row["text"] for row in inputs):
        raise ValueError("Keep teacher examples separate from inputs")
    for i in range(len(fields)):
        if len({row["answers"][i] for row in seeds}) < 2:
            raise ValueError("Each field needs examples of at least two classes")
    return request


def invoke(function, file, args, *, timeout, memory, requirements=(), **resources):
    """Run one isolated teacher and return its result only after the site confirms release."""
    import modal

    sys.path.insert(0, str(Path(__file__).resolve().parents[3] / "train"))
    from identity import identity
    from launch import live_tasks

    identity()
    image = modal.Image.debian_slim(python_version="3.13")
    if requirements:
        image = image.pip_install(*requirements)
    app = modal.App("eidolon-teacher-" + str(uuid.uuid4()), include_source=False)
    app.function(
        image=image.add_local_file(file, "/root/" + Path(file).name),
        env={"PYTHONPATH": "/root"},
        block_network=True,
        restrict_modal_access=True,
        cpu=2,
        memory=memory,
        retries=0,
        timeout=timeout,
        max_containers=1,
        single_use_containers=True,
        **resources,
    )(function)
    try:
        app.deploy()
        call = modal.Function.from_name(app.name, function.__name__).spawn(*args)
        return call.get(timeout=timeout + 120), digest(call.object_id.encode())
    finally:
        if app.app_id:
            app.stop()
            for _ in range(90):
                if app.info(refresh=True).lifecycle.state.name == "STOPPED" and live_tasks(app.app_id) == 0:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("Teacher release unconfirmed")


def write_labels(output, inputs, labels):
    """Join existing labels on the Host without disclosing them to the teacher."""
    current = "current" in inputs[0]
    if len(labels) != len(inputs):
        raise RuntimeError("Teacher row count mismatch")
    with output.open("x", newline="", encoding="utf-8") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(["text", "label"] + (["current"] if current else []))
        for row, label in zip(inputs, labels, strict=True):
            writer.writerow([row["text"], label] + (["|".join(row["current"])] if current else []))


def main(source, output):
    request = read_request(source)
    if output.exists():
        raise FileExistsError("Choose a new path for this version")
    seeds = request["seeds"]
    inputs = request["inputs"]
    messages = [row["text"] for row in inputs]
    (labels, weights), call_digest = invoke(proposals, __file__, (seeds, messages), timeout=120, memory=4096)
    write_labels(output, inputs, labels)
    print(
        json.dumps(
            {
                "model": "multinomial-nb/v1-" + weights[:12],
                "weights": weights,
                "rows": len(messages),
                "seeds": len(seeds),
                "instruction": request["instruction"],
                "sourceDigest": digest(json.dumps(request, sort_keys=True).encode()),
                "callDigest": call_digest,
                "state": "STOPPED",
                "tasks": 0,
            }
        )
    )


if __name__ == "__main__":
    main(Path(sys.argv[1]), Path(sys.argv[2]))
