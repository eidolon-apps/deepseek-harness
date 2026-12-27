"""Runs the training code of one approved order inside a container on Eidolon Infra. Standard library only.

The acceptance rows reach the container as an argument and are written to disk only after training has ended, so the
training code cannot read them. They carry no answers.
"""

import hashlib
import json
import math
import os
import shutil
import signal
import subprocess
import sys
import time
from collections import deque
from pathlib import Path
from threading import Thread

RESULTS = "/results"
CACHE = "/cache"
SAVE_EVERY = 15
TAIL_LINES = 40
#: The numeric worker protocol is bounded independently of the number of examples.
MAX_POINTS = 64
#: The launcher sends this subset of the approved order to the worker.
ORDER_FIELDS = ("run", "volume", "seconds", "code", "args", "train", "dev", "test", "artifact")


class Failed(Exception):
    def __init__(self, reason, detail=""):
        super().__init__(reason)
        self.reason, self.detail = reason, detail


def acknowledge(order):
    """Persist a remote receipt before processing rows, even if the submitter lost its response."""
    import modal

    if modal.is_local():
        raise RuntimeError("Eidolon jobs require an Infra container")
    out = Path(RESULTS) / order["run"]
    out.mkdir(parents=True, exist_ok=True)
    volume = modal.Volume.from_name(order["volume"])
    _write(out / "receipt.json", {"call": modal.current_function_call_id(), "nonce": order["nonce"]})
    volume.commit()
    return out, volume


def run(order):
    """The result also stays in the volume, because call results expire."""
    out, volume = acknowledge(order)
    return execute(order, Path("/job"), out, volume.commit)


def execute(order, job, out, commit):
    out.mkdir(parents=True, exist_ok=True)
    state = State(out / "state.json", order["seconds"], commit)
    try:
        result = _work(order, job, out, state)
    except Failed as error:
        result = {"error": error.reason, "detail": error.detail}
    result["seconds"] = round(state.used())
    if state.curve:
        result["curve"] = state.curve
    if "nonce" in order:
        result["nonce"] = order["nonce"]
    _write(out / "result.json", result)
    commit()
    return result


class State:
    """What the person can follow. The start time survives a container that the platform replaced."""

    def __init__(self, path, seconds, commit):
        self.path, self.seconds, self.commit = path, seconds, commit
        self.started = json.loads(path.read_text())["started"] if path.exists() else time.time()
        self.curve = None

    def used(self):
        return time.time() - self.started

    def left(self):
        return self.seconds - self.used()

    def save(self, stage, line=""):
        snapshot = {"started": self.started, "stage": stage, "seconds": round(self.used()), "line": line}
        if self.curve:
            snapshot["curve"] = self.curve
        _write(self.path, snapshot)
        self.commit()

    def sample(self, line):
        """Only train.py can report EIDOLON_LOSS <optimizer step> <planned steps> <batch cross entropy>."""
        if not line.startswith("EIDOLON_LOSS ") or len(line) > 128:
            return
        try:
            _, index, goal, value = line.split()
            step, total, loss = int(index), int(goal), float(value)
        except ValueError:
            return
        if not 0 < step <= total < 2**53 or not math.isfinite(loss) or loss < 0:
            return
        curve = self.curve
        if curve and (total != curve["total"] or step <= curve["points"][-1]["step"]):
            return
        points = curve["points"] if curve else []
        stride = max(1, math.ceil((total - 1) / (MAX_POINTS - 1)))
        if points and (points[-1]["step"] - 1) % stride:
            points = points[:-1]
        # One log reader publishes whole snapshots. The volume writer can hold a previous one.
        self.curve = {"total": total, "points": [*points, {"step": step, "loss": loss}]}


def _work(order, job, out, state):
    shutil.rmtree(job, ignore_errors=True)
    code, inputs, outputs = job / "code", job / "inputs", job / "outputs"
    for folder in (code, inputs, outputs):
        folder.mkdir(parents=True)
    for name, text in order["code"].items():
        (code / name).parent.mkdir(parents=True, exist_ok=True)
        (code / name).write_text(text, encoding="utf-8")
    _write(job / "args.json", order["args"])

    _rows(inputs / "train.jsonl", order["train"])
    _rows(inputs / "dev.jsonl", order["dev"])
    _step("training", "train.py", job, out, state)
    if not (outputs / "model").exists():
        raise Failed("output", "train.py did not write outputs/model")
    dev = _answers(outputs / "dev.jsonl", order["dev"])

    shutil.rmtree(inputs)
    inputs.mkdir()
    _rows(inputs / "inputs.jsonl", order["test"])
    (inputs / "model").symlink_to(outputs / "model")
    try:
        _step("acceptance", "predict.py", job, out, state)
        test = _answers(outputs / "predictions.jsonl", order["test"])
    except Failed as error:
        # Prediction exceptions and parser errors can contain individual acceptance inputs or outputs.
        if error.reason == "timeout":
            raise Failed("timeout") from None
        raise Failed("acceptance") from None

    state.save("saving")
    shutil.copytree(outputs / "model", out / "model", dirs_exist_ok=True)
    shutil.copytree(code, out / "code", dirs_exist_ok=True)
    result = {"dev": dev, "test": test}
    if "artifact" in order:
        name = order["artifact"]
        file = out / "model" / name
        if name != Path(name).name or not file.is_file() or file.is_symlink():
            raise Failed("output", "Missing student artifact")
        digest = hashlib.sha256()
        with file.open("rb") as stream:
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(block)
        result["weights"] = digest.hexdigest()
    return result


def _step(stage, entry, job, out, state):
    # What the platform passes to this container is of no use to the code.
    env = {key: value for key, value in os.environ.items() if not key.startswith("MODAL_")}
    env["PYTHONUNBUFFERED"] = "1"
    state.save(stage)
    if state.left() <= 0:
        raise Failed("timeout")
    # Only the training step may publish its progress or diagnostic text.
    stream = subprocess.PIPE if stage == "training" else subprocess.DEVNULL
    process = subprocess.Popen(
        [sys.executable, entry], cwd=job / "code", env=env, stdin=subprocess.DEVNULL,
        stdout=stream, stderr=subprocess.STDOUT, text=True, errors="replace", start_new_session=True,
    )
    tail = deque(maxlen=TAIL_LINES)
    reader = None
    if process.stdout is not None:
        reader = Thread(target=_copy, args=(process.stdout, out / f"{stage}.log", tail, state), daemon=True)
        reader.start()
    try:
        while process.poll() is None:
            if state.left() <= 0:
                raise Failed("timeout", _text(tail))
            try:
                process.wait(min(SAVE_EVERY, max(state.left(), 0.1)))
            except subprocess.TimeoutExpired:
                state.save(stage, tail[-1] if tail else "")
    finally:
        _end(process)
        if reader is not None:
            reader.join(5)
    if process.returncode:
        raise Failed("code", _text(tail))


def _copy(stream, path, tail, state):
    with stream, path.open("a", encoding="utf-8") as log:
        for line in stream:
            print(line, end="", flush=True)
            log.write(line)
            if line.startswith("EIDOLON_LOSS "):
                state.sample(line)
            elif line.strip():
                tail.append(line.rstrip()[-300:])


def _end(process):
    """Nothing the code started may still run while its results are read."""
    for sent in (signal.SIGTERM, signal.SIGKILL):
        try:
            os.killpg(process.pid, sent)
        except (ProcessLookupError, PermissionError):
            break
        try:
            process.wait(10)
        except subprocess.TimeoutExpired:
            continue
    process.wait()


def _answers(path, asked):
    """One answer for every row that was asked, in any order."""
    try:
        with path.open(encoding="utf-8") as file:
            rows = [json.loads(line) for line in file if line.strip()]
        answers = {
            row["id"]: {"id": row["id"], "output": str(row["output"])}
            | ({"confidence": float(row["confidence"])} if row.get("confidence") is not None else {})
            for row in rows
        }
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise Failed("output", f"outputs/{path.name}: {type(error).__name__}: {error}") from None
    missing = [row["id"] for row in asked if row["id"] not in answers]
    if missing or len(answers) != len(asked):
        raise Failed("output", f"outputs/{path.name} has {len(answers)} answers for {len(asked)} rows")
    return list(answers.values())


def _text(tail):
    return "\n".join(tail)[-4000:]


def _rows(path, rows):
    with path.open("w", encoding="utf-8") as file:
        file.writelines(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)


def _write(path, value):
    """Replaced in one step, so that nobody reads half a file."""
    part = path.with_name(path.name + ".part")
    part.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    part.replace(path)
