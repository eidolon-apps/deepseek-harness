"""Exercise the teacher's data selection, file controls, and release checks without a network."""

import csv
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import MagicMock, patch


sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "skills/eidolon-training/teacher"))
import label
import llm


class TeacherTest(unittest.TestCase):
    def setUp(self):
        self.request = {
            "model": "example/teacher",
            "revision": "b" * 40,
            "instruction": "Predict sentiment and subject.",
            "fields": {"sentiment": ["good", "bad"], "subject": ["product", "service"]},
            "inputs": [{"text": "a review", "current": ["bad", "product"]}],
        }

    def test_only_text_and_task_reach_worker(self):
        spec = llm.validate(self.request)
        self.assertEqual(spec[0], "llm/example/teacher/" + self.request["revision"])
        self.assertEqual(spec[-1], ["a review"])
        self.request["inputs"] = [{"text": "a review"}]
        self.assertEqual(llm.validate(self.request), spec)

    def test_invalid_snapshot_and_ambiguous_columns_are_refused(self):
        for change in (
            {"model": "../local"},
            {"revision": "main"},
            {"fields": {"field": ["same", "same"]}},
            {"fields": {"field": ["two|fields", "one"]}},
            {"fields": {"field": ["yes", "no"]}},
            {"inputs": [{"text": "a", "answer": "bad"}]},
            {"inputs": [{"text": "a", "current": ["bad", "unsupported"]}]},
            {"inputs": [{"text": "a"}, *self.request["inputs"]]},
            {"inputs": [{"text": "a\nb"}]},
            {"extra": "unapproved"},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                llm.validate({**self.request, **change})

    def test_existing_answers_are_joined_only_after_teacher_invocation(self):
        result = (([["good", "service"]], "test GPU"), "c" * 64)
        with TemporaryDirectory() as root, patch.dict(sys.modules, modal=MagicMock()), patch.object(
            label, "invoke", return_value=result
        ) as run:
            output = Path(root) / "batch.csv"
            receipt = llm.propose(self.request, output)
            self.assertEqual(run.call_args.args[2], llm.validate(self.request))
            self.assertEqual(receipt["outputDigest"], label.digest(output.read_bytes()))
            with output.open(encoding="utf-8", newline="") as file:
                self.assertEqual(list(csv.DictReader(file)), [
                    {"text": "a review", "label": "good|service", "current": "bad|product"}
                ])
            with self.assertRaises(FileExistsError):
                llm.propose(self.request, output)
            run.assert_called_once()

    def test_incomplete_labels_unknown_choice_or_unconfirmed_stop_never_publish(self):
        with TemporaryDirectory() as root, patch.dict(sys.modules, modal=MagicMock()), patch.object(label, "invoke") as run:
            output = Path(root) / "batch.csv"
            for labels in ([], [["good"]], [["bad", "unknown"]]):
                run.return_value = ((labels, "test GPU"), "c" * 64)
                with self.assertRaises(RuntimeError):
                    llm.propose(self.request, output)
                self.assertFalse(output.exists())
            run.side_effect = RuntimeError("Teacher release unconfirmed")
            with self.assertRaisesRegex(RuntimeError, "release unconfirmed"):
                llm.propose(self.request, output)
            self.assertFalse(output.exists())
