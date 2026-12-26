"""Submits one approved training order to Eidolon Infra, follows it, and stops it.

    eidolon python launch.py start <order.json>    submit, then follow
    eidolon python launch.py follow <order.json>   follow what an earlier process submitted; never submits
    eidolon python launch.py stop <order.json>

The DSH plugin starts it. Each output line is one JSON object with a `stage`. The result is written beside the order.
"""

import json
import sys
import time
from pathlib import Path

import modal
from modal import exception

sys.path.insert(0, str(Path(__file__).resolve().parent))
import job  # noqa: E402

POLL_SECONDS = 5
#: Time around the approved seconds for writing the result.
AROUND = 300


def say(stage, **more):
    print(json.dumps({"stage": stage, **more}, ensure_ascii=False), flush=True)


class Order:
    def __init__(self, path):
        self.path = Path(path)
        self.order = json.loads(self.path.read_text(encoding="utf-8"))
        self.call_path = self.path.with_suffix(".call")
        self.result_path = self.path.with_suffix(".result.json")

    @property
    def call(self):
        return self.call_path.read_text() if self.call_path.exists() else None

    def volume(self):
        return modal.Volume.from_name(self.order["volume"], create_if_missing=True)

    def submit(self):
        order = self.order
        image = modal.Image.debian_slim(python_version=order["python"])
        if order["requirements"]:
            image = image.pip_install(*order["requirements"])
        app = modal.App(order["app"], include_source=False)
        app.function(
            image=image.add_local_file(job.__file__, "/root/job.py"),
            gpu=("any" if order["gpus"] == 1 else f"any:{order['gpus']}") if order["gpus"] else None,
            cpu=order["cpu"],
            memory=order["memory"],
            timeout=order["seconds"] + AROUND,
            startup_timeout=1800,
            retries=0,
            max_containers=1,
            single_use_containers=True,
            volumes={
                job.RESULTS: self.volume(),
                # Downloaded base models, shared by every project of the workspace.
                job.CACHE: modal.Volume.from_name("eidolon-model-cache", create_if_missing=True),
            },
            env={"PYTHONPATH": "/root", "HF_HOME": f"{job.CACHE}/huggingface", **order["env"]},
        )(job.run)
        say("preparing")
        app.deploy()
        sent = {key: order[key] for key in ("run", "volume", "seconds", "code", "args", "train", "dev", "test")}
        call = modal.Function.from_name(order["app"], "run").spawn(sent)
        self.call_path.write_text(call.object_id)
        say("submitted")

    def follow(self):
        call = modal.FunctionCall.from_id(self.call)
        said = None
        while True:
            try:
                self.finish(call.get(timeout=POLL_SECONDS))
                return
            except exception.FunctionTimeoutError:
                self.finish({"error": "timeout", "detail": ""})
                return
            except (TimeoutError, exception.TimeoutError):
                state = self.read("state.json")
                now = {"stage": state["stage"], "seconds": state["seconds"], "line": state["line"]} if state else {"stage": "queued"}
            except exception.OutputExpiredError:
                self.finish(self.read("result.json") or {"error": "lost", "detail": "the result expired"})
                return
            except exception.ConnectionError:
                time.sleep(POLL_SECONDS)
                now = {"stage": "unreachable"}
            except (exception.RemoteError, exception.ExecutionError, exception.FunctionCallError, exception.InputCancellation) as error:
                self.finish(self.read("result.json") or {"error": "platform", "detail": f"{type(error).__name__}: {error}"})
                return
            if now != said:
                said = now
                say(**now)

    def read(self, name):
        try:
            return json.loads(b"".join(self.volume().read_file(f"{self.order['run']}/{name}")))
        except (FileNotFoundError, exception.NotFoundError):
            return None

    def finish(self, result):
        self.result_path.write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        self.stop()
        say("finished")

    def stop(self):
        """Also ends a call that has not started. An app that is gone or was never there is stopped already."""
        try:
            modal.App.lookup(self.order["app"]).stop()
        except exception.NotFoundError:
            pass


def main():
    command, path = sys.argv[1:]
    order = Order(path)
    if command == "stop":
        order.stop()
        say("stopped")
        return
    if command == "start" and order.call is None:
        order.submit()
    elif order.call is None:
        # The process that submitted it ended before it knew the call. Stopping the app makes sure that nothing runs.
        order.finish({"error": "interrupted", "detail": ""})
        return
    order.follow()


if __name__ == "__main__":
    main()
