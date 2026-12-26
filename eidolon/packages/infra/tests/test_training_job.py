"""Exercise the two container steps locally using only synthetic inputs and the standard library."""

import contextlib
import hashlib
import io
import json
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "train"))
import job

TRAIN = """
from pathlib import Path
import json

files = Path("../inputs")
assert {f.name for f in files.iterdir()} == {"train.jsonl", "dev.jsonl"}
assert json.loads((files / "train.jsonl").read_text()) == {"id": 1, "input": "pick", "answer": "A"}
assert json.loads((files / "dev.jsonl").read_text()) == {"id": 2, "input": "check"}
assert json.loads(Path("../args.json").read_text())["classes"] == ["A"]
Path("../outputs/model").mkdir()
Path("../outputs/model/weights.bin").write_bytes(b"test student")
Path("../outputs/dev.jsonl").write_text(json.dumps({"id": 2, "output": "A"}))
print("training progress")
"""
PREDICT = """
from pathlib import Path
import json
import sys

files = Path("../inputs")
assert {f.name for f in files.iterdir()} == {"inputs.jsonl", "model"}
row = json.loads((files / "inputs.jsonl").read_text())
assert set(row) == {"id", "input"}
print(row["input"])
print(row["input"], file=sys.stderr)
"""
SECRET = "acceptance-input-c859"


class TrainingJob(unittest.TestCase):
    def check_prediction(self, suffix, artifact=None):
        order = {
            "train": [{"id": 1, "input": "pick", "answer": "A"}],
            "dev": [{"id": 2, "input": "check"}],
            "test": [{"id": 3, "input": SECRET}],
            "args": {"classes": ["A"]},
            "code": {"train.py": TRAIN, "predict.py": PREDICT + suffix},
            "seconds": 30,
        }
        if artifact is not None:
            order["artifact"] = artifact
        order = {key: order[key] for key in job.ORDER_FIELDS if key in order}
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {}, clear=True):
            out = Path(folder) / "out"
            states = []

            def commit():
                states.append((out / "state.json").read_text())

            stream = io.StringIO()
            with contextlib.redirect_stdout(stream), contextlib.redirect_stderr(stream):
                result = job.execute(order, Path(folder) / "job", out, commit)
            self.assertIn("training progress", stream.getvalue())
            self.assertIn("acceptance", "".join(states))
            self.assertNotIn(SECRET, stream.getvalue())
            for text in states + [log.read_text() for log in out.glob("*.log")]:
                self.assertNotIn(SECRET, text)
            self.assertNotIn(SECRET, (out / "result.json").read_text())
            return result

    def test_success(self):
        result = self.check_prediction(
            'Path("../outputs/predictions.jsonl").write_text(json.dumps({"id": row["id"], "output": "B"}))'
        )
        self.assertEqual(result["dev"], [{"id": 2, "output": "A"}])
        self.assertEqual(result["test"], [{"id": 3, "output": "B"}])

    def test_deployed_student_receipt_identifies_only_the_selected_artifact(self):
        predict = 'Path("../outputs/predictions.jsonl").write_text(json.dumps({"id": 3, "output": "B"}))'
        self.assertNotIn("weights", self.check_prediction(predict))
        self.assertEqual(self.check_prediction(predict, "weights.bin")["weights"], hashlib.sha256(b"test student").hexdigest())
        self.assertEqual(self.check_prediction(predict, "../code/train.py")["error"], "output")
        self.assertEqual(self.check_prediction(predict, "missing.bin")["error"], "output")

    def test_process_error(self):
        result = self.check_prediction('raise RuntimeError(row["input"])')
        self.assertEqual(result["error"], "acceptance")
        self.assertEqual(result["detail"], "")

    def test_invalid_output(self):
        result = self.check_prediction(
            'Path("../outputs/predictions.jsonl").write_text(json.dumps({"id": 3, "output": "B", "confidence": row["input"]}))'
        )
        self.assertEqual(result["error"], "acceptance")
        self.assertEqual(result["detail"], "")


if __name__ == "__main__":
    unittest.main()
