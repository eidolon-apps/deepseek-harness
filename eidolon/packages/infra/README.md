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

## From a goal to a report

Try asking “Did support use the wrong policy or miss a handoff? I just want two reports.” Even without a table, you can agree on the checks, the definition of an error and the evidence each task needs. If you only have the policy records, finish that report first. The handoff task stays available until you have the transfer records.

Open **Train & evaluate** in an empty bound Session or open Playground in the right sidebar. Choosing a goal fills an editable draft. If you already have a draft, preview the addition or cancel it. Use **Specify a scenario and method** to describe your materials, base model or preferred approach. These choices leave the chat model unchanged and start no jobs.

| What you need | How to get it |
| --- | --- |
| Evaluation criteria | Use `train_plan` to record the goal, unit, criteria and selected tasks. Use `train_report` to save the criteria for one task without submitting data |
| Clean data | Check the files and scope on the approval card. Eidolon Infra produces a dataset and reports separate counts for retained, duplicate, conflicting and incomplete records |
| A baseline report | Supply reference and prediction columns for the same inputs. Check how many records took part before interpreting the matches and differences. These records alone cannot establish performance on new inputs |

Each task can finish independently. Revising one check keeps the old version and calls for new evidence on dependent tasks. Changing the selection leaves running jobs alone. Comparing existing predictions requires no access to the original model. If you have a model without predictions, describe how to run it and which data it may use.

### Check the data and results

1. Use independent evaluation data in CSV, TSV, JSON array or JSONL files inside the project. The plugin rejects linked files and files matching the digest of a training brief’s table. Rewriting a file changes its digest. Keep reserved acceptance data separate.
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
| `train_run` | Trains one version and judges it, after the user confirms a card |
| `train_status` | Reports versions, runs, and results |
| `train_errors` | Shows self-test mistakes. Pass up to ten source record numbers in `rows` to return only those mistakes, numbered from one after the header |
| `train_stop` | Stops a run |

The plugin checks each version before submission.

- Training starts only after confirmation. The card names the destination, method, hardware, time limit and row count. Changing the connected workspace invalidates the approval.
- Within a project, records shared by versions with the same table digest keep their original role in training, self-test or acceptance. Input and answer columns cannot trade roles on shared self-test or acceptance records. Changing the table bytes creates a different digest. Reserve independent acceptance data when revising a table.
- The plugin recomputes classes from training rows at submission. It sends `classes` when there are at most 200 distinct answers, each on one line of at most 120 characters, with at least two rows per answer on average. Otherwise it sends `null`.
- The plugin rejects byte-for-byte copies of the source table in the training code. Only prediction receives acceptance inputs, without answers. The agent can see training logs. Acceptance reports progress and generic failures only. Other tool calls that name the folder holding the divided rows are refused.
- Exceeding a limit means `missed`. An error rate within the limit is `unclear` until its 95% upper confidence bound also fits. The manual review rate uses the observed percentage.
- The brief is added to every request, so it holds after a long conversation, in a new one, and on the next day.

Each training run has its own Eidolon Infra app and stores its results separately on the project volume. Closing DSH leaves submitted training running. The next agent in the same folder follows the original call. Packages from `requirements.txt` are installed on the first run and reused after that.

The record is `.eidolon/project.jsonl` in the project folder. Orders, results and divided rows stay in the plugin’s `home`. Each new order contains a local fingerprint of the project, original directory, run, brief, data split and code. This fingerprint stays on the Host.

### Training workspace

In a Web or desktop Session, select **+** in the right sidebar and choose **Training** for the latest brief. The entry appears when the client can read the Host’s plugin inventory and confirm that `eidolon-train` is enabled and running. Choose a run in **Run history** to see its brief and results. The acceptance verdict covers every limit.

Successful tool results with a saved destination open the specified brief version or run. A copied or replaced project cannot open a same-named run through that link. Choose **View current project** to switch explicitly. Older results without a destination offer **Open current training workspace**.

Choose **Review self-test errors** on a completed run to request up to ten mistakes per page. This requires the original project directory and matching local order, result and unchanged in-project data table. The workspace refuses linked files. Older runs without a local fingerprint retain their summaries.

Select mistakes, write a suggestion and check **Draft preview**. **Add to chat draft** rechecks the selection and appends the suggestion, run ID, brief version and record numbers to the current Session’s draft. It leaves out example text. Edit and send the draft yourself. This action leaves the data and brief unchanged. A revised brief still needs a separate confirmation card before training.

Use **Refresh** to reread the summary. The visible tab also refreshes on reconnection and training job changes in this Session. **No live progress** means the Host cannot confirm whether the run ended. Reading never starts or resumes training. **×** stops tab updates and leaves jobs and approvals unchanged.

Custom clients can call `eidolonTraining.snapshot({ sessionId })` first. For a historical selection, pass the returned `project.id` as `projectId` alongside `version` or `runId`. A run ID alone now returns `mismatch`.

## What leaves this computer

| What | Where it goes | When |
| --- | --- | --- |
| Session ID and, for a selection, an opaque project ID, version, run ID or page offset | The connected DSH Host | When reading a summary, requesting a page or rechecking a selection |
| Project ID, selected goal and method as written, row counts, versions, resource limits, run IDs, times, progress and aggregate scores including any recorded baseline | The authenticated DSH owner’s client, which may be on another device | When the tab opens or refreshes for an authorized Session with a verified local working directory |
| Plan text, task versions, selections, file names, column names, report counts, digests and Infra artifact locations | The same owner’s client | When the tab reads a plan or report |
| Self-test mistake count and source record numbers, input, expected answer, prediction and optional confidence. Long text is shortened | The same owner’s client | Only when reviewing mistakes or rechecking selected pages before adding a draft |
| The rows that the brief names, the class names, and the training code. Self-test and acceptance rows go without their answers | Eidolon Infra | After the user confirms the card of a run |
| Complete files for the selected data or baseline report, their digests and column settings | The connected Eidolon Infra workspace | After confirmation for this item version |
| What the agent reads, including task descriptions, report summaries, the brief and the rows that `train_inspect` and `train_errors` show | The model provider of the conversation | With the requests of the conversation |
| The code and files that an `eidolon` command names | Eidolon Infra | When the agent runs that command |

Shared viewers cannot request summaries or examples. Summaries omit source rows, local directory paths, training code, logs and error details. Keep sensitive information out of file names, column names and plan text. Reading the tab does not contact Eidolon Infra or the conversation’s model provider. Sending a draft shares its text with the conversation’s model provider.

The `eidolon-train-…` volume keeps the model, code, logs and predictions. Stopping an app leaves both training and report volumes intact. The plugin’s local `home` stores orders containing submitted data, results and receipts. Keep these files private. The project’s `.eidolon` directory holds the shared work history. Removing the local orders and results prevents resuming their jobs on this Host. Removing the project’s `.eidolon` directory deletes its local history. These actions leave remote volumes in place.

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
