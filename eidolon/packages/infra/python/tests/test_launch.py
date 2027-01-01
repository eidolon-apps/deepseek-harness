"""Check launcher failure and recovery with the bundled SDK. No site call or data processing."""

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, call, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "train"))
import launch


HASHES = "".join(hashlib.sha256(Path(launch.__file__).with_name(name).read_bytes()).hexdigest() for name in launch.HOSTED)
#: The fields of an order that few tests look at.
REST = dict(
    volume="test", seconds=120, python="3.13", spec={}, logLimit=100, environment=[], added=[], gpus=0, cpu=1, memory=1024,
    controlCpu=1, controlMemory=1024, files=[], uses=[], checkpointsOf=[], implementation=hashlib.sha256(HASHES.encode()).hexdigest(),
)


class Launcher(unittest.TestCase):
    def setUp(self):
        self.path = Path(self.enterContext(tempfile.TemporaryDirectory())) / "run-1.json"
        self.site = {"workspace": "test"}
        self.identity = self.enterContext(patch.object(launch, "identity", return_value=self.site))
        self.lookup = self.enterContext(patch.object(launch.modal.App, "lookup"))
        self.say = self.enterContext(patch.object(launch, "say"))
        self.app = Mock(app_id=None)
        self.order = self.write()

    def write(self, **fields):
        self.path.write_text(json.dumps(dict(app="synthetic-app", run="run-1", local="binding", identity=self.site, **{**REST, **fields})))
        return launch.Order(self.path)

    def invoke(self, command):
        with patch.object(sys, "argv", ["launch.py", command, str(self.path)]):
            launch.main()

    def result(self):
        return json.loads(self.order.result_path.read_text())

    def test_every_failed_deployment_without_an_app_ends_the_order_once(self):
        build = Mock()
        build.from_id.return_value.logs.fetch.return_value = [Mock(message="step 1\n"), Mock(message="No matching distribution")]
        self.enterContext(patch.object(launch.modal, "Image", build))
        self.lookup.side_effect = launch.exception.NotFoundError()
        for error, reason in [
            (launch.exception.PermissionDeniedError(), "denied"), (launch.exception.ResourceExhaustedError(), "denied"),
            (launch.exception.ImageBuildError("failed", "im-1"), "setup"), (ValueError(), "platform"),
        ]:
            with self.subTest(reason=reason), tempfile.TemporaryDirectory() as folder:
                self.path = Path(folder) / "run-1.json"
                self.order = self.write()
                self.order.submitting.write_text("nonce")
                self.app.deploy.side_effect = error
                self.assertFalse(self.order.deploy(self.app))
                self.assertFalse(self.order.submitting.exists())
                with patch.object(launch.Order, "submit") as submit:
                    self.invoke("start")
                    self.invoke("follow")
                    submit.assert_not_called()
                self.assertEqual(self.result()["failure"]["reason"], reason)
                log = self.path.with_suffix(".log")
                self.assertEqual(log.exists() and "No matching distribution" in log.read_text(), reason == "setup")
                self.say.assert_called_with("finished")
                self.invoke("stop")

    def test_an_app_that_a_failed_deployment_left_behind_is_stopped(self):
        self.order.submitting.write_text("nonce")
        self.app.deploy.side_effect = launch.exception.ServiceError()
        with patch.object(self.order, "stop") as stop:
            self.assertFalse(self.order.deploy(self.app))
        stop.assert_called_once()
        self.assertTrue(self.order.denied.exists())
        self.assertFalse(self.order.app_path.exists())

    def test_an_unreachable_site_keeps_the_order_open_until_it_answers(self):
        self.order.submitting.write_text("nonce")
        self.app.deploy.side_effect = launch.exception.ConnectionError()
        self.lookup.side_effect = launch.exception.ConnectionError()
        with patch.object(launch.time, "monotonic", side_effect=[0, launch.AROUND]), self.assertRaises(launch.exception.ConnectionError):
            self.order.deploy(self.app)
        self.assertTrue(self.order.submitting.exists())
        self.assertFalse(self.order.denied.exists())
        self.lookup.side_effect = launch.exception.NotFoundError()
        self.invoke("follow")
        self.assertEqual(self.result()["failure"]["reason"], "interrupted")
        self.assertFalse(self.order.submitting.exists())

    def test_a_launcher_that_ended_before_the_deployment_leaves_an_order_that_follow_and_stop_can_close(self):
        self.lookup.side_effect = launch.exception.NotFoundError()
        for command, begun in (("follow", True), ("follow", False), ("stop", True)):
            with self.subTest(command=command, begun=begun):
                for path in (self.order.denied, self.order.stopping, self.order.result_path):
                    path.unlink(missing_ok=True)
                if begun:
                    self.order.submitting.write_text("nonce")
                with patch.object(launch.Order, "submit") as submit:
                    self.invoke(command)
                submit.assert_not_called()
                # A submission that still runs elsewhere sees this marker and does not continue.
                self.assertTrue(self.order.stopping.exists())
                self.assertFalse(self.order.submitting.exists())
                if command == "follow":
                    self.assertEqual(self.result()["failure"]["reason"], "interrupted")

    def test_a_missing_package_is_named_with_what_to_change(self):
        build = Mock()
        fetch = build.from_id.return_value.logs.fetch
        self.enterContext(patch.object(launch.modal, "Image", build))
        failed, order = launch.exception.ImageBuildError("failed", "im-1"), {"python": "3.13", "spec": {}, "buildSeconds": 120, "logLimit": 10}
        command = "RUN " + launch.install(["numpy==1.26.4"], None, 120)
        unavailable = "ERROR: No matching distribution found for numpy==1.26.4\n"
        for log, note in [
            ("eidolon-build late numpy==1.26.4", "numpy==1.26.4 has no ready-made package for Python 3.13, and building it from source took longer than 120 s."),
            ("eidolon-build failed numpy==1.26.4", "numpy==1.26.4 has no ready-made package for Python 3.13, and building it from source failed."),
            ("ERROR: No matching distribution found for antlr4-python3-runtime==4.9.*", "antlr4-python3-runtime==4.9.* has no ready-made package for Python 3.13. If another package needs it,"),
        ]:
            with self.subTest(log=log):
                fetch.return_value = [Mock(message=command + "\n" + unavailable + log + "\nexit code: 1")]
                self.assertIn("\n[Eidolon] " + note, launch.refusal(failed, order)["detail"])
        fetch.return_value = [Mock(message=command + "\nERROR: ResolutionImpossible")]
        self.assertEqual(launch.refusal(failed, order), {"error": "setup", "detail": "Impossible"})

    def test_only_a_package_without_a_ready_made_version_is_built_from_source(self):
        """Runs the real command with stand-ins for pip and timeout."""
        with tempfile.TemporaryDirectory() as folder:
            tools, calls, wheels = Path(folder, "bin"), Path(folder, "calls"), Path(folder, "wheels")
            tools.mkdir()
            (tools / "python").write_text(f"""#!/bin/sh
shift 2; echo "$*" >> {calls}
case "$1 $*" in
  "install "*--find-links*) exit 0;;
  "install "*jieba*|"install "*numpy*|"install "*broken*) exit 1;;
  "download "*jieba*|"download "*numpy*|"download "*broken*) exit 1;;
  "wheel "*numpy*) exit 124;;
  "wheel "*broken*) exit 1;;
esac
""")
            (tools / "timeout").write_text(f'#!/bin/sh\necho "timeout $1 $2" >> {calls}\nshift 2; exec "$@"\n')
            for tool in tools.iterdir():
                tool.chmod(0o755)
            self.enterContext(patch.object(launch, "WHEELS", str(wheels)))

            def run(*packages):
                calls.write_text("")
                wheels.mkdir(exist_ok=True)
                ended = subprocess.run(["/bin/sh", "-c", launch.install(packages, "https://index.test", 120)], capture_output=True, text=True,
                                       env={"PATH": f"{tools}:/usr/bin:/bin"}, check=False)
                return ended.returncode, ended.stdout, calls.read_text().splitlines()

            ready = "--extra-index-url https://index.test --only-binary=:all:"
            self.assertEqual(run("torch==2.9.1"), (0, "", [f"install torch==2.9.1 {ready}"]))
            code, _, steps = run("torch==2.9.1", "jieba==0.42.1")
            self.assertEqual(code, 0)
            self.assertFalse(wheels.exists())
            self.assertEqual(steps, [
                f"install jieba==0.42.1 torch==2.9.1 {ready}", f"download jieba==0.42.1 --no-deps --dest {wheels} {ready}",
                "timeout --kill-after=5 120", f"wheel jieba==0.42.1 --no-deps --wheel-dir {wheels} --extra-index-url https://index.test",
                f"download torch==2.9.1 --no-deps --dest {wheels} {ready}", f"install jieba==0.42.1 torch==2.9.1 {ready} --find-links {wheels}",
            ])
            self.assertEqual(run("numpy==1.26.4", "scikit-learn==1.4.2")[:2], (1, "eidolon-build late numpy==1.26.4\n"))
            self.assertEqual(run("broken==1.0")[:2], (1, "eidolon-build failed broken==1.0\n"))

    def test_a_submission_the_site_never_received_is_closed_by_stopping_its_app(self):
        self.order.submitting.write_text("nonce")
        self.order.app_path.write_text("ap-1")
        self.enterContext(patch.object(self.order, "read", return_value=None))
        waiting = self.enterContext(patch.object(self.order, "busy", side_effect=[True, False, False, False]))
        self.enterContext(patch.object(launch.time, "sleep"))
        self.enterContext(patch.object(self.order, "query", side_effect=lambda fetch, *args: fetch(*args)))
        self.enterContext(patch.object(launch.time, "monotonic", side_effect=[0, 10, launch.IDLE_SECONDS]))
        with patch.object(self.order, "stop") as stop, patch.object(launch.modal.FunctionCall, "from_id") as call_of:
            self.order.follow()
        self.assertEqual(waiting.call_count, 4)
        stop.assert_called_once()
        call_of.assert_not_called()
        self.assertEqual(self.result()["failure"]["reason"], "platform")

    def test_only_one_process_decides_about_a_submission(self):
        other = launch.Order(self.path)
        with self.order.submission(), patch.object(launch.time, "sleep", side_effect=InterruptedError), \
                self.assertRaises(InterruptedError), other.submission():
            self.fail("both processes hold the order")
        with other.submission():
            pass

    def test_remote_failures_are_outcomes_and_not_launcher_errors(self):
        call_of = Mock()
        for error, reason in [
            (launch.exception.InternalFailure("Container stopped unexpectedly."), "memory"), (launch.exception.FunctionTimeoutError(), "timeout"),
            (launch.exception.OutputExpiredError(), "lost"), (launch.exception.NotFoundError(), "lost"),
            (launch.exception.InputCancellation(), "platform"), (OSError("remote"), "platform"),
        ]:
            call_of.get.side_effect = error
            with self.subTest(reason=reason), patch.object(self.order, "read", return_value=None):
                self.assertEqual(self.order.poll(call_of, "result.json"), {"error": reason})
        for error in (launch.exception.AuthError(), launch.exception.ServiceError(), ConnectionResetError()):
            call_of.get.side_effect = error
            with self.subTest(error=type(error)), self.assertRaises(type(error)):
                self.order.poll(call_of, "result.json")

    def test_an_app_the_site_has_forgotten_can_still_be_closed(self):
        self.order.app_path.write_text("ap-old")
        self.order.call_path.write_text("fc-old")
        self.lookup.side_effect = launch.exception.NotFoundError()
        self.invoke("stop")
        receipt = json.loads(self.path.with_suffix(".release.json").read_text())
        self.assertEqual((receipt["app"], receipt["call"], receipt["forgotten"]), ("ap-old", "fc-old", True))
        self.say.assert_called_with("stopped")

    def test_a_state_file_the_program_damaged_does_not_end_the_tracking(self):
        for text in ("{", "[]", '{"stage": 3}', "[" * 100_000):
            with self.subTest(text=text[:20]), patch.object(self.order, "blocks", return_value=[text.encode()]):
                self.assertIsNone(self.order.snapshot("work/progress.json"))
        with patch.object(launch.modal.Volume, "from_name") as volume:
            volume.return_value.read_file.return_value = iter([b"x" * 10] * 10)
            self.assertEqual(len(b"".join(self.order.blocks("work/progress.json", 25))), 25)

    def test_a_file_written_again_during_the_read_is_read_again(self):

        def replaced():
            yield b"{"
            raise launch.exception.ExecutionError("409 Conflict")

        with patch.object(launch.modal.Volume, "from_name") as volume, patch.object(launch.time, "sleep"):
            read = volume.return_value.read_file
            read.side_effect = lambda name: replaced()
            self.assertIsNone(self.order.snapshot("work/progress.json"))
            read.side_effect = [replaced(), iter([b'{"nonce": "a"}'])]
            self.assertEqual(self.order.query(self.order.read, "receipt.json"), {"nonce": "a"})

    def test_an_unreadable_state_keeps_the_last_known_one(self):
        states = [{"stage": "executing", "seconds": 3}, None, {"stage": "executing", "seconds": 9}]
        with patch.object(launch.modal.FunctionCall, "from_id"), patch.object(self.order, "snapshot", side_effect=states), \
                patch.object(self.order, "poll", side_effect=[launch._PENDING] * 3 + [{"done": True}]):
            self.assertEqual(self.order.wait("fc-1", "result.json", "work/progress.json"), {"done": True})
        self.assertEqual([call.args[0] for call in self.say.call_args_list], ["executing", "executing"])

    def test_a_queued_call_reports_each_minute_since_it_was_submitted(self):
        self.order.call_path.write_text("fc-1")
        os.utime(self.order.call_path, (1_000, 1_000))
        with patch.object(launch.modal.FunctionCall, "from_id"), patch.object(self.order, "snapshot", return_value=None), \
                patch.object(self.order, "poll", side_effect=[launch._PENDING] * 4 + [{"done": True}]), \
                patch.object(launch.time, "time", side_effect=[1_010, 1_059, 1_061, 1_400]):
            self.assertEqual(self.order.wait("fc-1", "worker.json"), {"done": True})
        self.assertEqual([call.kwargs["minutes"] for call in self.say.call_args_list], [0, 1, 6])

    def test_a_stop_is_only_reported_after_the_site_confirms_that_nothing_runs(self):
        self.order.app_path.write_text("ap-owned")
        app = self.lookup.return_value
        app.app_id, app.info.return_value.description, app.info.return_value.lifecycle.state.name = "ap-owned", "another-app", "STOPPED"
        with self.assertRaisesRegex(RuntimeError, "does not match"):
            self.invoke("stop")
        app.stop.assert_not_called()
        self.say.assert_not_called()
        app.info.return_value.description = "synthetic-app"
        with patch.object(launch, "live_tasks", side_effect=[1, 0]), patch.object(launch.time, "sleep"), \
                patch.object(launch.Order, "download", side_effect=FileNotFoundError()):
            self.invoke("stop")
        app.stop.assert_called_once()
        self.say.assert_called_with("stopped")

    def test_stop_before_submission_does_not_touch_an_unrelated_app(self):
        self.invoke("stop")
        self.lookup.assert_not_called()
        self.assertTrue(self.order.stopping.exists())
        self.say.assert_called_once_with("stopped")

    def test_cancellation_during_deployment_never_sends_the_files(self):
        order = self.write()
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

    def test_a_busy_site_is_asked_again_with_growing_pauses_until_the_deadline(self):
        busy = [launch.exception.ResourceExhaustedError(), launch.exception.InternalError(), launch.exception.ServiceError(), ConnectionResetError()]
        pause = self.enterContext(patch.object(launch.time, "sleep"))
        self.assertEqual(self.order.query(Mock(side_effect=[*busy, "answer"])), "answer")
        self.assertEqual(pause.call_args_list, [call(5), call(10), call(20), call(30)])
        self.say.assert_called_once_with("unreachable")
        clock = iter(range(0, 10_000, 100))
        self.enterContext(patch.object(launch.time, "monotonic", side_effect=lambda: next(clock)))
        endless = Mock(side_effect=launch.exception.ResourceExhaustedError())
        with self.assertRaises(launch.exception.ResourceExhaustedError):
            self.order.query(endless)
        self.assertEqual(endless.call_count, 3)

    def test_saved_results_are_copied_only_when_they_match_their_receipt(self):
        content = {"run-1/outputs/a.txt": b"alpha", "run-1/outputs/model/b.bin": b"beta" * 100}
        volume = self.enterContext(patch.object(launch.modal.Volume, "from_name")).return_value

        def read(name):
            if name not in content:
                raise FileNotFoundError(name)
            return iter([content[name][:3], content[name][3:]])

        volume.read_file.side_effect = read
        rows = [{"path": name.removeprefix("run-1/outputs/"), "bytes": len(data), "digest": hashlib.sha256(data).hexdigest()} for name, data in content.items()]
        self.write(files=rows)
        self.invoke("fetch")
        self.say.assert_called_with("finished")
        self.assertEqual([self.path.with_name(str(index)).read_bytes() for index in range(2)], list(content.values()))
        for wrong in ({**rows[0], "digest": "0" * 64}, {**rows[0], "bytes": 4}, {**rows[0], "path": "gone"}):
            with self.subTest(wrong=wrong):
                self.write(files=[wrong])
                self.invoke("fetch")
                self.say.assert_called_with("missing")
        volume.with_mount_options.assert_not_called()

    def test_a_configured_model_hub_also_serves_the_large_files(self):
        self.assertEqual(launch.mirror("https://hub.test"), {"HF_ENDPOINT": "https://hub.test", "HF_HUB_DISABLE_XET": "1"})
        self.assertEqual(launch.mirror(None), {})

    def test_workspace_switch_stops_all_operations(self):
        self.identity.return_value = {"workspace": "different"}
        for command in ("start", "follow", "stop", "fetch"):
            with self.subTest(command=command), self.assertRaisesRegex(RuntimeError, "approved"):
                self.invoke(command)
        self.assertFalse(self.order.stopping.exists())
        self.lookup.assert_not_called()

    def test_controller_lookup_failure_preserves_deployment_without_submitting_inputs(self):
        order = self.write()
        app = self.enterContext(patch.object(launch.modal, "App")).return_value
        app.app_id = "ap-test"
        self.enterContext(patch.object(launch.modal, "Image"))
        self.enterContext(patch.object(launch.modal, "Volume"))
        controller = self.enterContext(patch.object(launch.modal, "Function")).from_name.return_value
        controller.hydrate.side_effect = launch.exception.NotFoundError()
        with self.assertRaises(launch.exception.NotFoundError):
            order.submit()
        controller.spawn.assert_not_called()
        self.assertEqual(self.say.call_args_list, [call("installing"), call("deployed")])
        self.assertEqual(order.app_path.read_text(), app.app_id)
        self.assertIsNone(order.call)
        self.assertTrue(order.submitting.exists())

    def test_follow_after_a_launcher_upgrade_resolves_the_original_receipt_without_redeploying(self):
        order = self.write(implementation="older")
        order.submitting.write_text("nonce")
        order.app_path.write_text("ap-original")
        receipt = {"call": "fc-original", "nonce": "nonce"}
        restore = self.enterContext(patch.object(launch.modal.FunctionCall, "from_id"))
        restore.return_value.get.return_value = {"nonce": "nonce", "failure": {"reason": "lost"}}
        with patch.object(launch.Order, "submit") as submit, patch.object(launch.Order, "stop") as stop, \
                patch.object(launch.Order, "read", return_value=receipt):
            self.invoke("follow")
        submit.assert_not_called()
        stop.assert_called_once()
        restore.assert_called_once_with("fc-original")
        self.assertEqual(order.call, "fc-original")
        self.assertEqual(json.loads(order.result_path.read_text())["failure"], {"reason": "lost"})

    def test_wrong_volume_receipt_cannot_recover_a_lost_call(self):
        self.order.submitting.write_text("nonce")
        self.order.app_path.write_text("ap-original")
        receipt = {"call": "foreign", "nonce": "other"}
        with patch.object(self.order, "read", return_value=receipt):
            with self.assertRaisesRegex(RuntimeError, "unknown"):
                self.order.follow()
        self.assertIsNone(self.order.call)

    def test_outages_during_progress_and_receipt_reads_follow_only_the_original_call(self):
        self.order.submitting.write_text("nonce")
        self.order.app_path.write_text("ap-original")
        receipt = {"call": "fc-original", "nonce": "nonce"}
        read = self.enterContext(patch.object(self.order, "read"))
        read.side_effect = [launch.exception.ConnectionError(), receipt, ConnectionResetError(), receipt]
        restore = self.enterContext(patch.object(launch.modal.FunctionCall, "from_id"))
        restore.return_value.get.side_effect = [TimeoutError(), launch.exception.TimeoutError(), {"nonce": "nonce", "failure": {"reason": "lost"}}]
        submit = self.enterContext(patch.object(self.order, "submit"))
        stop = self.enterContext(patch.object(self.order, "stop"))
        with patch.object(launch.time, "sleep"):
            self.order.follow()
        submit.assert_not_called()
        restore.assert_called_once_with("fc-original")
        self.assertEqual(self.order.call, "fc-original")
        self.assertEqual(self.say.call_args_list, [
            call("unreachable"), call("submitted"), call("queued", minutes=0), call("unreachable"), call("finished"),
        ])
        stop.assert_called_once()
        self.assertEqual(self.result()["failure"], {"reason": "lost"})

    def test_expired_output_uses_the_saved_result_and_checks_the_original_receipt(self):
        self.order.call_path.write_text("fc-original")
        self.order.submitting.write_text("nonce")
        read = self.enterContext(patch.object(self.order, "read"))
        read.side_effect = [{"nonce": "nonce", "failure": {"reason": "lost"}}, {"call": "fc-original", "nonce": "nonce"}]
        restore = self.enterContext(patch.object(launch.modal.FunctionCall, "from_id"))
        restore.return_value.get.side_effect = [launch.exception.OutputExpiredError()]
        with patch.object(self.order, "stop") as stop:
            self.order.follow()
        self.assertEqual(read.call_args_list, [call("worker.json"), call("receipt.json")])
        self.assertEqual(self.result()["failure"], {"reason": "lost"})
        stop.assert_called_once()

    def test_an_extended_outage_preserves_the_order_for_explicit_follow(self):
        self.order.call_path.write_text("fc-original")
        restore = self.enterContext(patch.object(launch.modal.FunctionCall, "from_id"))
        restore.return_value.get.side_effect = launch.exception.ConnectionError()
        self.order.order["seconds"] = 7200
        with patch.object(launch.time, "monotonic", side_effect=[0, launch.AROUND, 7200]), \
                patch.object(launch.time, "sleep") as sleep, self.assertRaises(launch.exception.ConnectionError):
            self.order.follow()
        sleep.assert_called_once_with(launch.POLL_SECONDS)
        self.say.assert_called_once_with("unreachable")
        self.assertEqual(self.order.call, "fc-original")
        self.assertFalse(self.order.result_path.exists())
        self.lookup.assert_not_called()

    def test_denied_volume_read_stops_following_immediately(self):
        self.order.submitting.write_text("nonce")
        self.order.app_path.write_text("ap-original")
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
            from_id.return_value.get.return_value = {"nonce": "other", "worker": "fc-2"}
            with self.assertRaisesRegex(RuntimeError, "does not match"):
                self.order.follow()
        self.assertFalse(self.order.result_path.exists())
        self.lookup.assert_not_called()


if __name__ == "__main__":
    unittest.main()
