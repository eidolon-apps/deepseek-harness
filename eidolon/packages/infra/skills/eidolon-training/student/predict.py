"""Reload the selected revision and its learned parameters for acceptance inputs."""

import json
from pathlib import Path

from learner import Student

job = Path("/job")
student = Student(json.loads((job / "args.json").read_text()))
student.load(job / "inputs/model")
student.write(job / "inputs/inputs.jsonl", job / "outputs/predictions.jsonl")
