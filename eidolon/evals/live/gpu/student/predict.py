import json

from fields import J, infer

infer(json.loads((J / "inputs/model/weights.json").read_text()), "inputs.jsonl", "predictions.jsonl")
