"""Call a student as a workspace-only Modal function. No web server or public route is created."""

import hashlib
import json
import re
import signal
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

MODEL = Path("/root/approved-student.json")


def check_inputs(inputs):
    """Reject empty, malformed or unbounded batches at the function entry point."""
    if not isinstance(inputs, list) or not 1 <= len(inputs) <= 10 or any(
        not isinstance(line, str) or not line.strip() or len(line) > 512 for line in inputs
    ):
        raise ValueError("Use one to ten short inputs.")


def classify(inputs):
    """Workspace callers can supply text only. The release pins every model parameter."""
    check_inputs(inputs)
    model = json.loads(MODEL.read_bytes())
    if model.get("artifact") == "classifier.json":
        from classifier import predict as classify_text

        data = (Path("/models") / model["run"] / "model" / "classifier.json").read_bytes()
        if hashlib.sha256(data).hexdigest() != model["weights"]:
            raise RuntimeError("Unexpected classifier file.")
        classifier = json.loads(data)
        return {"weights": model["weights"], "outputs": [classify_text(classifier, line) for line in inputs]}
    from verify import load_student
    student = load_student(model["run"], model["settings"], model["weights"])
    return {"weights": model["weights"], "outputs": student.predict(inputs)}


def deployment(student, name, order, settings, volume, weights, folder):
    """Each call uses a private single-use container and read-only model files."""
    import modal

    app = modal.App(name, include_source=False)
    cpu = order.get("artifact") == "classifier.json"
    model = dict(run=order["run"], settings=settings, weights=weights)
    if cpu:
        model["artifact"] = "classifier.json"
    spec = folder / MODEL.name
    spec.write_text(json.dumps(model, allow_nan=False), encoding="utf-8")
    image = modal.Image.debian_slim(python_version=order["python"])
    mounts = {"/models": volume.with_mount_options(read_only=True)}
    if cpu:
        program = student.parent / "templates/text-route/classifier.py"
        image = image.add_local_file(str(program), "/root/classifier.py")
    else:
        mounts["/cache"] = modal.Volume.from_name("eidolon-model-cache").with_mount_options(read_only=True)
        image = image.pip_install(*order["requirements"])
        for filename in ("learner.py", "verify.py"):
            image = image.add_local_file(str(student / filename), "/root/" + filename)
    image = image.add_local_file(str(student / "deliver.py"), "/root/deliver.py")
    app.function(
        image=image.add_local_file(str(spec), MODEL.as_posix()),
        volumes=mounts,
        block_network=True, restrict_modal_access=True, allow_pickle=False, retries=0,
        max_containers=1, single_use_containers=True, gpu=None if cpu else "any",
        cpu=order["cpu"], memory=order["memory"], timeout=order["seconds"],
    )(classify)
    return app


def checked_app(app, name, app_id):
    """Never invoke or stop a replacement version under a recycled name."""
    info = app.info(refresh=True)
    if (info.description != name or app_id and info.app_id != app_id
            or info.lifecycle.version != 1 or info.servers or set(info.functions) != {"classify"}):
        raise RuntimeError("The original private deployment could not be identified.")
    return info


def predict(app, name, app_id, inputs, weights, order):
    """A deployment becomes usable only after its actual function returns matching predictions."""
    import modal

    info = checked_app(app, name, app_id)
    if info.lifecycle.state.name != "DEPLOYED":
        raise RuntimeError("No active deployment.")
    function = modal.Function.from_name(name, "classify", version=info.lifecycle.version)
    function.hydrate()
    if function.object_id != info.functions["classify"]:
        raise RuntimeError("Unexpected private function.")
    call = function.spawn(inputs)
    result = call.get(timeout=order["seconds"] + 300)
    outputs = result["outputs"]
    if (result["weights"] != weights or not isinstance(outputs, list) or len(outputs) != len(inputs)
            or any(output not in order["args"]["classes"] for output in outputs)
            or checked_app(app, name, app_id).lifecycle.state.name != "DEPLOYED"):
        raise RuntimeError("Private inference did not return results for this student.")
    return dict(outputs=outputs, call=hashlib.sha256(call.object_id.encode()).hexdigest())


def check_text(path, order, student, request, fresh):
    """Check every packaged source and reproduce all reserved predictions from the saved JSON artifact."""
    import modal

    recipe = student.parent / "templates/text-route"
    files = {name: (recipe / name).read_text() for name in ("train.py", "predict.py", "classifier.py")}
    if (order["identity"] != request["identity"] or order["volume"] != "eidolon-train-" + path.parent.name
            or not re.fullmatch(r"run-[1-9][0-9]*", path.stem) or order["run"] != path.stem
            or order["requirements"] or order["code"] != files or order["gpus"] or order["python"] != "3.13"):
        raise ValueError("Use the original built-in classifier.")
    if not fresh:
        return None
    volume = modal.Volume.from_name(order["volume"])
    raw = b"".join(volume.read_file(path.stem + "/model/classifier.json"))
    if hashlib.sha256(raw).hexdigest() != request["weights"]:
        raise ValueError("The trained artifact changed.")
    sys.path.insert(0, str(recipe))
    from classifier import predict as classify_text
    model = json.loads(raw)
    pairs = sorted([row["id"], classify_text(model, row["input"])] for row in order["test"])
    data = json.dumps(pairs, separators=(",", ":"), ensure_ascii=False).encode()
    if not pairs or hashlib.sha256(data).hexdigest() != request["predictions"]:
        raise ValueError("The saved classifier does not reproduce acceptance.")
    return volume


def main(path, plugin, request, folder):
    """The signed-in launcher receives an authorized batch on stdin. Only the predictions return."""
    import modal

    student = plugin / "skills/eidolon-training/student"
    sys.path[:0] = [str(plugin / "train"), str(student)]
    from identity import identity
    from launch import live_tasks
    from verify import checked, checked_settings, checked_volume, stopped

    name, action, weights = request["name"], request["action"], request["weights"]
    if not re.fullmatch(r"eidolon-student-[a-f0-9]{32}", name):
        raise ValueError("Invalid deployment identity.")
    receipt = dict(request=request["request"], name=name, weights=weights)
    fresh = action in ("trial", "deploy")
    try:
        if request["identity"] != identity():
            raise RuntimeError("Reconnect to the approved workspace.")
        if action == "stop":
            app = modal.App.lookup(request.get("app") or name)
            checked_app(app, name, request.get("app"))
            stopped(app, live_tasks)
            return dict(**receipt, state="stopped", app=app.app_id)

        check_inputs(request["inputs"])
        order = checked(path, request["orderDigest"])
        cpu = order.get("artifact") == "classifier.json"
        if cpu:
            volume = check_text(path, order, student, request, fresh)
            settings = {}
        else:
            settings = checked_settings(path, order, student, identity)
        if action == "invoke":
            app = modal.App.lookup(request["app"])
            value = predict(app, name, request["app"], request["inputs"], weights, order)
            return dict(**receipt, state="ready", app=app.app_id, **value)
        if action not in ("trial", "deploy"):
            raise ValueError("Unsupported delivery operation.")

        if not cpu:
            volume, _ = checked_volume(order, settings, weights)
        try:
            modal.App.lookup(name)
        except modal.exception.NotFoundError:
            pass
        else:
            raise RuntimeError("A deployment with that name already exists.")
        app = deployment(student, name, order, settings, volume, weights, folder)
    except Exception:
        if fresh:
            # No deployment attempted. The Host can end this request without touching a same-named app.
            return dict(**receipt, state="cancelled")
        raise
    print(json.dumps(dict(**receipt, state="submitting")), flush=True)
    keep = False
    try:
        app.deploy()
        value = predict(app, name, app.app_id, request["inputs"], weights, order)
        keep = action == "deploy"
    finally:
        if not keep and app.app_id:
            checked_app(app, name, app.app_id)
            stopped(app, live_tasks)
            print(json.dumps(dict(**receipt, state="stopped", app=app.app_id)), flush=True)
    return dict(**receipt, state="ready" if keep else "released", app=app.app_id, **value)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    with TemporaryDirectory() as folder:
        result = main(Path(sys.argv[1]), Path(sys.argv[2]), json.load(sys.stdin), Path(folder))
    print(json.dumps(result, allow_nan=False), flush=True)
