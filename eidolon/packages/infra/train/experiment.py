"""Infra-only execution. The worker has no mounted volumes or controller credentials."""

import base64
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

from job import _write, acknowledge


def local_file(root, name):
    """Accept only declared paths under a fresh working directory, without links."""
    parts = name.split("/")
    if any(not part or part.startswith(".") or "\\" in part or ":" in part for part in parts):
        raise ValueError("invalid experiment filename")
    path = root.joinpath(*parts)
    if path.resolve() != path:
        raise ValueError("linked experiment file")
    return path


def execute(files, spec, limit):
    """Run the entry in a separate single-use function, with no network or Infra access."""
    import modal

    if modal.is_local():
        raise RuntimeError("Experiments require an Infra worker")
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory).resolve()
        outputs = root / "outputs"
        outputs.mkdir()
        for row in files:
            path = local_file(root, row["file"])
            data = base64.b64decode(row["content"], validate=True)
            if hashlib.sha256(data).hexdigest() != row["digest"]:
                raise ValueError("input digest mismatch")
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open("xb") as stream:
                stream.write(data)
        entry = local_file(root, spec["entry"])
        process = subprocess.run(
            [sys.executable, str(entry)], cwd=root, env={"PATH": os.defpath, "HOME": directory, "PYTHONPATH": directory},
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=spec["seconds"],
        )
        if process.returncode:
            raise ValueError("entry failed")
        result = {}
        for name in spec["outputs"]:
            path = local_file(outputs, name)
            if not path.exists():
                continue
            if not path.is_file() or path.stat().st_nlink != 1:
                raise ValueError("invalid output")
            with path.open("rb") as stream:
                data = stream.read(limit + 1)
            if len(data) > limit:
                raise ValueError("output budget exceeded")
            if data:
                result[name] = data
                limit -= len(data)
        return result


def measurements(data):
    """Only finite numeric metrics are eligible for the Session summary."""
    values = json.loads(data)
    if not isinstance(values, dict) or any(
        not name or len(name) > 120 or not name.isprintable() or type(value) not in (int, float) or not math.isfinite(value)
        for name, value in values.items()
    ):
        raise ValueError("invalid metrics")
    return [{"name": name, "value": value} for name, value in values.items()]


def save(order, out, outputs):
    """The controller alone determines paths and writes verified output bytes to the volume."""
    names = order["spec"]["outputs"]
    if not isinstance(outputs, dict) or not outputs.keys() <= set(names):
        raise ValueError("unexpected outputs")
    rows, missing, metrics = [], [], []
    remaining = order["outputLimit"]
    for name in names:
        if name not in outputs:
            missing.append(name)
            continue
        data = outputs[name]
        if not isinstance(data, bytes) or not 0 < len(data) <= remaining:
            raise ValueError("invalid output size")
        remaining -= len(data)
        path = local_file(out / "outputs", name)
        path.parent.mkdir(parents=True, exist_ok=True)
        with path.open("xb") as stream:
            stream.write(data)
        if name == "metrics.json":
            metrics = measurements(data)
        rows.append({"path": name, "bytes": len(data), "digest": hashlib.sha256(data).hexdigest()})
    return {"files": rows, "missing": missing, "metrics": metrics}


def verify(order, result, volume):
    """Re-read each output on the submitting Host before returning any measurements."""
    manifest = result["experiment"]
    expected = set(order["spec"]["outputs"])
    remaining = order["outputLimit"]
    metrics = []
    for row in manifest["files"]:
        name = row["path"]
        expected.remove(name)
        digest = hashlib.sha256()
        data = bytearray()
        size = 0
        for block in volume.read_file(f"{order['run']}/outputs/{name}"):
            remaining -= len(block)
            if remaining < 0:
                raise ValueError("output budget exceeded")
            size += len(block)
            digest.update(block)
            if name == "metrics.json":
                data.extend(block)
        if not size or size != row["bytes"] or digest.hexdigest() != row["digest"]:
            raise ValueError("changed output")
        if name == "metrics.json":
            metrics = measurements(data)
    if sorted(expected) != sorted(manifest["missing"]) or metrics != manifest["metrics"]:
        raise ValueError("inconsistent output manifest")
    manifest["reloaded"] = True


def run(order):
    """A trusted controller owns the receipt even when the submitting Host disconnects."""
    import modal

    started = time.monotonic()
    out, volume = acknowledge(order)
    state = out / "state.json"
    _write(state, {"stage": "executing", "seconds": 0, "line": ""})
    volume.commit()
    try:
        worker = modal.Function.from_name(order["app"], "execute")
        outputs = worker.remote(order["files"], order["spec"], order["outputLimit"])
        _write(state, {"stage": "saving", "seconds": round(time.monotonic() - started), "line": ""})
        result = {"experiment": save(order, out, outputs)}
        if len(json.dumps(result).encode()) + 512 > order["receiptLimit"]:
            result = {"error": "manifest-too-large"}
    except (ValueError, TypeError, ArithmeticError, OSError):
        result = {"error": "invalid-experiment-output"}
    result.update(nonce=order["nonce"], seconds=round(time.monotonic() - started, 3))
    _write(out / "result.json", result)
    volume.commit()
    return result
