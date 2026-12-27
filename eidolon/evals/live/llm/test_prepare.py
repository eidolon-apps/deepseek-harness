"""Offline checks for the public review report and teacher inputs."""

import csv
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import prepare


POSITIVE = "Excellent results from the updated product. The battery was good and the screen looked great."
NEGATIVE = "The original replacement did not fit at all. The second one was broken when it arrived."


class PublicReviews(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "train.jsonl"
        self.enterContext(patch.dict(prepare.PREFIXES))

    def write(self, *records):
        rows = [
            json.dumps({"label": label, "text": text, "label_text": ["negative", "positive"][label]})
            for text, label in records
        ]
        data = ("\n".join(rows) + '\n{"label":').encode()
        self.path.write_bytes(data)
        prepare.PREFIXES[self.path.name] = prepare.sha(data)

    def test_incomplete_tail_and_excluded_or_contact_rows_do_not_enter_the_holdout(self):
        overlap = POSITIVE + " Duplicate"
        self.write(
            (POSITIVE.replace(" ", "\n"), 1), (NEGATIVE, 0), (overlap, 1),
            (NEGATIVE + " user@example.com", 0), (POSITIVE + " https://example.org", 1),
            (NEGATIVE + " 555-0100", 0), ("=" + POSITIVE, 1),
        )
        excluded = {overlap.casefold()}
        self.assertCountEqual(prepare.amazon(self.path, 1, excluded), [(POSITIVE, "positive"), (NEGATIVE, "negative")])
        with self.assertRaisesRegex(ValueError, "Insufficient distinct"):
            prepare.amazon(self.path, 2, excluded)

    def test_duplicates_do_not_fill_a_missing_class_quota(self):
        self.write((POSITIVE, 1), (POSITIVE.upper(), 1), (NEGATIVE, 0), (NEGATIVE + " Again", 0))
        with self.assertRaisesRegex(ValueError, "Insufficient distinct"):
            prepare.amazon(self.path, 2, set())

    def test_corrupt_prefix_is_rejected_before_report_creation(self):
        self.write((POSITIVE, 1), (NEGATIVE, 0))
        self.path.write_bytes(b"truncated")
        output = self.path.with_suffix(".csv")
        with self.assertRaisesRegex(ValueError, "original train.jsonl"):
            prepare.report(self.path.parent, output)
        self.assertFalse(output.exists())

    def test_baseline_report_preserves_the_reference_and_does_not_overwrite(self):
        output = self.path.with_suffix(".csv")
        rows = [(POSITIVE, "negative"), (NEGATIVE, "positive")]
        with patch.object(prepare, "amazon_reviews", return_value=rows):
            prepare.report(self.path.parent, output)
            with self.assertRaises(FileExistsError):
                prepare.report(self.path.parent, output)
        with output.open(encoding="utf-8", newline="") as stream:
            self.assertEqual(list(csv.reader(stream)), [
                ["text", "label", "baseline"], [POSITIVE, "negative", "positive"], [NEGATIVE, "positive", "negative"],
            ])
