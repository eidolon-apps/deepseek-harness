"""Submit one approved order, reconnect to its original call, or verify its release.

    eidolon python launch.py start <order.json>
    eidolon python launch.py follow <order.json>
    eidolon python launch.py stop <order.json>
    eidolon python launch.py fetch <request.json>    copies saved results of one run, without compute

Only a successful exit with "finished" or "stopped" confirms cleanup. Files beside the order record how far it came:

    .submitting   written before the data is stored and the app deployed. Without `.app`, nothing was submitted.
    .app          written after the deployment and before the call is submitted.
    .call         the submitted call.
    .stopping     written before a stop looks for the app. A submission that sees it does not continue.
    .denied       why the deployment failed. No app exists.

An order is never submitted twice. An order whose submission stays unknown is closed by stopping its app.
"""

import base64
import contextlib
import hashlib
import io
import json
import re
import secrets
import shlex
import sys
import time
import zlib
from pathlib import Path

try:
    import fcntl
except ImportError:  # Windows: DSH ends the launcher together with its Host.
    fcntl = None

import modal
from modal import exception
from modal._utils.async_utils import synchronizer
from modal.client import _Client
from modal_proto import api_pb2

sys.path.insert(0, str(Path(__file__).resolve().parent))
import worker  # noqa: E402
from identity import identity  # noqa: E402

POLL_SECONDS = 5
#: Time around the approved seconds for writing the result.
AROUND = 300
#: Longest function call of the site.
LONGEST = 86400
#: An app without waiting or running calls for this long did not receive the submission.
IDLE_SECONDS = 60
#: Bytes of one piece of stored data, and how many are sent together. A lost connection repeats at most one group.
PIECE_BYTES, GROUP = 1 << 18, 4
#: Largest state file of a running program that is read.
SNAPSHOT_BYTES = 1 << 20
_PENDING = object()
REASONS = {"timeout", "memory", "setup", "lost", "platform", "denied", "interrupted"}
#: Everything that runs for an order. The approval covers exactly these files.
HOSTED = ("identity.py", "launch.py", "worker.py")
#: Where the image build keeps the packages it had to build from source.
WHEELS = "/tmp/eidolon-wheels"
#: And where it keeps those it built from a repository.
REPOSITORIES = "/tmp/eidolon-repositories"
QUOTED = '"$package"'
#: What the build prints about a package without a ready-made version, and how pip names one that another package needs.
#: The log also repeats the whole command, in which these words are followed by a quote and never end a line.
_UNBUILT = re.compile(r"eidolon-build (late|failed) ([\w.+!-]+(?:==[\w.+!-]+)?)\s*$", re.MULTILINE)
#: Why git could not get a repository, in the words of git, and what to do about it.
_UNCLONED = (
    (re.compile(r"not our ref|reference is not a tree|unadvertised object"),
     "The repository of {name} has no such commit. Use the full hash of a commit that is published there."),
    (re.compile(r"could not read Username|[Rr]epository .*not found|Authentication failed|returned error: 40[134]"),
     "The repository of {name} does not exist or needs a sign-in. Correct its address in packages. Only public repositories can be installed."),
    (re.compile(r"unable to access|early EOF|RPC failed|Could not resolve host|Connection (?:timed out|reset)"),
     "The site lost its connection to the repository of {name}. The trial itself needs no change. Repeat it with retry."),
)
_UNAVAILABLE = re.compile(r"No matching distribution found for ([\w.+!=*<>~,-]+)")
#: How apt names a system package that the distribution does not have.
_UNKNOWN = re.compile(r"E: (?:Unable to locate package |Package ')([a-z0-9][a-z0-9+.-]+)")
#: The site is unreachable, busy or restarting. A request that changes nothing can be repeated.
_TRANSIENT = (
    ConnectionError, exception.ConnectionError, exception.ServiceError, TimeoutError, exception.TimeoutError,
    exception.ResourceExhaustedError, exception.InternalError,
)
#: The signed-in account cannot answer. The order stays open until somebody signs in again.
_ACCOUNT = (exception.AuthError, exception.PermissionDeniedError)
_REFUSED = (*_ACCOUNT, exception.InvalidError, exception.ResourceExhaustedError)


#: Longest pause between two attempts to reach the site.
LONGEST_PAUSE = 30


class Replaced(ConnectionError):
    """The site refuses the rest of a file that was written again after the read began. The next read gets the new content."""


def mirror(url):
    """Settings that download models from the configured address. The Xet client would bypass it for large files and hang on a site that cannot reach Hugging Face."""
    return {"HF_ENDPOINT": url, "HF_HUB_DISABLE_XET": "1"} if url else {}


def say(stage, **more):
    print(json.dumps({"stage": stage, **more}, ensure_ascii=False), flush=True)


def gpu(count):
    if not count:
        return None
    return "any" if count == 1 else f"any:{count}"


def python_of(order):
    """Python version of the program. Trusted steps always use the one of the order."""
    return order["spec"].get("python") or order["python"]


def install(packages, index, seconds):
    """Shell command that adds packages to an environment. Compiling can take longer than the trial and then fail.

    Ready-made packages come first. Only a package without one is built from source, within its own time limit.
    A repository is always built, and before the rest, so that one resolution covers its requirements too.
    """
    source = f" --extra-index-url {shlex.quote(index)}" if index else ""
    repositories = sorted(name for name in packages if " @ " in name)
    names, ready = shlex.join(sorted(set(packages) - set(repositories))), f"{source} --only-binary=:all:"
    pip = "python -m pip"

    def build(package, name, folder):
        return (
            f"timeout --kill-after=5 {seconds} {pip} wheel {package} --no-deps --wheel-dir {folder}{source} || "
            f'{{ case $? in 124|137) echo "eidolon-build late {name}";; *) echo "eidolon-build failed {name}";; esac; exit 1; }}'
        )

    def add(wanted):
        return (
            f"{pip} install {wanted}{ready} || {{ for package in {names}; do "
            f'{pip} download "$package" --no-deps --dest {WHEELS}{ready} || {build(QUOTED, "$package", WHEELS)}; done; '
            f"{pip} install {wanted}{ready} --find-links {WHEELS} && rm -rf {WHEELS}; }}"
        )

    if not repositories:
        return add(names)
    built = [f"{{ {build(shlex.quote(name), name.partition(' @ ')[0], REPOSITORIES)}; }}" for name in repositories]
    return " && ".join([*built, f"{{ {add(f'{names} {REPOSITORIES}/*.whl'.strip())}; }}", f"rm -rf {REPOSITORIES}"])


def missing(log, order):
    """What to change when a package could not be installed, or None when the log names none."""
    python, seconds = python_of(order), order.get("buildSeconds")
    if unknown := _UNKNOWN.search(log):
        return f"Debian has no package {unknown[1]}. Correct its name in system."
    if unbuilt := _UNBUILT.search(log):
        reason = f"took longer than {seconds} s" if unbuilt[1] == "late" else "failed"
        if "==" not in unbuilt[2]:
            for words, advice in _UNCLONED:
                if words.search(log):
                    return advice.format(name=unbuilt[2])
            return (f"Building {unbuilt[2]} from its repository {reason}. The output above shows why. If the repository is no installable package, "
                    "send its files with the trial instead and add the packages it imports.")
        return f"{unbuilt[2]} has no ready-made package for Python {python}, and building it from source {reason}. Choose a version that has one."
    if found := _UNAVAILABLE.findall(log):
        return (f"{found[-1]} has no ready-made package for Python {python}. If another package needs it, "
                "add an exact version of it to packages. Otherwise choose a version that has one.")
    return None


def refusal(error, order):
    """Why a deployment failed, with the end of the build output for the person who chose the packages."""
    if isinstance(error, exception.ImageBuildError):
        try:
            detail = "".join(entry.message for entry in modal.Image.from_id(error.image_id).logs.fetch(layers=1))
        except Exception:
            # The build log only explains a failure that is already established.
            detail = str(error)
        note = missing(detail, order)
        return {"error": "setup", "detail": detail[-order["logLimit"]:] + (f"\n[Eidolon] {note}" if note else "")}
    if isinstance(error, _REFUSED):
        return {"error": "denied", "detail": "Check deployment access and resource limits."}
    return {"error": "platform", "detail": "The deployment failed."}


@synchronizer.create_blocking
async def live_tasks(app_id):
    """Use the pinned client's container-list RPC, scoped to the app DSH submitted."""
    client = await _Client.from_env()
    reply = await client._stub.TaskList(api_pb2.TaskListRequest(app_id=app_id))
    return len(reply.tasks)


class Order:
    def __init__(self, path):
        self.path = Path(path)
        self.order = json.loads(self.path.read_text(encoding="utf-8"))
        self.submitting = self.path.with_suffix(".submitting")
        self.denied = self.path.with_suffix(".denied")
        self.stopping = self.path.with_suffix(".stopping")
        self.app_path = self.path.with_suffix(".app")
        self.call_path = self.path.with_suffix(".call")
        self.result_path = self.path.with_suffix(".result.json")
        self.shown = None
        if self.order["identity"] != identity():
            raise RuntimeError("Reconnect to the approved Eidolon Infra workspace")

    @property
    def call(self):
        return self.call_path.read_text() if self.call_path.exists() else None

    def deploy(self, app):
        """Record the app before anything is submitted, or why there is none."""
        try:
            app.deploy()
        except Exception as error:
            # A failed build and a refusal leave no app. After a lost answer there can be one, which must not stay.
            self.query(self.reject, refusal(error, self.order))
            return False
        self.app_path.write_text(app.app_id)
        return True

    def reject(self, failure):
        """Close an order that submitted nothing. An unreachable site leaves it open for the next follow or stop."""
        self.stopping.touch()
        if self.published():
            self.stop()
        worker.write(self.denied, failure)
        self.submitting.unlink(missing_ok=True)

    def published(self):
        """The app of this order, or None when the site has none. A stopped app is found only by its recorded id."""
        try:
            return modal.App.lookup(self.app_path.read_text() if self.app_path.exists() else self.order["app"])
        except exception.NotFoundError:
            return None

    @contextlib.contextmanager
    def submission(self):
        """One process at a time submits this order or decides what became of its submission. An ended process holds nothing."""
        with self.path.with_suffix(".lock").open("w") as lock:
            while fcntl:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    self.show("checking")
                    time.sleep(POLL_SECONDS)
            yield

    def functions(self):
        """The app of this order: the untrusted program in its own environment, and the trusted steps around it."""
        order = self.order
        hashes = "".join(hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest() for name in HOSTED)
        if hashlib.sha256(hashes.encode("ascii")).hexdigest() != order["implementation"]:
            raise RuntimeError("The approved launcher changed")
        spec, network, index = order["spec"], order["spec"].get("network", False), order.get("packageIndex")
        app = modal.App(order["app"], include_source=False)
        volume = modal.Volume.from_name(order["volume"], create_if_missing=True)
        base = modal.Image.debian_slim(python_version=order["python"])
        # The site stores this step by its exact command. A change builds the environment again, which takes most of an hour.
        own = base if python_of(order) == order["python"] else modal.Image.debian_slim(python_version=python_of(order))
        environment = own.pip_install(*order["environment"], extra_index_url=index)
        # pip reads a repository with git, which the base image does not have.
        if system := sorted({*spec.get("system", []), *(["git"] if any(" @ " in name for name in order["added"]) else [])}):
            environment = environment.apt_install(*system)
        if order["added"]:
            environment = environment.run_commands(install(order["added"], index, order["buildSeconds"]))

        def runtime(image):
            return image.add_local_file(worker.__file__, "/root/worker.py")

        settings = dict(startup_timeout=1800, retries=0, max_containers=1)
        # The program sees only the working folder of its run. The rest of the volume holds receipts and other runs.
        volumes = {worker.WORK: volume.with_mount_options(sub_path=f"{order['run']}/work")}
        env = {"PYTHONPATH": "/root", "HF_HUB_OFFLINE": "1", "TRANSFORMERS_OFFLINE": "1"}
        if network:
            volumes[worker.CACHE] = modal.Volume.from_name("eidolon-experiment-models", create_if_missing=True)
            env = {"PYTHONPATH": "/root", "HF_HOME": f"{worker.CACHE}/huggingface", **mirror(order.get("modelHub"))}
        app.function(
            image=runtime(environment), restrict_modal_access=True, block_network=not network, volumes=volumes, env=env,
            timeout=min(order["seconds"] + AROUND, LONGEST), gpu=gpu(order["gpus"]),
            cpu=order["cpu"], memory=order["memory"], single_use_containers=True, **settings,
        )(worker.execute)
        # Trusted steps are short and may share one container.
        app.function(
            image=runtime(base), volumes={worker.RESULTS: volume}, block_network=True, env={"PYTHONPATH": "/root"},
            timeout=worker.CONTROL_SECONDS, cpu=order["controlCpu"], memory=order["controlMemory"], single_use_containers=False, **settings,
        )(worker.run)
        return app

    def submit(self):
        order = self.order
        app = self.functions()
        sent = {key: order[key] for key in ("app", "run", "volume", "files", "spec", "uses", "checkpointsOf", "logLimit")}
        sent["nonce"] = secrets.token_hex(16)
        with self.submitting.open("x") as marker:
            marker.write(sent["nonce"])
        if self.stopping.exists():
            return
        try:
            sent["files"] = self.store()
        except Exception:
            # Nothing was submitted. What arrived stays, so the next start sends only the rest.
            self.query(self.reject, {"error": "interrupted", "detail": "The data could not be sent completely. Nothing ran."})
            return
        if self.stopping.exists():
            return
        # The site builds the environment during the deployment. A second run with the same packages reuses it.
        say("installing")
        if not self.deploy(app):
            return
        if self.stopping.exists():
            self.stop()
            return
        say("deployed")
        controller = modal.Function.from_name(order["app"], "run")
        # Resolve the deployed entry before submitting inputs. A lookup failure has no call ID.
        controller.hydrate()
        if self.stopping.exists():
            self.stop()
            return
        say("submitting")
        call = controller.spawn(sent)
        self.call_path.write_text(call.object_id)
        say("submitted")

    def store(self):
        """Put larger files on the volume of the conversation, in pieces named by their content, and return the files of the call.

        A piece that is already there is not sent again. Later trials on the same data, and another start after an interruption, send only what is new.
        """
        files, pieces = [], {}
        for row in self.order["files"]:
            data = base64.b64decode(row["content"], validate=True)
            if len(data) <= self.order["inlineBytes"]:
                files.append(row)
                continue
            parts = [data[start:start + PIECE_BYTES] for start in range(0, len(data), PIECE_BYTES)]
            names = [hashlib.sha256(part).hexdigest() for part in parts]
            pieces.update(zip(names, parts))
            files.append({"file": row["file"], "digest": row["digest"], "pieces": names})
        if not pieces:
            return files
        volume = modal.Volume.from_name(self.order["volume"], create_if_missing=True)
        there = self.query(self.stored, volume)
        missing = [name for name in pieces if name not in there]
        total, done = sum(len(pieces[name]) for name in missing), 0
        for start in range(0, len(missing), GROUP):
            if self.stopping.exists():
                break
            self.show("uploading", percent=100 * done // total)
            group = missing[start:start + GROUP]
            self.query(self.put, volume, {name: zlib.compress(pieces[name]) for name in group})
            done += sum(len(pieces[name]) for name in group)
        return files

    def stored(self, volume):
        """Names of the pieces on the volume. A piece is listed only after it arrived completely."""
        try:
            return {Path(entry.path).name for entry in volume.listdir(worker.DATA)}
        except (FileNotFoundError, exception.NotFoundError):
            return set()

    def put(self, volume, group):
        with volume.batch_upload(force=True) as batch:
            for name, data in group.items():
                batch.put_file(io.BytesIO(data), f"{worker.DATA}/{name}")

    def query(self, fetch, *args):
        """Repeat a request that changes nothing, or stores the same data, until the site answers. A long run survives a long outage."""
        deadline = time.monotonic() + max(AROUND, self.order.get("seconds", 0))
        pause = POLL_SECONDS
        while True:
            try:
                return fetch(*args)
            except _TRANSIENT:
                self.show("unreachable")
                if time.monotonic() + pause >= deadline:
                    raise
                time.sleep(pause)
                pause = min(pause * 2, LONGEST_PAUSE)

    def show(self, stage, **more):
        """Report a change only once."""
        if (stage, more) != self.shown:
            self.shown = (stage, more)
            say(stage, **more)

    def follow(self):
        call_id = self.call or self.resolve()
        if not call_id:
            return
        result = self.wait(call_id, "worker.json")
        if "error" not in result:
            nonce = self.submitting.read_text()
            if result.pop("nonce", None) != nonce or self.query(self.read, "receipt.json") != {"call": call_id, "nonce": nonce}:
                raise RuntimeError("The result does not match the original submission")
            result = self.program(result)
        self.query(self.stop)
        if result.get("result", {}).get("samples"):
            say("reloading")
            self.query(self.download, "samples.jsonl", self.path.with_suffix(".samples.jsonl"), self.order["receiptLimit"])
            self.show_media(result["result"]["files"])
        self.finish(result)

    def resolve(self):
        """Settle an order without a recorded call: recover the call, or close the order because there is none."""
        with self.submission():
            if self.call:
                return self.call
            if not self.app_path.exists() and not self.denied.exists():
                self.query(self.reject, {"error": "interrupted", "detail": "The launcher ended before anything was submitted."})
            if self.denied.exists():
                self.finish(json.loads(self.denied.read_text()))
                return None
            if call_id := self.recover():
                return call_id
            self.query(self.stop)
            self.finish({"error": "platform", "detail": "The site never received the submission."})
            return None

    def recover(self):
        """Find the call whose identifier was lost with the answer. Returns None when the app has no call at all."""
        nonce, idle = self.submitting.read_text(), None
        while True:
            receipt = self.query(self.read, "receipt.json")
            if receipt:
                if receipt["nonce"] != nonce:
                    raise RuntimeError("Submission unknown. Check the original call again or stop this run.")
                self.call_path.write_text(receipt["call"])
                say("submitted")
                return receipt["call"]
            if self.stopping.exists():
                return None
            if self.query(self.busy):
                idle = None
            elif idle is None:
                idle = time.monotonic()
            elif time.monotonic() - idle >= IDLE_SECONDS:
                return None
            self.show("checking")
            time.sleep(POLL_SECONDS)

    def busy(self):
        """Whether a call of this app waits or runs. A stopped or missing app has none."""
        try:
            stats = modal.Function.from_name(self.order["app"], "run").get_current_stats()
        except exception.NotFoundError:
            return False
        return bool(stats.backlog or stats.num_total_runners)

    def wait(self, call_id, saved, state=None):
        """Report the state file of a call until the call ends. The site forgets answers, so `saved` names the copy in the volume."""
        call = modal.FunctionCall.from_id(call_id)
        now = None
        while (result := self.query(self.poll, call, saved)) is _PENDING:
            now = (state and self.query(self.snapshot, state)) or now
            if now:
                self.show(now["stage"], **{name: now[name] for name in ("seconds", "line", "series") if name in now})
            else:
                # A file time outlives a reconnection.
                self.show("queued", minutes=int(max(0, time.time() - self.call_path.stat().st_mtime) // 60))
        return result

    def program(self, admitted):
        """Follow the admitted program, then have the trusted function accept what it left behind, however it ended."""
        if "failure" in admitted:
            return admitted
        ended = self.wait(admitted["worker"], "result.json", "work/progress.json")
        if ended.get("error") == "lost":
            ended = {"expired": True}
        elif "error" in ended:
            ended = {"failure": {"reason": ended["error"]}}
        self.show("saving")
        order = {key: self.order[key] for key in ("app", "run", "volume", "spec", "artifactLimit", "receiptLimit", "logLimit")}
        order["modelHub"] = self.order.get("modelHub")
        order["staged"] = [row["file"] for row in self.order["files"]]
        order["nonce"] = self.submitting.read_text()
        result = self.query(self.read, "result.json")
        if result and result.get("nonce") == order["nonce"]:
            # Another launcher had it accepted and ended before it could report. The app may be gone by now.
            self.show("releasing")
            return result
        accept = modal.Function.from_name(self.order["app"], "run")
        try:
            result = self.query(accept.remote, order, ended)
        except (*_TRANSIENT, *_ACCOUNT):
            raise
        except Exception:
            # The results stay in the volume. The run itself is over and must not stay open.
            result = {"failure": ended.get("failure") or {"reason": "platform"}}
        self.show("releasing")
        return result

    def poll(self, call, saved):
        """The outcome of a call as data. A normal polling timeout means that it has none yet."""
        try:
            return call.get(timeout=POLL_SECONDS)
        except exception.FunctionTimeoutError:
            return {"error": "timeout"}
        except (exception.OutputExpiredError, exception.NotFoundError):
            return self.read(saved) or {"error": "lost"}
        except (TimeoutError, exception.TimeoutError):
            return _PENDING
        except (*_TRANSIENT, *_ACCOUNT):
            raise
        except exception.InternalFailure:
            # The site reports a killed container this way. Its usual cause is the memory limit.
            return {"error": "memory"}
        except (Exception, exception.InputCancellation):
            return {"error": "platform"}

    def finish(self, result):
        """Keep the program's output apart from the result, so that no reader mistakes it for a verified fact."""
        result = {key: value for key, value in result.items() if key != "nonce"}
        if log := result.pop("log", None) or result.pop("detail", None):
            self.path.with_suffix(".log").write_text(log, encoding="utf-8")
        if result.get("error") in REASONS:
            result["failure"] = {"reason": result.pop("error")}
        worker.write(self.result_path, {**result, "run": self.order["run"], "local": self.order["local"]})
        say("finished")

    def download(self, name, target, limit):
        part = target.with_name(target.name + ".part")
        with part.open("wb") as stream:
            for block in self.blocks(name, limit):
                stream.write(block)
        part.replace(target)

    def show_media(self, files):
        """Copy the pictures, sound and video of the samples, so that the page opens them without the site. What exceeds the limit stays there."""
        folder, room = self.path.with_suffix(".media"), self.order["mediaLimit"]
        # The digest becomes a local file name, so anything but a digest is left out.
        saved, wanted = {row["path"]: row for row in files if re.fullmatch("[0-9a-f]{64}", row["digest"])}, {}
        # The Host rejects unreadable samples when the page asks for them.
        with contextlib.suppress(ValueError, KeyError, TypeError, AttributeError), self.path.with_suffix(".samples.jsonl").open(encoding="utf-8") as rows:
            for row in map(json.loads, rows):
                for name in (row.get("inputFile"), row.get("referenceFile"), *(answer.get("file") for answer in row["outputs"])):
                    if name in saved:
                        wanted[saved[name]["digest"]] = saved[name]
        for digest, row in wanted.items():
            if row["bytes"] > room:
                continue
            folder.mkdir(mode=0o700, exist_ok=True)
            target = folder / digest
            # A file that is gone or differs is not shown. The result itself is already accepted.
            with contextlib.suppress(FileNotFoundError, exception.NotFoundError, Replaced):
                self.query(self.download, f"outputs/{row['path']}", target, row["bytes"] + 1)
                room -= row["bytes"]
                if hashlib.sha256(target.read_bytes()).hexdigest() != digest:
                    target.unlink()

    def fetch(self):
        """Copy saved results beside the request, named by their position. Any difference from the receipt ends it."""
        for index, row in enumerate(self.order["files"]):
            target = self.path.with_name(str(index))
            try:
                self.query(self.download, f"outputs/{row['path']}", target, row["bytes"] + 1)
            except (FileNotFoundError, exception.NotFoundError):
                return "missing"
            with target.open("rb") as stream:
                if target.stat().st_size != row["bytes"] or hashlib.file_digest(stream, "sha256").hexdigest() != row["digest"]:
                    return "missing"
        return "finished"

    def read(self, name):
        try:
            return json.loads(b"".join(self.blocks(name)))
        except (FileNotFoundError, exception.NotFoundError):
            return None

    def snapshot(self, name):
        """A program can write its own state file, also during this read. Whatever is not a usable state counts as none."""
        try:
            value = json.loads(b"".join(self.blocks(name, SNAPSHOT_BYTES)))
        except (FileNotFoundError, exception.NotFoundError, Replaced, ValueError, RecursionError):
            return None
        return value if isinstance(value, dict) and isinstance(value.get("stage"), str) else None

    def blocks(self, name, limit=None):
        """Read a file of this run, at most up to the limit."""
        try:
            for block in modal.Volume.from_name(self.order["volume"]).read_file(f"{self.order['run']}/{name}"):
                if limit is not None:
                    block, limit = block[:limit], limit - len(block)
                yield block
                if limit is not None and limit <= 0:
                    return
        except exception.ExecutionError as error:
            raise Replaced(name) from error

    def stop(self):
        """Stop only the app of this order and confirm its lifecycle and active container count."""
        app = self.published()
        receipt = self.path.with_suffix(".release.json")
        if app is None:
            if not self.app_path.exists():
                raise exception.NotFoundError("Eidolon Infra has no app of this run")
            # The site forgets an app only after it stopped.
            worker.write(receipt, {"app": self.app_path.read_text(), "call": self.call, "state": "STOPPED", "tasks": 0, "forgotten": True})
            return
        if app.info().description != self.order["app"]:
            raise RuntimeError("The deployment does not match the order")
        app.stop()
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            state = app.info(refresh=True).lifecycle.state.name
            if state == "STOPPED" and live_tasks(app.app_id) == 0:
                worker.write(receipt, {"app": app.app_id, "call": self.call, "state": state, "tasks": 0})
                return
            time.sleep(1)
        raise RuntimeError("Eidolon Infra has not confirmed release")

    def cancel(self):
        """Close the order for a person who asked to stop it. Its checkpoints and last output stay available."""
        self.stopping.touch()
        if self.call or self.app_path.exists():
            self.stop()
            with contextlib.suppress(FileNotFoundError, exception.NotFoundError, *_TRANSIENT):
                self.download("work/log.txt", self.path.with_suffix(".log"), self.order["logLimit"])
        elif self.submitting.exists():
            self.reject({"error": "platform", "detail": "Stopped before anything was submitted."})


def main():
    command, path = sys.argv[1:]
    order = Order(path)
    if command == "fetch":
        say(order.fetch())
        return
    if command == "stop":
        order.cancel()
        say("stopped")
        return
    if command == "start":
        with order.submission():
            if not order.call and not order.submitting.exists() and not order.denied.exists():
                order.submit()
    order.follow()


if __name__ == "__main__":
    main()
