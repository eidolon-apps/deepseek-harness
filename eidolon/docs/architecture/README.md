# Eidolon training architecture in DSH

English | [中文](README.zh.md)

[Back to the design overview](../README.md)

## Summary

“The new model stops playback whenever I say ‘uh-huh’.” In this design, the user can start with a replay of that failure and check whether a threshold adjustment would fix it before deciding to train. In another Session, the user can still tell what was compared, which requirements failed and which version is in use. References to existing behavior draw on repository code and tests. The proposed extensions need separate verification. The [plugin guide](../../packages/infra/README.md) describes current capabilities and data destinations.

## Table of contents

- [Tasks and runs](#records)
- [Choosing the next step](#decisions)
- [Models training models](#roles)
- [Reusing DSH](#integration)
- [Data and acceptance](#evaluation)
- [Disconnection and cancellation](#recovery)
- [Acceptance and upstream sync](#verification)

<a id="records"></a>
## Tasks and runs

The current [project record](../../packages/infra/src/train/record.ts) appends brief versions, baselines and run outcomes to `.eidolon/project.jsonl` in the working directory. The [submission check](../../packages/infra/src/train/runs.ts) rejects new training while a run is active in the project. The plugin keeps local orders and per-row results in its home directory and identifies a model by its volume and path on the site. Each project has a single brief history.

The design separates a decision from the executions that supply its evidence. Consider a detector that decides when to stop playback. Changing the chat model leaves the detector under evaluation at the same version.

| Object | Ownership and purpose |
| --- | --- |
| Session | DSH records user messages, tool calls and results. A Session can switch tasks. Several authorized Sessions can refer to one project. Forking a Session neither duplicates compute nor transfers unused approvals. |
| Task | A project can contain several tasks. A brief fixes the goal, available inputs, current approach, data uses, criteria and delivery constraints. Changing the allowed miss rate creates a version. Transcribing the recording calls for a separate task. |
| Experiment | Test one hypothesis against a task version, such as “Changing the threshold reduces false stops without increasing missed interruptions.” Record the baseline, factors allowed to vary, budget and stopping conditions. |
| Run | An execution binds the experiment to input and code digests, authorization scope and remote calls. One experiment can compare several runs. Site retries keep their attempt history. Resuming observation of a call keeps the original run. |
| Artifact | A run can produce datasets, evaluations, models or inference settings. A content digest verifies the version. Record its source and loading requirements. Other experiments may reuse the artifact with authorization. |

The design assigns each record to its owner. The DSH Session log reconstructs what the model saw. The plugin keeps task decisions and approval references across Sessions. The site maintains call state, resource usage and durable artifacts in the workspace. Client views are disposable. The plugin serializes writes per project, checks the expected revision and shows differences on conflict. The current reader rejects unknown record kinds. Extensions must preserve historical scoring rules and verify replay of older projects first.

### Multiple tasks from one request

The [scope design](../playground/README.md#scope) reuses tickets across four checks. Extend the proposed brief with selection, questions, evidence dependencies and expected outputs. Policy and escalation checks can finish independently. Eligibility depends on a checked policy revision. Reply checks use policy and eligibility. Create distinct tasks only when units, scoring or delivery differ. Keep ordinary processing steps as progress within a run.

- **Authorization stays scoped.** Track selected work through DSH Jobs and execute approved parallel work on Infra. Keep current project-level training exclusion. Parallel checks do not justify weakening that lock or launching an agent loop per step.
- **Contain failures to dependents.** Locate artifacts by task, version and run. Keep successful results readable and name missing inputs for blocked work. On policy revision, flag only results that depend on it. Retain original inputs and conclusions without treating old reports as fresh acceptance.
- **Assign one owner per fact.** The brief stores selections and references. Jobs tracks activity. The site confirms calls and resources. The client reads summaries through existing subscriptions. Derive views from these records and avoid a second workflow engine or duplicated logs in sessions.

<a id="decisions"></a>
## Choosing the next step

The agent organizes the work around a testable claim. A user can start with data, a regression, a paper or code. The unit of observation, evidence and constraints determine the method. Customer and template names have no role in that decision.

1. **Reconstruct the situation.** Use the selected task, past runs and corrections to identify when the input became available, the expected action and unacceptable errors. Check known facts before asking a question that can change the decision. For “stop within 20 milliseconds,” distinguish one inference from the entire delay between the person starting to speak and playback stopping.
2. **Check assumptions.** Within authorized sources, find the current program, its version, data summaries and groups of self-test failures. When consulting papers or documentation, record the applicable version and any conditions that cannot be reproduced. With only a complete transcript, explain why missing live audio and playback timestamps preclude a latency estimate. Without independent examples, report trial findings only.
3. **Propose the smallest useful experiment.** Replay the current approach with the same history available at each decision. Compare thresholds first. Let remaining errors determine whether to add acoustic information or train. Record the expected benefit, groups at risk of regression, evidence required and resource limits. If the current approach meets the criteria, a configuration change can be the entire delivery.
4. **Supply missing code.** Inspect the existing inference program and its inputs and outputs first. When no suitable implementation exists, the agent can write project-specific data conversion, training and inference programs. Use synthetic inputs to check time cutoffs, missing values, output format and failure behavior. List dependencies and changes and pin the code before requesting remote execution. The trainer cannot change the acceptance criteria.
5. **Change course on evidence.** Keep speakers and conversations separate across splits. Compare false stops, missed interruptions and latency by group on the self-test. Keep the current approach if any group violates a hard limit despite an overall gain. Review a sample of disputed labels before proceeding. When the hypothesis fails, record the evidence against it and the experiment that could distinguish the remaining explanations. Stop when the budget runs out, evidence falls short or the user asks.

Estimate scale from the material. Use metadata to estimate bytes, length distribution and effective sample count. Measure memory, throughput and failure rate on an approved small batch. A hundred thousand clips from a handful of calls still yield few independent conversations. Sampling more conversations can improve coverage. Sharding and streaming address resource pressure alone. Report measurements before changing the budget.

Check prerequisites even when the user specifies an algorithm. A user may ask to train on preference pairs while providing just one expert answer per input. Explain the gap, keep the request intact and let the user choose between collecting comparisons and learning from demonstrations. See [tasks and methods](../capabilities/README.md).

**Make constraints measurable.** Suppose the user requires CPU inference under 20 ms and a package under 50 MB. Agree on device, threads, preprocessing, latency percentile and whether the feature extractor counts. Train and replay on Infra. Use the target device for inference acceptance only. If a group reports more false stops, use only authorized, verified group data. Never infer identity from voice. Replay the previous version on matching windows and check other groups. Report insufficient evidence when grouping is unreliable.

<a id="roles"></a>
## Models training models

AI for AI means using AI to help a user improve another model. The design assigns data and permissions by role. The chat model helps the agent investigate, write and explain a proposal. A teacher model can generate demonstrations or rankings from authorized material. A student model updates its parameters remotely. Changing the model in one role leaves other roles and deployed versions unchanged.

Record the teacher version, input sources, generation conditions, human review and reasons for rejecting examples. Keep the synthetic origin even after human edits. Group derivatives with their source. Review a small batch before scaling up. A reward model may guide optimization. An independent scorer checks executable constraints. People or human-calibrated judges assess subjective criteria blind. A generator cannot certify its own results. Refer major disagreements to a human and report uncertainty when verification is unavailable.

<a id="integration"></a>
## Reusing DSH

[DSH](../../../docs/architecture.md) provides Sessions, tool execution and background jobs. The [plugin configuration](../../packages/infra/cordis.patch.yml) divides the work between two plugins. The [account plugin](../../packages/infra/src/index.ts) manages the site connection through `ctx.cliAccounts`. The [training plugin](../../packages/infra/src/train/index.ts) registers tools, a skill, project context and run tracking. The design extends these two plugins and leaves the DSH loop, Session format and default configuration intact.

The existing plugin uses `ctx.systemPrompt.context` to supply the latest brief and a summary of the last run. A design with several tasks must bind context to the current selection and name historical versions explicitly. After compaction or a break, the agent uses the references to check the task version and outstanding questions. Keep general guidance in the [training skill](../../packages/infra/skills/eidolon-training/SKILL.md) and retrieve methods and evidence as needed. Keep training logs out of routine model requests.

| Integration | Existing behavior and design constraints |
| --- | --- |
| New Session and Sidebar | The [client](../../packages/infra/src/client/index.ts) uses `ctx.effect` to register the Training tab and a `conversation.chat.turnTail` action. The design adds an entry in the [`conversation.hero.options` slot](../../../packages/client/ui-conversation/src/client/contract/slots.ts) when a Session is bound. Otherwise the page stays unchanged. Disabling the plugin releases registrations. |
| User input | The [feedback action](../../packages/infra/src/client/feedback.ts) rechecks the connection, Session, directory and selected records before appending suggestions and references through `conversation.input.requestDraftInitialization`. Reuse this action so users edit and send the draft themselves. Preserve existing input and the selected chat model. |
| Results and navigation | [Tool output](../../packages/infra/src/train/tools.ts) uses `render` for model-visible content. `presentationMeta` supplies project, version and run references in the `tool/result` event’s `meta` field. The [turn action](../../packages/infra/src/client/TrainingAction.tsx) matches successful results by call ID. Replay requires no parsing of assistant replies. References grant no read access. |
| Queries and access | The [read-only Remote](../../packages/infra/src/train/remote.ts) checks owner identity and Session access and resolves the local working directory from Session projections. The client supplies a selection and cannot specify a file path. Reads stop on a directory, run or permission mismatch. |
| Refresh and close | [Resource subscriptions](../../packages/infra/src/client/resource.ts) use `ctx.resources`. Jobs updates trigger a fresh read. The UI reads snapshots, drops late responses after reconnecting and releases subscriptions on close. Viewing the workspace neither starts nor resumes training. |

The [training tools](../../packages/infra/src/train/operations.ts) retain their registration through `defineTool` and `ctx.tools`. `train_inspect` minimizes disclosure during inspection, `train_brief` records the brief version and open questions and `train_baseline` records the comparison. `train_run`, `train_status` and `train_stop` manage execution. `train_errors` retrieves self-test evidence. Extend samples, splits and scoring for a new task. If only fitting changes and inputs, outputs and evaluation stay fixed, change the training code and dependencies alone. Reserve separate actions for trials and deployments with distinct permissions or effects. The [workspace design](../playground/README.md) describes how users view these results.

Existing [approval](../../packages/infra/src/train/approval.ts) uses `tools/pre-execute` and binds a card to one execution through `ToolExecution.token`. Before dispatch, the plugin rechecks the project, version, data and code. The design also checks the site, workspace, base model, data recipients, evaluation plan and resource limits. One approval covers the specified training and acceptance. A refusal or a change requires fresh confirmation. Chat messages, replayed results and site connectivity cannot authorize additional runs or deployments.

The Host calls the site client through [`ctx.eidolonInfra.python`](../../packages/infra/src/service.ts). The design retains this interface. If the site is unavailable, keep the plan and leave training pending without switching to local training. For multi-node execution, the site allocates resources, retries work and releases resources. The trainer partitions data, synchronizes parameters and saves checkpoints. DSH follows the approved run without creating a Session per machine.

<a id="evaluation"></a>
## Data and acceptance

The current [split logic](../../packages/infra/src/train/split.ts) checks the roles of overlapping rows within a project for the same file digest. Once the file changes, this check cannot guarantee the original split. The design tracks source and group across versions and keeps corrected self-test examples in the self-test. The [runner](../../packages/infra/train/job.py) writes acceptance inputs only after training. Training and prediction share a writable environment, so the sequence alone cannot establish an independent blind test.

The design treats data selection, disclosure to the chat model, generation by a teacher and training at the site as separate permissions. DSH logs must reconstruct every model request. Viewing the Sidebar does not add its contents to the prompt. Index self-test mistakes by run, evaluation version and data digest under access controls. Return only requested groups and excerpts. Current [pagination](../../packages/infra/src/train/view.ts) still rereads local files. The full [error summary](../../packages/infra/src/train/operations.ts) can include unrelated columns, making it unsuitable for sensitive tasks as it stands.

Use self-tests to choose methods and thresholds. Freeze the candidate model, preprocessing, inference program, dependencies, thresholds and scoring version. Reload them read-only in isolation. Prediction receives only acceptance inputs. An independent scorer holds the answers and returns aggregates. Label the evaluation internal if one party can still alter both sets of material. Tuning after seeing scores requires fresh independent acceptance data.

Confirm the site receipt, program exit status and expected artifacts before recording a successful run. A fresh environment tests reloadability. Report gains only for a baseline and a candidate with the same task, examples and scoring version. Meeting the criteria requires sufficient evidence and compliance with every hard limit. A live service additionally requires the approved deployment version and an actual invocation.

<a id="recovery"></a>
## Disconnection and cancellation

[`ctx.jobs`](../../../packages/jobs/jobs/README.md) associates background jobs with a Session. The [run tracker](../../packages/infra/src/train/runs.ts) can follow the original call again when an agent starts or checks an active run. The design separates disconnecting the UI, ending observation, cancelling compute and resuming training from a checkpoint. Reconnecting uses the remote call ID. Continuing training requires a verifiable checkpoint and execution authorization. The site confirms remote state. See [execution and delivery](../infra/README.md).

Static review identified the following risks for verification. Local [tracking tests](../../packages/infra/tests/train.spec.ts) use a simulated site and cannot establish that real resources were released.

- The [launcher](../../packages/infra/train/launch.py) saves the call ID after submitting work. A disconnect in between could lead to an incorrect report that the run never started. Drop the acknowledgment after submission. Verify that reconnection checks the original call first and that the site received the order once. If verification fails, keep the status pending and prohibit automatic resubmission.
- The Jobs cancellation callback and stop procedure may wait on each other. Test native cancellation, `train_stop`, Session archival, Host exit and an unreachable site separately. Verify remote termination and resource release for explicit stops. Show unknown status on lost contact. Exiting the Host alone ends observation.

-----

<a id="verification"></a>
## Acceptance and upstream sync

Choose evidence for the behavior being changed. Keep the existing [plugin tests](../../packages/infra/tests) and [dialogue evaluations](../../evals/dialogue/README.md) for their respective roles. Add the following coverage.

| Scope | Normal path | Required negative case |
| --- | --- | --- |
| Task and score units | Replay versioned classes, fields, rankings and events | Empty denominators, duplicates, future information and constraint violations cannot pass |
| Session snapshots and dialogue | Reconcile task selection, drafts, tool results and model inputs across a goal change | Data-only requests cannot start training. Sidebar text stays out of requests. Replay cannot trigger execution |
| Installed plugin and browser | Load through a DSH profile. Open historical results across sessions. Check narrow layout and focus | Reinstall without duplicate registrations. Stale results cannot populate a new identity, directory or task |
| Site end to end | Trace submission, execution, isolated reload, evaluation and release | Inject lost receipts, interrupted containers, incorrect weights and cancellation failure. Resolve ambiguous calls before resubmission |

When syncing upstream, check dependencies and compatible versions per the [Eidolon workspace guide](../../README.md). Reuse historical projects, sessions and site cases. If a slot is insufficient, document the missing generic capability and a minimal case before reviewing a separate upstream extension. Keep training, resource policy and vendor protocols in their respective plugins.
