"""Train on the approved partition and return only self-test predictions."""
import json
from classifier import ROOT, fit, read, write

model = fit(read("train.jsonl"), json.loads((ROOT / "args.json").read_bytes()))
folder = ROOT / "outputs" / "model"
folder.mkdir()
(folder / "classifier.json").write_text(json.dumps(model, allow_nan=False))
write(model, "dev.jsonl", "dev.jsonl")
