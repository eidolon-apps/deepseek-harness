"""Verify this synthetic run's classifier in a fresh, network-blocked, read-only CPU function."""

import hashlib
import io
import json
import sys
import time
import uuid
from pathlib import Path

import modal


def predict(run):
    """An isolated process loads only the recorded model and predicts two previously unseen inputs."""
    import joblib

    data = (Path("/models") / run / "model" / "model.joblib").read_bytes()
    classifier = joblib.load(io.BytesIO(data))
    result = classifier.predict(["a printer jam ticket for model X", "a password reset request for my login"])
    return {"digest": hashlib.sha256(data).hexdigest(), "answers": result.tolist()}


def main():
    order_path = Path(sys.argv[1])
    order = json.loads(order_path.read_text())
    if order["run"] != "run-1" or order["volume"] != "eidolon-train-" + order_path.parent.name:
        raise RuntimeError("Expected the synthetic classifier order")
    if order["requirements"] != ["scikit-learn==1.10.0", "joblib==1.6.0"]:
        raise RuntimeError("Review the template dependencies before running this evaluation")
    sys.path.insert(0, sys.argv[2])
    from launch import live_tasks

    image = modal.Image.debian_slim(python_version=order["python"]).pip_install(*order["requirements"])
    image = image.add_local_file(__file__, "/root/reload.py")
    volume = modal.Volume.from_name(order["volume"])
    known = hashlib.sha256()
    for chunk in volume.read_file("run-1/model/model.joblib"):
        known.update(chunk)
    app = modal.App("eidolon-reload-" + str(uuid.uuid4()), include_source=False)
    app.function(
        image=image, env={"PYTHONPATH": "/root"}, volumes={"/models": volume.with_mount_options(read_only=True)},
        block_network=True, restrict_modal_access=True, cpu=2, memory=4096, retries=0, timeout=120,
        max_containers=1, single_use_containers=True,
    )(predict)
    app.deploy()
    try:
        call = modal.Function.from_name(app.name, "predict").spawn(order["run"])
        result = call.get(timeout=180)
        if result["digest"] != known.hexdigest() or result["answers"] != ["hardware", "account"]:
            raise RuntimeError("The reloaded artifact or predictions differ")
    finally:
        app.stop()
        for _ in range(90):
            if app.info(refresh=True).lifecycle.state.name == "STOPPED" and live_tasks(app.app_id) == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError("Reload release unconfirmed")
    result.update(call=hashlib.sha256(call.object_id.encode()).hexdigest()[:10], state="STOPPED", tasks=0)
    print(json.dumps(result))


if __name__ == "__main__":
    main()
