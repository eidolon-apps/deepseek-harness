"""Fine-tune the selected parameters and evaluate the self-test partition."""

import json
from pathlib import Path

from learner import Student, rows

job = Path("/job")
student = Student(json.loads((job / "args.json").read_text()))
stats = student.fit(rows(job / "inputs/train.jsonl"))
student.save(job / "outputs/model", stats)
student.write(job / "inputs/dev.jsonl", job / "outputs/dev.jsonl")
