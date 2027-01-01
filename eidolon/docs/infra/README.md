# Running on Eidolon Infra

English | [中文](README.zh.md)

[Product description](../README.md)

## Summary

Data processing, comparisons, training, trying a result and the final test all run on the connected Eidolon Infra site. This computer selects the material, checks digests, records conclusions and shows results.

The agent has two paths. **Trials** use `train_trial`, where the plugin requests approval, follows the run and checks the result. **Other operations** use the `eidolon` command, for example to upload files or to deploy and stop a service. The [plugin description](../../packages/infra/README.md) lists every setting.

## Contents

- [Connection and approval](#access)
- [How a trial is executed](#compute)
- [How data reaches the site](#data)
- [Reconnecting and continuing](#recovery)
- [Copying, deploying and stopping](#delivery)
- [Usage](#usage)
- [What the site offers](#evidence)

-----

<a id="access"></a>
## Connection and approval

The agent reads the sign-in state with `eidolon auth status`. When nobody is signed in, it asks the user to sign in under **Plugins → Eidolon Infra**, and the login never enters the conversation. When the site cannot be reached, it stops and says so. It switches neither to another site nor to training on this computer.

The site supports the Modal Python client, and the plugin uses a [pinned version](../../packages/infra/python/pyproject.toml). Programs can therefore be written as for Modal but reach only the configured address. An existing Modal login on this computer is neither used nor changed.

| Action | Approval |
| --- | --- |
| Running a trial | One card each time. It says how many repaired reruns it covers, and when trying a result, how many further sets of inputs |
| Automatic compute | After the user turns it on in the plugin page, runs no longer ask. Another account or site needs it turned on again |
| Deploying, stopping, deleting | Asked each time. Automatic compute does not include them |
| Reading status, logs and file lists | No approval |

-----

<a id="compute"></a>
## How a trial is executed

1. The Host writes an order for the run: the program, input files and their digests, the environment, the compute and the time limit.
2. After approval, the [launcher](../../packages/infra/train/launch.py) deploys an app with a single function on the site, submits it once and notes the call id.
3. The [worker](../../packages/infra/train/worker.py) runs the user's program in a container of its own. That container holds no credentials, has no network by default and can write only to its output folder.
4. When the program ends, the site reads the declared results back, computes their digests and writes the receipt.
5. The Host collects measures and samples, confirms that the app has stopped and writes the result.

**Each trial states what it needs:** Python version, packages, public repositories, system tools, CPU, memory, number of GPUs and time. The [program conventions](../../packages/infra/skills/eidolon-training/programs.md) give the exact form. Several GPUs are used on one machine only. Training across machines is not available yet.

**The first use of an environment builds an image.** One with PyTorch takes about twenty minutes and is reused afterwards.

-----

<a id="data"></a>
## How data reaches the site

- The `files` of a trial are sent with its order, by default at most 16 MiB together. The approval card lists names and size. Files above 64 KiB stay on the volume of the conversation in pieces named by their content. Later trials, and another start after an interruption, send only the pieces that are missing.
- Larger data is first stored in a volume with `eidolon volume put`, or downloaded on the site by a program with internet access. Both need the user's agreement.
- Results that an earlier trial saved are named in `uses` and are not sent from this computer again.
- Public models are cached on the site after the first download.
- Local files are checked against their digest before they are read. A file that changed after approval asks again.

Data may contain personal information. Before sending, the agent names the files and removes columns that are not needed.

-----

<a id="recovery"></a>
## Reconnecting and continuing

| Situation | What the system does |
| --- | --- |
| The page is closed or the Host restarts | Follows the original run by its call id |
| No receipt after submission | Asks the site by the run's identifier. If that stays unclear, the outcome is unknown and nothing is submitted again |
| Program error, time limit or too little memory | Records the reason and the last lines of output, and the agent corrects the program |
| Long training is interrupted | The program writes checkpoints to a given folder, and a retry continues from the last one |

How exactly a retry continues depends on what the program saved. With weights but no optimizer state, it starts anew from those weights.

-----

<a id="delivery"></a>
## Copying, deploying and stopping

**Results are copied to this computer by default.** `get` of `train_trial` puts them into `results/<trial>/` of the workspace and checks their digests. A file of the same name with other content is not overwritten.

**Deploy only when a lasting service is needed.** The agent first says who it is for, who can reach it, whether it keeps using compute and how to stop it. After the user agrees, it writes a deployment program with the same Python and packages as the trial and runs `eidolon deploy`. It then calls the service once with a real input and compares the answer with the trial.

**Stop** with `eidolon app stop`, then confirm with `eidolon app list`. A plain function has no web address, and only people signed in to the same workspace can call it. When an address is needed, add a web endpoint and say who can open it.

-----

<a id="usage"></a>
## Usage

Playground shows the time and kind of compute of each trial and adds up runs and time for the conversation. The site offers no prices and no spending limit yet, so the approval card states only a time limit.

When a trial is stopped, the plugin cancels its call and confirms that the app has stopped. Until then it is shown as to be checked and never as released.

-----

<a id="evidence"></a>
## What the site offers

This comes from the site's source and documentation. Check the target site before relying on it. The [roadmap](../roadmap/README.md#state) says what the plugin was tested with.

| Capability | Note |
| --- | --- |
| Functions, images, volumes, secrets | Used by the trials of the plugin |
| Sandboxes, batch execution, schedules | Available directly through the `eidolon` command |
| Model endpoints and private services | Can be deployed with a separate approval |
| Not available | Billing and prices, virtual machine sandboxes, cloud bucket mounts, choosing a region |
