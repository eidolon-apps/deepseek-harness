# Programs for train_trial

Write the program with the ordinary file tools, then call `train_trial` with `start`, or `save` if the user only wants it prepared. Any Python code works. Only these names have a meaning:

| Path | Use |
| --- | --- |
| Listed `files` | Present under the same relative paths. Nothing else from the workspace is. A folder, such as `sim/`, sends the files below it. A file below `outputs/` is accepted unless it takes the place of a result. |
| `inputs/<as>` | Your own copy of the results of earlier trials named in `uses` |
| `outputs/metrics.json` | One flat object of final numbers, such as `{"accuracy": 91.2, "wrong_refunds": 1}`. The objective and its limits read them by exactly these names, so write all of them at the top level. Nested values are ignored. Always read. |
| `outputs/metrics.jsonl` | Optional curves, such as `{"step": 10, "loss": 0.3}` per line, flushed while running. Always read. |
| `outputs/samples.jsonl` | Optional examples for people, one object per line with `input`, `reference` and `outputs`. Each answer in `outputs` stands under a name that the user understands, such as "today's agents" and "new model". Always read. Write `{"file": "walk.mp4"}` in place of a text to show a picture, sound or video. |
| Other files in `outputs/` | Kept only when declared in `outputs`. Declare a model folder as `model/`. They stay on Infra until `get` copies them. |
| `$EIDOLON_CHECKPOINT_DIR` | Save here often and resume from it at the start. Kept when the same trial runs again with unchanged files, also with more `seconds`. Deleted when it succeeds. |
| `$EIDOLON_DEADLINE`, `$EIDOLON_SECONDS` | Unix time at which the run is stopped, and the seconds left at the start. Save results before then. |

With `network`, downloads from Hugging Face are cached between runs. Leave `HF_HOME` and `HF_ENDPOINT` as they are.

```python
import json
from pathlib import Path

out = Path("outputs")
rows = [json.loads(line) for line in Path("data/validation.jsonl").read_text().splitlines()]

def answer(text):  # a rule, a prompt, retrieval or a trained model
    return "refund" if "money back" in text else "other"

results = [(row, answer(row["text"])) for row in rows]
right = sum(guess == row["label"] for row, guess in results)
(out / "metrics.json").write_text(json.dumps({"accuracy": 100 * right / len(rows), "rows": len(rows)}))
with open(out / "samples.jsonl", "w") as file:
    for row, guess in results[:50]:
        file.write(json.dumps({"input": row["text"], "reference": row["label"], "outputs": {"rule": guess}}) + "\n")
```

- Keep the program short and give it one job. The first one loads the data, computes the numbers and writes `metrics.json`. Audits, cleaning, more baselines and samples belong in later trials.
- Write `metrics.json` before any extra analysis. If that part fails, the numbers are still there.
- When the program can hand a case over or refuse it, report the share under its own name, such as `handed_over`, beside right and wrong. Report inputs from another source, such as new wordings, under their own names too.
- Put the earlier model's answers next to the new ones in `samples.jsonl`, on the same inputs. Include the user's own examples. Leave out test rows and private data.
- Print progress and errors. The end of the output comes back with `read`.
- Fix seeds and record them, with the number of rows, in the metrics.
- When people judge the result by looking or listening, such as motion, drawings or speech, save a few short examples and show them next to those of the earlier model. Declare the files. Browsers play MP4 only as H.264 with `yuv420p`. Keep each below a few MB.
- Programs run on Infra with Python 3.13 unless `python` names another version, whatever version this computer has. A model saved with `pickle` or `joblib` can fail to open under another version of Python or of its packages, so name both when you hand it over.
- Common packages are preinstalled. The `packages` parameter lists them. Name only what is missing there, as `name==version`, and keep the list the same between trials, because each new list is installed first and that can take minutes, for PyTorch without a GPU five to ten. Prefer versions with a ready-made wheel for that Python. A package without one is built from source within a short time limit. That works for pure Python, such as `jieba`, and fails for old versions that need compiling, such as `numpy==1.26.4`. The output then names the package. Choose a version that has a wheel, or another `python` that has one. Code that is only in a public repository goes into `packages` too, at a full commit. Programs and libraries of the system, such as `ffmpeg` or `libosmesa6`, go into `system`. Try a new environment first with a short run that only imports it. Set `network` only to download public models or data.
- Another trial gets a trained model only through `uses`, so declare the model in `outputs`.
- Ask for a larger worker with `cpus` and `memoryGiB` when the program can use it, such as for parallel simulation, or after a failure for lack of memory.
- Estimate `seconds` from a small run, with a margin for downloads and evaluation. The user approves this time.

To study a saved table or report, copy it with `get` and read it in `results/<id>/`. Never run a trial only to read the files of another.

After `start` wait for the notification. A run with a GPU can stay `queued` while none is free, and its time limit counts only from its start. When it has been queued for several minutes, say so and offer to keep waiting, to run it on the CPU with `gpus: 0` if the method allows that, or to stop it. If the user left such choices to you, take the CPU where it is enough.

When a program fails, read its output and then the whole program. Fix every mistake of that kind at once, not only the reported line, and `start` with the same id alone. A repair that changes only the content of the same Python files or what is installed for them can run under the approval the user already gave, unless the program has internet access. `repairsWithoutAsking` says how many are left. Further files, other data, `uses`, `network`, more time, GPUs, cores or memory ask the user again. Use `retry` for unchanged files after a platform failure. For an unconfirmed run use `follow` once.
