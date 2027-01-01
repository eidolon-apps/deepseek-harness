"""Runs one approved user program on Eidolon Infra. Standard library only.

`run` is trusted: it admits the order and later accepts the results. `execute` runs the program in a container that
sees only the `work` folder of this run. The receipt, the accepted results and every other run stay out of its reach.

    <run>/receipt.json, worker.json, result.json, log.txt, samples.jsonl    written by `run` only
    <run>/outputs/     accepted results
    <run>/work/        inputs, checkpoints and unverified results of the program
    data/              larger input files of all runs in compressed pieces, each named by the digest of its content
"""

import base64
from collections import deque
import contextlib
import hashlib
import json
import math
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import tempfile
from threading import Thread
import time
import zlib

#: Volume of the conversation, seen only by the trusted steps.
RESULTS = "/results"
#: Folder of the volume with the stored input data.
DATA = "data"
#: Working folder of one run, all that the program sees of the volume.
WORK = "/work"
#: Model cache shared by the programs with internet access.
CACHE = "/cache"
#: Longest trusted step: reading back large results.
CONTROL_SECONDS = 3600
#: Seconds between two looks at the program's curve and output.
OBSERVE = 3
#: Time for a program to save its state after the first signal at its deadline.
GRACE = 10
#: The numeric result is bounded independently of the length of training.
MAX_SERIES, MAX_POINTS, MAX_METRICS = 12, 200, 200
#: Files described in one receipt. Larger folders belong in an archive.
MAX_FILES = 500
MAX_SAMPLES, MAX_CELL = 1000, 4000
MAX_LINE = 1 << 20
#: Files that the page can show in a comparison row.
MEDIA = {"png", "jpg", "jpeg", "gif", "webp", "mp4", "webm", "wav", "mp3", "ogg", "flac", "m4a"}
#: Reserved characters of common file systems, controls and names that hide or change meaning.
FILE_NAME = re.compile(r'(?![. ])[^\x00-\x1f\x7f\\/:*?"<>|]+(?<![. ])')


def write(path, value):
    """Replace a JSON file at once, so that no reader sees half of it."""
    part = path.with_name(path.name + ".part")
    part.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")
    part.replace(path)


def local_file(root, name):
    """Accept only paths below the folder, without links."""
    parts = name.split("/")
    if len(name) > 240 or not all(FILE_NAME.fullmatch(part) and part.isprintable() for part in parts):
        raise ValueError(f"invalid file name {name[:240]!r}")
    path = root.joinpath(*parts)
    if path.resolve() != path:
        raise ValueError(f"{name} is a link")
    return path


def placed(root, outputs, name):
    """Where a staged file belongs. Files below outputs/ go to the folder of the volume that the program sees under this name."""
    inner = name.removeprefix("outputs/")
    return local_file(root, name) if inner == name else local_file(outputs, inner)


def digest_of(path):
    """Works on every Python version that a program can ask for, because the program's container computes it too."""
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        while block := stream.read(1 << 20):
            digest.update(block)
    return digest.hexdigest()


def number(value):
    """A finite measurement, or None. Booleans are not measurements."""
    if type(value) not in (int, float):
        return None
    try:
        return value if math.isfinite(value) else None
    except OverflowError:
        return None


def named(name):
    return isinstance(name, str) and 0 < len(name) <= 120 and name.isprintable()


class Tail:
    """The last bytes of the program's output. A line that is redrawn counts only in its latest state."""

    CONTROLS = re.compile(r"\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[@-Z\\-_])|[\x00-\x08\x0b-\x1f\x7f]")

    def __init__(self, limit):
        self.limit, self.lines, self.size = limit, deque(), 0
        self.current, self.redraw = b"", False

    def feed(self, data):
        for part in re.split(rb"([\r\n])", data):
            if part == b"\n":
                self.lines.append(self.current)
                self.size += len(self.current) + 1
                self.current, self.redraw = b"", False
                while self.size > self.limit and len(self.lines) > 1:
                    self.size -= len(self.lines.popleft()) + 1
            elif part == b"\r":
                self.redraw = True
            elif part:
                self.current = ((b"" if self.redraw else self.current) + part)[-self.limit:]
                self.redraw = False

    def text(self):
        # The reader thread can replace the last line while this runs. A stale line is harmless.
        data = b"\n".join([*list(self.lines), self.current])[-self.limit:]
        return self.CONTROLS.sub("", data.decode("utf-8", "replace")).rstrip()

    def line(self):
        return self.text().rpartition("\n")[2][-300:]


class Curves:
    """Reads the lines that a program adds to metrics.jsonl and keeps a bounded number of points for each metric."""

    def __init__(self, path):
        self.path, self.offset, self.count, self.series = path, 0, 0, {}

    def read(self, final=False):
        """Take in the new lines. While the program runs, an unfinished last line waits for the next look."""
        try:
            if self.path.is_symlink() or not self.path.is_file():
                return self
            with self.path.open("rb") as stream:
                stream.seek(self.offset)
                while (line := stream.readline(MAX_LINE)).endswith(b"\n") or len(line) == MAX_LINE:
                    self.offset += len(line)
                    self.add(line)
                if final and line:
                    self.add(line)
        except OSError:
            # The program can replace the file at any time. The next look reads it again.
            pass
        return self

    def add(self, line):
        try:
            row = json.loads(line)
        except (ValueError, RecursionError):
            return
        if not isinstance(row, dict):
            return
        self.count += 1
        step = number(row.get("step"))
        step = self.count if step is None else step
        for name, value in row.items():
            if name == "step" or not named(name) or number(value) is None or (name not in self.series and len(self.series) == MAX_SERIES):
                continue
            row = self.series.setdefault(name, {"seen": 0, "stride": 1, "points": [], "last": None})
            point = row["last"] = {"step": step, "value": value}
            if row["seen"] % row["stride"] == 0:
                row["points"].append(point)
                if len(row["points"]) == MAX_POINTS:
                    row["points"] = row["points"][::2]
                    row["stride"] *= 2
            row["seen"] += 1

    def view(self):
        return [
            {"name": name, "points": row["points"] if row["points"][-1] is row["last"] else [*row["points"], row["last"]]}
            for name, row in self.series.items()
        ]


def measurements(data):
    """The finite numbers of metrics.json and the names of everything else in it."""
    values = json.loads(data)
    if not isinstance(values, dict):
        raise ValueError("metrics.json must hold one JSON object")
    metrics = [{"name": name, "value": value} for name, value in values.items() if named(name) and number(value) is not None]
    return metrics[:MAX_METRICS], [name for name in values if name not in {row["name"] for row in metrics[:MAX_METRICS]}]


def cell(value):
    text = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text[:MAX_CELL]


def shown(value, saved, lost):
    """The text of one cell and the picture, sound or video it names, when the run saved that file."""
    if not (isinstance(value, dict) and set(value) == {"file"} and isinstance(value["file"], str)):
        return cell(value), None
    path = value["file"].removeprefix("./").removeprefix("outputs/")[:MAX_CELL]
    if path not in saved or path.rpartition(".")[2].lower() not in MEDIA:
        lost.append(path)
        return path, None
    return path, path


def normalized(line, saved=(), lost=None):
    """One comparison row, or None. A single answer needs no name. `lost` collects named files that cannot be shown."""
    lost = [] if lost is None else lost
    try:
        row = json.loads(line)
    except (ValueError, RecursionError):
        return None
    if not isinstance(row, dict) or "input" not in row or "outputs" not in row:
        return None
    answers = row["outputs"] if isinstance(row["outputs"], dict) else {"output": row["outputs"]}
    # {"file": …} instead of answers by name is one answer that is a file.
    answers = {"output": answers} if set(answers) == {"file"} and isinstance(answers["file"], str) else answers
    outputs = []
    for name, value in list(answers.items())[:MAX_SERIES]:
        if named(name):
            text, file = shown(value, saved, lost)
            outputs.append({"name": name, "text": text, **({"file": file} if file else {})})
    if not outputs:
        return None
    result = {}
    for key in ("input", "reference"):
        if key == "input" or row.get(key) is not None:
            text, file = shown(row[key], saved, lost)
            result.update({key: text, **({f"{key}File": file} if file else {})})
    return {**result, "outputs": outputs}


# ---- trusted: admission -------------------------------------------------------------------------------------------

def run(order, ended=None):
    """The one trusted entry point. Both steps can be repeated without starting the program again."""
    return admit(order) if ended is None else accept(order, ended)


def acknowledge(order):
    """Save which call received the order before anything else, in case the submitter lost the answer."""
    import modal

    if modal.is_local():
        raise RuntimeError("A trial runs only in an Infra container")
    out = Path(RESULTS) / order["run"]
    out.mkdir(parents=True, exist_ok=True)
    volume = modal.Volume.from_name(order["volume"])
    write(out / "receipt.json", {"call": modal.current_function_call_id(), "nonce": order["nonce"]})
    volume.commit()
    return out, volume


def admit(order):
    """Save the receipt, prepare the working folder and start the program once."""
    import modal

    out, volume = acknowledge(order)
    marker, starting = out / "worker.json", out / "starting"
    if marker.exists():
        return json.loads(marker.read_text())
    if starting.exists():
        # The platform repeated this input. Whether the first one started the program is unknown.
        return {"nonce": order["nonce"], "failure": {"reason": "platform"}}
    try:
        prepare(order, Path(RESULTS), volume)
    except (ValueError, OSError) as error:
        volume.commit()
        return {"nonce": order["nonce"], "failure": {"reason": "lost"}, "log": f"[Eidolon] {error}"}
    starting.touch()
    volume.commit()
    files = [{"file": row["file"], "digest": row["digest"]} for row in order["files"]]
    worker = modal.Function.from_name(order["app"], "execute").spawn(order["spec"], files, order["logLimit"])
    result = {"nonce": order["nonce"], "worker": worker.object_id}
    write(marker, result)
    volume.commit()
    return result


def piece(folder, name):
    """One piece of stored data. A damaged one is removed, because the launcher sends only what is missing."""
    path = local_file(folder, name)
    with contextlib.suppress(FileNotFoundError, zlib.error):
        data = zlib.decompress(path.read_bytes())
        if hashlib.sha256(data).hexdigest() == name:
            return data
    path.unlink(missing_ok=True)
    raise ValueError("Part of the stored data is missing or damaged. Start the trial again. It then sends that part once more.")


def prepare(order, root, volume):
    """Stage the files, private copies of earlier results and the checkpoints of an earlier attempt."""
    work = root / order["run"] / "work"
    for name in ("files", "inputs"):
        (work / name).mkdir(parents=True, exist_ok=True)
    for row in order["files"]:
        data = b"".join(piece(root / DATA, name) for name in row["pieces"]) if "pieces" in row else base64.b64decode(row["content"], validate=True)
        if hashlib.sha256(data).hexdigest() != row["digest"]:
            raise ValueError(f"{row['file']} changed after approval")
        path = local_file(work / "files", row["file"])
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    for earlier in order.get("checkpointsOf", []):
        saved = root / earlier / "work/checkpoints"
        if not (work / "checkpoints").exists() and saved.is_dir() and any(saved.iterdir()):
            saved.rename(work / "checkpoints")
    copies = []
    for use in order.get("uses", []):
        source = root / use["run"] / "outputs"
        for row in use["files"]:
            path = local_file(source, row["path"])
            if not path.is_file() or path.stat().st_size != row["bytes"] or digest_of(path) != row["digest"]:
                raise ValueError(f"{row['path']} of {use['run']} no longer matches its receipt")
        target = local_file(work / "inputs", use["as"])
        target.parent.mkdir(parents=True, exist_ok=True)
        copies.append((f"{use['run']}/outputs/{use['path'].rstrip('/')}", f"{order['run']}/work/inputs/{use['as']}"))
    volume.commit()
    for source, target in copies:
        # The copy happens inside the volume, so its size does not matter.
        volume.copy_files([source], target, recursive=True)


# ---- untrusted: the program ---------------------------------------------------------------------------------------

def execute(spec, files, log_limit):
    """Run the entry in a separate single-use container without Infra credentials. Never raises for the program's sake."""
    import modal

    if modal.is_local():
        raise RuntimeError("A trial runs only in an Infra container")
    work = Path(WORK)
    outputs, checkpoints = work / "outputs", work / "checkpoints"
    # A replaced container starts over, from its checkpoints at best. Half-written results must not mix with new ones.
    shutil.rmtree(outputs, ignore_errors=True)
    outputs.mkdir(parents=True, exist_ok=True)
    checkpoints.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as directory:
        root = Path(directory).resolve()
        (root / "outputs").symlink_to(outputs)
        for row in files:
            source, path = local_file(work / "files", row["file"]), placed(root, outputs, row["file"])
            path.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, path)
            if digest_of(path) != row["digest"]:
                raise ValueError("input digest mismatch")
        for use in spec.get("uses", []):
            path = root / "inputs" / use["as"]
            path.parent.mkdir(parents=True, exist_ok=True)
            path.symlink_to(work / "inputs" / use["as"])
        return supervise(root, spec, outputs, checkpoints, work, log_limit)


def supervise(root, spec, outputs, checkpoints, work, log_limit):
    """Follow the program until it ends or its time is up. What it wrote before a sudden end stays in the volume."""
    seconds = spec["seconds"]
    environment = {name: value for name, value in os.environ.items() if not name.startswith("MODAL_")}
    environment.update(
        PYTHONPATH=str(root), PYTHONUNBUFFERED="1", EIDOLON_OUTPUT_DIR=str(outputs), EIDOLON_CHECKPOINT_DIR=str(checkpoints),
        EIDOLON_DEADLINE=str(int(time.time() + seconds)), EIDOLON_SECONDS=str(seconds),
    )
    started = time.monotonic()
    process = subprocess.Popen(
        [sys.executable, str(placed(root, outputs, spec["entry"]))], cwd=root, env=environment, start_new_session=True,
        stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
    )
    tail, curves = Tail(log_limit), Curves(outputs / "metrics.jsonl")

    def listen():
        with process.stdout as stream:
            while data := stream.read1(1 << 16):
                tail.feed(data)

    listener = Thread(target=listen, daemon=True)
    listener.start()

    def save(**more):
        record = {"stage": "executing", "seconds": round(time.monotonic() - started, 1), "line": tail.line(), "series": curves.read().view(), **more}
        # The program can write here too. Losing one snapshot must not end its run.
        with contextlib.suppress(OSError):
            write(work / "progress.json", record)
            (work / "log.txt").write_text(tail.text(), encoding="utf-8")
        return record

    late = False
    while True:
        left = started + seconds - time.monotonic()
        try:
            process.wait(timeout=max(0, min(OBSERVE, left)))
            break
        except subprocess.TimeoutExpired:
            save()
            if left <= 0:
                late = True
                kill(process, signal.SIGTERM)
                with contextlib.suppress(subprocess.TimeoutExpired):
                    process.wait(timeout=GRACE)
                break
    # Processes that outlive the entry would hold the output open and keep writing results.
    kill(process, signal.SIGKILL)
    process.wait()
    listener.join(timeout=GRACE)
    return save(code=process.returncode, late=late)


def kill(process, how):
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.killpg(process.pid, how)


# ---- trusted: acceptance ------------------------------------------------------------------------------------------

def accept(order, ended):
    """Move the declared results out of the program's reach, read them back and describe them. Repeating it is safe."""
    import modal

    volume = modal.Volume.from_name(order["volume"])
    volume.reload()
    out = Path(RESULTS) / order["run"]
    saved = out / "result.json"
    if not saved.exists():
        write(saved, describe(order, ended, out, volume))
        volume.commit()
    return json.loads(saved.read_text())


def last_snapshot(work):
    """The program can write this file. Its content describes only the program itself."""
    try:
        value = json.loads((work / "progress.json").read_text())
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def failure_of(ended):
    if "failure" in ended:
        return ended["failure"]
    code = ended.get("code")
    if ended.get("late"):
        return {"reason": "timeout"}
    if code == 0:
        return None
    if code == -signal.SIGKILL:
        # The supervisor survived, so the kernel ended only the program. A terminated container leaves no exit code.
        return {"reason": "memory", "exitCode": 128 + signal.SIGKILL}
    # A shell reports a signal as 128 plus its number.
    return {"reason": "program", "exitCode": code if code > 0 else 128 - code} if type(code) is int else {"reason": "lost"}


def describe(order, ended, out, volume):
    work, declared = out / "work", order["spec"]["outputs"]
    if ended.get("expired"):
        ended = last_snapshot(work)
    seconds = number(ended.get("seconds")) or number(last_snapshot(work).get("seconds")) or 0
    failure, notes = failure_of(ended), []
    rows, missing = [], []
    kept = take(order, declared, out, notes)
    volume.commit()
    volume.reload()
    for name in declared:
        found = [{"path": path, "bytes": size, "digest": digest_of(out / "outputs" / path)} for path, size in kept.get(name, [])]
        rows += found
        if not found:
            missing.append(name)
    metrics = []
    if any(row["path"] == "metrics.json" for row in rows) or kept.get("metrics.json"):
        try:
            path = out / "outputs/metrics.json"
            metrics, ignored = measurements(path.read_bytes()[: order["receiptLimit"]])
            if "metrics.json" not in declared:
                rows.append({"path": "metrics.json", "bytes": path.stat().st_size, "digest": digest_of(path)})
            if ignored:
                notes.append(f"metrics.json may hold only finite numbers. Ignored: {', '.join(map(repr, ignored[:10]))}.")
        except (ValueError, RecursionError) as error:
            notes.append(f"metrics.json is not usable: {error}")
            rows = [row for row in rows if row["path"] != "metrics.json"]
            missing += ["metrics.json"] if "metrics.json" in declared else []

    def written(name):
        return next((path for path in (out / "outputs" / name, work / "outputs" / name) if path.is_file() and not path.is_symlink()), None)

    curve = written("metrics.jsonl")
    series = Curves(curve).read(final=True).view() if curve else []
    samples = save_samples(written("samples.jsonl"), out / "samples.jsonl", order["receiptLimit"], notes, {row["path"] for row in rows})
    log = finish_log(work, out, failure, notes, order)
    result = {"nonce": order["nonce"], "seconds": seconds, "log": log}
    if rows or series or samples or not failure:
        result["result"] = {
            "files": rows, "missing": missing, "metrics": metrics, "reloaded": True,
            **({"series": series} if series else {}), **({"samples": samples} if samples else {}),
        }
    if failure or missing:
        result["failure"] = failure or {"reason": "output"}
    clean(work, declared, keep_checkpoints="failure" in result)
    return result


def take(order, declared, out, notes):
    """Move each declared result by renaming it, and list its regular, non-empty files."""
    source, target = out / "work/outputs", out / "outputs"
    remaining, room, kept = order["artifactLimit"], MAX_FILES, {}
    for name in [*declared, *(["metrics.json"] if "metrics.json" not in declared else [])]:
        folder = name.endswith("/")
        try:
            origin, place = local_file(source, name.rstrip("/")), local_file(target, name.rstrip("/"))
        except ValueError as error:
            notes.append(f"Not accepted: {error}.")
            continue
        at = place if place.exists() else origin
        if not at.exists():
            continue
        if at.is_dir() != folder:
            notes.append(f'Not accepted: {name} is a folder. Declare it as "{name}/".' if at.is_dir() else f"Not accepted: {name} is a file.")
            continue
        files = list(listing(at, name if folder else "", notes)) if folder else [(name, at.stat().st_size)] if at.stat().st_size else []
        size = sum(row[1] for row in files)
        if size > remaining or len(files) > room:
            notes.append(f"Not accepted: {name} has {len(files)} files with {size} bytes in total, more than this workspace keeps for one run.")
            continue
        if not files:
            notes.append(f"Not accepted: {name} is empty.")
            continue
        remaining, room = remaining - size, room - len(files)
        if at is origin:
            place.parent.mkdir(parents=True, exist_ok=True)
            origin.rename(place)
        kept[name] = files
    staged = [name.removeprefix("outputs/") for name in order["staged"] if name.startswith("outputs/")]
    covered = {"metrics.json", "metrics.jsonl", "samples.jsonl", *(name.split("/")[0] for name in [*declared, *staged])}
    others = sorted(path.name for path in source.iterdir() if path.name not in covered) if source.is_dir() else []
    if others:
        notes.append(f"Not saved, because outputs does not declare them: {', '.join(others[:10])}.")
    return kept


def listing(root, prefix, notes):
    """Yield path and size of the files in a folder. Links could point outside the run."""
    skipped = []
    for folder, names, files in os.walk(root):
        names.sort()
        for file in sorted(files):
            path = Path(folder) / file
            name = prefix + path.relative_to(root).as_posix()
            try:
                size = local_file(root, path.relative_to(root).as_posix()).stat().st_size
            except (ValueError, OSError):
                skipped.append(name)
                continue
            if size and len(name) <= 240:
                yield name, size
    if skipped:
        notes.append(f"Hidden files, links and unusual names are not listed: {', '.join(skipped[:10])}.")


def save_samples(source, target, limit, notes, saved=()):
    """Keep a bounded, uniform copy of the comparison rows. Returns how many."""
    if source is None:
        return 0
    count = dropped = size = 0
    lost = []
    with source.open("rb") as stream, target.open("w", encoding="utf-8") as out:
        while line := stream.readline(MAX_LINE):
            row = normalized(line, saved, lost)
            text = json.dumps(row, ensure_ascii=False) + "\n" if row else ""
            if not text or count == MAX_SAMPLES or size + len(text.encode()) > limit:
                dropped += bool(line.strip())
                continue
            out.write(text)
            count, size = count + 1, size + len(text.encode())
    if dropped:
        notes.append(f"samples.jsonl: kept {count} rows. {dropped} rows were over the limit or had no input and outputs.")
    if lost:
        notes.append(f"samples.jsonl names files that cannot be shown: {', '.join(dict.fromkeys(lost[:10]))}. Declare them or their folder in outputs, "
                     f"with one of these endings: {', '.join(sorted(MEDIA))}.")
    return count


#: Messages of the Hugging Face libraries after a refused or failed download.
HUB = re.compile(r"huggingface\.co|LocalEntryNotFoundError|OfflineModeIsEnabled|HF_HUB_OFFLINE")


def download_note(text, order):
    """Name the setting behind a failed model download. The program itself sees only a broken connection."""
    if not HUB.search(text):
        return None
    if not order["spec"].get("network"):
        return "This trial ran without internet access, so it cannot download models. Start it again with network set to true."
    if not order.get("modelHub"):
        return "No model download address is configured for this site, and huggingface.co did not answer. The user can set modelHub on the page of the Eidolon plugin."
    return None


def finish_log(work, out, failure, notes, order):
    limit = order["logLimit"]
    try:
        with (work / "log.txt").open("rb") as stream:
            stream.seek(0, os.SEEK_END)
            stream.seek(max(0, stream.tell() - limit))
            text = stream.read().decode("utf-8", "replace")
    except OSError:
        text = ""
    if failure and failure["reason"] == "memory":
        notes.insert(0, "The program was killed because it ran out of memory." if "exitCode" in failure
                     else "The container was terminated, usually because it ran out of memory.")
    if failure and failure["reason"] == "timeout":
        notes.insert(0, "The program was stopped at its time limit.")
    if failure and failure["reason"] == "program" and (note := download_note(text, order)):
        notes.insert(0, note)
    text = "\n".join([*([text] if text else []), *(f"[Eidolon] {note}" for note in notes)])
    (out / "log.txt").write_text(text, encoding="utf-8")
    return text


def clean(work, declared, keep_checkpoints):
    """Drop what the run no longer needs. Results that were too large stay in `work` for a person to collect."""
    outputs = work / "outputs"
    if outputs.is_dir() and not any((outputs / name.rstrip("/")).exists() for name in declared):
        shutil.rmtree(outputs, ignore_errors=True)
    for name in ("files", "inputs", *(() if keep_checkpoints else ("checkpoints",))):
        shutil.rmtree(work / name, ignore_errors=True)
