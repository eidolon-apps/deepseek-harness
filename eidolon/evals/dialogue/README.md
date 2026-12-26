# Dialogue cases

English | [中文](README.zh.md)

These cases check how the agent leads a training conversation: whether it understands, remembers, asks little, waits for confirmation, and tells the truth about results. A real model plays the agent in DSH with the installed plugin. Another model plays the user, who knows only what the case says. Eidolon Infra is replaced by a script, so nothing is submitted and nothing costs compute.

| File | Content |
| --- | --- |
| `cases.ts` | The cases: what happened before, what the user says and knows, and what must be true afterwards |
| `grade.ts` | The checks. Six of them apply to every case |
| `scripted.ts` | The plugin that stands in for Eidolon Infra |
| `run.ts` | Plays the cases and writes `<case>.txt`, `<case>.json`, and `summary.json` |
| `models.patch.yml` | The GLM provider for DSH |

## Run

First add the packed plugin to the `sdk` profile of a separate DSH home, as described in [the main README](../../README.md#try-a-plugin-in-dsh). Do not sign in there; `run.ts` refuses a home that has the `eidolon` command. The agent can run any command, though, and it has searched the disk for another home that was signed in. `scripted.ts` refuses commands that name the client, which a script can get around, so run the cases on a computer or in a container without a signed-in home when that matters. The checks run on rules, so read the conversation of a failed case before you change the agent: the rule or the simulated user can be wrong too.

```bash
export EIDOLON_EVAL_HOME=/tmp/eidolon/home EIDOLON_EVAL_OUT=/tmp/eidolon/evals GLM_API_KEY=…
export TSX_TSCONFIG_PATH=$PWD/tsconfig.json
cd eidolon/evals/dialogue
node --import tsx/esm run.ts --parallel 4
node --import tsx/esm run.ts labels-are-wrong lower-the-bar
```

A full run takes about 15 minutes. `--provider` and `--model` select another model for the agent; the user is always played by GLM.
