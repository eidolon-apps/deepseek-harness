"""Bind an independently scored holdout to the original training order.

Raw rows stay in the private order folder. Use train_verify to import only the recomputed aggregates.
"""

import hashlib
import json
from pathlib import Path


def holdout_digest(fields, queries, expected, baseline):
    """Commit the ordered inputs and per-field answers before reviewing the student brief."""
    data = json.dumps([fields, queries, expected, baseline], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(data.encode()).hexdigest()


def write_verification(
    order_path,
    *,
    weights,
    inference,
    scoring,
    matched,
    fields,
    queries,
    expected,
    candidate,
    baseline,
    gate,
    state,
    tasks,
):
    """Record one checked replay after the independent app stops. Never replace a prior report."""
    if state != "STOPPED" or tasks != 0:
        raise ValueError("Independent verification release unconfirmed")
    order = Path(order_path)
    result = {
        "weights": weights,
        "inference": inference,
        "scoring": scoring,
        "state": state,
        "tasks": tasks,
        "dsh_test_matched": len(matched),
        "matched": matched,
        "verification": {
            "orderDigest": hashlib.sha256(order.read_bytes()).hexdigest(),
            "fields": fields,
            "queries": queries,
            "expected": expected,
            "candidate": candidate,
            "baseline": baseline,
            "gate": gate,
        },
    }
    path = order.with_suffix(".verification.json")
    with path.open("xb") as file:
        file.write(json.dumps(result, allow_nan=False, ensure_ascii=False).encode())
