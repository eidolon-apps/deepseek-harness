# @eidolon-apps/dsh-infra

English | [中文](README.zh.md)

One package with two DSH plugins: `eidolon-infra` connects an Eidolon Infra account, and `eidolon-train` trains models by conversation on that account.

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

## Training

`eidolon-train` adds the `eidolon-training` skill, which tells the agent how to lead a training, and seven tools:

| Tool | What it does |
| --- | --- |
| `train_inspect` | Reports column names and statistics. When the table digest matches the latest brief, limits statistics and previews to its verified training rows |
| `train_brief` | Writes a version of the task brief: goal, data, limits, and method |
| `train_baseline` | Measures an answer without training, such as a fixed answer or keywords |
| `train_run` | Trains one version and judges it, after the user confirms a card |
| `train_status` | Reports versions, runs, and results |
| `train_errors` | Shows self-test mistakes. Pass up to ten source record numbers in `rows` to return only those mistakes, numbered from one after the header |
| `train_stop` | Stops a run |

The plugin checks each version before submission.

- Training starts only after the user confirms the card. The card names the method, the hardware, the time limit, and how many rows leave the computer.
- Within a project, records shared by versions with the same table digest keep their original role in training, self-test or acceptance. Input and answer columns cannot trade roles on shared self-test or acceptance records. Changing the table bytes creates a different digest. Reserve independent acceptance data when revising a table.
- The plugin recomputes classes from training rows at submission. It sends `classes` when there are at most 200 distinct answers, each on one line of at most 120 characters, with at least two rows per answer on average. Otherwise it sends `null`.
- The plugin rejects byte-for-byte copies of the source table in the training code. Only prediction receives acceptance inputs, without answers. The agent can see training logs. Acceptance reports progress and generic failures only. Other tool calls that name the folder holding the divided rows are refused.
- Exceeding a limit means `missed`. An error rate within the limit is `unclear` until its 95% upper confidence bound also fits. The manual review rate uses the observed percentage.
- The brief is added to every request, so it holds after a long conversation, in a new one, and on the next day.

A run is an app on Eidolon Infra with a volume of its own. It continues when DSH is closed; the next agent in the folder follows it again and is told how it ended. Packages from `requirements.txt` are installed on the first run and reused after that.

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
| Self-test mistake count and source record numbers, input, expected answer, prediction and optional confidence. Long text is shortened | The same owner’s client | Only when reviewing mistakes or rechecking selected pages before adding a draft |
| The rows that the brief names, the class names, and the training code. Self-test and acceptance rows go without their answers | Eidolon Infra | After the user confirms the card of a run |
| What the agent reads, including the brief and the rows that `train_inspect` and `train_errors` show | The model provider of the conversation | With the requests of the conversation |
| The code and files that an `eidolon` command names | Eidolon Infra | When the agent runs that command |

Shared viewers cannot request summaries or examples. Summaries omit data rows, the class list, file and model locations, code, logs and error details. Keep private information out of the goal and method text. Reading the tab does not contact Eidolon Infra or the conversation’s model provider. Sending a draft shares its text with the conversation’s model provider.

A run's volume on Eidolon Infra, `eidolon-train-…`, keeps the model, the training code, the logs, and the model's answers. The plugin does not delete it; `eidolon volume delete` does. On this computer, deleting the `home` folder of `eidolon-train` removes the orders, results, and divided rows, and deleting `.eidolon` in the project folder removes the record.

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
| `maxViewBytes` | Training tab size limit per file, from 1 byte to 64 MiB. Defaults to 4 MiB (4,194,304 bytes). Summaries read the project record. Mistake pages also read the order, table and result. Training tools have no such limit |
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
