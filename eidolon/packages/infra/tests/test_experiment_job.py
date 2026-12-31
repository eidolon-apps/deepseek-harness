"""Offline controller replay. No user script or deployment is executed."""

import base64
import hashlib
import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "train"))
import experiment
import job


class ExperimentJob(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name).resolve()
        self.order = dict(run="trial", spec=dict(outputs=["metrics.json", "part/model"]), outputLimit=128)

    def read_file(self, name):
        data = (self.root / name).read_bytes()
        return [data[:2], data[2:]]

    def save(self, outputs):
        return dict(experiment=experiment.save(self.order, self.root / "trial", outputs))

    def test_partial_output_has_a_verified_manifest(self):
        result = self.save({"metrics.json": b'{"a":0.4}'})
        experiment.verify(self.order, result, self)
        self.assertEqual(result["experiment"]["metrics"], [{"name": "a", "value": 0.4}])
        self.assertEqual(result["experiment"]["missing"], ["part/model"])
        self.assertTrue(result["experiment"]["reloaded"])

    def test_changed_measurements_or_missing_artifacts_cannot_be_verified(self):
        result = self.save({"metrics.json": b'{"score":1}', "part/model": b"abc"})
        result["experiment"]["metrics"][0]["value"] = 2
        with self.assertRaises(ValueError):
            experiment.verify(self.order, result, self)
        result["experiment"]["metrics"][0]["value"] = 1
        (self.root / "trial/outputs/part/model").write_bytes(b"xyz")
        with self.assertRaises(ValueError):
            experiment.verify(self.order, result, self)
        self.assertNotIn("reloaded", result["experiment"])

    def test_unapproved_oversized_or_linked_outputs_cannot_be_saved(self):
        for data in ({"hidden": b"1"}, {"part/model": b"a" * 129}, {"metrics.json": b""}):
            with self.assertRaises(ValueError):
                self.save(data)
        base = self.root / "trial/outputs"
        base.mkdir(parents=True)
        (base / "part").symlink_to(self.root)
        with self.assertRaises(ValueError):
            self.save({"part/model": b"hello"})
        self.assertFalse((self.root / "model").exists())

    def test_only_numeric_scalars_are_metrics(self):
        for value in ('{"a":NaN}', '{"b":true}', '{"c":"text"}', '{"d":[1]}', '[]'):
            with self.assertRaises(ValueError):
                experiment.measurements(value)

    def test_launcher_recovers_lost_spawn_response_and_reloads_after_release(self):
        """Simulate only Infra RPCs, the volume and the user process. Run the installed protocol."""
        folder = Path(experiment.__file__).parent
        scripts = ("identity.py", "job.py", "launch.py", "experiment.py")
        hashes = "".join(hashlib.sha256((folder / name).read_bytes()).hexdigest() for name in scripts)
        program = b"raise RuntimeError('test must not execute')"
        self.order.update(
            kind="experiment", identity={"site": "synthetic"}, local="binding", app="sample", volume="vol",
            implementation=hashlib.sha256(hashes.encode()).hexdigest(), cpu=1, memory=1024, seconds=20,
            controlCpu=1, controlMemory=1024, gpus=0, python="3.13", receiptLimit=8192,
            files=[dict(file="entry.py", content=base64.b64encode(program).decode(), digest=hashlib.sha256(program).hexdigest())],
        )
        self.order["spec"].update(entry="entry.py", seconds=20, packages=["example==1.2"])
        path = self.root / "order.json"
        path.write_text(json.dumps(self.order))
        app, volume, controller, worker, call = Mock(), Mock(), Mock(), Mock(), Mock()
        volume.read_file.side_effect = self.read_file
        app.app_id = "ap-synthetic"
        app.info.return_value.description = "sample"
        app.info.return_value.lifecycle.state.name = "STOPPED"
        call.get_call_graph.return_value = []
        modal = Mock()
        modal.is_local.return_value = False
        modal.current_function_call_id.return_value = "fc-synthetic"
        modal.App.return_value = app
        modal.App.lookup.return_value = app
        modal.Volume.from_name.return_value = volume
        modal.Function.from_name.side_effect = lambda name, fn: controller if fn == "run" else worker
        modal.FunctionCall.from_id.return_value = call
        worker.remote.side_effect = experiment.execute

        def program_result(args, **options):
            cwd = options["cwd"]
            self.assertEqual((cwd / "entry.py").read_bytes(), program)
            self.assertEqual(options["timeout"], 20)
            self.assertNotIn("identity", options["env"])
            (cwd / "outputs/metrics.json").write_bytes(b'{"score":0.7}')
            (cwd / "outputs/not-declared").write_bytes(b"private")
            return SimpleNamespace(returncode=0)

        def lost(order):
            self.assertNotIn("identity", order)
            call.get.return_value = experiment.run(order)
            raise ConnectionError("lost spawn acknowledgement")

        controller.spawn.side_effect = lost
        modules = {
            "identity": SimpleNamespace(identity=lambda: self.order["identity"]),
            "modal": modal, "modal.client": Mock(), "modal_proto": Mock(),
            "modal._utils.async_utils": SimpleNamespace(synchronizer=SimpleNamespace(create_blocking=lambda fn: fn)),
        }
        spec = importlib.util.spec_from_file_location("fixture_launcher", folder / "launch.py")
        launcher = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, modules), patch.object(job, "RESULTS", str(self.root)), \
                patch("subprocess.run", side_effect=program_result) as process, patch.object(sys, "path", sys.path.copy()):
            spec.loader.exec_module(launcher)
            launcher.say = Mock()
            launcher.live_tasks = lambda app_id: 0
            with self.assertRaises(ConnectionError):
                launcher.Order(path).submit()
            self.assertFalse(path.with_suffix(".call").exists())
            controller.hydrate.assert_called_once_with()
            self.assertEqual([event.args[0] for event in launcher.say.call_args_list], ["preparing", "deployed", "submitting"])
            launcher.Order(path).follow()
            controller.spawn.assert_called_once()
            process.assert_called_once()
            app.stop.assert_called_once()
            worker_settings = app.function.call_args_list[0].kwargs
            self.assertTrue(worker_settings["block_network"] and worker_settings["restrict_modal_access"])
            self.assertNotIn("volumes", worker_settings)
            self.assertFalse((self.root / "trial/outputs/not-declared").exists())
            result = json.loads(path.with_suffix(".result.json").read_text())
            self.assertEqual(result["experiment"]["missing"], ["part/model"])
            self.assertTrue(result["experiment"]["reloaded"])
            self.assertEqual(json.loads(path.with_suffix(".release.json").read_text())["call"], "fc-synthetic")

    def test_no_local_execution_or_dispatch_of_changed_input(self):
        row = dict(file="example.py", digest=hashlib.sha256(b"original").hexdigest(), content=base64.b64encode(b"different"))
        with patch("subprocess.run") as process:
            for local, error in [(True, RuntimeError), (False, ValueError)]:
                with patch.dict(sys.modules, modal=SimpleNamespace(is_local=lambda: local)), self.assertRaises(error):
                    experiment.execute([row], self.order["spec"], 128)
            process.assert_not_called()
