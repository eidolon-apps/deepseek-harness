"""Read-only CPU reload and isolated score on synthetic withheld questions."""

import hashlib
import json
import math
import sys
import time
import uuid
from pathlib import Path

import modal


def sha(data):
    return hashlib.sha256(data).hexdigest()


def infer(digests, queries):
    """For CPU reload, recompute W + B @ A with no accelerator or training process."""
    import fields

    root = Path("/models/run-1")
    weights = (root / "model/weights.json").read_bytes()
    if sha(weights) != digests["weights"] or sha(Path(fields.__file__).read_bytes()) != digests["features"]:
        raise RuntimeError("Wrong weights or features")
    obj = json.loads(weights)
    assert (
        obj["rank"] == 3
        and obj["width"] == fields.W == 192
        and fields.STATUS == obj["status"]
        and fields.ROUTE == obj["route"]
    )
    rows = [
        [base + sum(b[k] * obj["a"][k][idx] for k in range(3)) for idx, base in enumerate(row)]
        for b, row in zip(obj["b"], obj["base"], strict=True)
    ]
    maximum = max(
        abs(x - y) for a, b in zip(rows, obj["merged"], strict=True) for x, y in zip(a, b, strict=True)
    )
    assert math.isfinite(maximum) and maximum < 1e-4
    return dict(
        digest=sha(weights),
        max_delta=maximum,
        answers=[fields.predict({"merged": rows}, q) for q in queries],
    )


def score(predicted, baseline, expected):
    """Independent CPU-only evaluator, no volume or model access."""

    def check(outputs):
        stats = {
            "inputs": len(expected),
            "fields": len(expected) * 2,
            "field_errors": 0,
            "whole_errors": 0,
            "status_errors": 0,
            "method_errors": 0,
            "unsupported_paid": 0,
            "not_paid_rows": 0,
        }
        for (a, b), answer in zip(expected, outputs, strict=True):
            x, y = answer.split("|")
            assert a in ("pending", "paid", "unknown") and b in ("wallet", "card", "unknown")
            stats["status_errors"] += int(x != a)
            stats["method_errors"] += int(y != b)
            stats["whole_errors"] += int((a, b) != (x, y))
            stats["field_errors"] += int(x != a) + int(y != b)
            stats["not_paid_rows"] += int(a != "paid")
            stats["unsupported_paid"] += int(a != "paid" and x == "paid")
        return stats

    base, candidate = check(baseline), check(predicted)
    return {
        "baseline": base,
        "candidate": candidate,
        "block": candidate["unsupported_paid"] > 0 or candidate["whole_errors"] >= base["whole_errors"],
    }


def main(order_path, plugin, holdout_path):
    sys.path[:0] = [str(plugin / "train"), str(plugin / "skills/eidolon-training/teacher")]
    from identity import identity
    from launch import live_tasks
    from verification import holdout_digest, write_verification

    order = json.loads(order_path.read_text())
    if order["identity"] != identity() or order["volume"] != "eidolon-train-" + order_path.parent.name:
        raise ValueError("Connect to the workspace that trained this model")
    student = Path(__file__).resolve().parent / "student"
    assert order["gpus"] == 1 and order["run"] == "run-1" and order["requirements"] == ["torch==2.9.1"]
    assert order["code"]["fields.py"] == (student / "fields.py").read_text()
    assert json.loads(order_path.with_suffix(".release.json").read_text())["tasks"] == 0
    fixture = json.loads(holdout_path.read_text())
    queries, truth, baseline = fixture["queries"], fixture["expected"], fixture["baseline"]
    assert holdout_digest(fixture["fields"], queries, truth, baseline) == fixture["holdoutDigest"]
    assert len(queries) == len(truth) == 36 and set(queries).isdisjoint(
        {row["input"] for name in ("train", "dev", "test") for row in order[name]}
    )
    volume = modal.Volume.from_name(order["volume"])
    stats = json.loads(b"".join(volume.read_file("run-1/model/stats.json")))
    weights = sha(b"".join(volume.read_file("run-1/model/weights.json")))
    assert stats["digest"] == weights and stats["features"] == sha(order["code"]["fields.py"].encode())
    assert stats["devices"] == 1 and stats["steps"] == 140 and stats["base_unchanged"]
    assert stats["n"] == len(order["train"]) and stats["loss"][0] > stats["loss"][-1]
    image = modal.Image.debian_slim(python_version=order["python"]).add_local_file(
        __file__, "/root/verify.py"
    )
    app = modal.App("eidolon-student-check-" + str(uuid.uuid4()), include_source=False)
    config = dict(
        env={"PYTHONPATH": "/root"},
        block_network=True,
        restrict_modal_access=True,
        cpu=2,
        memory=4096,
        retries=0,
        timeout=120,
        max_containers=1,
        single_use_containers=True,
    )
    app.function(
        image=image.add_local_file(str(student / "fields.py"), "/root/fields.py"),
        volumes={"/models": volume.with_mount_options(read_only=True)},
        **config,
    )(infer)
    app.function(image=image, **config)(score)
    test = order["test"]
    original = json.loads(order_path.with_suffix(".result.json").read_text())["test"]
    expected = {row["id"]: row["output"] for row in original}
    try:
        app.deploy()
        first = modal.Function.from_name(app.name, "infer").spawn(
            {"weights": weights, "features": stats["features"]}, queries + [row["input"] for row in test]
        )
        out = first.get(timeout=240)
        assert out["digest"] == weights
        assert out["answers"][len(queries) :] == [expected[row["id"]] for row in test]
        predicted = out["answers"][: len(queries)]
        second = modal.Function.from_name(app.name, "score").spawn(
            predicted, ["|".join(parts) for parts in baseline], truth
        )
        metrics = second.get(timeout=240)
    finally:
        if app.app_id:
            app.stop()
            for _ in range(90):
                state = app.info(refresh=True).lifecycle.state.name
                tasks = live_tasks(app.app_id)
                if state == "STOPPED" and tasks == 0:
                    break
                time.sleep(1)
            else:
                raise RuntimeError("Verification release unknown")

    proof = dict(
        weights=weights,
        inference=sha(first.object_id.encode()),
        scoring=sha(second.object_id.encode()),
        dsh_test_matched=len(test),
        state=state,
        tasks=tasks,
    )
    write_verification(
        order_path,
        **{k: v for k, v in proof.items() if k != "dsh_test_matched"},
        matched=[
            {"id": row["id"], "output": output}
            for row, output in zip(test, out["answers"][len(queries) :], strict=True)
        ],
        fields=fixture["fields"],
        gate=fixture["gate"],
        queries=queries,
        expected=truth,
        candidate=[s.split("|") for s in predicted],
        baseline=baseline,
    )
    print(json.dumps(dict(**proof, stats=stats, max_delta=out["max_delta"], metrics=metrics)))


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
