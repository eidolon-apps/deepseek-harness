"""Check launcher failure and recovery with the bundled SDK. No site call or data processing."""

import hashlib
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "train"))
import identity
import launch


class Launcher(unittest.TestCase):
    def setUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "run-1.json"
        self.site = {"workspace": "test"}
        self.enterContext(patch.object(identity, "identity", return_value=self.site))
        self.lookup = self.enterContext(patch.object(launch.modal.App, "lookup"))
        self.say = self.enterContext(patch.object(launch, "say"))
        self.app = Mock(app_id=None)
        self.order = self.write({"identity": self.site})

    def write(self, fields):
        self.path.write_text(json.dumps(dict(app="synthetic-app", run="run-1", **fields)))
        return launch.Order(self.path)

    def invoke(self, command):
        with patch.object(sys, "argv", ["launch.py", command, str(self.path)]):
            launch.main()

    def test_rejected_deployment_with_no_app_is_terminal_and_not_retried(self):
        self.order.submitting.write_text("nonce")
        self.app.deploy.side_effect = launch.exception.PermissionDeniedError()
        self.lookup.side_effect = launch.exception.NotFoundError()
        self.assertFalse(self.order.deploy(self.app))
        self.assertFalse(self.order.submitting.exists())
        with patch.object(launch.Order, "submit") as submit:
            self.invoke("start")
            self.invoke("follow")
            submit.assert_not_called()
        self.assertEqual(json.loads(self.order.result_path.read_text())["error"], "deployment-denied")
        self.say.assert_called_with("finished")

    def test_unconfirmed_deployment_keeps_the_marker(self):
        self.order.submitting.write_text("nonce")
        self.app.deploy.side_effect = launch.exception.ServiceError()
        with self.assertRaises(launch.exception.ServiceError):
            self.order.deploy(self.app)
        self.lookup.assert_not_called()
        self.app.deploy.side_effect = launch.exception.PermissionDeniedError()
        with self.assertRaises(launch.exception.PermissionDeniedError):
            self.order.deploy(self.app)
        self.assertTrue(self.order.submitting.exists())
        self.assertFalse(self.order.denied.exists())

    def test_legacy_stop_requires_site_evidence_even_before_the_receipt(self):
        self.write({})
        self.lookup.side_effect = launch.exception.NotFoundError()
        with self.assertRaises(launch.exception.NotFoundError):
            self.invoke("stop")
        self.lookup.assert_called_once_with("synthetic-app")
        self.say.assert_not_called()
        self.lookup.side_effect = None
        app = self.lookup.return_value
        app.app_id = "ap-owned"
        app.info.return_value.description = "synthetic-app"
        app.info.return_value.lifecycle.state.name = "STOPPED"
        with patch.object(launch, "live_tasks", return_value=0):
            self.invoke("stop")
        app.stop.assert_called_once()
        self.say.assert_called_with("stopped")

    def test_stop_before_submission_does_not_touch_an_unrelated_app(self):
        self.invoke("stop")
        self.lookup.assert_not_called()
        self.assertTrue(self.order.stopping.exists())
        self.say.assert_called_once_with("stopped")

    def test_cancellation_during_deployment_never_spawns_the_training_function(self):
        order = self.write(dict(identity=self.site, volume="test", cpu=2, memory=1024, python="3.13",
                                requirements=[], env={}, seconds=120, gpus=0))
        app = self.enterContext(patch.object(launch.modal, "App")).return_value
        app.app_id = "ap-test"
        app.deploy.side_effect = order.stopping.touch
        self.enterContext(patch.object(launch.modal, "Image"))
        self.enterContext(patch.object(launch.modal, "Volume"))
        function = self.enterContext(patch.object(launch.modal, "Function"))
        release = self.enterContext(patch.object(order, "stop"))
        order.submit()
        release.assert_called_once()
        function.from_name.assert_not_called()
        self.assertEqual(order.app_path.read_text(), app.app_id)

    def test_workspace_switch_stops_all_operations(self):
        with patch.object(identity, "identity", return_value={"workspace": "different"}):
            for command in ("start", "follow", "stop"):
                with self.assertRaisesRegex(RuntimeError, "approved"):
                    self.invoke(command)
        self.assertFalse(self.order.stopping.exists())
        self.lookup.assert_not_called()

    def test_controller_lookup_failure_preserves_deployment_without_submitting_inputs(self):
        scripts = ("identity.py", "job.py", "launch.py", "report.py")
        hashes = "".join(hashlib.sha256(Path(launch.__file__).with_name(name).read_bytes()).hexdigest() for name in scripts)
        order = self.write(dict(kind="report", identity=self.site, volume="test", cpu=2, memory=1024,
                                implementation=hashlib.sha256(hashes.encode()).hexdigest(), python="3.13", seconds=120))
        app = self.enterContext(patch.object(launch.modal, "App")).return_value
        app.app_id = "ap-test"
        self.enterContext(patch.object(launch.modal, "Image"))
        self.enterContext(patch.object(launch.modal, "Volume"))
        controller = self.enterContext(patch.object(launch.modal, "Function")).from_name.return_value
        controller.hydrate.side_effect = launch.exception.NotFoundError()
        with self.assertRaises(launch.exception.NotFoundError):
            order.submit()
        controller.spawn.assert_not_called()
        self.assertEqual(self.say.call_args_list, [call("preparing"), call("deployed")])
        self.assertEqual(order.app_path.read_text(), app.app_id)
        self.assertIsNone(order.call)
        self.assertTrue(order.submitting.exists())

    def test_follow_after_a_launcher_upgrade_resolves_the_original_receipt_without_redeploying(self):
        order = self.write(dict(kind="report", identity=self.site, local="binding", implementation="older"))
        order.submitting.write_text("nonce")
        order.app_path.write_text("ap-original")
        receipt = {"call": "fc-original", "nonce": "nonce"}
        restore = self.enterContext(patch.object(launch.modal.FunctionCall, "from_id"))
        restore.return_value.get.return_value = {"nonce": "nonce", "report": {"rows": 4}}
        with patch.object(launch.Order, "submit") as submit, patch.object(launch.Order, "stop") as stop, \
                patch.object(launch.Order, "read", return_value=receipt):
            self.invoke("follow")
        submit.assert_not_called()
        stop.assert_called_once()
        restore.assert_called_once_with("fc-original")
        self.assertEqual(order.call, "fc-original")
        self.assertEqual(json.loads(order.result_path.read_text())["report"], {"rows": 4})

    def test_wrong_volume_receipt_cannot_recover_a_lost_call(self):
        self.order.submitting.write_text("nonce")
        receipt = {"call": "foreign", "nonce": "other"}
        with patch.object(self.order, "read", return_value=receipt):
            with self.assertRaisesRegex(RuntimeError, "unknown"):
                self.order.follow()
        self.assertIsNone(self.order.call)

    def test_outages_during_progress_and_receipt_reads_follow_only_the_original_call(self):
        self.order.submitting.write_text("nonce")
        receipt = {"call": "fc-original", "nonce": "nonce"}
        state = {"stage": "training", "seconds": 47, "line": "progress", "curve": {"total": 8}}
        read = self.enterContext(patch.object(self.order, "read"))
        read.side_effect = [
            launch.exception.ConnectionError(), receipt, state,
            TimeoutError(), launch.exception.ServiceError(), state,
            ConnectionResetError(), receipt,
        ]
        restore = self.enterContext(patch.object(launch.modal.FunctionCall, "from_id"))
        restore.return_value.get.side_effect = [TimeoutError(), launch.exception.TimeoutError(), {"nonce": "nonce"}]
        submit = self.enterContext(patch.object(self.order, "submit"))
        stop = self.enterContext(patch.object(self.order, "stop"))
        with patch.object(launch.time, "sleep"):
            self.order.follow()
        submit.assert_not_called()
        restore.assert_called_once_with("fc-original")
        self.assertEqual(self.order.call, "fc-original")
        self.assertEqual(self.say.call_args_list, [
            call("unreachable"), call("submitted"), call(**state),
            call("unreachable"), call(**state), call("unreachable"), call("finished"),
        ])
        stop.assert_called_once()
        self.assertEqual(json.loads(self.order.result_path.read_text()), {})

    def test_expired_output_uses_the_saved_result_and_checks_the_original_receipt(self):
        self.order.call_path.write_text("fc-original")
        self.order.submitting.write_text("nonce")
        read = self.enterContext(patch.object(self.order, "read"))
        read.side_effect = [{"nonce": "nonce", "seconds": 43}, {"call": "fc-original", "nonce": "nonce"}]
        restore = self.enterContext(patch.object(launch.modal.FunctionCall, "from_id"))
        restore.return_value.get.side_effect = [launch.exception.OutputExpiredError()]
        with patch.object(self.order, "stop") as stop:
            self.order.follow()
        self.assertEqual(read.call_args_list, [call("result.json"), call("receipt.json")])
        self.assertEqual(json.loads(self.order.result_path.read_text()), {"seconds": 43})
        stop.assert_called_once()

    def test_an_extended_outage_preserves_the_order_for_explicit_follow(self):
        self.order.call_path.write_text("fc-original")
        restore = self.enterContext(patch.object(launch.modal.FunctionCall, "from_id"))
        restore.return_value.get.side_effect = launch.exception.ConnectionError()
        with patch.object(launch.time, "monotonic", side_effect=[0, 0, launch.AROUND]), \
                patch.object(launch.time, "sleep") as sleep, self.assertRaises(launch.exception.ConnectionError):
            self.order.follow()
        sleep.assert_called_once_with(launch.POLL_SECONDS)
        self.say.assert_called_once_with("unreachable")
        self.assertEqual(self.order.call, "fc-original")
        self.assertFalse(self.order.result_path.exists())
        self.lookup.assert_not_called()

    def test_denied_volume_read_stops_following_immediately(self):
        self.order.submitting.write_text("nonce")
        with patch.object(self.order, "read", side_effect=launch.exception.PermissionDeniedError()) as read, \
                self.assertRaises(launch.exception.PermissionDeniedError):
            self.order.follow()
        read.assert_called_once_with("receipt.json")
        self.say.assert_not_called()
        self.lookup.assert_not_called()

    def test_order_cannot_accept_another_calls_result(self):
        self.order.submitting.write_text("nonce")
        self.order.call_path.write_text("fc-swapped")
        with patch.object(launch.modal.FunctionCall, "from_id") as from_id:
            from_id.return_value.get.return_value = {"nonce": "other", "report": {}}
            with self.assertRaisesRegex(RuntimeError, "does not match"):
                self.order.follow()
        self.assertFalse(self.order.result_path.exists())
        self.lookup.assert_not_called()


if __name__ == "__main__":
    unittest.main()
