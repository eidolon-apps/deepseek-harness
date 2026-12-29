"""Reload a JSON model with no training access."""
import json
from classifier import ROOT, write

model = json.loads((ROOT / "inputs" / "model" / "classifier.json").read_bytes())
write(model, "inputs.jsonl", "predictions.jsonl")
