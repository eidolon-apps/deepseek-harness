# @eidolon-apps/dsh-infra

English | [中文](README.zh.md)

Describe a task, prepare data, evaluate existing predictions or train a model in chat. This package includes `eidolon-infra` to connect an Eidolon Infra account and `eidolon-train` to manage tasks, reports and training.

## The account

`eidolon-infra` adds:

- the `eidolon` command, which the agent runs in its shell;
- the account on the plugin's page: sign in, see who is connected, sign out;
- the `eidolon-infra` skill, which explains the command and its limits to the agent;
- an approval request before the agent runs an `eidolon` command that starts compute or deletes something.

It follows the same structure as DSH's Feishu plugin and registers with the same service, `ctx.cliAccounts`.

## The `eidolon` command

Eidolon Infra is compatible with the Modal client, so `eidolon` runs the `modal` Python package, version 1.7.1. The plugin installs it into an environment of its own, with locked and hash-checked packages. `eidolon` differs from `modal` in four ways:

- It connects only to the configured Eidolon Infra address. Without an address it stops with an error, and it refuses modal.com.
- It ignores `MODAL_*` variables and `~/.modal.toml`, so another account on this computer is neither used nor changed.
- `eidolon auth status`, `login`, and `logout` manage the account and print JSON. `logout` also revokes the token on Eidolon Infra.
- `eidolon python script.py` runs a script that imports `modal` with the same settings.

Every other command goes to the client unchanged.

## Use Playground projects in a workspace

Use chat on the left to describe your goal, approve actions and ask follow-up questions. Playground on the right shows progress, evidence and results for a project. Select the project title to browse projects in this workspace, manage links and inspect linked sessions. Service quality and Escalation can share a directory. Creating a project links the current session. Browsing another project preserves the conversation and draft. Unlinking retains sent messages, project history and submitted jobs.

When you start an ordinary message in a session with one active linked project, its name appears above the message field as the **Default project**. Describe your goal and follow up directly. Choose **Discuss only this turn** to send one message without a project target. With several linked projects, choose one for the message or keep discussing. On DSH clients without support for automatic project selection, choose the project for each message that needs it.

DSH includes the project ID and revision in the sent message. A target lets the agent save a brief, review labels and request training in one turn. Each remote operation needs separate approval. If the project changes while you are writing, check the target before sending. Historical versions are read-only.

**Storage.** The Host stores projects, links, tasks, experiments, run receipts and version references in a native DSH SQLite domain. The default is `eidolon/projects.sqlite` under the DSH data directory. One Host service writes each store. Connect other clients to that Host. Disabling the plugin preserves the database, sessions and allocated remote resources. The account plugin retains credentials.

### Importing, comparing and referencing

- **Import older work.** Open **Manage links** in a session in the original directory and select **Import legacy record**. Review the plans, standards, briefs and baselines to import and the jobs left in the directory. Stop other clients writing to the source before confirming. The new project links to this session. Orders, approvals, remote artifacts and completion states that depend on old results stay with the source. Unresolved jobs and conflicting sources block import. Repeating an identical import opens the existing project.
- **Compare.** Select two published decisions in project history to compare tasks, criteria, runs or reports. Comparing leaves the project unchanged and starts no compute.
- **Cite another project.** Link this session to both projects in the same workspace. Choose a saved standard or report, its destination and a review or comparison purpose. Confirmation writes only to the destination. Unlinking either project hides the source on the next read. References do not copy data or authorize training or deployment.

## From a goal to a report

Try asking “Did support use the wrong policy or miss a handoff? I just want two reports.” Even without a table, you can agree on the checks, the definition of an error and the evidence each task needs. If you only have the policy records, finish that report first. The handoff task stays available until you have the transfer records.

Open **Train & evaluate** in an empty conversation or open Playground in the side pane. Describe a goal or choose an outcome to draft. **Explore by scenario** and **Explore by training method** both support search, custom text, materials, a base model and locked choices. Choose **Add preferences to draft**. Preview or cancel before appending to existing text. Both entry points share only choices added successfully to the same unchanged editor. Check the next selection after editing, clearing or sending. Locks appear as editable text. Adding a draft leaves the chat model unchanged and sends no message or job.

Choose **Save plan** to keep a version. Review the objective, locked choices and missing requirements, then select **Save to session**. The plan appears on this Session’s canvas. **Edit plan** requires confirmation to change a locked choice. **Try another method** keeps the original plan or experiment intact. Saving neither sends a request to the model nor starts a job.

Choose **Ask AI to edit**, describe the changes in the chat draft and send it. The agent suggests edits to the version attached to that message. Use **Preview AI edits** to inspect the differences and explicitly confirm changes to locked fields. Cancel leaves the version unchanged. Saving adds a version to this session. If another window has saved a newer version, keep your input as a separate plan or request edits from the latest version.

| What you need | How to get it |
| --- | --- |
| Evaluation criteria | Use `train_plan` to record the goal, unit, criteria and selected tasks. Use `train_report` to save the criteria for one task without submitting data |
| Clean data | Check the files and scope on the approval card. Eidolon Infra produces a dataset and reports separate counts for retained, duplicate, conflicting and incomplete records |
| A baseline report | Supply reference and prediction columns for the same inputs. Check how many records took part before interpreting the matches and differences. These records alone cannot establish performance on new inputs |

Each task can finish independently. Revising one check keeps the old version and calls for new evidence on dependent tasks. Changing the selection leaves running jobs alone. Comparing existing predictions requires no access to the original model. If you have a model without predictions, describe how to run it and which data it may use.

### Check the data and results

1. Use independent CSV, TSV, JSON array or JSONL evaluation files inside the project. The plugin rejects linked files and matches to a training table digest in this project. At approval and submission, it checks the original column names or an explicit mapping with the same number of inputs and an answer against this project’s reserved validation and test sets. Exact matches on both inputs and answer are rejected. Each source read is bounded by `maxReportBytes`. Restore the original table if its columns are present but the source cannot be verified. Keep cross-project, rewritten or unmappable examples separate.
2. Check the workspace and files on the card. **Approval sends all columns in the listed files.** The input columns define the grouping key. Leaving them empty uses every column in each file except the reference and prediction columns.
3. The site sets aside rows with missing inputs or required references. Conflicting references or predictions for the same input set the entire group aside. Other groups retain the first record. Comparison uses trimmed values on retained records. Blank predictions count as differences. No retained records means insufficient evidence.
4. Expand the artifact details. Each run on the `eidolon-reports-…` volume has a `data.jsonl` file with the cleaned columns and an `index.jsonl` file with the disposition of each source record, its output row and comparison where applicable. File and record numbers start at one and exclude headers. A separate container reopens the files read-only. Check the outcome against the task criteria.

For an unconfirmed call, ask the agent to use `train_report` with `follow` on the same item and version. To cancel, use `stop` and wait for confirmation. After replacing a file, request another version with the same settings. Each remote version requires a new approval and preserves prior reports. Once you save a plan, use a plugin that understands plan records. Older readers reject unknown records.

## Training

The `eidolon-training` skill guides the agent on when to suggest training. These tools work with tabular data and training briefs.

| Tool | What it does |
| --- | --- |
| `train_inspect` | Reports column names and statistics. When the table digest matches the latest brief, limits statistics and previews to its verified training rows |
| `train_brief` | Writes a version of the task brief: goal, data, limits, and method |
| `train_baseline` | The DSH Host scores a constant answer, keywords or a prediction column on the brief’s self-test rows |
| `train_review` | Check the teacher version, instructions and training excerpts on a native approval card. A decision applies to that batch and saves no training order |
| `train_verify` | By default, check a supplied report locally. Use `evaluate` to request approval to reload and score on site. Return aggregates only |
| `train_run` | Trains one version and judges it, after the user confirms a card |
| `train_status` | Reports versions, runs, and results |
| `train_errors` | Shows self-test mistakes. Pass up to ten source record numbers in `rows` to return only those mistakes, numbered from one after the header |
| `train_stop` | Stops a run |
| `train_deliver` | Request a trial, private deployment, invocation or stop for a built-in single-GPU student that passed independent evaluation |

The plugin checks each version before submission.

- Training starts only after confirmation. The card names the destination, method, hardware, time limit and row count. Changing the connected workspace invalidates the approval.
- Within a project, records shared by versions with the same table digest keep their original role in training, self-test or acceptance. Input and answer columns cannot trade roles on shared self-test or acceptance records. Changing the table bytes creates a different digest. Reserve independent acceptance data when revising a table.
- The plugin recomputes classes from training rows at submission. It sends `classes` when there are at most 200 distinct answers, each on one line of at most 120 characters, with at least two rows per answer on average. Otherwise it sends `null`.
- The plugin rejects byte-for-byte copies of the source table in the training code. Only prediction receives acceptance inputs, without answers. The agent can see training logs. Acceptance reports progress and generic failures only. Other tool calls that name the folder holding the divided rows are refused.
- Exceeding a limit means `missed`. An error rate within the limit is `unclear` until its 95% upper confidence bound also fits. The manual review rate uses the observed percentage.
- Workspace sessions read briefs through the project reference sent by the user. Browsing another project leaves model input unchanged. Ungrouped legacy sessions retain their directory-based brief summaries.

Each training run has its own Eidolon Infra app and stores results separately on the project volume. Closing DSH leaves submitted training running. Verify the original project and run when resuming. Packages from `requirements.txt` install on first use and are reused later.

Legacy directory records reside in `.eidolon/project.jsonl`. New projects have independent IDs. Copying a folder leaves session links and history in place. The plugin’s `home` holds orders, results and divided rows. An order’s fingerprint verifies the local run and inputs.

### Teacher examples and student training

1. In a linked project agree on outputs, a baseline and unacceptable errors. Keep held-out questions, answers and baseline predictions with the evaluator. Register their digest and a critical false-positive rule with the project.
2. Bring authorized labels or run the [example teacher](skills/eidolon-training/teacher/label.py) with `eidolon python`. It learns a classifier for each field from labeled demonstrations on the site, then predicts labels for new texts. The instruction describes the task for review. Check a small batch before scaling. You can stop after generation or review.
3. In `train_brief`, identify the teacher, input and call digests, and optionally the source in `teacher.inputSource`. Use `current` for a reference label or earlier prediction. Only paired training rows count toward disagreement. In `train_review`, check both labels and the reason. Web prioritizes disagreements in up to three excerpts. On a summary-only client, check the listed source rows before deciding. The sample does not estimate error rates. Dismissing the card records no decision. Review each new version. Accepting the batch permits label use. Starting `train_run` requires separate approval. An internal test against teacher labels measures agreement only.
4. For a separate check, specify the weights file, holdout digest and critical limit before training. With the bundled single-GPU student, one label field and a configured holdout, request independent evaluation in the original training session. Check the separate `train_verify` approval. A fresh GPU container reloads the read-only weights and reproduces the acceptance predictions. An independent CPU task scores the separate holdout. Each run allows one such evaluation. After an interruption the Host attempts to stop that app. If release is unknown, check the original site and report before proceeding.

You can also use the [report helper](skills/eidolon-training/teacher/verification.py) to write `.verification.json` beside the original order, then use `check` with `train_verify` to recompute scores locally. Mismatched weights, orders, predictions or inputs prevent acceptance. The plugin cannot authenticate an external report’s author or establish independence. Exceeding a critical limit fails the retest. Verification does not deploy models.

<a id="pretrained-language-models"></a>
### Pretrained language models

Choose models the workspace may use. Specify the repository and full commit. Skip staging for a verified revision on the connected workspace’s `eidolon-model-cache` volume. Training and inference read the cache. Stopping a job retains cached and learned weights.

With Python 3.11 or newer, run `python3 stage.py <owner/model> <commit>` from the [student directory](skills/eidolon-training/student/). This downloads public files to the Host and uploads them with the connected CLI. For a large transfer, add `--manifest <new-file>` to fetch only the official file list. Keep this file unchanged. With permission to run a CPU worker, use `eidolon python stage.py <owner/model> <commit> --manifest <file> --site-download huggingface.co`. The worker checks file sizes and digests against the supplied list. Use `hf-mirror.com` only with explicit authorization for that destination.

For a field with a fixed set of choices, the [language model teacher](skills/eidolon-training/teacher/llm.py) scores the choices on a site GPU. The [student](skills/eidolon-training/student/learner.py) requires distinct single-token class labels. Use LoRA for low-rank updates to attention or select the last decoder block for direct tuning. Both require a compatible causal model and one GPU supporting bfloat16. Keep the original model revision, tokenizer and parameters to reload the learned weights. The [training skill](skills/eidolon-training/SKILL.md) lists the settings.

When amending `method.params` in `train_brief`, omitted keys keep their values from the selected version. Set a key to `null` to remove it, for example `{"method":"last_layer","rank":null}` when switching from LoRA. The new version omits the deleted key. Earlier runs retain their settings.

### Training workspace

In the Web or Desktop session side pane, select **+** and open **Playground**. The entry appears when the client can read the Host plugin list and confirm that `eidolon-train` is enabled and running. Each Session has its own canvas. Drag a card title or focus it and use the arrow keys. Choose **Fit all cards** for an overview or **Reset layout** to clear manual positions. Narrow panes start in list view. Open **Projects** for links and versions.

Open a result in chat to see its version. Open **Details** for its brief, run or evaluation. Choose **Show in chat** to find the message quoting or producing the open card. A copied or replaced project cannot open a same-named run through the original link.

Internal acceptance and independent evaluation have separate cards. The combined verdict covers all limits. From training or internal acceptance details, choose **View independent evaluation** when the canvas has a retest for the same project, version and run. If the retest arrives while you are reviewing errors, the new button leaves your selection and question in place. From the retest, choose **View internal acceptance** when that card is available.

Use **Find training run** to bring a run into view. Choose a run when several are available. A completed report can be recovered from a published result for the same task, version and run. **View original record** shows its submission state.

When `train_run` returns a run number, you have approved that run and DSH has queued its order locally. No further confirmation in Playground is needed. The agent is instructed to wait for the background update without polling or resubmitting. The site receipt confirms acceptance, and the `training` stage indicates that training is underway.

If the canvas cannot load its cards, select **Retry** to read the current page again. Retrying never resubmits training. After a brief disconnection, the launcher resumes checking the same call. A lost connection does not imply that training stopped.

If submission or completion remains unconfirmed, open the run in the Session that started training. Select **Check in chat** under **Runs** or **Overview**. Check the version and run number, choose **Add to chat draft**, then send the message yourself. The draft asks the agent to check and resume tracking the original call without resubmitting training. Historical snapshots, other Sessions linked to the project and unlinked Sessions omit this action. It disappears when live updates resume or the run ends.

Choose **Quote** or **Add to draft** on a plan. Review the preview, add it to the composer, write your question and send it. References preserve an explicitly selected project and otherwise default to discussion. A reference keeps its version when you edit the plan. Discussion asks the model to use the summary. DSH permissions still govern general tools. To reload after training, ask to continue the retest in the same Session, check the project and approve the request separately.

Fresh input can use the only active linked project by default. A restored plain draft in a linked session needs a project choice or discussion only. After a connection change or loss of access, recheck the source or remove invalid references before sending the remaining content. Forks do not inherit project links, layout or execution approvals.

Choose **View sample excerpts** on the latest brief of a linked project to compare teacher and reference labels. The pane requests up to three training excerpts only when expanded. Recheck the source if the link is revoked, the project revision changes or the original table cannot be verified. Viewing excerpts leaves them out of the conversation and grants no permission to use the labels.

Open the evaluation from a completed training card, the completed result from a launch record or the details of internal acceptance. **Review self-test errors** loads up to 10 records per page. Keep the original project directory, local order, result and unchanged table. The workspace rejects linked files. Older runs without a local digest and independent evaluations provide summaries only.

Select errors and enter a question. **Draft preview** identifies the brief version, run and source records by default. To discuss their contents, verify permission to share, then choose **Include selected input excerpts, references and model predictions**. **Add to chat draft** and sending both check the original records. If verification fails, remove the reference to send the remaining text. The sent reference opens the original row and **Show in chat** returns to the question. References request discussion only. Legacy correction feedback appends suggestions and record numbers to the draft. Both paths leave data and training unchanged.

Use **Refresh** to reread the summary. The visible tab also refreshes on reconnection and training job changes in this Session. **No live progress** means the Host cannot confirm whether the run ended. Reading never starts or resumes training. **×** stops tab updates and leaves jobs and approvals unchanged.

The training card shows confirmed stages. Measured steps and batch cross-entropy appear when reported by the program. A short job may first show samples during acceptance. Use acceptance and independent evaluation to judge quality. A falling loss does not establish acceptance.

In the experiment details, use the sample slider to inspect an earlier step. The chart shows the batch loss at the selected step alongside the latest reported sample step. New samples leave your selection in place. Choose **Show latest** to resume following. The plot shows batch cross-entropy against optimizer steps with up to 64 samples.

<a id="iteration"></a>
### From errors to a model trial

1. Select self-test errors and ask for causes or an improvement plan. Preview the draft before sending. Discuss one testable change, such as distinguishing praise for the product from praise for something else. Keep the examples in the self-test set.
2. Prepare a revision from the original experiment. Ask the agent to identify the run with `preserve_from_run` in `train_brief`. The host refuses to save a controlled comparison if data, partitions, training code, base, teacher, baseline or evaluation conditions changed. Review the brief, then approve label use and training separately. After local registration, wait for site acceptance. If submission is uncertain, check the original run. Request another attempt only after a confirmed stop.
3. Compare experiments in the evaluation view. Read self-test and internal scores first. Request independent evaluation for each run to compare whole-record errors and critical false positives. If any error count exceeds the reference or critical false positives exceed the baseline, hold off on replacing the reference even when the candidate passes its retest and you can try it. Reusing the same holdout checks for regressions. Reserve fresh independent data before release.
4. In the original training Session, choose a model that passed independent evaluation. In the evaluation view, check the version on the trial button or expand **Reference actions**. Available actions depend on the latest receipt for that run. For a trial, enter one new input per line, 1 to 10 lines per request. Each line may contain up to 512 characters and must fit the model's token limit. Preview the trial, check the run and inputs, then add it to the draft. After sending, approve compute separately. A trial returns predictions in order and stops the temporary function.
5. Once the model passes its retest, choose **Model and service** on the **Independent evaluation** or **Trial and delivery** card. Select **Preview deployment** to prepare a private Modal function named `classify` in the connected workspace. The first call must return predictions for the expected weights before the host reports success. Each call uses an independent single-GPU container. To check a specific trial, deployment or call, choose **Predictions in chat** on its delivery card and expand **View predictions in input order** in the original message.
6. Historical receipts only describe their own operation. For a running service, check the function name in the latest receipt, then select **Preview call** or **Preview stop**. Invoking or stopping the function requires fresh approval. Stopping affects all callers in this workspace and retains weights and history.

When you see **No result yet**, check the operation in chat. If it is still running, wait for the result. If it was interrupted, check the function name and request a stop. Do not resubmit. Until the outcome is confirmed, **Check private function status** offers only **Preview stop**.

This workspace-only classifier has no public URL, managed chat endpoint or production traffic switch.

Custom clients call `eidolonTraining.projects({ sessionId })` with the bound session. Use `manageProject` for explicit creation or changes to that session’s links, `followProjects` to observe directory changes and `history` to list published versions. Pass session and project IDs to `snapshot` with an optional historical `commitId`. Include the original project identity when querying old runs. Denied requests expose no project content.

Owner clients can check choices with `eidolonBoard.preview` in a bound main Session. Use `board` and `followBoard` to read and watch proposals and placements. `saveProposal` and `saveLayout` use the SQLite storage domain described above. Read again on conflict. After Session recovery, `artifacts` returns authorized result locations. Manual saves add no messages, publish no project version and approve no compute.

## What leaves this computer

| What | Where it goes | When |
| --- | --- | --- |
| Workspace, session and project IDs, selected revisions, project titles, link actions, run IDs or page offsets | Connected DSH Host | Queries, subscriptions, project creation, link changes or checking selected records |
| Selections, material descriptions, locks, source versions, placements and result locations | Connected DSH host and authorized owner clients | Preview, read, save or watch through `eidolonBoard`. Saving sends nothing to the model or Infra |
| Plan version reference, previewed summary, selections, locks, requirements, requested changes and question | Chat model configured in DSH | When sending the message with its reference |
| Project names, linked session IDs, goals and methods as written, versions, row counts, resource limits, run status and aggregate metrics | Authenticated DSH owner client, possibly on another device | Subscribing to projects or inspecting authorized details. Local files also require a verified working directory |
| Plan text, task versions, selections, file names, column names, report counts, digests and Infra artifact locations | The same owner’s client | When the tab reads a plan or report |
| Self-test error count, record numbers, input, reference, prediction and optional confidence. Long text is truncated | Clients of the same owner | Viewing errors or checking selected pages before adding or sending |
| Brief version, run, record numbers and question. For selected excerpts a new reference stores only source details and a content digest. Plain text copies omit excerpts | Local DSH draft | When adding a reference. It can be removed. Older drafts may retain excerpts and existing messages are unaffected |
| Question, record numbers and explicitly selected input excerpts, references and model predictions | Chat model configured in DSH and session log | Sending rechecks the original records. A mismatch preserves the draft. Browsers without digest support can send numbers alone |
| Texts, instructions and allowed labels for the language model, or texts and labeled examples for the seed classifier | Connected Eidolon Infra workspace | When running the selected teacher. The reference column and held-out materials stay out of the teacher request |
| Training excerpts with teacher and reference labels | DSH approval clients that receive localized prompts | During a review. The approval reason in the session records a summary and row IDs. Protect the local table and verification file like the original material |
| Sample row numbers and excerpts of training inputs and both labels | Authenticated owner client | When expanding the sample in the side pane. Collapsing it hides the excerpts |
| Original acceptance inputs, sealed inputs, predictions, baseline and answers | Connected Eidolon Infra workspace | After separate evaluation approval, the GPU receives inputs alone. The CPU scorer receives predictions, baseline and answers |
| Trial inputs, run and operation | DSH draft, Session and conversation model | Remove the draft before sending to withhold inputs. Sending shares them with the model. Approval cards show inputs. Declining compute retains the sent message |
| New inputs, student settings and weight identifier | Connected Eidolon Infra workspace | After separate approval for a trial, deployment or invocation. The Session and conversation model receive predictions. The project records the action, digests and status. Stopping retains sent inputs and results |
| Public repository, revision and file names | Hugging Face and, if selected for worker downloads, HF Mirror | Only when staging a model. The connected workspace receives either the files or a list of assets with their sizes and digests |
| The rows that the brief names, the class names, and the training code. Self-test and acceptance rows go without their answers | Eidolon Infra | After the user confirms the card of a run |
| Complete files for the selected data or baseline report, their digests and column settings | The connected Eidolon Infra workspace | After confirmation for this item version |
| The sent project ID and revision when present, and what the agent reads, including task descriptions, report summaries, the brief and the rows that `train_inspect` and `train_errors` show | The model provider of the conversation | With the requests of the conversation |
| The code and files that an `eidolon` command names | Eidolon Infra | When the agent runs that command |

Shared viewers cannot request summaries or examples. Summaries omit source rows, local directory paths, training code, logs and error details. Keep sensitive information out of file names, column names and plan text. Reading the tab does not contact Eidolon Infra or the conversation’s model provider. Sending a draft shares its text with the conversation’s model provider.

The site volume `eidolon-train-…` keeps models, training code, logs and predictions. Stopping an app leaves training and report volumes intact. The plugin’s local `home` stores orders containing submitted data, results and receipts. Keep these files private. Removing them prevents this Host from resuming their jobs. To back up workspace projects, stop the project service first and include the SQLite database and its journal files. Removing `.eidolon` from a directory removes legacy history. Workspace projects and site volumes remain.

## Configuration

Set these for the `eidolon-infra` entry in the profile's `cordis.patch.yml`:

```yaml
- id: eidolon-infra
  config:
    serverUrl: https://api.example.com
```

| Setting | Meaning |
| --- | --- |
| `serverUrl` | API address of the Eidolon Infra site. Required: without it the page says that no address is set |
| `python` | Python 3.11 to 3.15 to install the command with. Default: the one in the DSH desktop app, then the first suitable one on `PATH` |
| `home` | Folder for the command, its settings, and the sign-in. Default: `eidolon-infra` in the DSH home |
| `consoleUrl` | For development: address of the console when the browser reaches it through a local port |
| `caFile` | For development: certificate authority of a site without a public certificate |
| `tunnelDomain`, `tunnelPort` | For development: send port 443 of every host under the domain to a port on this computer |

For the `eidolon-train` entry, all of them optional:

| Setting | Meaning |
| --- | --- |
| `home` | Folder for orders, results, and the divided rows. Default: `eidolon-train` in the DSH home |
| `maxViewBytes` | Read limit per project record or result for the workspace and report tools, from 1 byte to 64 MiB. Defaults to 4 MiB. Self-test review also checks the order and table |
| `maxReportBytes` | Combined source file size per remote report, from 1 byte to 256 MiB. Defaults to 16 MiB. Inputs must fit in memory on the Host and Infra |
| `reportSeconds` | Timeout per remote report function in seconds, from 1 to 86,400. Defaults to 300. Starts and queueing add time |
| `cpuCores`, `cpuMemoryMiB` | Resources of a run without a GPU. Default: 2 cores, 4096 MiB. The agent can ask for more memory in a version of the brief; the card then names it |
| `gpuCores`, `gpuMemoryMiB` | CPU cores and memory for each GPU. Default: 4 cores, 24576 MiB |
| `holdoutFile` | Optional absolute path to a sealed JSON file outside the workspace containing `fields`, `queries`, `expected`, `baseline`, `gate` and `holdoutDigest`. The digest and critical limit must match the original brief. Without this setting, only supplied reports can be checked |
| `modelHub` | Address that replaces huggingface.co inside the containers, for a site that cannot reach it |

## Files of the account

All of them are in the `home` folder of `eidolon-infra`:

| File | Content |
| --- | --- |
| `site.json` | The settings above, written by the plugin at each start |
| `credentials-<site>.toml` | The sign-in, readable by the user only. Whoever has this file can use the account |
| `cli/` | The Python environment. Deleting it makes the plugin install it again |

## Known limits

- The agent runs under the same system user as the person, so it can read the sign-in file. The skill tells it not to; nothing prevents it.
- The approval request reads the command text. It prevents mistakes; an agent that puts the call into a script and runs it another way is not stopped. With approvals turned off in DSH, these commands are refused.
- Installation needs access to the Python package index.
- The training code has internet access while it runs, because it may download a base model. It can therefore send the training rows elsewhere; the agent writes it, so read it before you confirm.
- The acceptance rows are kept from the agent by the plugin, not by the system: a script can still open the folder, and the rows are also in the user's own table.
- Only a table that fits in memory, with one answer column, can be trained on. The one template sorts short texts into classes.
- Windows has not been tested.
