"""Verify private student delivery with an isolated function, authenticated account and application."""

import contextlib
import hashlib
import io
import json
import sys
import unittest
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import Mock, patch

PACKAGE = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PACKAGE / "skills/eidolon-training/student"))
import deliver
import verify


class DeliveryTest(unittest.TestCase):
    def setUp(self):
        self.folder = Path(self.enterContext(TemporaryDirectory()))
        self.name = "eidolon-student-" + "1" * 32
        self.request = dict(
            name=self.name, request="1" * 64, identity={"workspace": "original"},
            orderDigest="2" * 64, weights="3" * 64, inputs=["a", "b"],
        )
        self.info = SimpleNamespace(
            app_id="ap-initial", description=self.name, functions={"classify": "fu-initial"}, servers={},
            lifecycle=SimpleNamespace(version=1, state=SimpleNamespace(name="DEPLOYED")),
        )
        self.app = Mock(app_id="ap-initial")
        self.app.info.return_value = self.info
        self.modal = Mock()
        self.modal.exception.NotFoundError = LookupError
        self.modal.App.lookup.side_effect = LookupError
        self.function = self.modal.Function.from_name.return_value
        self.function.object_id = "fu-initial"
        self.call = self.function.spawn.return_value
        self.call.object_id = "fc-predictions"
        self.call.get.return_value = dict(weights=self.request["weights"], outputs=["red", "blue"])
        self.enterContext(patch.dict(sys.modules, {
            "modal": self.modal, "identity": SimpleNamespace(identity=lambda: {"workspace": "original"}),
            "launch": SimpleNamespace(live_tasks=lambda _: 0),
        }))
        self.enterContext(patch.object(sys, "path", sys.path.copy()))
        self.enterContext(patch.object(verify, "checked", return_value=dict(seconds=60, args={"classes": ["red", "blue"]})))
        self.enterContext(patch.object(verify, "checked_settings"))
        self.enterContext(patch.object(verify, "checked_volume", return_value=(Mock(), {})))
        self.build = deliver.deployment
        self.enterContext(patch.object(deliver, "deployment", return_value=self.app))
        self.release = self.enterContext(patch.object(verify, "stopped"))
        self.enterContext(contextlib.redirect_stdout(io.StringIO()))

    def launch(self, action, **args):
        return deliver.main(Path("run-1.json"), PACKAGE, {**self.request, "action": action, **args}, self.folder)

    def test_mounts_the_approved_settings_without_request_inputs_or_environment_overrides(self):
        image = self.modal.Image.debian_slim.return_value.pip_install.return_value
        image.add_local_file.return_value = image
        order = dict(run="run-1", python="3.13", requirements=[], cpu=2, memory=2048, seconds=90)
        settings = {"model": "approved"}
        volume = Mock()
        app = self.build(PACKAGE, self.name, order, settings, volume, self.request["weights"], self.folder)
        spec = self.folder / deliver.MODEL.name
        self.assertEqual(json.loads(spec.read_bytes()), {
            "run": "run-1", "settings": settings, "weights": self.request["weights"],
        })
        image.add_local_file.assert_called_with(str(spec), "/root/approved-student.json")
        volume.with_mount_options.assert_called_once_with(read_only=True)
        options = app.function.call_args.kwargs
        self.assertNotIn("env", options)
        self.assertFalse(options["allow_pickle"])
        self.assertTrue(options["block_network"] and options["restrict_modal_access"])

    def test_text_release_recomputes_acceptance_and_rejects_changed_artifacts(self):
        student = PACKAGE / "skills/eidolon-training/student"
        recipe = student.parent / "templates/text-route"
        sys.path.insert(0, str(recipe))
        import classifier

        args = dict(classes=["A", "B"], priority_label="B", miss_cost=1.5)
        model = classifier.fit([dict(input="apricot", answer="A"), dict(input="bean", answer="B")], args)
        raw = json.dumps(model).encode()
        volume = self.modal.Volume.from_name.return_value
        volume.read_file.return_value = [raw]
        order = dict(run="run-1", python="3.13", requirements=[], gpus=0, identity=self.request["identity"],
                     code={path.name: path.read_text() for path in recipe.glob("*.py")},
                     test=[dict(id=3, input="bean")], volume="eidolon-train-test")
        request = dict(self.request, weights=hashlib.sha256(raw).hexdigest(),
                       predictions=hashlib.sha256(b'[[3,"B"]]').hexdigest())
        check = lambda: deliver.check_text(Path("test/run-1.json"), order, student, request, True)
        self.assertIs(check(), volume)
        with self.assertRaisesRegex(ValueError, "artifact"):
            volume.read_file.return_value = [raw + b" "]
            check()
        volume.read_file.return_value = [raw]
        with self.assertRaisesRegex(ValueError, "reproduce"):
            request["predictions"] = "0"*64
            check()
        with self.assertRaisesRegex(ValueError, "original"):
            order["code"]["train.py"] += "# changed"
            check()

    def test_fixed_model_takes_only_one_short_batch(self):
        model = dict(run="run-1", settings={"revision": "base"}, weights="d" * 64)
        spec = self.folder / deliver.MODEL.name
        spec.write_text(json.dumps(model))
        with patch.object(deliver, "MODEL", spec), patch.object(verify, "load_student") as load:
            for value in ([], [1], ["  "], ["a" * 513], ["a"] * 11, {"model": "other"}):
                with self.assertRaises(ValueError):
                    deliver.classify(value)
            load.assert_not_called()
            deliver.classify(["x"] * 10)
            load.assert_called_once_with(model["run"], model["settings"], model["weights"])

    def test_trial_releases_and_returns_only_verified_outputs(self):
        result = self.launch("trial")
        self.assertEqual(result["state"], "released")
        self.assertEqual(result["outputs"], ["red", "blue"])
        self.app.deploy.assert_called_once_with()
        self.function.spawn.assert_called_once_with(self.request["inputs"])
        self.release.assert_called_once()
        self.assertNotIn("inputs", result)

    def test_unrelated_app_and_changed_identity_are_never_deployed_or_stopped(self):
        self.assertEqual(self.launch("trial", identity={})["state"], "cancelled")
        self.modal.App.lookup.side_effect = None
        self.modal.App.lookup.return_value = self.app
        self.assertEqual(self.launch("deploy")["state"], "cancelled")
        self.app.deploy.assert_not_called()
        with self.assertRaises(RuntimeError):
            self.launch("stop", app="ap-other")
        self.info.lifecycle.version = 2
        with self.assertRaises(RuntimeError):
            self.launch("stop", app="ap-initial")
        self.release.assert_not_called()

    def test_mismatched_predictions_stop_new_deployment_and_never_mark_it_ready(self):
        for result in (
            dict(weights="other", outputs=["red", "blue"]),
            dict(weights=self.request["weights"], outputs=["red"]),
            dict(weights=self.request["weights"], outputs=["red", "foreign"]),
        ):
            self.call.get.return_value = result
            with self.assertRaises(RuntimeError):
                self.launch("deploy")
        self.assertEqual(self.release.call_count, 3)

    def test_invoke_reuses_only_the_original_version_then_stops_without_another_prediction(self):
        self.assertEqual(self.launch("deploy")["state"], "ready")
        self.modal.App.lookup.side_effect = None
        self.modal.App.lookup.return_value = self.app
        self.assertEqual(self.launch("invoke", app="ap-initial")["state"], "ready")
        self.function.object_id = "fu-foreign"
        with self.assertRaises(RuntimeError):
            self.launch("invoke", app="ap-initial")
        self.assertEqual(self.launch("stop", app="ap-initial", inputs=[])["state"], "stopped")
        self.app.deploy.assert_called_once_with()
        self.assertEqual(self.function.spawn.call_count, 2)
        self.release.assert_called_once()
