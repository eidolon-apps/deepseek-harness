"""Exercise offline order validation, model staging and independent scoring without downloading a model."""

import copy
import hashlib
import io
import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

PACKAGE = Path(__file__).resolve().parents[1]
SKILL = PACKAGE / "skills/eidolon-training"
sys.path[:0] = [str(SKILL / "student"), str(SKILL / "teacher")]

from learner import cache_key, configuration, priority_adjustment, snapshot  # noqa: E402
from stage import connected_cli, files, fill, from_host, verify  # noqa: E402
from verification import holdout_digest  # noqa: E402
from verify import check_holdout, checked, installed_file, reserve, score, stopped  # noqa: E402

REVISION = "1" * 40


class StudentTest(unittest.TestCase):
    def setUp(self):
        self.args = dict(
            model="sample/model", revision=REVISION, classes=["red", "blue"], method="last_layer",
            instruction="Pick one color", epochs=1, batch=8, seed=42, lr=0.00001, length=64,
        )

    def test_priority_rule_is_explicit_and_resolves_against_the_sorted_labels(self):
        labels = sorted(self.args["classes"])
        self.assertIsNone(priority_adjustment(configuration(self.args), labels))
        opts = dict(self.args, priority_label="red", miss_cost=4)
        index, offset = priority_adjustment(configuration(opts), labels)
        self.assertEqual(index, 1)
        self.assertAlmostEqual(offset, 1.38629436)
        for bad in ({"priority_label": "red"}, {"miss_cost": 2}, {"priority_label": "other", "miss_cost": 2},
                    *({"priority_label": "red", "miss_cost": x} for x in [1, 0, True, float("inf"), "2"])):
            with self.subTest(change=bad), self.assertRaises(ValueError):
                configuration({**self.args, **bad})
        root = SKILL / "student"
        code = {"learner.py": (root / "learner.py").read_text()}
        order = dict(code=code, args=opts)
        self.assertTrue(installed_file(order, root, "learner.py"))
        code["learner.py"] += "# different"
        self.assertFalse(installed_file(order, root, "learner.py"))
        order["args"] = self.args
        self.assertFalse(installed_file(order, root, "learner.py"))

    def test_tuning_method_and_settings_must_agree(self):
        self.assertEqual(configuration(self.args)["method"], "last_layer")
        lora = {**self.args, "method": "lora", "rank": 8}
        self.assertEqual(configuration(lora)["rank"], 8)
        for change in (
            {"method": "lora"}, {"method": "full"}, {"rank": 4}, {"classes": ["red", "red"]},
            {"batch": False}, {"epochs": -1}, {"lr": float("nan")}, {"length": 0},
        ):
            with self.subTest(change=change), self.assertRaises(ValueError):
                configuration({**self.args, **change})

    def test_staging_limits_files_to_the_named_revision(self):
        self.assertEqual(cache_key("company/base", REVISION), f"llm/company/base/{REVISION}")
        for model, revision in (("../base", REVISION), ("company/base", "main"), ("/tmp", REVISION)):
            with self.assertRaises(ValueError):
                cache_key(model, revision)
        meta = dict(id="company/base", sha=REVISION, siblings=[{
            "rfilename": name, "size": 4, "lfs": {"sha256": "2" * 64},
        } for name in (
            "config.json", "model.safetensors", "custom_code.py", "pytorch_model.bin",
        )])
        self.assertEqual(set(files(meta, "company/base", REVISION)), {"config.json", "model.safetensors"})
        with self.assertRaises(ValueError):
            files(meta, "company/base", "2" * 40)
        with self.assertRaises(ValueError):
            files(meta, "company/another", REVISION)
        for unsafe in ("../weights.safetensors", "model.safetensors", "subdir/extra.json"):
            altered = copy.deepcopy(meta)
            altered["siblings"].append({"rfilename": unsafe})
            with self.assertRaises(ValueError):
                files(altered, "company/base", REVISION)

    def test_download_digest_and_base_identity_include_the_actual_bytes(self):
        info = {"size": 4, "digest": hashlib.sha256(b"data").hexdigest()}
        for wrong in (b"less", b"cut", b"extra"):
            with self.assertRaises(ValueError):
                verify(io.BytesIO(wrong), info)
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp)
            args = ("company/base", REVISION, {"weights": info})
            with self.assertRaises(ValueError):
                fill(base, "unknown.invalid", *args)
            with patch("urllib.request.urlopen", return_value=io.BytesIO(b"data")) as fetch:
                self.assertEqual(fill(base, "huggingface.co", *args), 1)
                fetch.assert_called_once_with(
                    f"https://huggingface.co/company/base/resolve/{REVISION}/weights?download=true", timeout=120
                )
            with patch("urllib.request.urlopen") as fetch:
                self.assertEqual(fill(base, "hf-mirror.com", *args), 0)
                fetch.assert_not_called()
            original = snapshot(base)
            (base / "weights").write_bytes(b"edit")
            self.assertNotEqual(snapshot(base), original)
            with self.assertRaises(ValueError):
                fill(base, "huggingface.co", *args)
            self.assertEqual((base / "weights").read_bytes(), b"edit")

    def test_model_upload_confirms_the_same_site_even_with_matching_workspace_names(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"EIDOLON_HOME": tmp}):
            self.assertTrue(Path(connected_cli()).is_relative_to(Path(tmp) / "cli"))
        with patch.dict(os.environ, {}, clear=True), patch("shutil.which", return_value=None):
            with self.assertRaises(RuntimeError):
                connected_cli()
        first = b'{"workspace":"demo","site":"first"}'
        moved = b'{"workspace":"demo","site":"second"}'
        with patch("stage.connected_cli", return_value="eidolon"), patch("stage.fill"), patch(
            "subprocess.check_output", side_effect=[first, b"[]", moved]
        ), patch("subprocess.run") as command:
            with self.assertRaisesRegex(RuntimeError, "Site or account changed"):
                from_host("company/base", REVISION, {})
            command.assert_not_called()

    def test_independent_set_cannot_include_examples_from_any_partition(self):
        fields, queries, answers = ["color"], ["first", "second"], [["red"], ["blue"]]
        fixture = dict(
            fields=fields, queries=queries, expected=answers, baseline=answers, gate={"field": "color"},
            holdoutDigest=holdout_digest(fields, queries, answers, answers),
        )
        order = dict(train=[], dev=[], test=[])
        check_holdout(order, fixture, holdout_digest)
        for name in order:
            with self.assertRaises(ValueError):
                check_holdout({**order, name: [{"input": "second"}]}, fixture, holdout_digest)
        with self.assertRaises(ValueError):
            check_holdout(order, {**fixture, "queries": ["first", "third"]}, holdout_digest)

    def test_only_one_evaluation_can_claim_an_approved_order(self):
        with tempfile.TemporaryDirectory() as temp:
            order = Path(temp) / "run-1.json"
            order.write_text("{}")
            digest = hashlib.sha256(order.read_bytes()).hexdigest()
            self.assertEqual(checked(order, digest), {})
            order.write_text("[]")
            with self.assertRaises(ValueError):
                checked(order, digest)
            reserve(order, "first")
            with self.assertRaises(FileExistsError):
                reserve(order, "duplicate")
            self.assertEqual(order.with_suffix(".verification.submitting").read_text(), "first")
            other = Path(temp) / "run-2.json"
            other.with_suffix(".verification.json").write_text("{}")
            with self.assertRaises(ValueError):
                reserve(other, "already done")

    def test_release_needs_both_stopped_and_zero_active_tasks(self):
        app = Mock()
        state = app.info.return_value.lifecycle.state
        state.name = "RUNNING"
        app.stop.side_effect = lambda: setattr(state, "name", "STOPPED")
        with patch("verify.time.sleep") as wait:
            stopped(app, Mock(side_effect=[1, 0]))
            app.stop.assert_called_once_with()
            wait.assert_called_once_with(1)
            with self.assertRaises(RuntimeError):
                stopped(app, lambda _app: 1)

    def test_better_overall_error_does_not_override_false_positives(self):
        truth = ["blue", "red", "red"]
        baseline = ["blue"] * 3
        gate = {"falsePositive": "red", "maxErrors": 0}
        result = score(["red"] * 3, baseline, truth, gate)
        self.assertTrue(result["block"])
        self.assertEqual(result["candidate"], {"eligible": 1, "inputs": 3, "whole_errors": 1, "false_positives": 1})
        self.assertFalse(score(truth, baseline, truth, gate)["block"])
        with self.assertRaises(ValueError):
            score(truth[:-1], baseline, truth, gate)
