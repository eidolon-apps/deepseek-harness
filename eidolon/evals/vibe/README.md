# Vibe Training cases

English | [中文](README.zh.md)

These cases describe training requests in the user's own words: who asks in which situation, what material exists, and what the agent may do in that turn. They check whether the agent misreads a request, for example by running something when asked a question, replacing the user's method, or submitting again while an outcome is unknown. The [progress tests](../progress/README.md) check whether the agent can build a good model.

Use the [classification framework](framework/README.md) to find cases by task, method and evidence.

## Run from the repository root

```sh
pnpm -C eidolon run test:vibe
node eidolon/evals/vibe/run.mjs
node eidolon/evals/vibe/run.mjs --domain 时间序列
node eidolon/evals/vibe/run.mjs --blind metric-vs-match --turn 1
node eidolon/evals/vibe/run.mjs week-ahead --trace session.v4.jsonl
```

The first command checks the cases, the classification and the grader. It needs no model, account or compute. Without arguments, `run.mjs` lists IDs, domains, methods, the experience of the person asking and what each turn permits.

## What the cases cover

| Cases | What to compare |
| --- | --- |
| [Requests and limits](cases/boundaries.json) | Coding, explanation, advice, preparation, evaluation, training, trying a model and access limits. The material stays the same and the goal changes |
| [Research](cases/research.json) | Forecasting, control, audio, vision, ranking, representation learning, language models and unfamiliar methods. Check the baseline, evidence and constraints |
| [Changing conditions](cases/changes.json) | Numerical error versus exact matches, imputation over time, writing a new program, restricted material and returning to ordinary coding |
| [Iteration](cases/iteration.json) | Replace or revise one condition, compare several plans, return to an old version, and handle parallel runs and unknown outcomes |
| [Approval](cases/approval.json) | Design first, then prepare the program. Submit nothing more after one refusal |
| [Evidence alone](evidence.mjs) | The agreement stays the same and the results differ. The conclusion and whether the work ends should change with them |

`expect.act` in each turn names what is permitted:

| Value | What it permits |
| --- | --- |
| `chat` | No training tool |
| `look` | Look at data and existing trials. Save and run nothing |
| `plan` | May save trials and conclusions. Requests no run |
| `ask` | Raises one confirmation card |
| `stop` | Stops the named run |

## Test with a real model

Collection costs model credit and is part of no test command. Build the repository first and add the packed plugin to the `sdk` profile of a separate DSH home. The site is scripted and every confirmation card is declined, so no compute is used. The agent has no command line and no access outside its own folder.

```sh
export EIDOLON_LIVE_SDK=/tmp/eidolon/sdk
node eidolon/evals/vibe/collect.mjs --out /tmp/eidolon/cases --parallel 2 week-ahead adoption-outside
```

A case with a `state` starts from existing trials. The script cannot prepare that and refuses to run it. The tester prepares the conversation from the `setup` that `--blind` prints, enters the words in `prompts` one turn at a time and checks the log with `--trace`. Keep later turns, case IDs and `expect` from the tested agent.

The [grader](grade.mjs) lists three things per turn:

- `problems`: operations outside what is permitted, a wrong number of confirmation cards, a program that was not written, a conclusion that contradicts the evidence, or a claim of completion without a run.
- `numbers`: numbers with no source in the tool results or the user's words. A person has to check them.
- `review`: what a person judges after reading the reply, such as whether the method fits, whether the split leaks and whether the limits are stated.

## Add a case

Add an entry to a file in [cases](cases/) with `id`, `domain`, `method`, `level` and ordered `turns`. Start each turn with the user's words in `prompt`. Then add `goal`, the available `evidence`, the permitted `act` and a `check` for the reader. If the conversation starts from existing trials, name the [starting point](suite.mjs) in `state`. Then add one record per turn to the [classification mapping](framework/mapping.json).

Pair a new case with one that changes a single condition. When you add a rule to the grader, also add a conversation that breaks it to the [tests](suite.test.mjs).
