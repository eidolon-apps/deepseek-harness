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
- [SQLite storage and version history](persistence/README.md)
- [Chat and the Playground side pane](#navigation)
- [Data and acceptance](#evaluation)
- [Disconnection and cancellation](#recovery)
- [Acceptance and upstream sync](#verification)

<a id="records"></a>
## Tasks and runs

**In a workspace.** Native Workspace groups sessions. Each Playground project owns tasks and results. Projects can share a directory and link to multiple sessions in either direction. Training tools and the side pane share a [SQLite domain](persistence/README.md#store). [Submission checks](../../packages/infra/src/train/runs.ts) track active training per project. Separate reports have their own runs. A volume and path locate each model on the site.

**Legacy directories.** Ungrouped sessions access `.eidolon/project.jsonl` through the [existing record API](../../packages/infra/src/train/record.ts). Workspace projects have independent identities. [Explicit import](persistence/README.md#legacy) checks the source before publication and preserves the source file and ownership of the original orders.

The design separates a decision from the executions that supply its evidence. Consider a detector that decides when to stop playback. Changing the chat model leaves the detector under evaluation at the same version.

| Object | Ownership and purpose |
| --- | --- |
| Project | Each has a stable project ID, workspace ID, revision and linked sessions. Bind one project before editing briefs, saving baselines or submitting runs. Pin versions of assets from other projects. |
| Session | DSH stores messages, calls and results. Links allow navigation in both directions. A conversation can reference several projects. Forks inherit no links, compute or pending grants. |
| Task | A project can contain several tasks. A brief fixes the goal, available inputs, current approach, data uses, criteria and delivery constraints. Changing the allowed miss rate creates a version. Transcribing the recording calls for a separate task. |
| Experiment | Test one hypothesis against a task version, such as “Changing the threshold reduces false stops without increasing missed interruptions.” Record the baseline, factors allowed to vary, budget and stopping conditions. |
| Run | Pin the target task, applicable experiment revision, input and code digests, approved scope and remote call. Standalone reports can refer directly to tasks. Keep site attempts and resume tracking under the original run. |
| Artifact | A run can produce datasets, evaluations, models or inference settings. A content digest verifies the version. Record its source and loading requirements. Other experiments may reuse the artifact with authorization. |

**Trace a decision back to its inputs.** For a Service quality evaluation, follow the run ID to the experiment revision, task criteria, dataset version, model digest and report. A later edit from another session preserves the criteria behind that result. A rerun gets a new ID. Sessions retain approvals and model-visible evidence. Site receipts determine execution state.

**Write rules.** Append [business versions](persistence/README.md#versions). Link edits update just the project row. A decision that spans versions takes effect through [one publication step](persistence/README.md#publish). DSH owns physical SQLite storage. Eidolon owns record compatibility and C1 import. Keep no separate project files or version directories.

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

**C2 evaluation order.** Fix the fields, baseline, held-out material and critical errors before asking the teacher for proposals on approved inputs. Work can stop after reviewing examples. A review covers only the specified data and purpose. Training requires separate confirmation of the brief, recipient, code version and compute. Review new data again.

**Disagreement review.** Track the input source separately from the teacher that proposed its label. Compare training rows with an available reference and count missing references separately. Prioritize disagreements when selecting excerpts. A targeted sample can expose a systematic error, but its frequency in the sample cannot estimate the batch error rate. A reference can itself be wrong. Correct the source and publish a new version if the reviewer rejects the batch. Keep the prior decision.

**Comparing methods.** Keep the same project, source file, input columns and split settings. Record a separate brief version, usage decision, training authorization and run for each method. Pin the pretrained model revision, label vocabulary and independent scoring policy. Compare only runs with matching evaluation inputs and criteria. Report internal agreement and held-out performance separately. An evaluation used to choose a method needs a fresh holdout before release.

| Question | Minimum evidence | Decision |
| --- | --- | --- |
| Are labels usable? | Generation method, input scope, example source, teacher version, sample and review outcome | A reviewer can reject the batch. Identify automated checks as such and retain the label source. |
| Did the student train? | Site run, device, optimizer steps, updated parameters and artifacts | For low-rank adaptation verify the frozen base and retain evidence before and after training. |
| Is the candidate reusable? | Reload read-only in a separate process and verify versions and predictions | Preserve the run on failure and withhold recommendations. |
| Should it replace the baseline? | Compare fields on the same independent inputs and count critical errors with their denominators | Keep the baseline when a critical limit is exceeded. Empty groups, uncertain independence and absent comparisons leave the decision open. |

<a id="integration"></a>
## Reusing DSH

[DSH](../../../docs/architecture.md) provides sessions, tool execution and background jobs. The [plugin configuration](../../packages/infra/cordis.patch.yml) assigns the site connection to the [account plugin](../../packages/infra/src/index.ts) through `ctx.cliAccounts`. The [training plugin](../../packages/infra/src/train/index.ts) registers tools, skills, context and run tracking. The [project service](../../packages/infra/src/train/projects/index.ts) manages versions and links in an isolated storage group. The DSH loop, session format and default configuration stay intact.

Ungrouped sessions retain C1 directory summaries and recovery. Workspace sessions skip both. [Target checks](../../packages/infra/src/train/project-target.ts) match the reference in the user message, tool arguments, workspace, initiating session, current link and project revision. Viewing the pane adds no model context. [Plan and report tools](../../packages/infra/src/train/work-tools.ts) reuse native recording and approval for the selected project and task version. Recovery checks the initiator and original order.

| Integration | Existing behavior and design constraints |
| --- | --- |
| New session and sidebar | The [client](../../packages/infra/src/client/index.ts) uses `ctx.effect` to register the Training tab, `conversation.chat.turnTail` results and the [`conversation.hero.options` slot](../../../packages/client/ui-conversation/src/client/contract/slots.ts) for bound sessions. Keep the unbound page unchanged and release registrations when disabling the plugin |
| User input | The [feedback action](../../packages/infra/src/client/feedback.ts) rechecks the connection, Session, directory and selected records before appending suggestions and references through `conversation.input.requestDraftInitialization`. Reuse this action so users edit and send the draft themselves. Preserve existing input and the selected chat model. |
| Results and navigation | [Tool output](../../packages/infra/src/train/output.ts) uses `render` for model-visible content. `presentationMeta` stores project, plan, item revision or run references in the `tool/result` event’s `meta`. The [turn action](../../packages/infra/src/client/TrainingAction.tsx) matches successful results by call ID. Replay requires no parsing of replies. References grant no read access |
| Queries and access | The [read-only Remote](../../packages/infra/src/train/remote.ts) checks owner identity and Session access and resolves the local working directory from Session projections. The client supplies a selection and cannot specify a file path. Reads stop on a directory, run or permission mismatch. |
| Refresh and close | [Resource subscriptions](../../packages/infra/src/client/resource.ts) use `ctx.resources`. Jobs updates trigger a fresh read. The UI reads snapshots, drops late responses after reconnecting and releases subscriptions on close. Viewing Playground neither starts nor resumes training. |

The [training tools](../../packages/infra/src/train/operations.ts) retain their registration through `defineTool` and `ctx.tools`. `train_inspect` minimizes disclosure during inspection, `train_brief` records the brief version and open questions and `train_baseline` records the comparison. `train_run`, `train_status` and `train_stop` manage execution. `train_errors` retrieves self-test evidence. Extend samples, splits and scoring for a new task. If only fitting changes and inputs, outputs and evaluation stay fixed, change the training code and dependencies alone. Reserve separate actions for trials and deployments with distinct permissions or effects. The [Playground design](../playground/README.md) describes how users view these results.

Existing [approval](../../packages/infra/src/train/approval.ts) uses `tools/pre-execute` and `ToolExecution.token` to bind a card to one execution. Training and report submissions recheck their [recipient](../../packages/infra/src/train/identity.ts) and inputs. For teacher, student and evaluation workflows also check base models, data uses, evaluation design and resource limits separately. One approval covers the listed operations. A refusal or a change requires fresh confirmation. Chat messages, replayed results and site connectivity cannot authorize additional runs or deployments.

The Host calls the site client through [`ctx.eidolonInfra.python`](../../packages/infra/src/service.ts). The design retains this interface. If the site is unavailable, keep the plan and leave training pending without switching to local training. For multi-node execution, the site allocates resources, retries work and releases resources. The trainer partitions data, synchronizes parameters and saves checkpoints. DSH follows the approved run without creating a Session per machine.

<a id="navigation"></a>
## Chat and the Playground side pane

In the [side pane mockup](../playground/README.md#views), S2 can preview B while the draft still targets A. DSH retains a single message list, composer, questions and approvals in the main conversation. Playground uses the existing side tab and native expansion.

| State | Authority and lifetime | What changes it |
| --- | --- | --- |
| Workspace and session | DSH [workspace navigation](../../../packages/client/ui-workspace/src/client/navigation.ts) and native session binding | Open, switch or start a session. Previews preserve the binding |
| Links | Durable Host project row | Explicit management under [workspace and access checks](persistence/README.md#access). Both directions query the same data |
| View | Window, connection generation, session, project, revision and object. Filters and focus are disposable | Select a project, follow history or go back. Reuse [result references](../../packages/infra/src/client/target.ts). Report lost access or mismatched versions without matching by name |
| Edit target | Temporary composer choice until sent. Bind project ID, expected revision, source references and initiating session to the operation | Explicit selection. Reconfirm after switching sessions, unlinking, revocation, reload or expiry. Existing runs retain ownership |

### From view to tool

1. **Select.** Limit management to the owner initially. Use [`uiWorkspace`](../../../packages/client/ui-workspace/src/client/navigation.ts) and [`uiSession`](../../../packages/client/ui-session/src/client/index.ts) access state for display. Recheck on the Host. Use native selection without a session binding. Keep ordinary chat available when workspace membership is unresolved.
2. **Send.** Show selection in [`conversation.input.dock`](../../../packages/client/ui-conversation/src/client/contract/slots.ts). Append a visible, editable project and revision reference via the native draft mechanism. Recheck edits, removed references or conflicting targets. Ordinary questions without a target leave projects unchanged. Private client state grants no access.
3. **Execute.** Share Host resolution across existing tools. Match the session, project ID and revision to a sent or explicitly confirmed scope. Check links, directories, assets and permissions. Model arguments express a request only. Clarify ambiguous names, multiple targets and stale versions. Remote effects require existing approval checks. Apply the same checks outside the UI.
4. **Return.** Record the result against the original project and revision. Notify other authorized views without replacing selected historical results. See [concurrency and interruption](persistence/README.md#concurrency) for disconnects and conflicts.

### Distinct results for the same run

The [collaboration design](../playground/README.md#collaboration) links each message to the evidence it explains. The [chat action](../../packages/infra/src/client/TrainingAction.tsx) matches calls to successful results by call ID. [Result references](../../packages/infra/src/client/target.ts) distinguish briefs, plans, work items and runs. A run ID and version alone cannot distinguish training status from an independent assessment. The proposed extension works as follows.

1. **Build actions.** In the existing `conversation.chat.turnTail`, use the recorded tool call, result kind and validated reference. Training status leads to Experiments and a verified evaluation report leads to Evaluation. Record checking a supplied report separately from starting remote inference. Display text and model-generated links cannot determine the access target.
2. **Locate evidence.** Distinguish result kinds within existing project and business version references. Include the run, group or sample when relevant. Deduplicate by complete destination within a turn. Offer only run navigation for legacy messages with just a run reference. Recheck session, access, version and result kind on read. Explain missing destinations and retain the message and draft.
3. **Return to chat.** Keep selection and highlighting local. Preview references through [native DSH extension points](../../packages/infra/src/client/index.ts) and append to the original draft as described below. Log model-visible references with the sent content so replay is independent of the current sidebar. Keep project records in the SQLite storage domain.

### Side pane integration and checks

- **Navigation.** Keep `sidebar.right.pane.tab`. For messages, check [`sidebarRight.mounted`](../../../packages/client/ui-sidebar-right/src/client/service.ts) and pass verified references through public `openTab`. Previewing S1 keeps S2. Use [native navigation](../../../packages/client/ui-workspace/src/client/navigation.ts) on an explicit session switch. [Tab restoration](../../../packages/client/ui-sidebar-right/src/client/tab-domain.ts) omits navigation arguments. Revalidate targets when reopening.
- **Refresh.** Reuse [`ctx.resources`](../../packages/infra/src/client/resource.ts). The Host invalidates authorized snapshots after project row commits. Jobs signal activity. Release subscriptions and restricted previews on session change, pane close, lost permission or disposal. Discard late responses.
- **Draft.** Keep [existing checks](../../packages/infra/src/client/feedback.ts) and [draft insertion](../../packages/infra/src/client/draft.ts) bound to the pane and main session. Check connection generation, session, project, revision, sample access and editor state on preview and confirmation. Retain unsent text on mismatch. Browsing leaves selections out of prompts.
- **Integration checks.** Verify attachments, pending approvals, narrow widths, native expansion, cross-session updates, reconnects and plugin reloads on Web and Desktop. Viewing projects, previewing sessions and reopening the pane add no messages, sessions, approvals or site calls.

<a id="evaluation"></a>
## Data and acceptance

The current [split logic](../../packages/infra/src/train/split.ts) checks the roles of overlapping rows within a project for the same file digest. Once the file changes, this check cannot guarantee the original split. The design tracks source and group across projects and versions and keeps corrected self-test examples in the self-test. The [runner](../../packages/infra/train/job.py) writes acceptance inputs only after training. Training and prediction share a writable environment, so the sequence alone cannot establish an independent blind test.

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
