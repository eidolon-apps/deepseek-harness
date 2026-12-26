"""Train a small text classifier on characters and character pairs."""

import json

import joblib
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.pipeline import make_pipeline

from model import JOB, answers, rows, write

args = json.loads((JOB / "args.json").read_text(encoding="utf-8"))
train = rows(JOB / "inputs" / "train.jsonl")
print(f"Training on {len(train)} rows.")
model = make_pipeline(
    TfidfVectorizer(analyzer="char", ngram_range=(1, 2), sublinear_tf=True),
    LogisticRegression(
        C=float(args.get("strength", 10)),
        class_weight="balanced" if args.get("balanced", True) else None,
        max_iter=2000,
    ),
)
model.fit([row["input"] for row in train], [row["answer"] for row in train])

folder = JOB / "outputs" / "model"
folder.mkdir(parents=True)
joblib.dump(model, folder / "model.joblib")
write(JOB / "outputs" / "dev.jsonl", answers(model, rows(JOB / "inputs" / "dev.jsonl")))
print("Trained and answered the self-test rows.")
