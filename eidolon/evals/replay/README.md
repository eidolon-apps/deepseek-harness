# Offline replay

English | [中文](README.zh.md)

A replay runs the packed plugin in DSH with a scripted model and a scripted site. It checks every text that the model and the user see, how many confirmation cards appear and which commands reach the site. It needs no account, model or compute. All of them take about ten seconds.

## Run

Build the repository, pack the plugin and add it to a separate DSH home:

```sh
pnpm -C eidolon run build
pnpm -C eidolon/packages/infra pack --pack-destination /tmp/eidolon
DSH_HOME=/tmp/eidolon/sdk pnpm dsh plugin --profile sdk add /tmp/eidolon/eidolon-apps-dsh-infra-0.1.0.tgz
EIDOLON_LIVE_SDK=/tmp/eidolon/sdk pnpm -C eidolon run test:replay
```

Pack and add the plugin again after a change. Every scenario runs in its own temporary home and leaves `EIDOLON_LIVE_SDK` unchanged.

`node eidolon/evals/replay/run.mjs tried cited` runs only the named scenarios. After an intended change of wording, add `--record` to rewrite the expected files and review the difference.

## Scenarios

| Scenario | What it checks |
| --- | --- |
| `question` | A conceptual question is answered without a tool or the site. It also checks the tools, rules and skill that the plugin offers |
| `declined` | Look at data, request a run, and the user declines. After a restart nothing has been submitted, and the agent can see the refusal |
| `tried` | Approve, get a result and conclude. Then the trained model answers two sets of inputs under one confirmation card. Finally a file is copied back |
| `recovered` | The connection is lost after the submission. It cannot be submitted again, and after a restart the plugin finds the result of the same run |
| `cited` | A program fails and is corrected, and the rerun asks nothing. A message that cites the failed run gets exactly that run |
| `earlier` | Open an old conversation that called tools which do not exist, and continue it. Its content stays the same |

## Files

| File | Content |
| --- | --- |
| `run.mjs`, `stage.mjs` | Run scenarios and compare the results. `stage.mjs` speaks, answers the cards, releases the site's results and restarts DSH |
| `scenarios.mjs` | The conversation of each scenario and its own assertions |
| `model.mjs`, `site.mjs` | The scripted model and site |
| `profile.mjs`, `patch.yml` | The temporary DSH home and its configuration |
| `expected/`, `capabilities.expected.jsonl` | The full conversation of each scenario, and the tools, rules and skill offered with each model request |
| `earlier/` | The recording of the old conversation |
