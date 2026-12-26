"""Answer rows with the trained classifier."""

import joblib

from model import JOB, answers, rows, write

model = joblib.load(JOB / "inputs" / "model" / "model.joblib")
items = rows(JOB / "inputs" / "inputs.jsonl")
write(JOB / "outputs" / "predictions.jsonl", answers(model, items))
print(f"Answered {len(items)} rows.")
