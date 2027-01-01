# Eidolon on DSH

English | [中文](README.zh.md)

Eidolon lets you describe a task, ask for a clean dataset or an evaluation report, and decide whether to train a model. DeepSeek Harness (DSH) supplies the conversation, tools, approvals and workspaces. Training runs on the connected Eidolon Infra account.

Start in **Standard** and describe the task in chat. Each main Session has its own [Playground](docs/playground/README.md#entry) in the right sidebar. This folder contains the plugins and evaluations for the fork.

To get started, [sign in to Eidolon Infra and check your workspace](docs/infra/connect/README.md).

## Contents

| Path | What it is |
| --- | --- |
| [`packages/infra`](packages/infra/README.md) | DSH plugins that connect an Eidolon Infra account, give the agent the `eidolon` command, and train models by conversation |
| [Studio for Apple silicon](docs/studio/distribution/implementation/README.md) | Build and verify a locally signed Preview with `pnpm -C eidolon run package:studio:mac`. Includes Infra and the Python CLI |
| [`evals/dialogue`](evals/dialogue/README.md) | Conversations that a real model plays with a simulated user, to check how the agent leads a training |
| [Offline Vibe Training cases](evals/vibe/README.md) | Check decisions against user requests, materials, branches and denials. `pnpm -C eidolon run test:vibe` needs no model or site |
| [Offline replay](evals/replay/run.mjs) | Build DSH, install the plugin in an isolated SDK home and set `EIDOLON_LIVE_SDK` to it. Run `node eidolon/evals/replay/run.mjs` with and without `--iteration`, then `node eidolon/evals/replay/sessions.mjs` with and without `--teacher`. These checks need no credentials. |
| [Proposal replay](evals/replay/sessions.mjs) | Use the isolated SDK above with `node eidolon/evals/replay/sessions.mjs --research`. Check replacement, revision, comparison and an exact read after five edits. The harness reopens the Session and checks that the site received no calls |
| [Custom experiment replay](evals/replay/sessions.mjs) | Run `node eidolon/evals/replay/sessions.mjs --execution` in the isolated SDK above. Check the program and approval scope, no dispatch on denial and no phantom run after restart. Only the site identity is simulated |
| [Input restriction replay](evals/replay/reserved-rows.mjs) | Run `node eidolon/evals/replay/reserved-rows.mjs` in the same isolated SDK. Change only the decision on reserving rows. Check the execution card count, zero submissions and the state after reopening. |
| [Branch and message replay](evals/replay/fact-links.mjs) | Run `node eidolon/evals/replay/fact-links.mjs` in that SDK. Check two intentions with the same source, a correction, a forged message address and links after reopening. |
| [Request recovery](evals/replay/report-recovery.mjs) | Run `node eidolon/evals/replay/report-recovery.mjs` with the same SDK. Replace restricted inputs, decline the new request and reopen both records. Check that no job was submitted. |
| [Attempt history](evals/replay/report-attempts.mjs) | Run `node eidolon/evals/replay/report-attempts.mjs` with simulated receipts. Check an uncertain submission, a failed attempt with partial output and a separately approved retry. Reopen both attempts. |
| [Controlled revision replay](evals/replay/iteration.mjs) | With the same SDK directory, run `node eidolon/evals/replay/run.mjs --iteration` to check source runs, internal regressions, a rejected change of base model and read-only analysis of an older evaluation. No credentials are required |
| [Table-only replay](evals/replay/text.mjs) | Run `node eidolon/evals/replay/run.mjs --text`. Synthetic receipts cover missed cases, missing model verification and invalid settings. No credentials or training needed |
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

Run `pnpm install` and `pnpm run build` in the repository root to prepare DSH Web. Install the Eidolon workspace dependencies as described above. Run the commands below from the repository root.

### Keep one local Web server

The [development launcher](dev/web.sh) uses `~/.dsh/eidolon-dev` by default. If you set `DSH_HOME`, use the same absolute directory in every terminal. Keep it across restarts to reuse the Web profile, Sessions, Playgrounds and login signing key.

First launch creates the directory and installs and enables the plugin. Sign in under **Plugins → Eidolon Infra** to use `https://api.eidolon.internal`. To change sites, override `serverUrl` in `$DSH_HOME/infra.yml` as described in the [plugin settings](packages/infra/README.md).

| When | Command | Result |
| --- | --- | --- |
| First launch or update with the server stopped | `pnpm -C eidolon dev:web` | Builds and packs the plugin, installs it through DSH and starts the Web profile |
| Start with the installed version | `pnpm -C eidolon start:web` | Skips the build and installation |
| Update the running server from a second terminal | `pnpm -C eidolon reload:web` | Rebuilds and installs the plugin, then publishes a new copy of the Web patch to request [DSH hot reload](../packages/boot/hmr/README.md) |

Both launch commands check port 3104 before changing the profile and stop if it is in use. Keep the server running while you work. After an update, check the server terminal for the reload result. If DSH requests a restart, stop that instance and use `start:web` with the same home.

The launcher manages `eidolon-web.generated.yml` in `DSH_HOME`. DSH compares patch contents, so every successful install changes a comment in that copy and leaves `infra.yml` untouched. To switch a server launched with the older static patch, wait for active operations to finish, stop the server and run `pnpm -C eidolon dev:web` once. Subsequent updates use `reload:web`. If the browser tab is already open and signed in, append `--no-open` to `dev:web` or `start:web` to reuse it.

On a local desktop, DSH opens the default browser, sets a login cookie and redirects to `http://127.0.0.1:3104/`. Bookmark this clean address. The launcher suppresses printing the login link, which contains a credential.

- **403 Forbidden** can occur after following a link from another site. DSH checks the request source before sign-in and rejects requests marked `Sec-Fetch-Site: cross-site`. Use the bookmark or paste the clean address directly into the address bar.
- **401** at the clean address shows the sign-in page when this browser has no valid cookie. Use the browser DSH opened. To sign in with another browser, request pairing and approve the matching code under **Settings → Remote connection** in the signed-in browser.

### Test a separate installation

To test the packed file manually, use a separate `DSH_HOME` in another terminal. This example uses the default DSH Web settings.

```bash
(cd eidolon && pnpm build && cd packages/infra && pnpm pack --pack-destination /tmp/eidolon)
export DSH_HOME=/tmp/eidolon/home
pnpm dsh plugin --profile web add /tmp/eidolon/eidolon-apps-dsh-infra-0.1.0.tgz
pnpm dsh web
```

Adding the plugin by its folder also works and picks up a new build after a restart. Do not switch the same profile from the folder to the packed file: pnpm then deletes `node_modules` in the plugin's folder. `pnpm install` in `eidolon` restores it.

## Verify a development site

Install the packed plugin in a separate `sdk` profile. Set `EIDOLON_LIVE_SDK` to that DSH home and `EIDOLON_LIVE_INFRA` to the existing connected plugin’s home. Keep the credentials in place. Run [the checks](evals/live/run.mjs) from the repository root. Use a development account authorized for the chosen inputs and compute. The default scenarios use synthetic data.

- The script uses separate main Sessions to check proposal revisions, conflicts, layout, recovery and isolation.
- Without `--compute`, the script checks the account and prepares a task. Adding `--reports --compute` submits two reports on the same records, reconnects and checks each result and release.
- `--isolation` tests concurrent edits and separate histories with two clients. It submits no GPU training.
- If both reports have receipts but a reconnect timed out, stop the original test SDK Host. Run `--reports --compute --resume <previous-test-directory>` only on your own isolated test data. The script copies the test state, checks both calls, follows pending receipts and verifies both reports and resource release. It issues no new approvals or compute submissions.
- `--compute --lose-receipt` trains a classifier and tests recovery of its original call. Add `--reload` to load the model in a separate read-only container and predict two new inputs. `--compute --cancel` requests two training runs to test cancellation through the tool and the DSH job. Each invocation creates a separate test Session. Stopping a job retains its files.
- `--gpu --compute` runs a [two-field extraction experiment](evals/live/gpu/scenario.mjs). A site classifier learns from synthetic demonstrations and proposes labels. The test adapter confirms label use and single-GPU training separately. A CPU function reloads the small low-rank adapter read-only and reproduces original predictions. A separate scorer checks records, fields and critical false positives on held-out tickets. Check Session history, site status and active tasks. This exercises the workflow. Automated approvals do not establish human review.
- If training has success and release receipts but the Session is missing results, stop that test's SDK Host. Use `--resume <prior-test-home> --compute` to check the original order and sessions in a fresh copy and resume status checks and verification. Use only isolated test homes you created. Recovery reads the original materials and uses remote CPU resources without resubmitting GPU training.

### Compare two supervised methods on public reviews

The optional [review experiment](evals/live/llm/prepare.py) uses Kotzias, D. (2015), [Sentiment Labelled Sentences](https://doi.org/10.24432/C57604), UCI Machine Learning Repository, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Use the original UCI ZIP. The script normalizes whitespace, removes duplicate texts and samples equal class counts. It selects 512 Amazon product reviews for teacher labeling and reserves 100 Yelp restaurant reviews for a separate test. Existing labels stay out of the teacher request. The independent comparison uses a fixed keyword rule and allows at most five false positives among 50 negative reviews.

For a larger run use the [pinned Amazon Polarity revision](https://huggingface.co/datasets/mteb/amazon_polarity/tree/ec149c1fe36043668a50804214d4597804001f6f). Save the first 112 MiB of `train.jsonl` and first 5 MiB of `test.jsonl` under those names in one source directory outside the repository. The script checks both digests, uses complete records with 80 to 182 printable ASCII characters, filters likely contact details, deduplicates and balances polarities. The source contains 16,000 reviews. Another 1,000 disjoint reviews from the test split are sealed, with at most 50 false positives among 500 negatives. This sample tests system behavior and cannot represent the full distribution.

1. Use the connected `eidolon` CLI. Set `PLUGIN` to the installed package directory. For uncached weights, follow [pretrained language models](packages/infra/README.md#pretrained-language-models). The teacher is `Qwen/Qwen2.5-1.5B-Instruct` at `989aa7980e4cf806f80c7fef2b1adb7bc71aa306`. The student is `Qwen/Qwen2.5-0.5B-Instruct` at `7ae557604adf67be50417f59c2c2f167def9a775`.
2. Run `eidolon python eidolon/evals/live/llm/prepare.py <archive-or-source-directory> "$PLUGIN" <new-private-directory>` to seal the evaluation set and run the GPU teacher. For a separate large-sample rules baseline use `python3.13 eidolon/evals/live/llm/prepare.py --report <source-directory> <new-report-csv>`. The report table pairs the original `label` with a rule prediction in `baseline`. The training table pairs teacher proposals in `label` with original polarity in `current`. Keep outputs outside the repository.
3. Run `node eidolon/evals/live/run.mjs --compute --gpu --llm <prepared-directory>`. The adapter approves the labels and training separately for each method. Verify identical partitions, distinct run receipts, read-only reloads, independent scores and stopped applications. These scripted decisions do not document human review or authorize release.
4. To test private delivery, append `--delivery run-1` or `--delivery run-2` to the fresh experiment in step 3. The script requests separate approvals for trial, private deployment, invocation and shutdown of the selected model after verification passes. It uses real GPUs in the connected workspace and cannot run with `--resume`. After an interruption, check the original function and shutdown receipt before attempting another deployment.

If tracking stops after the first independent check and the second submission, close the isolated SDK Host and keep its working directory. Run `node eidolon/evals/live/run.mjs --compute --llm <prepared-directory> --resume <original-test-home>`. The script checks the original files and uses a separate copy of the Playground database. It can follow the second call, confirm release and perform independent inference and scoring. It cannot approve another training run.

### Start with labeled comments

In a connected Web client open a folder containing just a labeled CSV. Explain which comments need human review, what the codes mean and whether to run a pilot. Check the row count, destination, time and proposed error limit before approving. Pick a self-test mistake in the Playground and tell Chat which error matters more. After retraining, compare missed and extra cases. Follow [trials and publication](packages/infra/README.md#iteration) to try a model in another chat and decide on publication in the original. The teacher workflow below applies when you have a teacher and an independent evaluation set.

### Try the review task through Web chat

Use the teacher materials from steps 1 and 2. Set `EIDOLON_LIVE_PLUGIN` to the installed package directory and `EIDOLON_LIVE_INFRA` to the connected account plugin’s home. Run `node eidolon/evals/live/llm/workspace.mjs <new-workspace> <prepared-directory>`. The [workspace helper](evals/live/llm/workspace.mjs) checks the existing teacher run and copies only the public review table, student program and task notes into a fresh directory. It starts no training. Keep both directories separate. To enable independent evaluation, set `holdoutFile` under the Web profile’s `eidolon-train` config to the absolute path of `holdout.json` in the private prepared directory. Restart the Web Host after editing its profile. Merge these fields into the existing `eidolon-train.config`. A later patch for the same entry replaces the entire configuration, so preserve existing paths and resource settings. Adjust `maxViewBytes` if large records exceed the read limit.

1. Open a new DSH Web session and choose a chat model. Open **Playground** in the right sidebar.
2. Try “Use these public reviews and the existing teacher labels to fine-tune a small sentiment model with LoRA. Suggest acceptance criteria, let me review the labels and ask before training.” Check disagreements, then approve or decline label use. Check the destination, GPU and time limit on the separate training card. For data checks alone, try “Give me only a data quality report. Skip training.”
3. When training finishes, ask in the same conversation, “Reload the model and compare it against the original baseline on the held-out reviews. Ask me first. Do not retrain or deploy.” Check the separate approval, the reproduced acceptance predictions and errors on the 100 or 1,000 held-out reviews for the small or large sample.
4. Open self-test errors from internal acceptance, select one or two and ask the agent to analyze them. In the evaluation view, select **Improve v1** and change one condition. Check what stays fixed and approve label use, retraining and evaluation separately. Open **Compare runs** to check total errors and critical false positives.
5. On the card for a successful retest, choose **Model and service**. Enter one new review per line and select **Preview trial**. For delivery, use **Preview deployment**. Once deployed, enter a new review and select **Preview call**. Finish with **Preview stop**. For each step, review the draft in the original Session, send it and approve the action separately. Follow the [trial and delivery instructions](packages/infra/README.md#iteration) to check predictions and shutdown.
6. In a new chat in the same workspace, choose **Add data, models or evaluations**, select a model that passed independent testing and click **Prepare trial**. Add one new review per line and send. Check the run, weights and inputs before approving. Verify the predictions, release receipt and original training history.

## Merge a new DSH version

```bash
git remote add upstream https://github.com/deepseek-ai/deepseek-harness.git
git fetch upstream --tags
git merge <DSH tag>
```

Then set the `@deepseek-ai/*` versions in `eidolon/packages/*/package.json` and the `engines.dsh` range to that release, run `pnpm install` in `eidolon`, and run the checks above.

This repository is public. Keep site addresses, credentials, and product plans out of it.
