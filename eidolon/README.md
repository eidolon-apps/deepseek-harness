# Eidolon on DSH

English | [中文](README.zh.md)

Eidolon lets you describe a task, ask for a clean dataset or an evaluation report, and decide whether to train a model. DeepSeek Harness (DSH) supplies the conversation, tools, approvals and workspaces. Training runs on the connected Eidolon Infra account.

The fork keeps its plugins and evaluations in this folder to simplify upstream updates.

## Contents

| Path | What it is |
| --- | --- |
| [`packages/infra`](packages/infra/README.md) | DSH plugins that connect an Eidolon Infra account, give the agent the `eidolon` command, and train models by conversation |
| [`evals/dialogue`](evals/dialogue/README.md) | Conversations that a real model plays with a simulated user, to check how the agent leads a training |
| [Offline replay](evals/replay/run.mjs) | Build DSH, install the plugin in a separate SDK home and set `EIDOLON_LIVE_SDK` to it. Run `node eidolon/evals/replay/run.mjs --legacy` from the root to test older sessions, import, references and conflicts. Run `node eidolon/evals/replay/projects.mjs` for links, targets and restart. Add `--teacher` to replay label review and training refusal. These checks need no account credentials. |
| [Live checks](evals/live/run.mjs) | A scripted model drives the DSH SDK profile and one-time approvals with synthetic records. The opt-in compute checks use a connected development site |

## Develop

This folder is a pnpm workspace of its own. It installs the published DSH packages that match the version of this fork, so it builds without building DSH. You need Node.js, pnpm, and [uv](https://docs.astral.sh/uv/).

```bash
cd eidolon
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

The tests of the `eidolon` command itself run in a Python environment that has its locked requirements and pytest:

```bash
cd eidolon/packages/infra/python
uv venv .venv
uv pip install --python .venv/bin/python --require-hashes -r requirements.lock
uv pip install --python .venv/bin/python pytest
.venv/bin/python -m pytest tests
```

<a id="try-a-plugin-in-dsh"></a>
## Try the plugin in DSH

Pack the plugin and add the packed file, which is what users install. Use a separate `DSH_HOME`, so that your own DSH stays as it is.

```bash
(cd eidolon && pnpm build && cd packages/infra && pnpm pack --pack-destination /tmp/eidolon)
export DSH_HOME=/tmp/eidolon/home
pnpm dsh plugin --profile web add /tmp/eidolon/eidolon-apps-dsh-infra-0.1.0.tgz
pnpm dsh web
```

DSH serves its web page only after `pnpm install` and `pnpm run build` in the root folder.

Adding the plugin by its folder also works and picks up a new build after a restart. Do not switch the same profile from the folder to the packed file: pnpm then deletes `node_modules` in the plugin's folder. `pnpm install` in `eidolon` restores it.

## Verify a development site

Install the packed plugin in a separate `sdk` profile. Set `EIDOLON_LIVE_SDK` to that DSH home and `EIDOLON_LIVE_INFRA` to the existing connected plugin’s home. Keep the credentials in place. Run [the checks](evals/live/run.mjs) from the repository root. Only use a development account authorized to process synthetic data.

- With `--projects`, the script creates four links between three sessions and two projects through DSH workspace and Remote services. It checks history and receipts in A, verifies B is unchanged and checks that no legacy record appeared in the directory. Omit this flag for directory mode.
- Without `--compute`, the script checks the account and prepares a task. Adding `--reports --compute` submits two reports on the same records, reconnects and checks each result and release.
- `--compute --lose-receipt` trains a classifier and tests recovery of its original call. Add `--reload` to load the model in a separate read-only container and predict two new inputs. `--compute --cancel` requests two training runs to test cancellation through the tool and the DSH job. Each invocation creates a separate test project. Stopping a job retains its files.
- `--projects --gpu --compute` runs a [two-field extraction experiment](evals/live/gpu/scenario.mjs). A site classifier learns from synthetic demonstrations and proposes labels. The test adapter confirms label use and single-GPU training separately. A CPU function reloads the small low-rank adapter read-only and reproduces original predictions. A separate scorer checks records, fields and critical false positives on held-out tickets. Check project history, site status and active tasks. This exercises the workflow. Automated approvals do not establish human review.
- If training has success and release receipts but the project is missing results, stop that test's SDK Host. Use `--projects --resume <prior-test-home> --compute` to check the original order and sessions in a fresh copy and resume status checks and verification. Use only isolated test homes you created. Recovery reads the original materials and uses remote CPU resources without resubmitting GPU training.

## Merge a new DSH version

```bash
git remote add upstream https://github.com/deepseek-ai/deepseek-harness.git
git fetch upstream --tags
git merge <DSH tag>
```

Then set the `@deepseek-ai/*` versions in `eidolon/packages/*/package.json` and the `engines.dsh` range to that release, run `pnpm install` in `eidolon`, and run the checks above.

This repository is public. Keep site addresses, credentials, and product plans out of it.
