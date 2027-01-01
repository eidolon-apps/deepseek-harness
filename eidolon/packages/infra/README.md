# @eidolon-apps/dsh-infra

English | [中文](README.zh.md)

Describe the model you want. The AI looks at data, runs trials, trains and explains the result. In this package `eidolon-infra` connects the Eidolon Infra account, `eidolon-train` provides the tools for looking at data and running trials, and `eidolon-playgrounds` keeps the record on this computer.

## The account

`eidolon-infra` adds:

- the `eidolon` command, which the agent runs in its shell;
- the account on the plugin's page: sign in, see who is connected, sign out;
- the `eidolon-infra` skill, which explains the command and its limits to the agent;
- one setting for automatic compute, for the `eidolon` command and for trials.

In **Plugins → Eidolon Infra → Settings**, the Host owner can test a trusted SDK address without sending a login. Enter the HTTPS origin and SDK port. **Restore default** edits the field. **Switch and sign in** verifies the new account before changing the destination. Sign in again from the account card to change accounts on the same site. Local history stays in place. Follow earlier work at its original site. Old site credentials stay separate until revoked.

**Automatically use Eidolon Infra compute (Credit)** is off by default. Turning it on authorizes all Sessions in this Host profile to use compute with this login, workspace and environment. It covers every trial and its retries, and direct calls to the bundled client for `run`, `python`, `shell` and `image build`. With the switch off, expect a prompt per operation. Deployment, service shutdown, resource deletion and independent DSH policies keep their own checks.

Permission survives a restart with the same login. If account checks fail, automatic use pauses. The owner can still turn it off. Signing in again, signing out or switching sites requires new permission. Turning it off blocks further automatic submissions and leaves running work in place. Remote code may send selected files and use workspace Credit. Expense queries and spending caps are unavailable. Reading local history starts no job. A remote program that lists history still uses compute.

The bundled plugin in Eidolon Studio exposes the same account and compute controls in **Plugins → Eidolon Infra**. It verifies a read-only command in the application. Reinstall Studio if verification fails. Separate plugin installs keep the command in the user directory.

## The `eidolon` command

Eidolon Infra is compatible with the Modal client, so `eidolon` runs the `modal` Python package, version 1.7.1. The plugin installs it into an environment of its own, with locked and hash-checked packages. `eidolon` differs from `modal` in four ways:

- It connects only to the configured Eidolon Infra address. Without an address it stops with an error, and it refuses modal.com.
- It ignores `MODAL_*` variables and `~/.modal.toml`, so another account on this computer is neither used nor changed.
- `eidolon auth status`, `login`, and `logout` manage the account and print JSON. `logout` also revokes the token on Eidolon Infra.
- `eidolon python script.py` runs a script that imports `modal` with the same settings.

In the agent shell, submit `eidolon run --detach job.py` directly using the bundled command's absolute path. If a wrapper hides the run from command review, the client exits before importing the job. This check prevents accidental submissions. A program that changes its own environment can defeat it. Ordinary terminal use is unchanged.

## Training models in a conversation

Say what you need in any conversation in **Standard mode**. There is no training mode to switch to. The agent decides from the request when to use its training skill. **Chat mode** offers no tools and therefore cannot train.

The agent has two tools:

| Tool | What it does | Asks first |
| --- | --- | --- |
| `train_inspect` | Reads a local table and counts types, missing values, duplicates, conflicting answers and rows that two tables share | No. It runs on this computer |
| `train_trial` | Does one trial: runs the program, follows it, records the result and the conclusion, and copies files | Before it uses compute |

Training, comparing, trying and the final test are all trials. The algorithm is not limited, and a program can use any Python library.

### What a trial contains

- **Question and change.** What it should find out and the one thing that differs from before.
- **Program and data.** `files` names the files or folders to send, `outputs` the results to keep.
- **What it needs to run.** Python version, packages, public repositories, system tools, CPU, memory, GPUs and time. What is left out comes from the same trial or the defaults.
- **Purpose.** By default it is compared with the others. `check` only shows that the program works, `final` measures once on data kept apart, and `try` answers examples from the user. These three are not ranked.

The measure, its direction, the target and the limits are given once. A trial that crosses a limit is never the best. The [program conventions](skills/eidolon-training/programs.md) say how a program writes measures, curves, samples and checkpoints.

### Approval card

Before each run the card says what will be done, the longest time, the compute, the files and their size, whether the program has internet access and what is installed. One approval also covers a limited number of repaired reruns, and when trying a result, a limited number of further examples. Other data, limits, login or files ask again. A program with internet access always asks.

### Results

Playground lists every trial. Its [document](../../docs/playground/README.md) describes the page. `get` copies results into `results/<trial>/` of the working directory, checks their digests, never overwrites a file with other content and needs no compute permission.

Results that the plugin did not run are added with `record`. Runs on this computer are named as such, and numbers from the user are marked as not checked. A correction keeps the earlier numbers.

When a lasting service is needed, the agent writes a deployment program and starts it with `eidolon deploy`, each time with its own approval. The [execution document](../../docs/infra/README.md#delivery) lists the steps.

### After an interruption

When a program fails, the end of its output goes to the agent for the repair and can be read in Playground. After DSH restarts, submitted runs are followed again. When an outcome is unknown, only the original run is checked. It is never submitted again.

## What leaves this computer

| Content | Destination | When |
| --- | --- | --- |
| Program, listed data files and running conditions of a trial | Connected Eidolon Infra workspace | After this run is approved |
| Code and files named in an `eidolon` command | Connected Eidolon Infra workspace | When the agent runs that command |
| Whatever a program with internet access requests | Addresses chosen by the program | Only when the approval card says so. The agent wrote the program, so read it before you agree |
| Messages, links, and the rows, measures, output and samples that tools return | Model provider of the current conversation | With the requests of the conversation |
| Trial records, samples, pictures, sound and video | Authenticated clients of the owner, possibly on another device | When Playground is open |

Opening Playground contacts neither Eidolon Infra nor the model provider. The record is in `data/eidolon/playgrounds.sqlite` of the DSH home, and orders and output are in the `home` folder below. Both can contain parts of the data, so protect them. Stop DSH before a backup. The volume of a conversation on the site keeps the results and every input file above 64 KiB, so a later trial sends only what changed. Smaller files are deleted after the run. `eidolon volume delete` removes the volume, whose name `eidolon-trials-…` is in the full text of an approval.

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
| `home` | Folder for orders, program output and samples. Default: `eidolon-train` in the DSH home |
| `maxViewBytes` | Read limit for one receipt or page of samples on this computer, from 1 byte to 64 MiB. Defaults to 4 MiB |
| `maxInputBytes` | Combined size of the local files sent with one run, from 1 byte to 256 MiB. Defaults to 16 MiB. Files must fit in memory |
| `maxSeconds` | Longest time in seconds that one run may request, 1 to 86,400. Defaults to 14,400 |
| `repairs` | Reruns that one approval covers after a program failed or left out the measure to compare, 0 to 20. Defaults to 3. A rerun may change only the content of approved Python files and what is installed for them: packages, repositories, system packages and the Python version. Further files, other data, other earlier results, more time, more GPUs, a larger worker or another login ask again. Programs with internet access ask every time. Set to 0 to ask every time |
| `tries` | Further runs that one approval covers when the user tries a result, 0 to 20. Defaults to 5. Only input files of at most 64 KiB may change, and after a failure the content of the approved Python files and the packages. The time, the GPUs, the earlier results, the login and the files named stay the same, otherwise DSH asks again. Programs with internet access ask every time. Set to 0 to ask every time |
| `maxArtifactBytes` | Combined size of the results that one program keeps on Infra. Defaults to 20 GiB |
| `maxFetchBytes` | Combined size of the results that one `get` copies to this computer, from 1 byte to 2 GiB. Defaults to 200 MiB |
| `maxMediaBytes` | Combined size of the pictures, sound and video that the samples of one run show and this computer keeps for Playground, 0 to 256 MiB. Defaults to 32 MiB. Larger files stay on Infra until `get` copies them |
| `maxLogBytes` | Bytes kept from the end of a program's output, from 1 KiB to 1 MiB. Defaults to 64 KiB |
| `cpuPackages`, `gpuPackages` | Packages preinstalled for programs without and with a GPU, each as `name==version`. By default PyTorch is preinstalled only with a GPU. A trial without a GPU that needs it names it in `packages`, and its first installation takes longer |
| `cpuPackageIndex` | Extra package index for programs without a GPU. Defaults to the PyTorch index without CUDA. Leave empty to use only the index of the site |
| `buildSeconds` | Seconds to build one package from source when a trial adds it in `packages` and it has no ready-made version, 1 to 3600. Defaults to 120 |
| `recoverySeconds` | Seconds between two looks for submitted runs that nobody follows, for example after a restart, 5 to 3600. Defaults to 60 |
| `reconnectSeconds` | Seconds in which a request looks for the site again while it cannot be reached, 0 to 300. A short interruption then does not cost the user's confirmation. Defaults to 20. Set to 0 to fail at once |
| `maxGpus` | Most GPUs one run may request, 0 to 8. Defaults to 1. Set to 0 for CPU only |
| `cpuCores`, `cpuMemoryMiB` | Resources of a run without a GPU. Default: 2 cores, 4096 MiB. A trial can ask for more with `cpus` and `memoryGiB`, and the card then names both |
| `maxCpus`, `maxMemoryMiB` | The most CPU cores (1 to 256) and memory (at least 1024 MiB) that one run may request, whatever its number of GPUs. Default: 16 cores, 65536 MiB |
| `gpuCores`, `gpuMemoryMiB` | CPU cores and memory for each GPU. Default: 4 cores, 24576 MiB |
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
- The approval check matches visible command text. Wrappers and arbitrary scripts can hide remote actions. A direct managed command is required for automatic use. In the DSH shell the bundled client refuses all compute, deployment and deletion that was not reviewed. A script that removes `DSH_SHELL` still gets past this check.
- Installation needs access to the Python package index.
- A program reports its own measures. The plugin checks their format and origin and cannot notice a wrong calculation.
- The agent checks whether test questions were in the training data and says so. The system does not prevent it.
- Training across machines is not supported, and there are no prices or spending limits.
- Windows has not been tested.
