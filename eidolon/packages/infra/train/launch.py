"""Submit one approved order, reconnect to its original call, or verify its release.

    eidolon python launch.py start <order.json>
    eidolon python launch.py follow <order.json>
    eidolon python launch.py stop <order.json>

Only a successful exit with "finished" or "stopped" confirms cleanup. Uncertain submissions stay open.
"""

import hashlib
import json
import secrets
import sys
import time
from pathlib import Path

import modal
from modal import exception
from modal._utils.async_utils import synchronizer
from modal.client import _Client
from modal_proto import api_pb2

sys.path.insert(0, str(Path(__file__).resolve().parent))
import job  # noqa: E402

POLL_SECONDS = 5
#: Time around the approved training seconds for writing the result.
AROUND = 300
_PENDING = object()
_TRANSIENT = (ConnectionError, exception.ConnectionError, exception.ServiceError, TimeoutError, exception.TimeoutError)


def say(stage, **more):
    print(json.dumps({"stage": stage, **more}, ensure_ascii=False), flush=True)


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
        self.report = self.order.get("kind") == "report"
        self.experiment = self.order.get("kind") == "experiment"
        self.submitting = self.path.with_suffix(".submitting")
        self.denied = self.path.with_suffix(".denied")
        self.stopping = self.path.with_suffix(".stopping")
        self.app_path = self.path.with_suffix(".app")
        self.call_path = self.path.with_suffix(".call")
        self.result_path = self.path.with_suffix(".result.json")
        if self.report or "identity" in self.order:
            from identity import identity

            if self.order["identity"] != identity():
                raise RuntimeError("Reconnect to the approved Eidolon Infra workspace")

    @property
    def call(self):
        return self.call_path.read_text() if self.call_path.exists() else None

    def deploy(self, app):
        """Clear the pending marker only after an explicit refusal and a successful check for absence."""
        try:
            app.deploy()
        except (exception.PermissionDeniedError, exception.AuthError, exception.InvalidError, exception.ResourceExhaustedError):
            if app.app_id:
                raise
            try:
                modal.App.lookup(self.order["app"])
            except exception.NotFoundError:
                self.submitting.replace(self.denied)
                return False
            raise
        self.app_path.write_text(app.app_id)
        return True

    def submit(self):
        order = self.order
        if "identity" not in order:
            raise RuntimeError("Request a new approval for this legacy order")
        image = modal.Image.debian_slim(python_version=order["python"])
        app = modal.App(order["app"], include_source=False)
        volume = modal.Volume.from_name(order["volume"], create_if_missing=True)
        settings = dict(
            cpu=order["cpu"], memory=order["memory"], startup_timeout=1800,
            retries=0, max_containers=1, single_use_containers=True,
        )
        if self.experiment:
            import experiment

            hosts = ["identity.py", "job.py", "launch.py", "experiment.py"]
            hashes = "".join(hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest() for name in hosts)
            if hashlib.sha256(hashes.encode("ascii")).hexdigest() != order["implementation"]:
                raise RuntimeError("The approved experiment launcher changed")
            packages = order["spec"].get("packages", [])
            worker = image.pip_install(*packages) if packages else image

            def runtime(base):
                return base.add_local_file(job.__file__, "/root/job.py").add_local_file(experiment.__file__, "/root/experiment.py")

            settings.update(block_network=True, env={"PYTHONPATH": "/root"})
            app.function(
                image=runtime(worker), restrict_modal_access=True, timeout=order["seconds"],
                gpu=("any" if order["gpus"] == 1 else f"any:{order['gpus']}") if order["gpus"] else None,
                **settings,
            )(experiment.execute)
            settings.update(cpu=order["controlCpu"], memory=order["controlMemory"])
            app.function(
                image=runtime(image), volumes={job.RESULTS: volume}, timeout=order["seconds"] + AROUND, **settings,
            )(experiment.run)
            keys = ("app", "run", "volume", "files", "spec", "outputLimit", "receiptLimit")
        elif self.report:
            import report

            hosts = ["identity.py", "job.py", "launch.py", "report.py"]
            hashes = "".join(hashlib.sha256(Path(__file__).with_name(name).read_bytes()).hexdigest() for name in hosts)
            if hashlib.sha256(hashes.encode("ascii")).hexdigest() != order["implementation"]:
                raise RuntimeError("The approved report implementation changed")
            image = image.add_local_file(job.__file__, "/root/job.py")
            settings.update(
                image=image.add_local_file(report.__file__, "/root/report.py"),
                block_network=True, timeout=order["seconds"], env={"PYTHONPATH": "/root"},
            )
            app.function(volumes={job.RESULTS: volume}, **settings)(report.run)
            app.function(
                volumes={job.RESULTS: volume.with_mount_options(read_only=True)}, restrict_modal_access=True, **settings,
            )(report.verify)
            keys = ("app", "run", "volume", "files", "input", "answer", "current")
        else:
            if order["requirements"]:
                image = image.pip_install(*order["requirements"])
            app.function(
                image=image.add_local_file(job.__file__, "/root/job.py"),
                gpu=("any" if order["gpus"] == 1 else f"any:{order['gpus']}") if order["gpus"] else None,
                timeout=order["seconds"] + AROUND,
                volumes={
                    job.RESULTS: volume,
                    job.CACHE: modal.Volume.from_name("eidolon-model-cache", create_if_missing=True),
                },
                env={"PYTHONPATH": "/root", "HF_HOME": f"{job.CACHE}/huggingface", **order["env"]},
                **settings,
            )(job.run)
            keys = job.ORDER_FIELDS

        sent = {key: order[key] for key in keys if key in order}
        sent["nonce"] = secrets.token_hex(16)
        with self.submitting.open("x") as marker:
            marker.write(sent["nonce"])
        if self.stopping.exists():
            return
        say("preparing")
        if not self.deploy(app):
            return
        if self.stopping.exists():
            self.stop()
            return
        controller = modal.Function.from_name(order["app"], "run")
        if self.experiment or self.report:
            say("deployed")
            # Resolve the deployed entry before submitting inputs. A lookup failure has no call ID.
            controller.hydrate()
            if self.stopping.exists():
                self.stop()
                return
        say("submitting")
        call = controller.spawn(sent)
        self.call_path.write_text(call.object_id)
        say("submitted")

    def follow(self):
        said = None

        def query(fetch, *args):
            """Retry only reads of this order. Leave an extended outage for an explicit follow."""
            nonlocal said
            deadline = time.monotonic() + AROUND
            while True:
                try:
                    return fetch(*args)
                except _TRANSIENT:
                    if said != {"stage": "unreachable"}:
                        say("unreachable")
                        said = {"stage": "unreachable"}
                    if time.monotonic() + POLL_SECONDS >= deadline:
                        raise
                    time.sleep(POLL_SECONDS)

        call_id = self.call
        if not call_id and self.denied.exists() and not self.submitting.exists() and not self.app_path.exists():
            self.finish({"error": "deployment-denied", "detail": "Check deployment access and resource limits."})
            return
        if not call_id:
            receipt = query(self.read, "receipt.json")
            if not receipt or not self.submitting.exists() or receipt["nonce"] != self.submitting.read_text():
                raise RuntimeError("Submission unknown. Check the original call again or stop this run.")
            call_id = receipt["call"]
            self.call_path.write_text(call_id)
            say("submitted")
        call = modal.FunctionCall.from_id(call_id)
        while True:
            result = query(self.poll, call)
            if result is _PENDING:
                state = query(self.read, "state.json")
                now = {"stage": state["stage"], "seconds": state["seconds"], "line": state["line"]} if state else {"stage": "queued"}
                if state and not self.report and "curve" in state:
                    now["curve"] = state["curve"]
                if now != said:
                    said = now
                    say(**now)
                continue
            if "error" not in result and self.submitting.exists():
                nonce = self.submitting.read_text()
                if result.pop("nonce", None) != nonce or query(self.read, "receipt.json") != {"call": call_id, "nonce": nonce}:
                    raise RuntimeError("The result does not match the original submission")
            if self.experiment:
                say("releasing")
            elif not self.report and "curve" in result:
                say("releasing", curve=result["curve"], seconds=result.get("seconds"))
            self.stop()
            if self.experiment and "error" not in result:
                import experiment

                say("reloading")
                try:
                    query(experiment.verify, self.order, result, modal.Volume.from_name(self.order["volume"]))
                except (KeyError, ValueError, TypeError, FileNotFoundError, exception.NotFoundError):
                    result = {"error": "output-verification-failed"}
            self.finish(result)
            return

    def poll(self, call):
        """A normal polling timeout means the original call has no output yet."""
        try:
            return call.get(timeout=POLL_SECONDS)
        except exception.FunctionTimeoutError:
            return {"error": "timeout", "detail": ""}
        except exception.OutputExpiredError:
            return self.read("result.json") or {"error": "lost", "detail": "the result expired"}
        except (TimeoutError, exception.TimeoutError):
            return _PENDING
        except (exception.RemoteError, exception.ExecutionError, exception.FunctionCallError, exception.InputCancellation):
            return {"error": "platform"}

    def finish(self, result):
        if self.report or self.experiment:
            result = {**result, "run": self.order["run"], "local": self.order["local"]}
        job._write(self.result_path, result)
        say("finished")

    def read(self, name):
        try:
            volume = modal.Volume.from_name(self.order["volume"])
            return json.loads(b"".join(volume.read_file(f"{self.order['run']}/{name}")))
        except (FileNotFoundError, exception.NotFoundError):
            return None

    def stop(self):
        """Stop only the app of this order and confirm its lifecycle and active container count."""
        if self.app_path.exists():
            app = modal.App.lookup(self.app_path.read_text())
        else:
            app = modal.App.lookup(self.order["app"])
        if app.info().description != self.order["app"]:
            raise RuntimeError("The deployment does not match the order")
        app.stop()
        deadline = time.monotonic() + 90
        while time.monotonic() < deadline:
            state = app.info(refresh=True).lifecycle.state.name
            if state == "STOPPED" and live_tasks(app.app_id) == 0:
                inputs = []
                if self.call:
                    graph = modal.FunctionCall.from_id(self.call).get_call_graph()
                    inputs = [node.status.name for node in graph if node.function_call_id == self.call]
                    if "PENDING" in inputs:
                        time.sleep(1)
                        continue
                job._write(self.path.with_suffix(".release.json"), {
                    "app": app.app_id, "call": self.call, "state": state, "tasks": 0, "inputs": inputs,
                })
                return
            time.sleep(1)
        raise RuntimeError("Eidolon Infra has not confirmed release")


def main():
    command, path = sys.argv[1:]
    order = Order(path)
    if command == "stop":
        order.stopping.touch()
        # A legacy launcher could submit before writing any local marker. It needs a site check even without a call.
        if "identity" not in order.order or order.call or order.submitting.exists() or order.app_path.exists():
            order.stop()
        say("stopped")
        return
    if command == "start" and not order.call and not order.submitting.exists() and not order.denied.exists():
        order.submit()
    order.follow()


if __name__ == "__main__":
    main()
