"""Clean authorized tables and check the exported revision in a separate, read-only Infra container."""

import base64
import csv
import hashlib
import io
import json
import time
from collections import Counter, defaultdict
from pathlib import Path

from job import RESULTS, _rows, _write, acknowledge


def _records(source):
    raw = base64.b64decode(source["content"], validate=True)
    if hashlib.sha256(raw).hexdigest() != source["digest"]:
        raise ValueError("digest")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("gb18030")
    suffix = Path(source["file"]).suffix.lower()
    if suffix in (".csv", ".tsv"):
        header = text.partition("\n")[0]
        delimiter = "\t" if suffix == ".tsv" else ","
        if suffix == ".csv" and "," not in header and ";" in header:
            delimiter = ";"
        reader = csv.reader(io.StringIO(text, newline=""), delimiter=delimiter, strict=True)
        keys = [key.strip() for key in next(reader, [])]
        if not keys or "" in keys or len(set(keys)) != len(keys):
            raise ValueError("header")
        rows = [dict(zip(keys, row, strict=True)) for row in reader if row]
    elif suffix == ".jsonl":
        rows = [json.loads(line) for line in text.splitlines() if line.strip()]
    elif suffix == ".json":
        rows = json.loads(text)
    else:
        raise ValueError("file type")
    if not isinstance(rows, list) or not rows or not all(isinstance(row, dict) and row for row in rows):
        raise ValueError("records")
    return rows


def _value(cell):
    if cell is None:
        return ""
    if isinstance(cell, str):
        return cell.strip()
    return json.dumps(cell, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":"))


def _clean(order, out):
    """Each source row has exactly one disposition. Conflicting labels remove the entire group."""
    answer, current = order.get("answer"), order.get("current")
    named = [name for name in (answer, current) if name]
    groups = defaultdict(list)
    index = []
    totals = dict(duplicates=0, missing=0, conflicts=0)
    for file_no, source in enumerate(order["files"], 1):
        rows = _records(source)
        columns = {key for row in rows for key in row}
        inputs = order["input"] or sorted(columns.difference(named))
        if not inputs or not columns.issuperset(inputs + named):
            raise ValueError("columns")
        for number, row in enumerate(rows, 1):
            entry = {"file": file_no, "row": number}
            index.append(entry)
            values = {key: _value(row.get(key)) for key in inputs + named}
            if not all(values[key] for key in inputs) or (answer and not values[answer]):
                totals["missing"] += 1
                entry["reason"] = "missing"
                continue
            groups[tuple((key, values[key]) for key in inputs)].append((entry, values))
    kept = []
    for group in groups.values():
        if any(len({values[key] for _, values in group}) > 1 for key in named):
            totals["conflicts"] += len(group)
            for entry, _ in group:
                entry["reason"] = "conflict"
            continue
        first, row = group[0]
        kept.append(row)
        first.update(reason="kept", output=len(kept))
        if current:
            first["correct"] = row[current] == row[answer]
        totals["duplicates"] += len(group) - 1
        for entry, _ in group[1:]:
            entry.update(reason="duplicate", output=len(kept))
    _rows(out / "data.jsonl", kept)
    _rows(out / "index.jsonl", index)
    return dict(rows=len(index), kept=len(kept), digest=_digest(out / "data.jsonl"), **totals)


def _digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def _checked_rows(path, digest):
    content = path.read_bytes()
    if hashlib.sha256(content).hexdigest() != digest:
        raise ValueError("changed artifact")
    return [json.loads(line) for line in content.splitlines()]


def verify(run_id, counts, index_digest, answer, current):
    """Reopen both outputs in a fresh container. Only aggregate scores leave the volume."""
    out = Path(RESULTS) / run_id
    records = _checked_rows(out / "data.jsonl", counts["digest"])
    index = _checked_rows(out / "index.jsonl", index_digest)
    totals = Counter(row["reason"] for row in index)
    if len(records) != counts["kept"] or len(index) != counts["rows"] or totals != Counter(
        kept=counts["kept"], duplicate=counts["duplicates"], missing=counts["missing"], conflict=counts["conflicts"]
    ):
        raise ValueError("row count")
    if [row["output"] for row in index if row["reason"] == "kept"] != list(range(1, len(records) + 1)):
        raise ValueError("index")
    result = dict(counts, reloaded=True)
    if current:
        correct = sum(row[current] == row[answer] for row in records)
        if correct != sum(row["correct"] for row in index if row["reason"] == "kept"):
            raise ValueError("comparison index")
        result.update(compared=len(records), correct=correct, wrong=len(records) - correct)
    return result


def run(order):
    """A single approved call owns preparation and the read-only check, including after DSH disconnects."""
    import modal

    started = time.monotonic()
    out, volume = acknowledge(order)
    _write(out / "state.json", {"stage": "cleaning", "seconds": 0, "line": ""})
    try:
        counts = _clean(order, out)
    except (ValueError, TypeError, csv.Error, OverflowError, RecursionError):
        result = {"error": "invalid-data"}
    else:
        index_digest = _digest(out / "index.jsonl")
        _write(out / "state.json", {"stage": "reloading", "seconds": round(time.monotonic() - started), "line": ""})
        volume.commit()
        checked = modal.Function.from_name(order["app"], "verify").remote(
            order["run"], counts, index_digest, order.get("answer"), order.get("current")
        )
        result = {"report": checked}
    result["seconds"] = round(time.monotonic() - started, 3)
    result["nonce"] = order["nonce"]
    _write(out / "result.json", result)
    volume.commit()
    return result
