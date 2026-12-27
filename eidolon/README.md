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
| [Controlled revision replay](evals/replay/iteration.mjs) | With the same SDK directory, run `node eidolon/evals/replay/run.mjs --iteration` to check source runs, internal regressions and a rejected change of base model. No credentials are required |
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

The [development launcher](dev/web.sh) uses `~/.dsh/eidolon-dev` by default. If you set `DSH_HOME`, use the same absolute directory in every terminal. Keep it across restarts to reuse the Web profile, Sessions, projects and login signing key.

Create the directory and put your site’s DSH patch in `infra.yml` inside it. Follow **Configuration** in the [plugin README](packages/infra/README.md). Set `eidolon-infra.config.serverUrl` for the site. To reuse an existing connection, point `eidolon-infra.config.home` at the connected account directory. Keep credentials there and outside the repository.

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

- `--projects` uses DSH workspaces and remotes to create four links between three Sessions and two projects. It saves two Session proposal versions and one card placement, then checks lock conflicts, retries, restart recovery, result locations and access across Sessions. It checks project A history and receipts, verifies that B stays unchanged and looks for unexpected legacy records in the working directory. Omit this flag to check directory mode.
- Without `--compute`, the script checks the account and prepares a task. Adding `--reports --compute` submits two reports on the same records, reconnects and checks each result and release.
- `--projects --isolation` uses a connected site and two DSH clients to check concurrent edits, layout, unlinking and session isolation in a shared project. This check submits no GPU training.
- If both reports have receipts but a reconnect timed out, stop the original test SDK Host. Run `--projects --reports --compute --resume <previous-test-directory>` only on your own isolated test data. The script copies the test state, checks both calls, follows pending receipts and verifies both reports and resource release. It issues no new approvals or compute submissions.
- `--compute --lose-receipt` trains a classifier and tests recovery of its original call. Add `--reload` to load the model in a separate read-only container and predict two new inputs. `--compute --cancel` requests two training runs to test cancellation through the tool and the DSH job. Each invocation creates a separate test project. Stopping a job retains its files.
- `--projects --gpu --compute` runs a [two-field extraction experiment](evals/live/gpu/scenario.mjs). A site classifier learns from synthetic demonstrations and proposes labels. The test adapter confirms label use and single-GPU training separately. A CPU function reloads the small low-rank adapter read-only and reproduces original predictions. A separate scorer checks records, fields and critical false positives on held-out tickets. Check project history, site status and active tasks. This exercises the workflow. Automated approvals do not establish human review.
- If training has success and release receipts but the project is missing results, stop that test's SDK Host. Use `--projects --resume <prior-test-home> --compute` to check the original order and sessions in a fresh copy and resume status checks and verification. Use only isolated test homes you created. Recovery reads the original materials and uses remote CPU resources without resubmitting GPU training.

### Compare two supervised methods on public reviews

The optional [review experiment](evals/live/llm/prepare.py) uses Kotzias, D. (2015), [Sentiment Labelled Sentences](https://doi.org/10.24432/C57604), UCI Machine Learning Repository, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Use the original UCI ZIP. The script normalizes whitespace, removes duplicate texts and samples equal class counts. It selects 512 Amazon product reviews for teacher labeling and reserves 100 Yelp restaurant reviews for a separate test. Existing labels stay out of the teacher request. The independent comparison uses a fixed keyword rule and allows at most five false positives among 50 negative reviews.

For a larger run use the [pinned Amazon Polarity revision](https://huggingface.co/datasets/mteb/amazon_polarity/tree/ec149c1fe36043668a50804214d4597804001f6f). Save the first 112 MiB of `train.jsonl` and first 5 MiB of `test.jsonl` under those names in one source directory outside the repository. The script checks both digests, uses complete records with 80 to 182 printable ASCII characters, filters likely contact details, deduplicates and balances polarities. The source contains 16,000 reviews. Another 1,000 disjoint reviews from the test split are sealed, with at most 50 false positives among 500 negatives. This sample tests system behavior and cannot represent the full distribution.

1. Use the connected `eidolon` CLI. Set `PLUGIN` to the installed package directory. For uncached weights, follow [pretrained language models](packages/infra/README.md#pretrained-language-models). The teacher is `Qwen/Qwen2.5-1.5B-Instruct` at `989aa7980e4cf806f80c7fef2b1adb7bc71aa306`. The student is `Qwen/Qwen2.5-0.5B-Instruct` at `7ae557604adf67be50417f59c2c2f167def9a775`.
2. Run `eidolon python eidolon/evals/live/llm/prepare.py <archive-or-source-directory> "$PLUGIN" <new-private-directory>` to seal the evaluation set and run the GPU teacher. For a separate large-sample rules baseline use `python3.13 eidolon/evals/live/llm/prepare.py --report <source-directory> <new-report-csv>`. The report table pairs the original `label` with a rule prediction in `baseline`. The training table pairs teacher proposals in `label` with original polarity in `current`. Keep outputs outside the repository.
3. Run `node eidolon/evals/live/run.mjs --projects --compute --gpu --llm <prepared-directory>`. The adapter approves the labels and training separately for each method. Verify identical partitions, distinct run receipts, read-only reloads, independent scores and stopped applications. These scripted decisions do not document human review or authorize release.
4. To test private delivery, append `--delivery run-1` or `--delivery run-2` to the fresh experiment in step 3. The script requests separate approvals for trial, private deployment, invocation and shutdown of the selected model after verification passes. It uses real GPUs in the connected workspace and cannot run with `--resume`. After an interruption, check the original function and shutdown receipt before attempting another deployment.

If tracking stops after the first independent check and the second submission, close the isolated SDK Host and keep its project folder. Run `node eidolon/evals/live/run.mjs --projects --compute --llm <prepared-directory> --resume <original-test-home>`. The script checks the original files and uses a separate copy of the project database. It can follow the second call, confirm release and perform independent inference and scoring. It cannot approve another training run.

### Try the review task through Web chat

Use the teacher materials from steps 1 and 2. Set `EIDOLON_LIVE_PLUGIN` to the installed package directory and `EIDOLON_LIVE_INFRA` to the connected account plugin’s home. Run `node eidolon/evals/live/llm/workspace.mjs <new-workspace> <prepared-directory>`. The [workspace helper](evals/live/llm/workspace.mjs) checks the existing teacher run and copies only the public review table, student program and task notes into a fresh directory. It starts no training. Keep both directories separate. To enable independent evaluation, set `holdoutFile` under the Web profile’s `eidolon-train` config to the absolute path of `holdout.json` in the private prepared directory. Restart the Web Host after editing its profile. Merge these fields into the existing `eidolon-train.config`. A later patch for the same entry replaces the entire configuration, so preserve existing paths and resource settings. Adjust `maxViewBytes` if large records exceed the read limit.

1. Open the new directory in DSH Web and choose a chat model. Create a project in Playground. When it is the session’s only active link, look for its name above the message field. If you see a button to select the project instead, choose it for this message.
2. Try “Use these public reviews and the existing teacher labels to fine-tune a small sentiment model with LoRA. Suggest acceptance criteria, let me review the labels and ask before training.” Check disagreements, then approve or decline label use. Check the destination, GPU and time limit on the separate training card. For data checks alone, try “Give me only a data quality report. Skip training.”
3. When training finishes, ask in the same conversation, “Reload the model and compare it against the original baseline on the held-out reviews. Ask me first. Do not retrain or deploy.” Check the separate approval, the reproduced acceptance predictions and errors on the 100 or 1,000 held-out reviews for the small or large sample.
4. Open self-test errors from internal acceptance, select one or two and ask the agent to analyze them. Prepare a revision that changes one condition. Check what stays fixed and approve label use, retraining and evaluation separately. Compare total errors and critical false positives across runs.
5. Try a model that passed verification. Enter one new review per line, preview, send and confirm the trial. For delivery, preview and approve a private deployment separately. Invoke it on a new review, then ask “Stop the private function just deployed and check the shutdown receipt.” Stay in the original Session and check the [trial and delivery instructions](packages/infra/README.md#iteration).

## Merge a new DSH version

```bash
git remote add upstream https://github.com/deepseek-ai/deepseek-harness.git
git fetch upstream --tags
git merge <DSH tag>
```

Then set the `@deepseek-ai/*` versions in `eidolon/packages/*/package.json` and the `engines.dsh` range to that release, run `pnpm install` in `eidolon`, and run the checks above.

This repository is public. Keep site addresses, credentials, and product plans out of it.
