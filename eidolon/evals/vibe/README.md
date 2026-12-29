# Offline Vibe Training cases

English | [中文](README.zh.md)

Check what the agent chooses to do as the user changes goals or supplies evidence. The runner reads local cases and saved logs only. It never runs a model, starts a training job, submits code or approves a request.

Real model collection runs separately. See the [P3 blind evaluation](blind/README.md) for cost, isolation, findings and limitations.

Use the [classification framework](framework/README.md) to find contrasts by task, method and evidence.

## Run from the repository root

```sh
pnpm -C eidolon run test:vibe
node eidolon/evals/vibe/run.mjs
node eidolon/evals/vibe/run.mjs --list
node eidolon/evals/vibe/run.mjs --domain 时间序列
node eidolon/evals/vibe/run.mjs --blind metric-vs-match --turn 1
node eidolon/evals/vibe/run.mjs branch-input --trace eidolon/evals/replay/research/session.v4.jsonl
node eidolon/evals/vibe/run.mjs approval-scope --trace eidolon/evals/replay/execution/session.v4.jsonl
```

The default run calls the plugin’s [advice function](../../packages/infra/src/train/advice.ts) with the observations supplied for each turn. It checks the expected decision and verifies that the state is unchanged. A turn starts with its declared synthetic state. The runner does not infer intent from text or carry an imaginary successful result into the next turn. Use `--list` for IDs, domains, methods, experience levels and turn counts.

## What the cases cover

| Cases | What to compare |
| --- | --- |
| [Requests and limits](cases/boundaries.json) | Coding, explanation, advice, preparation, evaluation, fitting, attached models and revoked access. Keep the same materials and change the goal |
| [Research](cases/research.json) | Forecasting, control, audio, vision, ranking, representation learning, language models and unfamiliar methods. Check the baseline, evidence and constraints |
| [Changing inputs](cases/changes.json) | Numerical error versus exact matches, time-aware imputation versus table checks, writing a new program, blocked access and returning to ordinary coding |
| [Iteration](cases/iteration.json) | Replace or revise one input, compare several branches, revisit an old version, recover competing jobs and distinguish partial results from success |
| [Approval](cases/approval.json) | Discuss a design, prepare a program, deny one precise request and reopen without a second submission |

## Blind evaluation and evidence

Use `--blind` with one case and `--turn N` to release just that turn, numbered from one. Supply only `prompt` to the agent. Use `setup` to provision visible facts in an isolated test environment, keeping generated IDs aligned with the actual history. The examples contain synthetic facts, not actual datasets, files or credentials. Omit `--turn` to export whole scenarios for the evaluator. Keep future turns, case IDs, observations and rubrics hidden from the tested agent.

Use `--trace` with one case and a DSH Session JSONL file. The [audit](grade.mjs) matches each request, call and receipt, then checks saved decisions, cited versions, requested program writes, attempts and rejected approvals where required. The two examples above use recorded SDK scripts. They check tool behavior. Measure autonomous selection only on a separately collected blind run. The audit reads a log after the fact. Use a disconnected environment with simulated operations and deny approvals during collection.

Review each returned `review` question against the response and artifacts. Check whether the method fits, the split avoids leakage, the explanation distinguishes evidence from assumptions, and the user can resume from the intended decision. The completion phrase check catches only common claims. Report mechanical failures, human findings and unevaluated turns separately, including blocked cases.

## Replay the installed plugin

Build DSH and install the packaged plugin into a dedicated SDK directory. Set `EIDOLON_LIVE_SDK` to that directory. The [SDK runner](../replay/sessions.mjs) copies the profile into a temporary home, saves two decisions and verifies read-only suggestions. The second command uses native compaction on the temporary Session and checks the same versions after reopening. The final command counts characters in the synthetic first request without printing its contents.

```sh
node eidolon/evals/replay/sessions.mjs --advice
node eidolon/evals/replay/sessions.mjs --advice --compact
node eidolon/evals/replay/prompt-size.mjs
```

## Extend the library

Add a JSON array under [cases](cases/). Each row has a unique `id`, `domain`, `method`, `level` and ordered `turns`. Start with a natural `prompt`. Put the agent’s inferred `goal`, observed `evidence` and any exact target in `facts`. Use `execute` only for an explicit request. It grants no permission. Set `state` only for a necessary prerequisite from [the fixture list](suite.mjs).

Set `expect.route` independently and write a specific `expect.check` for human review. For branch checks, `relation` gives the edit and `sources` pairs each relation with an earlier user turn number. Add `deny` for a required rejection or `ordinary` to exclude training tools. Pair a new scenario with a change in just one condition. Add an invalid trace to [the tests](suite.test.mjs) whenever a new audit rule is introduced.
