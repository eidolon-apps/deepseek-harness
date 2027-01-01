"""The trial protocol against a local folder that stands in for the volume. Only small fixture programs run here."""

import base64
import contextlib
import hashlib
import importlib.util
import json
import shutil
import sys
import tempfile
import textwrap
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "train"))
import worker


def sha(data):
    return hashlib.sha256(data).hexdigest()


class Volume:
    """Commits at once. Copies inside the volume behave like `cp -r` to a new name."""

    def __init__(self, root):
        self.root, self.copies, self.groups = root, [], []

    def commit(self):
        pass

    reload = commit

    def with_mount_options(self, **options):
        return options

    def copy_files(self, sources, target, recursive):
        for source in sources:
            origin, place = self.root / source, self.root / target
            (shutil.copytree if origin.is_dir() else shutil.copyfile)(origin, place)
        self.copies.append(target)

    def read_file(self, name):
        data = (self.root / name).read_bytes()
        return iter([data[:2], data[2:]])

    def listdir(self, folder):
        return [SimpleNamespace(path=f"{folder}/{entry.name}") for entry in (self.root / folder).iterdir()]

    @contextlib.contextmanager
    def batch_upload(self, force):
        batch = Mock()
        yield batch
        self.groups.append([])
        for data, name in (call.args for call in batch.put_file.call_args_list):
            (self.root / name).parent.mkdir(exist_ok=True)
            (self.root / name).write_bytes(data.read())
            self.groups[-1].append(name)


class Site(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory())).resolve()
        self.volume = Volume(self.root)
        self.modal = Mock()
        self.modal.is_local.return_value = False
        self.modal.current_function_call_id.return_value = "fc-admit"
        self.modal.Volume.from_name.return_value = self.volume
        self.program = self.modal.Function.from_name.return_value
        self.program.spawn.return_value.object_id = "fc-worker"
        self.enterContext(patch.dict(sys.modules, modal=self.modal))
        self.enterContext(patch.object(worker, "RESULTS", str(self.root)))
        self.enterContext(patch.object(worker, "OBSERVE", 0.05))
        self.enterContext(patch.object(worker, "GRACE", 0.5))

    def order(self, program, outputs=("metrics.json",), run="trial-1", seconds=20, **more):
        spec = {"entry": "main.py", "outputs": list(outputs), "seconds": seconds, "gpus": 0, **more.pop("spec", {})}
        data = textwrap.dedent(program).encode()
        files = {"main.py": data, **more.pop("files", {})}
        return {
            "app": "app", "run": run, "volume": "vol", "nonce": "nonce", "spec": spec, "logLimit": 4096, "artifactLimit": 1 << 20,
            "receiptLimit": 1 << 16, "uses": [], "checkpointsOf": [], "staged": list(files), "files": [{"file": name, "content": base64.b64encode(data).decode(), "digest": sha(data)} for name, data in files.items()], **more,
        }

    def play(self, order):
        """Admit, run and accept one order the way the site calls them."""
        admitted = worker.run(order)
        self.assertEqual(admitted, {"nonce": "nonce", "worker": "fc-worker"})
        ended = self.work(order)
        return worker.run(order, ended)

    def work(self, order):
        with patch.object(worker, "WORK", str(self.root / order["run"] / "work")):
            return worker.execute(*self.program.spawn.call_args.args)

    def text(self, name):
        return (self.root / name).read_text()


class Worker(Site):
    def test_a_program_leaves_metrics_curves_samples_and_a_folder(self):
        result = self.play(self.order("""
            import json, os
            from pathlib import Path
            assert not [name for name in os.environ if name.startswith("MODAL_")]
            out = Path(os.environ["EIDOLON_OUTPUT_DIR"])
            assert out.resolve() == Path("outputs").resolve() and Path("data/rows.txt").read_text() == "rows"
            assert float(os.environ["EIDOLON_DEADLINE"]) > 0 and int(os.environ["EIDOLON_SECONDS"]) == 20
            (out / "model/nested").mkdir(parents=True)
            (out / "model/epoch=1.ckpt").write_text("weights")
            (out / "model/nested/config.json").write_text("{}")
            (out / "model/link").symlink_to("/etc/hosts")
            (out / "model/\\u202egpj.bin").write_text("disguised")
            (out / "scratch.txt").write_text("private")
            with open("outputs/metrics.jsonl", "w") as log:
                for step in range(1000):
                    print(json.dumps({"step": step, "loss": 1 / (step + 1), "note": "text", "bad": float("nan")}), file=log)
                log.write(json.dumps({"step": 1000, "loss": 0.5}))
            with open("outputs/samples.jsonl", "w") as rows:
                print(json.dumps({"input": "2+2", "reference": 4, "outputs": {"base": "5", "tuned": "4"}}), file=rows)
                print(json.dumps({"input": ["chat"], "outputs": "one answer"}), file=rows)
                print("not json", file=rows)
            Path("outputs/metrics.json").write_text(json.dumps({"loss": 0.5, "model": "small", "done": True}))
            print("finished \\x1b[31mwell\\x1b[0m")
        """, ["metrics.json", "model/"], files={"data/rows.txt": b"rows"}))
        self.assertNotIn("failure", result)
        manifest = result["result"]
        self.assertEqual([(row["path"], row["bytes"]) for row in manifest["files"]], [("metrics.json", 45), ("model/epoch=1.ckpt", 7), ("model/nested/config.json", 2)])
        self.assertEqual(manifest["files"][1]["digest"], sha(b"weights"))
        self.assertEqual((manifest["metrics"], manifest["missing"], manifest["samples"]), ([{"name": "loss", "value": 0.5}], [], 2))
        [series] = manifest["series"]
        self.assertEqual((series["name"], series["points"][0], series["points"][-1]), ("loss", {"step": 0, "value": 1.0}, {"step": 1000, "value": 0.5}))
        self.assertTrue(100 <= len(series["points"]) <= worker.MAX_POINTS)
        rows = [json.loads(line) for line in self.text("trial-1/samples.jsonl").splitlines()]
        self.assertEqual(rows[0], {"input": "2+2", "reference": "4", "outputs": [{"name": "base", "text": "5"}, {"name": "tuned", "text": "4"}]})
        self.assertEqual(rows[1], {"input": '["chat"]', "outputs": [{"name": "output", "text": "one answer"}]})
        self.assertTrue(result["log"].startswith("finished well\n"))
        for part in ("'model', 'done'", "model/link", "scratch.txt", "1 rows were over the limit"):
            self.assertIn(part, result["log"])
        self.assertFalse(any((self.root / "trial-1/work" / name).exists() for name in ("files", "inputs", "outputs", "checkpoints")))

    def test_samples_show_the_pictures_sound_and_video_that_the_run_saved(self):
        result = self.play(self.order("""
            import json
            from pathlib import Path
            for name in ("before.png", "walk.mp4", "notes.txt", "undeclared.png"):
                Path("outputs/" + name).write_text(name)
            rows = [
                {"input": {"file": "before.png"}, "reference": {"file": "./outputs/before.png"}, "outputs": {"new": {"file": "outputs/walk.mp4"}, "old": "fell"}},
                {"input": "walk", "outputs": {"file": "walk.mp4"}},
                {"input": {"file": "notes.txt"}, "outputs": {"new": {"file": "undeclared.png"}, "old": {"file": "../secret.png"}}},
                {"input": {"file": "before.png", "more": 1}, "outputs": "text"},
            ]
            Path("outputs/samples.jsonl").write_text("\\n".join(map(json.dumps, rows)))
        """, ["before.png", "walk.mp4", "notes.txt"]))
        rows = [json.loads(line) for line in self.text("trial-1/samples.jsonl").splitlines()]
        self.assertEqual(rows[0], {"input": "before.png", "inputFile": "before.png", "reference": "before.png", "referenceFile": "before.png", "outputs": [
            {"name": "new", "text": "walk.mp4", "file": "walk.mp4"}, {"name": "old", "text": "fell"}]})
        self.assertEqual(rows[1]["outputs"], [{"name": "output", "text": "walk.mp4", "file": "walk.mp4"}])
        self.assertEqual(rows[2], {"input": "notes.txt", "outputs": [{"name": "new", "text": "undeclared.png"}, {"name": "old", "text": "../secret.png"}]})
        self.assertNotIn("inputFile", rows[3])
        self.assertIn("samples.jsonl names files that cannot be shown: undeclared.png, ../secret.png, notes.txt.", result["log"])

    def test_a_failing_program_keeps_its_reason_output_and_earlier_files(self):
        result = self.play(self.order("""
            from pathlib import Path
            Path("outputs/part.bin").write_text("partial")
            for step in range(3): print("step", step, end="\\r")
            print()
            raise ValueError("wrong column")
        """, ["metrics.json", "part.bin"]))
        self.assertEqual(result["failure"], {"reason": "program", "exitCode": 1})
        self.assertEqual((result["result"]["missing"], [row["path"] for row in result["result"]["files"]]), (["metrics.json"], ["part.bin"]))
        self.assertTrue(result["log"].startswith("step 2\nTraceback"))
        self.assertIn("ValueError: wrong column", result["log"])
        self.assertTrue((self.root / "trial-1/work/checkpoints").is_dir())

    def test_a_program_below_outputs_runs_and_is_not_a_result(self):
        order = self.order("raise SystemExit(9)", outputs=("metrics.json", "model/"), spec={"entry": "outputs/tools/main.py"}, files={
            "outputs/tools/main.py": b"import helper, json\njson.dump({'score': helper.value()}, open('outputs/metrics.json', 'w'))\n"
                                     b"import os; os.mkdir('outputs/model'); open('outputs/model/a', 'w').write('a'); open('outputs/extra', 'w').write('x')",
            "outputs/tools/helper.py": b"def value():\n    return float(open('main.py').read()[-2])",
        })
        result = self.play(order)
        self.assertEqual([row["path"] for row in result["result"]["files"]], ["metrics.json", "model/a"])
        self.assertEqual(result["result"]["metrics"], [{"name": "score", "value": 9.0}])
        self.assertIn("does not declare them: extra.", result["log"])
        self.assertNotIn("tools", result["log"])

    def test_a_failed_model_download_names_the_setting_behind_it(self):
        failing = "print('Connection to huggingface.co timed out'); raise SystemExit(1)"
        for more, note in [
            ({}, "without internet access"), ({"spec": {"network": True}}, "No model download address"),
            ({"spec": {"network": True}, "modelHub": "https://hub.test"}, None),
        ]:
            with self.subTest(note=note):
                log = self.play(self.order(failing, run=f"trial-{len(more)}", **more))["log"]
                self.assertIn(note, log) if note else self.assertNotIn("[Eidolon]", log)
        self.assertNotIn("[Eidolon]", self.play(self.order("raise SystemExit('KeyError')", run="trial-9"))["log"])

    def test_a_killed_program_differs_from_a_terminated_container(self):
        killed = self.play(self.order("import os, signal; os.kill(os.getpid(), signal.SIGKILL)"))
        self.assertEqual(killed["failure"], {"reason": "memory", "exitCode": 137})
        self.assertIn("The program was killed because it ran out of memory.", killed["log"])

    def test_the_time_limit_first_asks_and_then_kills_every_process(self):
        result = self.play(self.order("""
            import signal, subprocess, sys, time
            from pathlib import Path
            def save(*_): Path("outputs/state.txt").write_text("saved"); print("saving", flush=True)
            signal.signal(signal.SIGTERM, save)
            subprocess.Popen([sys.executable, "-c", "import signal, time; signal.signal(15, signal.SIG_IGN); time.sleep(60)"])
            print("started", flush=True)
            while True: time.sleep(0.05)
        """, ["state.txt"], seconds=1))
        self.assertEqual(result["failure"], {"reason": "timeout"})
        self.assertEqual([row["path"] for row in result["result"]["files"]], ["state.txt"])
        self.assertTrue(result["log"].startswith("started\nsaving\n[Eidolon] The program was stopped at its time limit."))
        self.assertLess(result["seconds"], 8)

    def test_results_survive_a_killed_container_and_a_lost_answer(self):
        order = self.order("""
            from pathlib import Path
            Path("outputs/part.bin").write_text("partial")
        """, ["part.bin"])
        worker.run(order)
        ended = self.work(order)
        shutil.copytree(self.root, self.root / "copy", ignore=lambda *_: ["copy"])
        killed = worker.run(order, {"failure": {"reason": "memory"}})
        self.assertEqual(killed["failure"], {"reason": "memory"})
        self.assertEqual(killed["seconds"], ended["seconds"])
        self.assertIn("The container was terminated, usually because it ran out of memory.", killed["log"])
        self.assertEqual([row["path"] for row in killed["result"]["files"]], ["part.bin"])
        # Asking again returns the first answer.
        self.assertEqual(worker.run(order, ended), killed)
        with patch.object(worker, "RESULTS", str(self.root / "copy")):
            self.assertNotIn("failure", worker.run(order, {"expired": True}))

    def test_missing_unusable_or_oversized_results_fail_with_an_explanation(self):
        for program, outputs, missing, note in [
            ("pass", ["metrics.json"], ["metrics.json"], ""),
            ("open('outputs/metrics.json', 'w').write('[1]')", ["metrics.json"], ["metrics.json"], "must hold one JSON object"),
            ("open('outputs/a.bin', 'w').write('x' * (1 << 21))", ["a.bin"], ["a.bin"], "more than this workspace keeps"),
            ("import os; os.mkdir('outputs/model'); open('outputs/model/a', 'w').write('x')", ["model"], ["model"], 'Declare it as "model/"'),
            ("import os; os.mkdir('outputs/model')", ["model/"], ["model/"], "is empty"),
            ("import os; os.symlink('/etc/hosts', 'outputs/a.bin')", ["a.bin"], ["a.bin"], "is a link"),
            ("import os, pathlib; os.rmdir(pathlib.Path('outputs').resolve()); os.symlink('/etc', pathlib.Path('outputs').resolve())", ["hosts"], ["hosts"], "is a link"),
        ]:
            with self.subTest(program=program):
                shutil.rmtree(self.root / "trial-1", ignore_errors=True)
                result = self.play(self.order(program, outputs))
                self.assertEqual((result["failure"], result["result"]["missing"], result["result"]["files"]), ({"reason": "output"}, missing, []))
                self.assertIn(note, result["log"])

    def test_a_program_cannot_reach_its_receipt_or_change_how_it_ended(self):
        result = self.play(self.order("""
            import os
            from pathlib import Path
            work = Path(os.environ["EIDOLON_OUTPUT_DIR"]).parent
            (work / "progress.json").write_text('{"code": 0, "late": false, "stage": "done"}')
            (work / "progress.json.part").mkdir()
            raise SystemExit(3)
        """))
        self.assertEqual(result["failure"], {"reason": "program", "exitCode": 3})

    def test_earlier_results_are_checked_and_mounted_as_private_copies(self):
        first = self.play(self.order("""
            import os
            os.makedirs("outputs/model"); open("outputs/model/weights", "w").write("w"); open("outputs/score.txt", "w").write("s")
        """, ["model/", "score.txt"]))
        rows = first["result"]["files"]
        uses = [{"run": "trial-1", "path": "model/", "as": "base/model", "files": rows[:1]}, {"run": "trial-1", "path": "score.txt", "as": "score.txt", "files": rows[1:]}]
        program = """
            from pathlib import Path
            weights = Path("inputs/base/model/weights")
            assert weights.read_text() == "w" and Path("inputs/score.txt").read_text() == "s"
            weights.write_text("changed")
            Path("outputs/ok.txt").write_text("ok")
        """
        second = self.order(program, ["ok.txt"], "trial-2", uses=uses, spec={"uses": uses})
        self.assertNotIn("failure", self.play(second))
        self.assertEqual(self.text("trial-1/outputs/model/weights"), "w")
        (self.root / "trial-1/outputs/score.txt").write_text("x")
        self.program.spawn.reset_mock()
        changed = worker.run(self.order(program, ["ok.txt"], "trial-3", uses=uses, spec={"uses": uses}))
        self.assertEqual(changed["failure"], {"reason": "lost"})
        self.assertIn("score.txt of trial-1 no longer matches", changed["log"])
        self.program.spawn.assert_not_called()

    def test_a_retry_continues_from_the_checkpoints_of_the_last_attempt_that_has_some(self):
        program = """
            import os
            from pathlib import Path
            state = Path(os.environ["EIDOLON_CHECKPOINT_DIR"]) / "step"
            step = int(state.read_text()) if state.exists() else 0
            state.write_text(str(step + 1))
            assert step, "first attempt"
            Path("outputs/step.txt").write_text(str(step))
        """
        self.assertEqual(self.play(self.order(program, ["step.txt"]))["failure"]["reason"], "program")
        # The second attempt never reached the site.
        third = self.play(self.order(program, ["step.txt"], "trial-3", checkpointsOf=["trial-2", "trial-1"]))
        self.assertNotIn("failure", third)
        self.assertEqual(self.text("trial-3/outputs/step.txt"), "1")

    def test_a_repeated_admission_never_starts_the_program_twice(self):
        order = self.order("pass")
        self.program.spawn.side_effect = ConnectionError()
        with self.assertRaises(ConnectionError):
            worker.run(order)
        self.assertEqual(worker.run(order)["failure"], {"reason": "platform"})
        self.program.spawn.assert_called_once()
        self.program.spawn.side_effect = None
        order = self.order("pass", run="trial-2")
        self.assertEqual(worker.run(order), worker.run(order))
        self.assertEqual(self.program.spawn.call_count, 2)

    def test_changed_inputs_are_refused_before_and_inside_the_worker(self):
        order = self.order("pass")
        order["files"][0]["digest"] = sha(b"other")
        self.assertEqual(worker.run(order)["failure"], {"reason": "lost"})
        self.program.spawn.assert_not_called()
        order = self.order("pass", run="trial-2")
        worker.run(order)
        (self.root / "trial-2/work/files/main.py").write_text("raise SystemExit")
        with patch("subprocess.Popen") as process, self.assertRaisesRegex(ValueError, "digest"):
            self.work(order)
        process.assert_not_called()
        self.modal.is_local.return_value = True
        with self.assertRaises(RuntimeError):
            self.work(order)

    def test_the_output_tail_is_bounded_and_curves_follow_a_growing_file(self):
        tail = worker.Tail(100)
        for index in range(1000):
            tail.feed(f"line {index}\n".encode())
        tail.feed(b"10%\r20%\r")
        tail.feed(b"30%")
        self.assertLessEqual(len(tail.text()), 100)
        self.assertEqual(tail.text().splitlines()[-2:], ["line 999", "30%"])
        tail.feed(b"\r\n")
        self.assertEqual(tail.line(), "30%")
        path = self.root / "metrics.jsonl"
        curves = worker.Curves(path)
        self.assertEqual(curves.read().view(), [])
        path.write_text('{"loss": 1}\n{"loss"')
        self.assertEqual(curves.read().view(), [{"name": "loss", "points": [{"step": 1, "value": 1}]}])
        path.write_text('{"loss": 1}\n{"loss": 1e999}\n' + '{"loss": 2, "step": 9}\n[]\n' + json.dumps({f"m{index}": 1 for index in range(20)}) + "\n")
        self.assertEqual([len(curves.read().view()), curves.view()[0]["points"][-1]], [12, {"step": 9, "value": 2}])


class Launcher(Site):
    """The launcher and the protocol together. Only the site's calls are simulated."""

    def launcher(self, order):
        folder = Path(worker.__file__).parent
        hashes = "".join(sha((folder / name).read_bytes()) for name in ("identity.py", "launch.py", "worker.py"))
        order.update(
            identity={"site": "synthetic"}, local="binding", implementation=sha(hashes.encode()), cpu=1, memory=1024,
            seconds=order["spec"]["seconds"], controlCpu=1, controlMemory=1024, gpus=0, python="3.13", modelHub="https://hub.test",
            environment=["numpy==2.2.6"], added=["example==1.2"], buildSeconds=120, packageIndex="https://index.test",
            mediaLimit=order.get("mediaLimit", 0), inlineBytes=order.get("inlineBytes", 1 << 16),
        )
        path = self.root / "order.json"
        path.write_text(json.dumps(order))
        app, self.trusted = self.modal.App.return_value, Mock()
        self.modal.App.lookup.return_value = app
        app.app_id, app.info.return_value.description, app.info.return_value.lifecycle.state.name = "ap-1", order["app"], "STOPPED"
        calls = {}
        self.modal.FunctionCall.from_id.side_effect = lambda name: calls[name]
        self.modal.Function.from_name.side_effect = lambda _, name: self.trusted if name == "run" else self.program

        def spawn(sent):
            self.assertNotIn("identity", sent)
            calls["fc-admit"] = Mock()
            admitted = worker.run(sent)
            calls["fc-admit"].get.side_effect = lambda timeout: dict(admitted)
            calls["fc-worker"] = Mock()
            calls["fc-worker"].get.side_effect = lambda timeout: self.work(sent)
            return SimpleNamespace(object_id="fc-admit")

        self.trusted.spawn.side_effect = spawn
        self.trusted.remote.side_effect = worker.run
        exceptions = SimpleNamespace(**{name: type(name, (Exception,), {}) for name in (
            "ConnectionError", "ServiceError", "ExecutionError", "TimeoutError", "AuthError", "PermissionDeniedError", "InvalidError", "ResourceExhaustedError", "InternalError",
            "ImageBuildError", "NotFoundError", "FunctionTimeoutError", "OutputExpiredError", "InternalFailure", "InputCancellation")})
        self.modal.exception = exceptions
        self.enterContext(patch.dict(sys.modules, {
            "identity": SimpleNamespace(identity=lambda: order["identity"]), "modal": self.modal, "modal.client": Mock(), "modal_proto": Mock(),
            "modal._utils.async_utils": SimpleNamespace(synchronizer=SimpleNamespace(create_blocking=lambda fn: fn)),
        }))
        spec = importlib.util.spec_from_file_location("fixture_launcher", folder / "launch.py")
        launcher = importlib.util.module_from_spec(spec)
        with patch.object(sys, "path", sys.path.copy()):
            spec.loader.exec_module(launcher)
        launcher.say, launcher.live_tasks = Mock(), lambda app_id: 0
        return launcher, path, calls

    def stages(self, launcher):
        return [event.args[0] for event in launcher.say.call_args_list]

    def test_the_order_is_deployed_followed_accepted_and_released(self):
        order = self.order("""
            import json
            open("outputs/metrics.json", "w").write(json.dumps({"score": 0.7}))
            open("outputs/samples.jsonl", "w").write(json.dumps({"input": "q", "outputs": {"model": "a"}}))
            print("hello")
        """, spec={"network": True})
        launcher, path, _ = self.launcher(order)
        launcher.Order(path).submit()
        launcher.Order(path).follow()
        self.assertEqual(self.stages(launcher), ["installing", "deployed", "submitting", "submitted", "saving", "releasing", "reloading", "finished"])
        result = json.loads(path.with_suffix(".result.json").read_text())
        self.assertEqual((result["result"]["metrics"], result["local"]), ([{"name": "score", "value": 0.7}], "binding"))
        self.assertNotIn("log", result)
        self.assertEqual(path.with_suffix(".log").read_text(), "hello")
        self.assertEqual(json.loads(path.with_suffix(".samples.jsonl").read_text())["input"], "q")
        self.assertEqual(json.loads(path.with_suffix(".release.json").read_text())["call"], "fc-admit")
        program, trusted = (row.kwargs for row in self.modal.App.return_value.function.call_args_list)
        self.assertTrue(program["restrict_modal_access"] and program["single_use_containers"] and not program["block_network"])
        self.assertEqual(program["env"], {"PYTHONPATH": "/root", "HF_HOME": "/cache/huggingface", "HF_ENDPOINT": "https://hub.test", "HF_HUB_DISABLE_XET": "1"})
        self.assertEqual(sorted(program["volumes"]), ["/cache", "/work"])
        self.assertTrue(trusted["block_network"])
        image = self.modal.Image.debian_slim.return_value
        image.pip_install.assert_called_once_with("numpy==2.2.6", extra_index_url="https://index.test")
        image.pip_install.return_value.run_commands.assert_called_once_with(launcher.install(["example==1.2"], "https://index.test", 120))

    def test_larger_data_is_sent_once_and_every_program_gets_it_whole(self):
        program = "open('outputs/metrics.json', 'w').write('{\"bytes\": %d}' % len(open('data.csv').read()))"
        rows = "".join(f"{index},{index * 7919 % 1000}\n" for index in range(3000)).encode()

        def play(run, data):
            order = self.order(program, run=run, files={"data.csv": data}, inlineBytes=100)
            launcher, path, _ = self.launcher(order)
            self.enterContext(patch.object(launcher, "PIECE_BYTES", 5000))
            before = len(self.volume.groups)
            launcher.Order(path).submit()
            [sent] = self.trusted.spawn.call_args.args
            self.assertEqual([sorted(row) for row in sent["files"]], [["content", "digest", "file"], ["digest", "file", "pieces"]])
            launcher.Order(path).follow()
            result = json.loads(path.with_suffix(".result.json").read_text())
            for name in (".submitting", ".app", ".call"):
                path.with_suffix(name).unlink()
            shares = [call.kwargs["percent"] for call in launcher.say.call_args_list if call.args[0] == "uploading"]
            return result, [name for group in self.volume.groups[before:] for name in group], shares

        result, sent, shares = play("trial-1", rows)
        self.assertEqual(result["result"]["metrics"], [{"name": "bytes", "value": len(rows)}])
        self.assertEqual((len(sent), shares[0], sorted(shares)), (-(-len(rows) // 5000), 0, shares))
        # Unchanged data is not sent again, and of a longer table only the pieces that differ.
        self.assertEqual(play("trial-2", rows)[1:], ([], []))
        longer = rows + b"3000,1\n"
        result, sent, _ = play("trial-3", longer)
        self.assertEqual((result["result"]["metrics"][0]["value"], len(sent)), (len(longer), 1))
        # A damaged piece ends the run before the program starts. The next start replaces it.
        damaged = self.root / sent[0]
        damaged.write_bytes(b"damaged")
        calls = self.program.spawn.call_count
        result, _, _ = play("trial-4", longer)
        self.assertEqual((result["failure"], self.program.spawn.call_count), ({"reason": "lost"}, calls))
        result, sent, _ = play("trial-5", longer)
        self.assertEqual((result["result"]["metrics"][0]["value"], sent), (len(longer), [f"data/{damaged.name}"]))

    def test_an_interrupted_upload_submits_nothing_and_continues_later(self):
        data = bytes(range(256)) * 8
        launcher, path, _ = self.launcher(self.order("pass", files={"data.bin": data}, inlineBytes=100))
        self.enterContext(patch.multiple(launcher, PIECE_BYTES=100, GROUP=1))
        self.modal.App.lookup.side_effect = self.modal.exception.NotFoundError
        order, put = launcher.Order(path), launcher.Order.put
        with patch.object(launcher.Order, "put", side_effect=[None, self.modal.exception.AuthError()]):
            order.submit()
        self.modal.App.return_value.deploy.assert_not_called()
        self.trusted.spawn.assert_not_called()
        self.assertEqual(json.loads(path.with_suffix(".denied").read_text())["error"], "interrupted")
        self.assertFalse(path.with_suffix(".submitting").exists())
        for name in (".denied", ".stopping"):
            path.with_suffix(name).unlink()

        def stop(runner, volume, group):
            put(runner, volume, group)
            path.with_suffix(".stopping").touch()

        with patch.object(launcher.Order, "put", autospec=True, side_effect=stop):
            launcher.Order(path).submit()
        self.assertEqual(len(self.volume.groups), 1)
        self.modal.App.return_value.deploy.assert_not_called()

    def test_the_host_keeps_shown_files_up_to_its_limit(self):
        order = self.order("""
            import json
            for name, size in (("a.png", 60), ("b.png", 60), ("c.png", 30)):
                open("outputs/" + name, "w").write(name[0] * size)
            row = {"input": {"file": "a.png"}, "outputs": {"new": {"file": "b.png"}, "old": {"file": "c.png"}}}
            open("outputs/samples.jsonl", "w").write(json.dumps(row))
        """, ["a.png", "b.png", "c.png"])
        launcher, path, _ = self.launcher({**order, "mediaLimit": 100})
        launcher.Order(path).submit()
        launcher.Order(path).follow()
        media = path.with_suffix(".media")
        self.assertEqual({entry.name: entry.read_bytes() for entry in media.iterdir()}, {sha(b"a" * 60): b"a" * 60, sha(b"c" * 30): b"c" * 30})
        self.assertEqual(media.stat().st_mode & 0o777, 0o700)
        # A name that is no digest never becomes a path, and a changed file is not shown.
        rows = path.with_suffix(".samples.jsonl")
        for entry in media.iterdir():
            entry.unlink()
        runner = launcher.Order(path)
        runner.show_media([{"path": "a.png", "bytes": 60, "digest": "../../escape"}, {"path": "b.png", "bytes": 60, "digest": "0" * 64}])
        rows.write_text("[1]\nnot json")
        runner.show_media([{"path": "c.png", "bytes": 30, "digest": sha(b"c" * 30)}])
        self.assertEqual(list(media.iterdir()), [])
        self.assertEqual(sorted(entry.name for entry in media.parent.iterdir() if "escape" in entry.name), [])

    def test_a_program_with_its_own_environment_leaves_the_trusted_steps_on_theirs(self):
        repository = "sim @ git+https://github.com/lab/sim@" + "a" * 40
        order = self.order("print(1)", spec={"python": "3.12", "system": ["libgl1", "ffmpeg"]})
        launcher, path, _ = self.launcher(order)
        order["added"] = [repository, "example==1.2"]
        path.write_text(json.dumps(order))
        images = {}
        self.modal.Image.debian_slim.side_effect = lambda python_version: images.setdefault(python_version, Mock())
        launcher.Order(path).submit()
        self.assertEqual(sorted(images), ["3.12", "3.13"])
        images["3.13"].pip_install.assert_not_called()
        system = images["3.12"].pip_install.return_value.apt_install
        system.assert_called_once_with("ffmpeg", "git", "libgl1")
        command = system.return_value.run_commands.call_args.args[0]
        self.assertEqual(command, launcher.install([repository, "example==1.2"], "https://index.test", 120))
        self.assertLess(command.index(f"pip wheel '{repository}' --no-deps"), command.index("pip install example==1.2 /tmp/eidolon-repositories/*.whl"))
        for log, said in (
            ("E: Unable to locate package libgl", "Debian has no package libgl."), ("E: Package 'libgl2' has no installation candidate", "Debian has no package libgl2."),
            ("eidolon-build late sim", "from its repository took longer than 120 s"), ("eidolon-build failed old==1.0", "old==1.0 has no ready-made package for Python 3.12"),
        ):
            self.assertIn(said, launcher.missing("noise\n" + log + "\n", order))
        # The site prints the command before its output, and again when it fails.
        for output, said in (
            ("#5 96.43 eidolon-build failed sim", "Building sim from its repository failed."),
            ("#5 120.1 eidolon-build late sim", "Building sim from its repository took longer than 120 s."),
            ("#5 9.97 fatal: remote error: upload-pack: not our ref aaaa\n#5 13.6 eidolon-build failed sim", "has no such commit"),
            ("#5 96.2 fatal: unable to access 'https://github.com/lab/sim/': GnuTLS recv error (-110)\n#5 96.4 eidolon-build failed sim", "Repeat it with retry."),
            ("#5 2.1 fatal: could not read Username for 'https://github.com': No such device\n#5 2.2 eidolon-build failed sim", "needs a sign-in"),
        ):
            self.assertIn(said, launcher.missing(f"#5 [1/2] RUN {command}\n{output}\n#5 ERROR: process \"/bin/sh -c {command}\" failed\n", order))

    def test_an_offline_program_has_no_network_and_a_failed_one_still_closes_its_order(self):
        launcher, path, calls = self.launcher(self.order("print('before'); raise SystemExit(2)"))
        launcher.Order(path).submit()
        program = self.modal.App.return_value.function.call_args_list[0].kwargs
        self.assertTrue(program["block_network"])
        self.assertEqual(program["volumes"], {"/work": {"sub_path": "trial-1/work"}})
        launcher.Order(path).follow()
        result = json.loads(path.with_suffix(".result.json").read_text())
        self.assertEqual(result["failure"], {"reason": "program", "exitCode": 2})
        self.assertEqual(path.with_suffix(".log").read_text(), "before")
        self.modal.App.return_value.stop.assert_called_once()

    def test_a_killed_worker_and_a_failed_acceptance_are_final(self):
        launcher, path, calls = self.launcher(self.order("pass"))
        launcher.Order(path).submit()
        calls["fc-worker"].get.side_effect = self.modal.exception.InternalFailure()
        self.trusted.remote.side_effect = ValueError()
        launcher.Order(path).follow()
        self.assertEqual(json.loads(path.with_suffix(".result.json").read_text())["failure"], {"reason": "memory"})
        self.assertTrue(path.with_suffix(".release.json").exists())

    def test_following_a_closed_order_again_keeps_its_accepted_result(self):
        launcher, path, calls = self.launcher(self.order("print('before'); raise SystemExit(2)"))
        launcher.Order(path).submit()
        launcher.Order(path).follow()
        first = path.with_suffix(".result.json").read_text()
        path.with_suffix(".result.json").unlink()
        # The app is stopped and the site has forgotten the answer of the program.
        self.trusted.remote.side_effect = self.modal.exception.NotFoundError()
        calls["fc-worker"].get.side_effect = self.modal.exception.OutputExpiredError()
        launcher.Order(path).follow()
        self.assertEqual(path.with_suffix(".result.json").read_text(), first)
        self.assertEqual(json.loads(first)["failure"], {"reason": "program", "exitCode": 2})

    def test_a_lost_spawn_answer_is_recovered_from_the_receipt(self):
        launcher, path, _ = self.launcher(self.order("open('outputs/metrics.json', 'w').write('{\"a\": 1}')"))
        spawn = self.trusted.spawn.side_effect

        def lost(sent):
            spawn(sent)
            raise ConnectionError("lost answer")

        self.trusted.spawn.side_effect = lost
        with self.assertRaises(ConnectionError):
            launcher.Order(path).submit()
        self.assertFalse(path.with_suffix(".call").exists())
        launcher.Order(path).follow()
        self.trusted.spawn.assert_called_once()
        self.assertNotIn("failure", json.loads(path.with_suffix(".result.json").read_text()))


if __name__ == "__main__":
    unittest.main()
