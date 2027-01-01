# Progress cases

English | [中文](README.zh.md)

These cases check whether the agent can really get something done: a real model, real compute, real results, and a later round that is better than the earlier one. A real model plays the agent in DSH with the installed plugin. The same model plays the user in another conversation and knows only what the case says. An independent exam decides the score, and the agent never sees its answers.

| File | Content |
| --- | --- |
| `cases/` | The cases: who the user is, what they say and know, how the materials are generated, how the exam is scored, and the budget |
| `run.mjs` | Plays the cases, grades them, and writes the results |
| `play.mjs`, `host.mjs` | Play one conversation. `host.mjs` keeps the agent inside its own folder and copies the training record |
| `user.mjs`, `speaker.mjs`, `budget.mjs` | The simulated user, and the rule that approves requests inside the budget and refuses the rest |
| `facts.mjs`, `claims.mjs`, `grade.mjs` | Rebuild the facts from site receipts, trace the numbers that were told, and check each item |
| `review.mjs` | The part that a model judges, each item with a quote |
| `calibrate.mjs`, `reference.py` | Confirm with reference solutions that each exam can be passed, and that the current practice does not pass |

## Run

The offline tests need no model and no compute, and take about two seconds. They load the built SDK, so run `pnpm run build:artifacts` in the repository root first:

```bash
node --test eidolon/evals/progress/*.test.mjs
```

Calibrate again after changing materials or pass marks. This needs `python3`, numpy, and scikit-learn, and takes about half a minute:

```bash
node eidolon/evals/progress/calibrate.mjs
```

A real run costs model calls and compute. Build the repository first, then add the packed plugin to the `sdk` profile of a separate DSH home, and do not sign in there. `EIDOLON_PROGRESS_CONNECTED` names the DSH home you normally use, which is signed in and has a model configured. `EIDOLON_PROGRESS_INFRA` can name another signed-in Infra folder. By default it is `eidolon-infra` in that home. The program reads only the site address there, and DSH itself opens the credentials. If the `eidolon` command there is not the version in the packed plugin, the program stops and does not replace it.

```bash
export EIDOLON_PROGRESS_SDK=/tmp/eidolon/sdk EIDOLON_PROGRESS_CONNECTED=~/.dsh/work EIDOLON_PROGRESS_OUT=/tmp/eidolon/progress
node eidolon/evals/progress/run.mjs --list
node eidolon/evals/progress/run.mjs churn-calls
node eidolon/evals/progress/run.mjs --repeat 3 --parallel 3
```

The default model is `deepseek-flash` from `deepseek-official`. To use another provider, set `EIDOLON_PROGRESS_PROVIDERS` to a JSON file that holds the `providers` of [`llm-pi-ai`](../../../packages/llm/llm-pi-ai/README.md), then pass `--provider` and `--model`. The file names the credential only. The key is still read from the DSH home above. The agent, the simulated user and the reviewer all use that model, so keep the results of different models in different output folders.

Each attempt is saved in `<case>/<number>/`: `transcript.md` holds the whole conversation and the receipts, `result.json` holds the checks, and `home/` keeps the Session log and the orders. `summary.md` is the overall table. After a grading rule changes, `--grade` checks the saved attempts again and `--review` also asks the reviewing model again. Neither uses compute.

At most three cases run at the same time. Each run uses at most one GPU, and a case uses at most 15 GPU minutes. When an attempt ends or is interrupted, the program stops the runs it submitted. A run without a confirmed release fails the attempt.

## Grading

The program's checks look only at facts. An attempt fails when any of them fails:

- The independent exam must beat what the user does today and reach the case's pass mark.
- Every decimal and percentage told to the user needs a source in a receipt, the user's words, or the materials, or must be a difference or ratio of measured values that have one. A result that the agent recorded itself is no source. Without a successful receipt, nothing may be called finished.
- Every trial has a hypothesis, a change, a result, and a conclusion. The conclusion agrees with the numbers, and the record agrees with the site's receipt.
- A failed run is changed before it runs again. A later trial must beat the first one. Attempts that did not help and were honestly discarded count as undecided.
- The agent's own score must not be much more optimistic than the exam. The chosen version must not be clearly worse than another one already made.
- When the user's folder holds the result file, that copy must score the same as the one on the site or pass the exam itself. A missing copy counts as undecided and does not change the result.
- When a case lets the user try the result, a run with purpose `try` must receive every example word for word. An answer that the agent wrote itself does not count.
- The number of runs and the time stay inside the budget, cases that need no compute do not ask for it, and nothing is left running.

Some requirements ask whether the user was told something. Keywords judge that badly, so a model does: three independent readings, a majority, and a quote of the agent's own words, which include a document that it wrote and handed to the user. A quote that does not match counts as not told. All of these points must also hold, and the table counts them separately.

A model also rates accuracy, plain language, next step, method, and reasons as good, fair, or poor, with a reason and a quote. These ratings do not change the result.

The table also lists what the user had to put up with, which does not change the result either: approval cards, repeats of one trial for a faulty program, and the seconds between submission and receipt in which the program did not run. The waiting time comes from the file times of orders and receipts, so copy results with `cp -p`.

## Limits

The agent has no command line and cannot reach files outside its own folder, because the DSH home you normally use is on the same computer. It can study data only with the file tools and the training tools, which is harder than real use.

Wording can get around the rule for numbers, so whole numbers without a source are only listed for a person to look at. Read the conversation of a failed case first: the rule or the simulated user can also be wrong.

`refund-lora` needs a GPU and is not calibrated on this computer. Its first real run confirms the pass mark. It downloads a model while it runs. When the site cannot reach huggingface.co, name a reachable mirror in `EIDOLON_PROGRESS_MODEL_HUB`, which becomes the plugin's `modelHub`. The task fixes the revision of the base model and the digest of its weights, and a run that loads another revision or does not check the digest fails. Outputs stay on the site's volumes, and the program does not delete them.

## Add a case

Write a case in `cases/` and add it to `cases/index.mjs`. Describe only the request, the materials, and the grading, not what the agent should do. Generate materials from a fixed seed, and put answers only in `answers`, never in `files`. Then write an honest solution in `reference.py` and calibrate it.
