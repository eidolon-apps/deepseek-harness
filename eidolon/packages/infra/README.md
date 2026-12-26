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
| `train_inspect` | Checks a table: columns, answers, repeats, contradictions, changes over time, rows that contain instructions |
| `train_brief` | Writes a version of the task brief: goal, data, limits, and method |
| `train_baseline` | Measures an answer without training, such as a fixed answer or keywords |
| `train_run` | Trains one version and judges it, after the user confirms a card |
| `train_status` | Reports versions, runs, and results |
| `train_errors` | Shows self-test rows that a run got wrong |
| `train_stop` | Stops a run |

What the plugin guarantees, whatever the agent does:

- Training starts only after the user confirms the card. The card names the method, the hardware, the time limit, and how many rows leave the computer.
- The plugin divides the rows, not the training code. Acceptance rows go only to the prediction step, without their answers, and the agent gets no single acceptance row from these tools. A call of another tool that names the folder with them is refused.
- A limit counts as met only when there are enough acceptance rows to say so: the upper 95% bound must be within the limit. Otherwise the result is `unclear`, with the number of rows it takes.
- The brief is added to every request, so it holds after a long conversation, in a new one, and on the next day.

A run is an app on Eidolon Infra with a volume of its own. It continues when DSH is closed; the next agent in the folder follows it again and is told how it ended. Packages from `requirements.txt` are installed on the first run and reused after that.

The record is `.eidolon/project.jsonl` in the project folder. Orders, results, and the divided rows are in the plugin's `home`.

### Training workspace

In a Web or desktop Session, select **+** in the right sidebar and choose **Training**. You can also select **Open current training workspace** after a successful training tool call such as `train_brief`. Even from an earlier turn, the tab shows the latest brief in the Session’s current project folder. Select a run under **Run history** to review its recorded results. The overall acceptance verdict covers every limit, including those on measures other than the main one.

The tab is read-only. Select **Refresh** to check again. While visible, it also refreshes on reconnection and when DSH reports changes to training jobs in this Session. **No live progress** means the Host cannot confirm whether the run has ended. Reading the workspace neither starts nor resumes training. Use **×** to close the tab and stop its updates. Closing the tab leaves running jobs and approval requests unchanged.

## What leaves this computer

| What | Where it goes | When |
| --- | --- | --- |
| The selected Session ID and the optional run ID from that project’s history | The connected DSH Host | While the Training tab requests a snapshot |
| The latest goal and method as written, row counts, version numbers, resource limits, run IDs, times, progress and aggregate scores including any recorded baseline | The authenticated DSH owner’s client, which may be on another device | By default when the Training tab opens or refreshes for an authorized Session with a verified local working directory |
| The rows that the brief names, the class names, and the training code. Self-test and acceptance rows go without their answers | Eidolon Infra | After the user confirms the card of a run |
| What the agent reads, including the brief and the rows that `train_inspect` and `train_errors` show | The model provider of the conversation | With the requests of the conversation |
| The code and files that an `eidolon` command names | Eidolon Infra | When the agent runs that command |

Shared viewers cannot read the training snapshot. It omits data rows, the class list, file and model locations, code, logs and error details. Keep private information out of the goal and method text. Reading the tab does not contact Eidolon Infra or the conversation’s model provider.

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
| `maxViewBytes` | Maximum project record size in bytes for the Training tab. Defaults to 4 MiB (4,194,304 bytes). Larger records remain available to the training tools |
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
