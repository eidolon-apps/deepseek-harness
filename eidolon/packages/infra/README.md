# @eidolon-apps/dsh-infra

English | [中文](README.zh.md)

Describe a task, prepare data, evaluate existing predictions or train a model in chat. This package includes `eidolon-infra` to connect an Eidolon Infra account and `eidolon-train` to manage tasks, reports and training.

## The account

`eidolon-infra` adds:

- the `eidolon` command, which the agent runs in its shell;
- the account on the plugin's page: sign in, see who is connected, sign out;
- the `eidolon-infra` skill, which explains the command and its limits to the agent;
- one setting for automatic compute across the managed command and the research tools.

In **Plugins → Eidolon Infra → Settings**, the Host owner can test a trusted SDK address without sending a login. Enter the HTTPS origin and SDK port. **Restore default** edits the field. **Switch and sign in** verifies the new account before changing the destination. Sign in again from the account card to change accounts on the same site. Local history stays in place. Follow earlier work at its original site. Old site credentials stay separate until revoked.

**Automatically use Eidolon Infra compute (Credit)** is off by default. Turning it on authorizes all Sessions in this Host profile to use compute with this login, workspace and environment. Covered operations include training, remote reports and retries, evaluation, trials, inference and direct calls to the bundled client for `run`, `python`, `shell` and `image build`. With the switch off, expect a prompt per operation. Deployment, service shutdown, resource deletion, changes to training data roles, teacher review and independent DSH policies keep their own checks. The trial website and guest links use their own controls.

Permission survives a restart with the same login. If account checks fail, automatic use pauses. The owner can still turn it off. Signing in again, signing out or switching sites requires new permission. Turning it off blocks further automatic submissions and leaves running work in place. Remote code may send selected files and use workspace Credit. Expense queries and spending caps are unavailable. Reading local history starts no job. A remote program that lists history still uses compute.

The bundled plugin in Eidolon Studio exposes the same account and compute controls in **Plugins → Eidolon Infra**. It verifies a read-only command in the application. Reinstall Studio if verification fails. Separate plugin installs keep the command in the user directory.

## The `eidolon` command

Eidolon Infra is compatible with the Modal client, so `eidolon` runs the `modal` Python package, version 1.7.1. The plugin installs it into an environment of its own, with locked and hash-checked packages. `eidolon` differs from `modal` in four ways:

- It connects only to the configured Eidolon Infra address. Without an address it stops with an error, and it refuses modal.com.
- It ignores `MODAL_*` variables and `~/.modal.toml`, so another account on this computer is neither used nor changed.
- `eidolon auth status`, `login`, and `logout` manage the account and print JSON. `logout` also revokes the token on Eidolon Infra.
- `eidolon python script.py` runs a script that imports `modal` with the same settings.

In the agent shell, submit `eidolon run --detach job.py` directly using the bundled command's absolute path. If a wrapper hides the run from command review, the client exits before importing the job. This check prevents accidental submissions. A program that changes its own environment can defeat it. Ordinary terminal use is unchanged.

## One Playground per main Session

In **Standard**, ask general questions and request model work in one conversation. The agent decides when to use the training skill. DSH locks a recorded preset when the first turn starts. Presets without the skill tool, including **Chat**, keep their original capabilities.

Ask for a concrete study design, such as a comparison of two existing models without running them. A `train_plan` item with `deliverable: "proposal"` needs an id, title and question. No site or labeled data is required. Inspect the proposal in Playground. In the current task record choose **Discuss in chat** to preview the exact version before adding a draft. Approve each run separately.

Use `sources` to pin earlier item versions with their roles. Use `use` for a shared decision, `replace` for a discarded choice, `revise` for the original of an edit, or `compare` for different items, revisions or terminal attempts. Read the exact item and version with `lookup`. Include `run` to isolate one attempt even after a retry. Proposals cannot be selected, submitted through `train_report` or used as execution prerequisites.

For a new path, `branch: { intent: "alternative", from: { id, version } }` preserves a named starting point. Use `continue` to extend it. Add `run` to `from` for one terminal attempt. Omit `branch` if the intent is unclear. `dependsOn` pins prerequisites when published. A custom attempt exposes the approved file digests in `approvedInputs`.

Use `facts: [{ field: "criteria", quote }]` on a `train_plan` edit with a short, non-sensitive phrase. The whole edit fails unless the exact phrase matches one direct user message in the authorized main Session. Alternatively, call `locate` separately and supply a verified `message` position in place of `quote`. The research record stores the position only. DSH logs the tool arguments. A binding targets `question`, `criteria`, `method`, `why`, `decision.conclusion` or `decision.uncertainty`. An explicit list replaces prior bindings. Omission keeps bindings only for unchanged fields. `unavailableFacts` identifies fields whose original messages can no longer be verified.

Use `train_inspect` for a local check. Its `check` points to aggregates for the full table or verified training rows, with any filters applied. Read `observations` with an empty `train_plan` request, then use `lookup` with the exact `id` and `version`. Repeated previews reuse the same counts. Changing the population creates a distinct reference, even for the same file.

For an ongoing record, the plugin prompts the model to save a judgment when evidence changes a choice or justifies stopping. Discussion, unchanged judgments and withdrawn requests can leave the record untouched. For a requested judgment, add a new non-executable `proposal` and cite earlier versions in `sources`. If the user supplies the conclusion directly and there are no other sources, bind `decision.conclusion` to that message. A result reference also needs its terminal `run`. Record the evidence assessment in `decision.verdict` (supported, refuted or unresolved), the conclusion in `decision.conclusion` and its limits in `decision.uncertainty`. Give the recommendation in `decision.action` and justify its cost or value in the item's `why`. Include `decision.next` unless stopping. The Host keeps earlier judgments intact. A recommendation grants no approval.

Ordinary plan results include a focused `review` when there are criteria, references or judgments. The training skill loads [execution details](skills/eidolon-training/execution.md) on demand. **Research progress** follows the exact sources and later uses of each record in the current conversation. Older snapshots stay pinned. Opening a cited attempt shows only its recorded outcome, even after a retry. Returning to the item restores its current status.

When sending research references from Playground, the plugin rechecks the current Session and every source. Denial preserves the draft and refreshes Playground. After access returns, retrying the read leaves the message unsent until you submit it. Result previews show aggregate figures. The draft carries a removable reference to the exact attempt or published result. A missing evaluation cannot be replaced with an internal score.

Every edit must include the last plan `revision`, starting at `0`. A read with `{}` lists the ids, versions and titles of older decisions in `earlier` when available. A proposal may name workspace materials in `files`. Saving it neither reads nor uploads files. An execution lists its own inputs. When amending a proposal’s method, model or files, add a `revise` source pinned to the current item version. Give a different choice its own id and preserve the shared design. See the [on-demand classifier and delivery guide](skills/eidolon-training/classification.md).

To choose the next step or recover context, pass `{"advise":{"goal":"evaluate","evidence":["model","program"]}}` alone to `train_plan`. The model supplies intent and observed evidence. The plugin returns visible versions, open attempts and a suggestion for this Session. Pin an explicit reference with `id` and `version`, adding `run` for a specific attempt. This read does not inspect inputs, create cards or request execution. Use `implement` when asked to write the program. Every deliverable can cite earlier decisions. Execution prerequisites and approvals are checked separately. See the [offline cases](../../evals/vibe/README.md).

For custom Python, save a selected `train_plan` item with `deliverable: "experiment"`, `files` and `experiment`. List the entry script and all inputs relative to the workspace. Set `entry`, `seconds`, `gpus` (zero for CPU), optional exact `packages` and `outputs` relative to `outputs/`. The program runs without network access or mounted volumes. To report measurements, declare `metrics.json` and write a JSON object of finite numbers to `outputs/metrics.json`. Independent CLI operations have no automatic link to this item.

A complete manifest lets you request execution. If the Host detects reserved rows or cannot verify a protected input, the item keeps the affected file and reason on reopen. There is no execution card or run. Review the material and request a fresh check. A denied card also creates no run.

Request `train_report` with `start` for the selected id and version. Check destination, files, dependencies and limits before requesting execution. Use `read` to inspect results, `follow` to reconnect or `stop` to cancel. Only a failed or stopped experiment can use `retry` with the last run in `retryOf`. Changed inputs need a new version. Missing files leave partial evidence. Complete results can be referenced in another chat as program measurements and file digests. That reference transfers neither files nor access to a volume.

If the connection fails, check the account in **Plugins → Eidolon Infra** and the configured site connection. The agent is instructed to stop. The general DSH shell still supports local programming.

Select the orbit icon on home or in the conversation header. Hover or focus it to see **Open Playground**. The right sidebar’s **+** menu also opens **Playground**, even before there are results. Each Session has one Playground. Select a result in chat to find its record in **Playground**. See the [user journey](../../docs/playground/README.md#journey).

Choose **Materials** on Home or **Use from another chat** under **+** in a conversation. The plugin checks the version and access when adding [cross-chat materials](../../docs/assets/README.md), sending them and opening the source. A pending addition cannot change the draft after a change of Session, connection, editor, draft or attachments. Playground groups references by the selected message and withholds guidance about a set if any item is missing.

The Host stores published versions, receipts, manual proposals and layout in a native DSH SQLite domain at `$DSH_HOME/data/eidolon/playgrounds.sqlite`. Keep the database, local orders and original inputs together when backing up.

Playground automatically resubscribes once when a plugin update interrupts a read. After a host disconnection, records refresh when the connection returns. Choose **Retry** if loading still fails. Retrying a read never submits training. Access denial has a separate message.

## From a goal to a report

Try asking “Did support use the wrong policy or miss a handoff? I just want two reports.” Even without a table, you can agree on the checks, the definition of an error and the evidence each task needs. If you only have the policy records, finish that report first. The handoff task stays available until you have the transfer records.

Describe the goal directly or choose a question or **Ideas** on Home. **Explore examples and methods** in an empty Playground and the composer’s **+** menu open the same explorer. Search by question, material or method and change one condition to see its effect. **Add to draft** adds only the previewed text. Confirm before appending to existing content or cancel to keep it unchanged. Examples supply no data or permissions.

After selecting material, preview questions above the composer. Use **Explore this record** for the published summary of one dataset or evaluation. For a table check in the Playground, select **Explore this check**. Review the scope and limits, add a question, edit it and send it yourself. Reopen the explorer to revisit the last example you added. Compare a new question with the unchanged last example or material question, then replace it or keep both. Edit your own wording manually. On a single research record, select **Revisit materials** to discuss a new batch or a correction, or add just the reference and ask your own question. See [what guidance can use](../../docs/playground/guidance/README.md#current).

Use **Scenarios** or **Methods** to search, enter your own terms, specify materials or a base model and lock known choices. When you return to examples, the draft preview includes only your changes by default. Select **Include this example question** to discuss the hypothetical case too. Edit and send from chat.

Choose **Review and save** to keep a version. Review the objective, locked choices and missing requirements, then select **Save to session**. The plan appears in this Session’s Playground overview. **Edit plan** requires confirmation to change a locked choice. **Save as a new plan** keeps the original plan intact. Saving neither sends a request to the model nor starts a job.

Choose **Ask AI to edit**, describe the changes in the chat draft and send it. The agent suggests edits to the version attached to that message. Use **Preview AI edits** to inspect the differences and explicitly confirm changes to locked fields. Cancel leaves the version unchanged. Saving adds a version to this session. If another window has saved a newer version, keep your input as a separate plan or request edits from the latest version.

| What you need | How to get it |
| --- | --- |
| Evaluation criteria | Use `train_plan` to record the goal, unit, criteria and selected tasks. Write the complete standard in `criteria`, up to 4,000 characters with line breaks. Keep other fields on one line. Use `train_report` to save it without submitting data |
| Clean data | Check the files and scope on the approval card. Eidolon Infra produces a dataset and reports separate counts for retained, duplicate, conflicting and incomplete records |
| A baseline report | Supply reference and prediction columns for the same inputs. Check how many records took part before interpreting the matches and differences. These records alone cannot establish performance on new inputs |

Each task can finish independently. Revising one check keeps the old version and calls for new evidence on dependent tasks. Changing the selection leaves running jobs alone. Comparing existing predictions requires no access to the original model. If you have a model without predictions, describe how to run it and which data it may use.

### Check the data and results

1. Use independent CSV, TSV, JSON array or JSONL evaluation files in the working directory. The plugin rejects linked files and matches to a training table digest in this Session. At approval and submission, it checks the original column names or an explicit mapping with the same number of inputs and an answer against this Session’s reserved validation and test sets. Exact matches on both inputs and answer are rejected. Each source read is bounded by `maxReportBytes`. Restore the original table if its columns are present but the source cannot be verified. Keep cross-session, rewritten or unmappable examples separate.
2. Check the workspace and files on the card. **Approval sends all columns in the listed files.** The input columns define the grouping key. Leaving them empty uses every column in each file except the reference and prediction columns.
3. The site sets aside rows with missing inputs or required references. Conflicting references or predictions for the same input set the entire group aside. Other groups retain the first record. Comparison uses trimmed values on retained records. Blank predictions count as differences. No retained records means insufficient evidence.
4. Expand the artifact details. Each run on the `eidolon-reports-…` volume has a `data.jsonl` file with the cleaned columns and an `index.jsonl` file with the disposition of each source record, its output row and comparison where applicable. File and record numbers start at one and exclude headers. A separate container reopens the files read-only. Check the outcome against the task criteria.

Deployment, call ID, verified output and release are tracked separately. A deployment marker alone leaves execution unknown. An external recomputation cannot close the original attempt. For an unconfirmed call, ask the agent to use `train_report` with `follow` on the same item and version. When a check yields no new evidence, explain the last confirmed stage and the remaining gap. A monitoring request or new evidence can warrant another check of that order. To cancel, use `stop` and wait for confirmation. After replacing a file, request another version with the same settings. Each remote version requires a new approval and preserves prior reports. Once you save a plan, use a plugin that understands plan records. Older readers reject unknown records.

## Training

The `eidolon-training` skill guides the agent on when to suggest training. These tools work with tabular data and training briefs.

| Tool | What it does |
| --- | --- |
| `train_inspect` | Reports column names and statistics. When the table digest matches the latest brief, limits statistics and previews to its verified training rows |
| `train_brief` | Save a brief. A new row assignment or input and answer mapping needs a local decision first. Declining preserves the prior brief and skips template copying. Approval grants no execution rights. |
| `train_baseline` | The DSH Host scores a constant answer, keywords or a prediction column on the brief’s self-test rows |
| `train_review` | Check the teacher version, instructions and training excerpts on a native approval card. A decision applies to that batch and saves no training order |
| `train_verify` | By default, check a supplied report locally. Use `evaluate` to request compute to reload and score on site. Return aggregates only |
| `train_run` | Trains one version and judges it, with compute permission |
| `train_status` | Reports versions, runs, and results |
| `train_errors` | Shows self-test mistakes. Pass up to ten source record numbers in `rows` to return only those mistakes, numbered from one after the header |
| `train_stop` | Stops a run |
| `train_deliver` | Request a trial, private deployment, invocation or stop for a verified built-in text model passing internal acceptance or a single-GPU student passing independent evaluation |

The plugin checks each version before submission.

- By default, the confirmation card identifies the destination, method, hardware, time limit and row count. Changing the connected workspace invalidates approval.
- Within a Session, records shared by versions with the same table digest keep their original role in training, self-test or acceptance. Input and answer columns cannot trade roles on shared self-test or acceptance records. Changing the table bytes creates a different digest. Reserve independent acceptance data when revising a table.
- The plugin recomputes classes from training rows at submission. It sends `classes` when there are at most 200 distinct answers, each on one line of at most 120 characters, with at least two rows per answer on average. Otherwise it sends `null`.
- The plugin rejects byte-for-byte copies of the source table in the training code. Only prediction receives acceptance inputs, without answers. The agent can see training logs. Acceptance reports progress and generic failures only. Other tool calls that name the folder holding the divided rows are refused.
- Exceeding a limit means `missed`. An error rate within the limit is `unclear` until its 95% upper confidence bound also fits. The manual review rate uses the observed percentage.
- Training tools resolve the current main Session on the Host. A draft or a view in another window cannot redirect a write.

Each training run has its own Eidolon Infra app and stores results separately on the training volume. Closing DSH leaves submitted training running. Verify the original Session and run when resuming. Packages from `requirements.txt` install on first use and are reused later.

Copying a directory does not transfer training history. Local orders, results and split rows live in the plugin home.

### Teacher examples and student training

1. Agree on outputs, a baseline and unacceptable errors. Keep held-out questions, answers and baseline predictions with the evaluator. Register their digest and a critical false-positive rule with the Session.
2. Bring authorized labels or run the [example teacher](skills/eidolon-training/teacher/label.py) with `eidolon python`. It learns a classifier for each field from labeled demonstrations on the site, then predicts labels for new texts. The instruction describes the task for review. Check a small batch before scaling. You can stop after generation or review.
3. In `train_brief`, identify the teacher, input and call digests, and optionally the source in `teacher.inputSource`. Use `current` for a reference label or earlier prediction. Only paired training rows count toward disagreement. In `train_review`, check both labels and the reason. Web prioritizes disagreements in up to three excerpts. On a summary-only client, check the listed source rows before deciding. The sample does not estimate error rates. Dismissing the card records no decision. Review each new version. Accepting the batch permits label use. Starting `train_run` requires separate approval. An internal test against teacher labels measures agreement only.
4. For a separate check, specify the weights file, holdout digest and critical limit before training. With the bundled single-GPU student, one label field and a configured holdout, request independent evaluation in the original training session. Check the scope of `train_verify`. A fresh GPU container reloads the read-only weights and reproduces the acceptance predictions. An independent CPU task scores the separate holdout. Each run allows one such evaluation. After an interruption the Host attempts to stop that app. If release is unknown, check the original site and report before proceeding.

You can also use the [report helper](skills/eidolon-training/teacher/verification.py) to write `.verification.json` beside the original order, then use `check` with `train_verify` to recompute scores locally. Mismatched weights, orders, predictions or inputs prevent acceptance. The plugin cannot authenticate an external report’s author or establish independence. Exceeding a critical limit fails the retest. Verification does not deploy models.

<a id="pretrained-language-models"></a>
### Pretrained language models

Choose models the workspace may use. Specify the repository and full commit. Skip staging for a verified revision on the connected workspace’s `eidolon-model-cache` volume. Training and inference read the cache. Stopping a job retains cached and learned weights.

With Python 3.11 or newer, run `python3 stage.py <owner/model> <commit>` from the [student directory](skills/eidolon-training/student/). This downloads public files to the Host and uploads them with the connected CLI. For a large transfer, add `--manifest <new-file>` to fetch only the official file list. Keep this file unchanged. With permission to run a CPU worker, use `eidolon python stage.py <owner/model> <commit> --manifest <file> --site-download huggingface.co`. The worker checks file sizes and digests against the supplied list. Use `hf-mirror.com` only with explicit authorization for that destination.

For a field with a fixed set of choices, the [language model teacher](skills/eidolon-training/teacher/llm.py) scores the choices on a site GPU. The [student](skills/eidolon-training/student/learner.py) requires distinct single-token class labels. Use LoRA for low-rank updates to attention or select the last decoder block for direct tuning. Both require a compatible causal model and one GPU supporting bfloat16. Keep the original model revision, tokenizer and parameters to reload the learned weights. The [training skill](skills/eidolon-training/SKILL.md) lists the settings.

When amending `method.params` in `train_brief`, omitted keys keep their values from the selected version. Set a key to `null` to remove it, for example `{"method":"last_layer","rank":null}` when switching from LoRA. The new version omits the deleted key. Earlier runs retain their settings.

### Training workspace

Open **Playground** in Web or Desktop. Follow a named result from chat to **Research progress**. **View receipts** lists the evidence. Use **Find node** to return. Keep coding in the same Session.

**Branch from here**, **Redo** and **Select for comparison** prepare a draft in the main composer. Choose a second node to check comparability. Under **Comparison goal**, you can also choose to interpret existing evidence, design a fair comparison or check retest requirements. Preview both sources and the request before adding them. Retesting uses compute permission. A revision keeps its source. A replacement shares only explicitly retained inputs.

Use DSH’s native `ask_user_question` when different interpretations would change the work. Answer in chat or dismiss the question. Execution requires compute permission. A `train_plan` lookup links to the exact item without changing the plan.

Choose **View record** in chat to locate the recorded operation. For example, **Service stopped** reports its outcome. Opening the record cannot stop the service again. Open **Model and service** to check the latest operation.

Open **Details** for a goal, input, run or evaluation. Choose a run by its identifier. Return to the original message or to Playground.

Internal acceptance and independent evaluation have separate cards. The combined verdict covers all limits. From training or internal acceptance details, choose **View independent evaluation** when the overview has a retest for the same Session, version and run. If the retest arrives while you are reviewing errors, the new button leaves your selection and question in place. From the retest, choose **View internal acceptance** when that card is available.

Use **Find training run** to bring a run into view. Choose a run when several are available. A completed report can be recovered from a published result for the same task, version and run. **View original record** shows its submission state.

When `train_run` returns a run number, that run has compute permission and DSH has queued its order locally. No further confirmation in Playground is needed. The agent is instructed to wait for the background update without polling or resubmitting. The site receipt confirms acceptance, and the `training` stage indicates that training is underway.

If the overview cannot load its cards, select **Retry** to read the current page again. Retrying never resubmits training. After a brief disconnection, the launcher resumes checking the same call. A lost connection does not imply that training stopped.

If submission or completion remains unconfirmed, open the run in the Session that started training. Select **Check in chat** under **Runs** or **Overview**. Check the plan and run number, choose **Add to chat**, then send the message yourself. The draft asks the agent to check and resume tracking the original call without resubmitting training. Historical snapshots and other Sessions omit this action. It disappears when live updates resume or the run ends.

Choose **Add to chat** on a plan. Check the preview, add a question and send. Earlier messages keep the original references after a plan edit.

Choose **View sample excerpts** on the latest brief in this Session to compare teacher and reference labels. The pane requests up to three training excerpts only when expanded. Recheck the source if the link is revoked, the Session revision changes or the original table cannot be verified. Viewing excerpts leaves them out of the conversation and grants no permission to use the labels.

Open the evaluation from a completed training card, the completed result from a launch record or the details of internal acceptance. **Review self-test errors** loads up to 10 records per page. Keep the original working directory, local order, result and unchanged table. The workspace rejects linked files. Older runs without a local digest and independent evaluations provide summaries only.

Select errors, then edit your question in the chat draft. **Preview before adding** identifies the training goal, run and source records by default. To discuss their contents, verify permission to share, then choose **Include selected input excerpts, references and model predictions**. **Add to chat** and sending both check the original records. If verification fails, remove the reference to send the remaining text. The sent reference opens the original row and **Show in chat** returns to the question. References request discussion only. For historical records, append the record numbers and add your correction in chat. Both paths leave data and training unchanged.

Use **Refresh** to reread the summary. The visible tab also refreshes on reconnection and training job changes in this Session. **No live progress** means the Host cannot confirm whether the run ended. Reading never starts or resumes training. **×** stops tab updates and leaves jobs and approvals unchanged.

The training card shows confirmed stages. Measured steps and batch cross-entropy appear when reported by the program. A short job may first show samples during acceptance. Use acceptance and independent evaluation to judge quality. A falling loss does not establish acceptance.

In the experiment details, use the sample slider to inspect an earlier step. The chart shows the batch loss at the selected step alongside the latest reported sample step. New samples leave your selection in place. Choose **Show latest** to resume following. The plot shows batch cross-entropy against optimizer steps with up to 64 samples.

### Use a labeled text table

Try `text-route` with one text column and known class labels. It needs 2 to 20 recurring classes with each class present in training. After checking missing fields, meanings and sample sizes, the assistant may suggest five CPU minutes and a 25% overall error limit for a human review pilot. The approval lists the destination and partition counts. Acceptance uses an upper bound including sampling uncertainty. Passing the suggested limit supports a trial only.

The plugin bundles the program without writing scripts to the user folder. Experts may choose 1 to 30 epochs, default 12. `label_names` is a JSON string mapping every raw label to a display name. For this method `miss_cost` cannot exceed 5. The service uses the same classifier and JSON model. Verify the model digest and original acceptance predictions before trial or deployment.

<a id="iteration"></a>
### From errors to a model trial

For the bundled classifier, set `priority_label` and a finite `miss_cost` above one together in `method.params` to reflect the relative cost of missing one class. Prediction adds `ln(miss_cost)` to that logit. Training loss, scoring rules and answers stay unchanged. Without these settings the largest logit wins. Independent tests and trials verify the original settings and weights.

1. Select self-test errors and ask for causes or an improvement plan. Preview the draft before sending. Discuss one testable change, such as distinguishing praise for the product from praise for something else. Keep the examples in the self-test set.
2. Describe which errors matter in Chat or select **Try a different approach** under evaluation. The agent pins the original run with `preserve_from_run`. The host rejects changes to data, partitions, code, base, teacher, baseline or evaluation conditions. Check the revision before requesting training. Approve any teacher label use first.
3. Compare experiments under evaluation. For labeled text, compare missed, extra and total selected cases. For single-GPU students, also request independent tests of whole-record errors and critical false positives. Repeated use of reserved examples supports comparison only. Collect independent data before wider use.
4. Check the selected run or expand the reference actions. Preview the trial and add it to Chat. Supply 1 to 10 lines of new examples of up to 512 characters each, subject to model limits. Confirm if prompted. Check predictions in order and the temporary resource release receipt.
5. Specify a model, audience and one test input in the original chat or preview private deployment from **Model and service**. Approval creates a private Modal `classify` function in the connected workspace. Publication requires a first prediction with matching weights. Choose **Predictions in chat** on a delivery card to see predictions in input order in the original message.
6. Each delivery card records a single result. Check **Latest action** under **Model and service**. On an older card, expand **Original action** to check its record. Before another call or shutdown, verify the function name in the latest record and choose **Preview call** or **Preview stop**. Stopping always requires approval. Stopping affects all callers in this workspace and retains weights and history. Check that the **Stop service** card shows **Stopped**.

In a different chat in the same workspace, add data, a model or an evaluation. For an eligible model choose **Add and prepare a trial**, add examples, send and confirm if prompted. The receiving chat keeps the receipt. Open the signed-in trial page for a published version without redeploying. Manage and stop it in the original chat.

When you see **No result yet**, check the operation in chat. If it is still running, wait for the result. If it was interrupted, check the function name and request a stop. Do not resubmit. Until the outcome is confirmed, **Check private function status** offers only **Preview stop**.

In DSH Web open the published model trial page. The signed-in owner can submit one input at a time. The service remains until stopped and calls use workspace resources. A loopback address only works locally. The page requires a running DSH host and provides neither a managed API nor production routing.

An owner can create one limited invitation. Anyone with the link and access to the DSH address can submit up to three times in 15 minutes. Failures count. The link is transferable and does not check membership. Share only with approved testers. Replacement, revocation, service stop or plugin reload invalidates it.

Owner clients use `eidolonTraining.history({ sessionId })` for published decisions, `snapshot` for a specific version and `assets({ sessionId })` for permitted references from other Sessions.

Owner clients can check choices with `eidolonBoard.preview` in a bound main Session. Use `board` and `followBoard` to read and watch proposals and placements. `saveProposal` and `saveLayout` use the SQLite storage domain described above. Read again on conflict. After Session recovery, `artifacts` returns authorized result locations. Manual saves add no messages, and approve no compute.

## What leaves this computer

| What | Where it goes | When |
| --- | --- | --- |
| Session, version, run ID and page offset | Connected DSH Host | Read, subscribe or verify a selection |
| Selections, material descriptions, locks, source versions, placements and result locations | Connected DSH host and authorized owner clients | Preview, read, save or watch through `eidolonBoard`. Saving sends nothing to the model or Infra |
| Plan version reference, previewed summary, selections, locks, requirements, requested changes and question | Chat model configured in DSH | When sending the message with its reference |
| Goals, methods, versions, counts, limits, run status, aggregate scores, permitted file names, digests and model locations | Authenticated owner client, possibly on another device | Reading training records or opening the reuse picker |
| Plan text, task versions, selections, file names, column names, report counts, digests and Infra artifact locations | The same owner’s client | When the tab reads a plan or report |
| Self-test error count, record numbers, input, reference, prediction and optional confidence. Long text is truncated | Clients of the same owner | Viewing errors or checking selected pages before adding or sending |
| Brief version, run, record numbers and question. For selected excerpts a new reference stores only source details and a content digest. Plain text copies omit excerpts | Local DSH draft | When adding a reference. It can be removed. Older drafts may retain excerpts and existing messages are unaffected |
| Question, record numbers and explicitly selected input excerpts, references and model predictions | Chat model configured in DSH and session log | Sending rechecks the original records. A mismatch preserves the draft. Browsers without digest support can send numbers alone |
| Texts, instructions and allowed labels for the language model, or texts and labeled examples for the seed classifier | Connected Eidolon Infra workspace | When running the selected teacher. The reference column and held-out materials stay out of the teacher request |
| Training excerpts with teacher and reference labels | DSH approval clients that receive localized prompts | During a review. The approval reason in the session records a summary and row IDs. Protect the local table and verification file like the original material |
| Sample row numbers and excerpts of training inputs and both labels | Authenticated owner client | When expanding the sample in the side pane. Collapsing it hides the excerpts |
| Original acceptance inputs, sealed inputs, predictions, baseline and answers | Connected Eidolon Infra workspace | With evaluation authorized, the GPU receives inputs alone. The CPU scorer receives predictions, baseline and answers |
| Trial inputs, run and operation | DSH draft, Session and conversation model | Remove the draft before sending to withhold inputs. Sending shares them with the model. Approval cards show inputs. Declining compute retains the sent message |
| New inputs, student settings and weight identifier | Connected Eidolon Infra workspace | With compute permission for trials and calls, or separate approval for deployment. The Session and conversation model receive predictions. The Session records the action, digests and status. Stopping retains sent inputs and results |
| One trial page input | DSH host and published workspace function | Submitted on demand. Results return to the page without adding a Chat message. Avoid sensitive data |
| Public repository, revision and file names | Hugging Face and, if selected for worker downloads, HF Mirror | Only when staging a model. The connected workspace receives either the files or a list of assets with their sizes and digests |
| The rows that the brief names, the class names, and the training code. Self-test and acceptance rows go without their answers | Eidolon Infra | With compute permission for that run |
| Complete files for the selected data or baseline report, their digests and column settings | The connected Eidolon Infra workspace | With compute permission for this item version |
| The references you send, and what the agent reads, including task descriptions, report summaries, the brief and the rows that `train_inspect` and `train_errors` show | The model provider of the conversation | With the requests of the conversation |
| The code and files that an `eidolon` command names | Eidolon Infra | When the agent runs that command |

Shared viewers cannot request summaries or examples. Summaries omit source rows, local directory paths, training code, logs and error details. Keep sensitive information out of file names, column names and plan text. Reading the tab does not contact Eidolon Infra or the conversation’s model provider. Sending a draft shares its text with the conversation’s model provider.

The site retains training and report volumes after an app stops. Keep local orders private. Removing them prevents this Host from resuming those jobs. Before copying Playground storage, stop the Host and include SQLite journal files.

## Configuration

Set these for the `eidolon-infra` entry in the profile's `cordis.patch.yml`:

```yaml
- id: eidolon-infra
  config:
    serverUrl: https://api.example.com
```

| Setting | Meaning |
| --- | --- |
| `serverUrl` | The bundle default is `https://api.eidolon.internal`. The effective launch configuration supplies the default SDK origin. A saved override applies only while this default remains unchanged |
| `lockServerUrl` | Set to `true` to pin the configured address. A custom console, CA or tunnel always pins it |
| `python` | Python 3.11 to 3.15 to install the command with. Default: the one in the DSH desktop app, then the first suitable one on `PATH` |
| `home` | Folder for the command, its settings, and the sign-in. Default: `eidolon-infra` in the DSH home |
| `consoleUrl` | For development: address of the console when the browser reaches it through a local port |
| `caFile` | For development: certificate authority of a site without a public certificate |
| `tunnelDomain`, `tunnelPort` | For development: send port 443 of every host under the domain to a port on this computer |

For the `eidolon-train` entry, all of them optional:

| Setting | Meaning |
| --- | --- |
| `home` | Folder for orders, results, and the divided rows. Default: `eidolon-train` in the DSH home |
| `maxViewBytes` | Read limit per training record or result for the workspace and report tools, from 1 byte to 64 MiB. Defaults to 4 MiB. Self-test review also checks the order and table |
| `maxReportBytes` | Combined input size and separate custom output limit per request, from 1 byte to 256 MiB. Defaults to 16 MiB each. Files must fit in memory |
| `reportSeconds` | Maximum report function or custom program seconds, 1 to 86,400. Defaults to 300. Startup, queueing and controller cleanup add time |
| `maxExperimentGpus` | Custom program GPU limit, 0 to 8. Defaults to 1. Set to 0 for CPU only |
| `cpuCores`, `cpuMemoryMiB` | Resources of a run without a GPU. Default: 2 cores, 4096 MiB. The agent can ask for more memory in a version of the brief; the card then names it |
| `gpuCores`, `gpuMemoryMiB` | CPU cores and memory for each GPU. Default: 4 cores, 24576 MiB |
| `holdoutFile` | Optional absolute path to a sealed JSON file outside the workspace containing `fields`, `queries`, `expected`, `baseline`, `gate` and `holdoutDigest`. The digest and critical limit must match the original brief. Without this setting, only supplied reports can be checked |
| `modelHub` | Address that replaces huggingface.co inside the containers, for a site that cannot reach it |

## Files of the account

All of them are in the `home` folder of `eidolon-infra`:

| File | Content |
| --- | --- |
| `site.json` | Active SDK address, routing settings, deployment default for an override and a login-bound permission digest when enabled. Profiles sharing this folder share the site and sign-in. Use separate folders for independent accounts |
| `credentials-<site>.toml` | The sign-in, readable by the user only. Whoever has this file can use the account |
| `cli/` | The Python environment. Deleting it makes the plugin install it again |

## Known limits

- The agent runs under the same system user as the person, so it can read the sign-in file. The skill tells it not to; nothing prevents it.
- The approval check matches visible command text. Wrappers and arbitrary scripts can hide remote actions. A direct managed command is required for automatic use. The bundled client rejects unreviewed `run` calls from the DSH shell.
- Installation needs access to the Python package index.
- The training code has internet access while it runs, because it may download a base model. It can therefore send the training rows elsewhere; the agent writes it, so read it before you confirm.
- The acceptance rows are kept from the agent by the plugin, not by the system: a script can still open the folder, and the rows are also in the user's own table.
- Only a table that fits in memory, with one answer column, can be trained on. The one template sorts short texts into classes.
- Windows has not been tested.
