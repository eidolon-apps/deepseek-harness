# Execution and delivery on Eidolon Infra

English | [中文](README.zh.md)

[Back to the design overview](../README.md)

## Summary

Suppose a user has 10,000 support tickets and wants to extract the device, fault and resolution from each. Before deciding whether to train, the agent can inventory the data, remove duplicates, try labeling examples and compare existing models on the local Eidolon Infra development site linked through Connect. If models invent values for missing fields, the agent can add examples of those cases and test whether fine-tuning reduces the errors. The user can take delivery of batch predictions, a model they can reload or a private service that needs ongoing maintenance.

This page describes how the [training architecture](../architecture/README.md) uses the development site. The site supplies compute for every stage. The local machine handles file selection, lightweight checks, digest verification, decision records and result viewing. The site entry point runs locally, but compute nodes and model providers may be elsewhere. The [plugin guide](../../packages/infra/README.md) lists current operations and data destinations. The staged execution and delivery described here are design goals.

## Table of contents

- [Connection and authorization](#access)
- [Data and labeling](#data)
- [Experiments and training](#compute)
- [Reconnection and recovery](#recovery)
- [Evaluation and delivery](#delivery)
- [Usage and shutdown](#usage)
- [Scope of evidence](#evidence)

<a id="access"></a>
## Connection and authorization

The agent checks sign-in status through the plugin’s `eidolon auth status` and verifies the site, account, workspace and environment. It looks up accessible volumes, images, GPU options, model listings and deployment recipes as needed. A listed GPU can still be subject to quota and queueing. Mark unverifiable information as unknown. If the site is unreachable, keep the task version and existing call records. Do not switch to production, Modal's hosted service or local training.

| What carries over | How DSH uses it |
| --- | --- |
| Modal Python SDK interfaces for apps, images, functions and calls. [Function reference](https://modal.com/docs/sdk/py/latest/Function) | Write programs against the [version pinned by the plugin](../../packages/infra/python/pyproject.toml), `modal==1.7.1`. Check parameters and runtime behavior against the deployed version. |
| CLI operations for running, deploying, reading logs and managing volumes. [Command reference](https://modal.com/docs/cli/latest/intro) | Use the [`eidolon` entry point](../../packages/infra/python/eidolon_cli/main.py) supplied by DSH, with `eidolon run` for apps or `eidolon python` for scripts. [Site configuration](../../packages/infra/python/eidolon_cli/site.py) selects the service URL, a site-specific credentials file and connection settings before importing the SDK. Preserve the user's sign-in and global configuration. |
| Modal's skill for coding agents and its versioned documentation. [Installation](https://modal.com/docs/guide/getting-started) and [management commands](https://modal.com/docs/cli/latest/skills) | Adapt guidance on writing, debugging and stopping jobs in the [Infra skill](../../packages/infra/skills/eidolon-infra/SKILL.md). The [training skill](../../packages/infra/skills/eidolon-training/SKILL.md) guides tool selection. `eidolon` replaces the account and skill management commands. Instructions grant no permissions. |

Changing the base URL changes where a request goes. The site determines authentication, network isolation, storage semantics and available services. For example, the design uses container sandboxes and volumes on this site without requiring VM sandboxes or cloud bucket mounts. Modal's [training guide](https://modal.com/docs/guide/training-quickstart) can inform method selection. It offers no evidence that the site provides the corresponding managed training APIs.

Within the authorized development scope, the agent can schedule data preparation, baseline comparisons, GPU experiments and reload checks without checking a personal account balance. Keep DSH command approvals and the training confirmation card. A plan lists stages, allowed data, recipients, resources and stopping conditions. Shards covered by the plan need no separate confirmation. Obtain authorization for new recipients, additional compute or a persistent service outside that scope.

<a id="data"></a>
## Data and labeling

Tickets can contain personal information, repeated forwarding chains and answers added after the event. Establish which sources and uses are permitted before deciding which fields each program may read.

| Stage | Work on the development site | Evidence to retain |
| --- | --- | --- |
| Discovery | Inspect selected volumes and directories. Use a time-limited sandbox with network access restricted to approved sources to find public materials and check their licenses and origins. Stream authorized inputs through CPU functions to measure formats, encodings, sizes, missing values and time coverage | Source locations, allowed uses, digests, sampling units and gaps in coverage. Send only summaries to the conversation by default |
| Cleaning | Test the parser on a small, redacted sample in a time-limited offline sandbox. Then use functions with a pinned image to clean shards, remove identifiers, detect duplicates and quarantine invalid records | Processing version, exclusion reasons and counts, and input-to-output mapping. Group records from the same ticket and near duplicates together |
| Synthesis and labeling | Use the site's Model APIs to have a teacher generate missing-field counterexamples or propose labels for permitted training material. Check the format and supporting source text. Route disagreements and low-confidence cases to human reviewers | Distinguish original and synthetic material, machine labels and human confirmations. Record model and prompt versions, spot checks and errors by group |
| Data evaluation | Use independent samples to check annotation consistency, rare-case coverage and leakage across groups. Seal acceptance material separately | Record which groups are eligible for training, tuning, self-testing and acceptance. Flag groups with insufficient evidence |

Model APIs can forward requests to external model providers. The plugin first checks the model, potential recipients, interface, input rate and concurrency limits. Send only authorized fields and use the corresponding proxy credentials for the gateway. Site sign-in does not automatically grant model access. If routing or failover could include an unauthorized provider, use an approved model hosted on the site, rules or human review. Synthetic answers cannot serve as independent acceptance labels.

The current [launcher](../../packages/infra/train/launch.py) sends code, training rows, self-test inputs and acceptance inputs to a single function in one call. Both ends still handle the entire batch even when the transport supports large objects. Size shards by bytes, decoded memory use and peak memory per example. Measure short text and recordings separately even when the row counts match.

Write large datasets to site volumes under separate versions. The uploader verifies byte counts, record counts and digests per shard before publishing the complete manifest. Workers mount only the required groups read-only, verify the manifest, stream inputs and write results to a separate volume. Pass manifest references, shard numbers and small summaries between functions. Modal volumes use commits and reloads to synchronize changes. [Volume reference](https://modal.com/docs/sdk/py/latest/Volume)

On this site, shared files can become visible on close or sync. A commit does not freeze the directory. Restrict other writers after publication and halt if the reader detects changes.

### From no matches to usable training data

The [search and synthesis sequence](../references/monostate/demo/README.md#evidence) suggests an acceptance case. Scope all steps to the authorized workspace.

1. **Check existing material.** Inspect authorized volumes and dataset revisions. Use a sandbox for approved sources when needed. Return scope, response status, matches and exclusions. Separate authentication failure, timeout and unsupported format from no matches. Allow an existing file as input.
2. **Generate for a specific gap.** Ask a teacher through Model APIs for a small candidate set and bind outputs to source revisions. Review missing fields, conflicts and invalid promises separately. Track requested, returned, unique, accepted and pending counts. Never use targets as training counts. A gap report remains possible with no accepted examples.
3. **Submit only when ready.** Require a verified manifest with an explicit purpose. After teacher timeouts reconcile outstanding work before filling gaps. Avoid repeating a billable batch. Without external sharing permission, link to the authorized workspace revision. Public datasets, sharing links and persistent services have distinct scopes.

<a id="compute"></a>
## Experiments and training

Compare rules, existing models, constrained generation and previous artifacts in parallel on the same self-test set. Measure omissions, wrong values and unsupported values per field alongside latency and resource use. If rules meet the requirements, deliver the rules and evaluation report. If errors cluster around fields with enough demonstrations, compare supervised fine-tuning with LoRA against the original model on a GPU. With preference pairs alone, check ranking agreement for the same inputs before choosing preference optimization. For programmatically verifiable outcomes, run candidate answers repeatedly in isolated sandboxes. Test whether the reward distinguishes shortcuts from genuine success before choosing reinforcement learning.

- **Sandbox trials.** Check dependencies, loading, a forward pass, one update and export on a small sample. Prepare dependencies and base models that need network access separately and record their versions and digests. Limit network access during data processing and keep site sign-in credentials out of task code.
- **Replayable functions.** Pin the tested program to an image and entry point. Mount inputs read-only and separate outputs by run. Configure `block_network` and `restrict_modal_access` independently for restricted functions and bind the required volumes in advance. The latter limits platform object access but cannot prevent outbound traffic by itself. The current [training program](../../packages/infra/train/job.py) looks up a volume by name and needs to use a bound volume in restricted mode.
- **Resource selection.** Measure peak memory and throughput on one GPU first. Parallelize independent experiments across GPUs. When one model requires several devices, check the trainer's distributed implementation. For multiple nodes, check cluster enablement, group allocation, inter-node communication and measured speedup. The site has a two-node example. The plugin still launches a single training container when it requests multiple GPUs.
- **Batch processing.** Distribute cleaning, embedding, batch prediction and evaluation with `.map()` or `.spawn_map()`. Limit in-flight shards by device memory, service rate limits and write throughput. Each shard reports the input range, success and failure counts and result digest. Check the aggregate for gaps and duplicates. [Modal batch processing](https://modal.com/docs/guide/batch-processing)

**Monitoring can fail independently.** After site acceptance, display the call, stage and last update. Keep missing metrics unset. Site summaries and cancellation remain available when an external dashboard requires login or fails to load. Associate progress with run, attempt, stage, value and unit. Expose only permitted dashboard links. Withhold logs, prompts, examples and secrets from external services by default.

<a id="recovery"></a>
## Reconnection and recovery

A run manifest links the project, task version, experiment, run, site environment and authorized scope. Pin the data and split, image, dependencies, code, base model, parameters, random seed and scorer version. For each attempt, record the app, function definition, call ID, shard and artifact digests separately.

| Condition | Next action |
| --- | --- |
| The UI disconnects after receiving the call ID | Reconnect to the same call with `FunctionCall.from_id`. If the return value has expired, verify results and artifacts on the volume. Keep the state unknown when evidence is missing |
| The submission receipt is lost | Check the original site, deployment and run identifiers. If the site cannot confirm acceptance, mark the submission for reconciliation and avoid resubmitting blindly |
| A container is replaced or a shard retries | Internal failures can trigger redelivery even with `retries=0`. Write attempts separately and accept one verified result per run and shard |
| Long training is interrupted | Fit stages within the site's per-call limit. Save weights, optimizer, scheduler, step, data position and random state in checkpoints. Verify the manifest before resuming from the last complete checkpoint. For distributed runs, gather required state from every node before the lead process publishes the index |

Verify the restored position and subsequent metrics after a real interruption. Weights alone can initialize a new experiment. They cannot establish exact recovery.

<a id="delivery"></a>
## Evaluation and delivery

After the site reports a successful call, check the training program for returned errors. In a fresh container, load the frozen artifact, preprocessing, tokenizer and inference entry point read-only. Check outputs against known inputs. Bind adapters to the exact base model. An isolated predictor then receives acceptance inputs. A separate scorer holds the answers and returns aggregates. Recommend replacement only after every hard constraint passes.

| Delivery goal | Choice and acceptance checks |
| --- | --- |
| Try a few new examples or process a batch of tickets | Invoke the same inference entry point through a temporary function or sharded calls. Check output order, missing items and failure records without keeping instances running |
| Managed model endpoint | Check the registered deployment recipe, weight format and permission to use custom weights. Pin the volume directory. The presence of `config.json` alone cannot prove compatibility. Reserve capacity for old and new replicas to run together during a candidate switch and retain a rollback version |
| Custom private Server | For a classifier, custom preprocessing or an adapter loader, wrap the verified inference entry point in `@app.server`. Limit callers, concurrency and replica count. Set idle scale-down and a shutdown deadline |

On this site, dedicated endpoints default to environment API keys and private Servers default to proxy tokens. For online acceptance, verify the deployed version, request path and protocol. Make an authenticated call with new input and confirm that unauthorized requests fail. Record cold starts, steady-state latency and failure rates. On temporary unavailability or overload, retry only requests that are safe to replay and stay within the deadline.

<a id="usage"></a>
## Usage and shutdown

The UI distinguishes acceptance of a submission, queueing, startup, computation, saving, evaluation and release. The trainer reports steps, loss and task metrics. The site supplies call state, logs and resource records. The design calls for extracting permitted progress and error summaries without sending raw logs to the conversation automatically. Check CPU and memory requests, GPU occupancy time and gateway-reported model usage by run and time range. Show utilization separately. Mark delayed or missing data as pending verification, never zero. Training minutes cannot guarantee a spending cap.

To stop a run, prevent new shards from starting, cancel the relevant calls and terminate their sandboxes. Stop an entire app only if it belongs exclusively to the run. Disabling a managed dedicated endpoint also stops its associated app. Removing an endpoint bound to a user-deployed Server requires a separate check of the underlying service. Verify that the endpoint no longer accepts requests, in-flight requests have ended, instances have been released and final usage is accounted for. Keep release pending until confirmed. Leave shared volumes, user credentials and unrelated services intact.

<a id="evidence"></a>
## Scope of evidence

The site-specific findings draw on source code, technical notes and development site acceptance records in `eidolon-infra-core`. For version coverage, see `docs/coordination/status.md` and `docs/coordination/v0.7-acceptance.md`. Changes merged locally but awaiting deployment need verification on the target site. These materials cannot replace an end-to-end test of the current plugin.

| Subject | Repository-relative paths |
| --- | --- |
| Sandboxes, volumes, function retries and distributed checkpoints | `docs/workstreams/sandbox-v07.md`, `docs/workstreams/w7-volumes.md`, `docs/workstreams/w9-functions.md`, `recipes/training/train_ddp.py` |
| Model routing, endpoints, private services and resource release | `gateway/README.md`, `controlplane/README.md`, `docs/workstreams/endpoint-candidates.md`, `docs/workstreams/w10-server.md`, `docs/workstreams/w13-usage.md` |
