"""Replay a saved student on a new GPU and grade withheld predictions on a separate CPU."""

import hashlib
import json
import math
import re
import signal
import sys
import time
import uuid
from pathlib import Path


def load_student(run, settings, digest):
    """Verify learned tensors and bind them to the approved base and settings."""
    import learner

    folder = Path("/models") / run / "model"
    if learner.digest(folder / learner.ARTIFACT) != digest:
        raise RuntimeError("The model artifact does not match the training result.")
    student = learner.Student(settings)
    student.load(folder)
    return student


def infer(run, settings, digest, acceptance, challenge):
    """This scoring worker sees no answers."""
    student = load_student(run, settings, digest)
    return student.predict(acceptance), student.predict(challenge)


def score(predictions, baseline, expected, gate):
    """Recompute counts for a single categorical field without access to either model."""
    def count(outputs):
        if not len(outputs) == len(expected) or not expected:
            raise ValueError("Missing predictions or answers.")
        errors = 0
        critical = 0
        eligible = 0
        for output, truth in zip(outputs, expected, strict=True):
            errors += int(output != truth)
            if truth != gate["falsePositive"]:
                eligible += 1
                critical += int(output == gate["falsePositive"])
        return dict(inputs=len(expected), whole_errors=errors, false_positives=critical, eligible=eligible)

    base, candidate = count(baseline), count(predictions)
    return dict(
        baseline=base, candidate=candidate,
        block=candidate["false_positives"] > gate["maxErrors"] or candidate["whole_errors"] > base["whole_errors"],
    )


def check_holdout(order, fixture, holdout_digest):
    """Decline label or query changes and exact overlaps before any inference."""
    fields = fixture["fields"]
    queries = fixture["queries"]
    expected = fixture["expected"]
    baseline = fixture["baseline"]
    if fields != [fixture["gate"]["field"]] or len(set(queries)) != len(queries):
        raise ValueError("Use a single field, unique queries and the registered critical rule.")
    if holdout_digest(fields, queries, expected, baseline) != fixture["holdoutDigest"]:
        raise ValueError("Independent set changed.")
    if any(len(matrix) != len(queries) or any(len(row) != 1 for row in matrix) for matrix in (expected, baseline)):
        raise ValueError("One reference answer and comparison are required per query.")
    used = {row["input"] for name in ("train", "dev", "test") for row in order[name]}
    if not used.isdisjoint(queries):
        raise ValueError("A holdout input appears in the training order.")


def checked(path, digest):
    """Read the same bytes the Host authorized."""
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("Approved evaluation inputs have changed.")
    return json.loads(data)


def reserve(order_path, name):
    """Only the process that created this marker can deploy or clean up this evaluation."""
    if order_path.with_suffix(".verification.json").exists():
        raise ValueError("Check the existing report.")
    with order_path.with_suffix(".verification.submitting").open("x") as marker:
        marker.write(name)


def stopped(app, live_tasks):
    """Do not accept an evaluation until the entire app has stopped."""
    if app.info(refresh=True).lifecycle.state.name != "STOPPED":
        app.stop()
    for _ in range(90):
        if app.info(refresh=True).lifecycle.state.name == "STOPPED" and live_tasks(app.app_id) == 0:
            return
        time.sleep(1)
    raise RuntimeError("Independent verification release unknown.")


def cleanup(order_path, plugin, order_digest, request_id):
    """Reconcile this submission after a local interruption without starting any functions."""
    import modal

    sys.path.insert(0, str(plugin / "train"))
    from identity import identity
    from launch import live_tasks

    marker = order_path.with_suffix(".verification.submitting")
    name = "eidolon-llm-check-" + str(uuid.UUID(request_id))
    if not marker.exists() or marker.read_text() != name:
        return
    if checked(order_path, order_digest)["identity"] != identity():
        raise RuntimeError("Reconnect to the original workspace.")
    app = modal.App.lookup(name)
    if app.info().description != name:
        raise RuntimeError("Unexpected evaluation deployment.")
    stopped(app, live_tasks)


def installed_file(order, student, name):
    """The pre-cost learner uses exactly the unadjusted decision rule."""
    data = order["code"][name]
    if data == (student / name).read_text():
        return True
    return (name == "learner.py" and {"priority_label", "miss_cost"}.isdisjoint(order["args"])
            and hashlib.sha256(data.encode()).hexdigest() == "d09ca06b1cddea05f06371688654b496f43b689ea3e616f0dff4692aff7753aa")


def checked_settings(order_path, order, student, identity):
    """Approve only this package's single-GPU student and the signed-in training destination."""
    import learner

    run = order["run"]
    if (order["identity"] != identity() or order["volume"] != "eidolon-train-" + order_path.parent.name
            or not re.fullmatch(r"run-[1-9][0-9]*", run) or run != order_path.stem):
        raise ValueError("Open the original training session and verify the run and workspace.")
    requirements = (student / "requirements.txt").read_text().splitlines()
    if (order["requirements"] != requirements or order["gpus"] != 1 or order["python"] != "3.13"
            or order["artifact"] != learner.ARTIFACT or any(
                not installed_file(order, student, name)
                for name in ("train.py", "predict.py", "learner.py", "requirements.txt")
            )):
        raise ValueError("Order does not match the installed student.")
    release = json.loads(order_path.with_suffix(".release.json").read_bytes())
    if (release["state"] != "STOPPED" or release["tasks"] != 0
            or release["call"] != order_path.with_suffix(".call").read_text()):
        raise ValueError("Confirm termination of the original call first.")
    return learner.configuration(order["args"])


def checked_volume(order, args, digest):
    """Check the original training receipt before reloading a read-only model volume."""
    import modal

    run = order["run"]
    volume = modal.Volume.from_name(order["volume"])
    stats = json.loads(b"".join(volume.read_file(f"{run}/model/stats.json")))
    steps = math.ceil(len(order["train"]) / args["batch"]) * args["epochs"]
    if (stats["digest"] != digest or stats["devices"] != 1
            or stats["method"] != args["method"] or stats["model"] != args["model"]
            or stats["revision"] != args["revision"] or stats["n"] != len(order["train"])
            or stats["steps"] != steps or not 0 < stats["update_l2"] < math.inf
            or not 0 < stats["trainable"] < stats["parameters"]):
        raise ValueError("Student training results do not match the order.")
    return volume, stats


def main(order_path, plugin, holdout_path, order_digest, file_digest, request_id):

    import modal

    skill = plugin / "skills/eidolon-training"
    student = skill / "student"
    sys.path[:0] = [str(plugin / "train"), str(skill / "teacher"), str(student)]
    from identity import identity
    from launch import live_tasks
    from verification import holdout_digest, write_verification

    order = checked(order_path, order_digest)
    run = order["run"]
    args = checked_settings(order_path, order, student, identity)
    requirements = order["requirements"]
    fixture = checked(holdout_path, file_digest)
    check_holdout(order, fixture, holdout_digest)
    test = order["test"]
    result = json.loads(order_path.with_suffix(".result.json").read_bytes())
    expected = {row["id"]: row["output"] for row in result["test"]}
    volume, stats = checked_volume(order, args, result["weights"])
    image = modal.Image.debian_slim(python_version=order["python"])
    app = modal.App("eidolon-llm-check-" + str(uuid.UUID(request_id)), include_source=False)
    config = dict(
        env={"PYTHONPATH": "/root"}, block_network=True, restrict_modal_access=True,
        cpu=2, retries=0, max_containers=1, single_use_containers=True,
    )
    gpu = image.pip_install(*requirements).add_local_file(__file__, "/root/verify.py")
    app.function(
        image=gpu.add_local_file(str(student / "learner.py"), "/root/learner.py"),
        volumes={
            "/models": volume.with_mount_options(read_only=True),
            "/cache": modal.Volume.from_name("eidolon-model-cache").with_mount_options(read_only=True),
        },
        gpu="any", memory=order["memory"], timeout=order["seconds"], **config,
    )(infer)
    app.function(image=image.add_local_file(__file__, "/root/verify.py"), memory=4096, timeout=120, **config)(score)
    reserve(order_path, app.name)
    try:
        app.deploy()
        first = modal.Function.from_name(app.name, "infer").spawn(
            run, args, stats["digest"], [row["input"] for row in test], fixture["queries"]
        )
        replayed, predicted = first.get(timeout=order["seconds"] + 300)
        if replayed != [expected[row["id"]] for row in test]:
            raise ValueError("Independent inference differs from the original acceptance predictions.")
        second = modal.Function.from_name(app.name, "score").spawn(
            predicted, [a[0] for a in fixture["baseline"]], [a[0] for a in fixture["expected"]], fixture["gate"]
        )
        metrics = second.get(timeout=240)
    finally:
        if app.app_id:
            stopped(app, live_tasks)
    proof = dict(
        weights=stats["digest"], inference=hashlib.sha256(first.object_id.encode()).hexdigest(),
        scoring=hashlib.sha256(second.object_id.encode()).hexdigest(), state="STOPPED", tasks=0,
    )
    write_verification(
        order_path, **proof,
        matched=[{"id": row["id"], "output": output} for row, output in zip(test, replayed, strict=True)],
        fields=fixture["fields"], gate=fixture["gate"], queries=fixture["queries"],
        expected=fixture["expected"], candidate=[[label] for label in predicted], baseline=fixture["baseline"],
    )
    print(json.dumps(dict(**proof, stats=stats, metrics=metrics, dsh_test_matched=len(test)), allow_nan=False))


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    if sys.argv[1] == "--stop":
        cleanup(*map(Path, sys.argv[2:4]), *sys.argv[4:])
    else:
        main(*map(Path, sys.argv[1:4]), *sys.argv[4:])
