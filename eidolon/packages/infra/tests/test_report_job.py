"""Synthetic report cases for the container's table processing and read-only verification."""

import base64
import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "train"))
import report


def source(name, rows):
    content = rows.encode()
    return dict(file=name, digest=hashlib.sha256(content).hexdigest(), content=base64.b64encode(content).decode())


class ReportJob(unittest.TestCase):
    def setUp(self):
        folder = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(patch.object(report, "RESULTS", folder))
        self.out = Path(folder) / "run"
        self.out.mkdir()
        self.index = self.out / "index.jsonl"
        self.data = self.out / "data.jsonl"

    def test_consistent_groups_and_traceable_comparisons(self):
        csv = source("file-1.csv", "key,label,pred,extra\na,Y,Y,ignore\nb,Y,N,-\nc,Y,Y,-\nd,Y,,-\n,Y,N,-\n")
        tsv = source("file-2.tsv", "key\tlabel\tpred\na\tY\tY\nb\tN\tN\nc\tY\tN\n")
        for files in ([csv, tsv], [tsv, csv]):
            counts = report._clean(dict(files=files, input=["key"], answer="label", current="pred"), self.out)
            scores = report.verify("run", counts, report._digest(self.index), "label", "pred")
            self.assertEqual(
                scores,
                dict(rows=8, missing=1, duplicates=1, conflicts=4, kept=2, compared=2, correct=1, wrong=1,
                     digest=hashlib.sha256(self.data.read_bytes()).hexdigest(), reloaded=True),
            )
            self.assertNotIn("ignore", self.data.read_text())
            index = [json.loads(line) for line in self.index.read_text().splitlines()]
            self.assertEqual(index[0], dict(file=1, row=1, reason="kept", output=1, correct=True))
            self.assertEqual(index[1], dict(file=1, row=2, reason="conflict"))
            self.assertEqual(index[2], dict(file=1, row=3, reason="conflict"))
            self.assertIn(dict(file=2, row=1, reason="duplicate", output=1), index)

    def test_data_only_groups_across_json_files(self):
        files = [source("file-1.json", '[{"a":"one","b":0}]'), source("file-2.jsonl", '{"b":0,"a":"one"}\n')]
        counts = report._clean(dict(files=files, input=[]), self.out)
        scores = report.verify("run", counts, report._digest(self.index), None, None)
        self.assertEqual(scores["kept"], 1)
        self.assertEqual(scores["duplicates"], 1)
        self.assertNotIn("compared", scores)

    def test_changed_or_incomplete_exports_cannot_be_verified(self):
        table = source("file-1.csv", "key,label,pred\na,Y,Y\na,Y,Y\n")
        counts = report._clean(dict(files=[table], input=["key"], answer="label", current="pred"), self.out)
        digest = report._digest(self.index)
        self.index.write_text(self.index.read_text().splitlines()[0] + "\n")
        with self.assertRaisesRegex(ValueError, "changed artifact"):
            report.verify("run", counts, digest, "label", "pred")
        with self.assertRaisesRegex(ValueError, "row count"):
            report.verify("run", counts, report._digest(self.index), "label", "pred")
        self.data.write_text("")
        with self.assertRaisesRegex(ValueError, "changed artifact"):
            report.verify("run", counts, digest, "label", "pred")

    def test_invalid_files_never_produce_an_export(self):
        for table in [
            source("a.csv", "id,id\n1,2\n"), source("b.json", '[{"absent":true}]'),
            {**source("c.tsv", "id\n1\n"), "digest": "0" * 64},
        ]:
            with self.assertRaises(ValueError):
                report._clean(dict(files=[table], input=["id"]), self.out)
            self.assertFalse(self.data.exists())
