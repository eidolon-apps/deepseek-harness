---
name: eidolon-infra
description: "Eidolon Infra (算力平台) through the bundled `eidolon` command: run Python functions and training jobs on cloud CPUs and GPUs, build images, store files in volumes, keep secrets, deploy functions and web or model endpoints, and read logs and status. Use for direct account, storage, application and deployment operations. Use eidolon-training for model research and approved experiments."
---

# Eidolon Infra in DSH

Call this platform Eidolon Infra in replies to the user. Its programs use the Modal Python API: write `import modal` and `modal.App`, `modal.Image`, `modal.Volume`, `@app.function(...)` as in Modal's documentation. It is a separate service with separate accounts. Never send the user to modal.com, never ask for a Modal account, and never run the `modal` command.

Run `eidolon` in the Host Shell by the absolute path that the current runtime context gives for it, not by name. DSH installed the client version that Eidolon Infra supports: do not install, upgrade, or import another `modal`.

## Before the first command

`eidolon auth status` prints the account as JSON. When its state is `signed-out`, or any command exits with code 3, ask the user to select Sign in on the Eidolon Infra plugin page in Plugins, then continue. Do not run `eidolon auth login` or `eidolon auth logout` unless the user asks for it in this conversation. Never ask for, print, or open the saved sign-in.

When the state is `unreachable` or the command exits with code 4, report that this connection to Eidolon Infra failed and end the turn. The client already retries. Do not switch addresses, diagnose the Host or retry unless the user asks.

## Trials and direct operations

For model research, training, reproduction or evaluation, use `eidolon-training`. Its tool `train_trial` asks for approval, follows the run and checks what it saved. Never submit these through the CLI or retry an interrupted job as a new one.

Use the CLI for separately requested platform operations. Check the destination, scope and cost first. Use an absolute client path and a direct command for approval. Follow the original job after disconnect. Confirm release and verify the requested outputs before reporting completion.

## Commands

| Goal | Command |
| --- | --- |
| Run a program once and show its output | `eidolon run job.py` or `eidolon run job.py::app.function_name` |
| Keep the submitted call running if disconnected | `eidolon run --detach job.py` |
| Deploy functions or endpoints that stay available | `eidolon deploy job.py` |
| Run a script that calls deployed functions | `eidolon python script.py` |
| Apps, their logs, and stopping one | `eidolon app list`, `eidolon app logs <app>`, `eidolon app stop -y <app>` |
| Running containers | `eidolon container list` |
| Files in one volume | `eidolon volume ls <volume> [path]`. Use `volume list` only to list volumes. |
| Files in volumes | `eidolon volume list`, `eidolon volume put <volume> <local> <remote>`, `eidolon volume get <volume> <remote> <local>` |
| Machine-readable lists | add `--json`, as in `eidolon app list --json` |
| Options of any command | `eidolon <command> --help` |

A script that runs `import modal` needs `eidolon run` or `eidolon python`. Plain `python` neither has the client nor knows the site.

`run` and `deploy` first import the file on this computer, in a Python that has `modal` but not the packages of your image. Import those packages inside the functions, never at the top of the file:

```python
import modal

image = modal.Image.debian_slim(python_version="3.13").pip_install("fastapi==0.115.12")
app = modal.App("echo")

@app.function(image=image, timeout=60)
@modal.asgi_app()
def web():
    from fastapi import FastAPI  # only the image has it
    api = FastAPI()

    @api.get("/")
    def index():
        return {"ready": True}

    return api
```

## Serve a trained model

1. Copy the model with `train_trial` and `get`, and note the Python version and packages of its trial.
2. Write one `job.py` with the same Python version and packages. Add the copied files with `image.add_local_dir` or `image.add_local_file`, load them once per container and answer a list of inputs.
3. Before asking, run that function once on this computer or in a trial with inputs whose answers are known. A service that answers differently from the trial is not the tested model.
4. A plain `@app.function` has no web address. Only people signed in to the same workspace can call it. Add a web endpoint only when the user needs an address.
5. After `eidolon deploy` call it once with a real input: a function from a short script under `eidolon python`, a web address with an ordinary request, as a visitor would. Report only an address that you have opened. Report the app name, how to call it, who can reach it and the command that stops it.
6. When asked to stop it, run `eidolon app stop -y <app>` and check with `eidolon app list` that it no longer runs.

## Rules

- **Compute costs the user money.** Before a command that starts containers or keeps them (`run`, `deploy`, `serve`, `shell`, a script that calls functions), say what will run, on which CPU or GPU, and for how long at most. Use the direct bundled command and let DSH check compute permission. Automatic compute skips repeated compute prompts. Deployment and deletion still require review. Do not ask again in chat or change the setting yourself. When it is refused, do not try another way to start it. Reading status, logs, and files needs no approval.
- **Do not publish a service unless the user asked for one.** `deploy`, `serve` and endpoints stay available after this conversation. A wish for something ready to use is met by a program, a page or a file on this computer. When a service is needed, first say in one sentence what it is for, who can reach it, whether it keeps using compute and how to stop it. Run the command only after the user agrees. An endpoint that checks no login may be open to everyone who has the address, so say that.
- **Set `timeout=` on every function.** Choose the smallest CPU or GPU that fits. Do not set `min_containers` unless the user wants something to stay on.
- **There is no price or spending limit yet.** State limits in minutes. Do not estimate a price.
- **Keep results in a volume.** Return values are kept for 24 hours, and one call runs for at most 24 hours. Save checkpoints of longer training to a volume and continue from them.
- **Start training with `--detach`,** so it continues when this computer sleeps. Note the app id and check it later instead of starting it again.
- **Stop only what this conversation started,** unless the user names something else.
- Ask before deleting apps, volumes, secrets, or files.

## Differences from Modal's documentation

These are not available on Eidolon Infra: billing commands and prices, virtual machine sandboxes, cloud bucket mounts, choosing a region, `Image.run_function` with volumes or a GPU, and `curl`. The commands `setup`, `token`, `profile`, `dashboard`, and `skills` are replaced by `eidolon auth` and this skill. When the site reports that something is not supported, say so and choose another way instead of retrying.

The first use of an image builds it, which can take many minutes. Tell the user before starting, and reuse the same image definition afterwards.
