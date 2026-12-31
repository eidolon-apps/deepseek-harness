# Eidolon training architecture in DSH

English | [中文](README.zh.md)

[Back to the design overview](../README.md)

## Summary

Eidolon extends DSH through Cordis plugins. Keep the original conversation, coding tools, session history, permissions and Jobs. Support work from a proposal through independent evaluations and custom experiments. The [roadmap](../roadmap/README.md#stages) separates target behavior from verified paths.

## Table of contents

- [Tasks and runs](#records)
- [Explore by scenario or training method](#exploration)
- [Choosing the next step](#decisions)
- [Models training models](#roles)
- [Reusing DSH](#integration)
- [SQLite storage and version history](persistence/README.md)
- [Chat and the Playground side pane](#navigation)
- [Artifact navigation and session recovery](artifacts/README.md)
- [Data and acceptance](#evaluation)
- [Disconnection and cancellation](#recovery)
- [Acceptance and upstream sync](#verification)

<a id="records"></a>
## Tasks and runs

Each main DSH Session owns one Playground. Two Sessions in the same directory keep independent histories. The workspace determines which [read-only references](../assets/README.md) are available.

[Training capabilities](../../packages/infra/src/train/capabilities.ts) follow the main Agent’s effective DSH tools and Playground storage availability. The plugin registers the skill and instructions per eligible Agent and checks access again on execution. Chat, side sessions and subagents receive no training skill. DSH locks the recorded preset when the first turn starts. Goal and Plan retain their DSH behavior. Training requires separate approval for each run.

The design separates decisions from executions. A plan can contain a single unresolved question. Each input has an explicit role and exact version. A method can reuse an earlier model while changing only the evaluation set. A dataset, answer column, supervised split or model delivery is optional unless the selected method requires it.

| Object | Ownership and purpose |
| --- | --- |
| Session | DSH stores messages, calls and results. The Session ID identifies the training history |
| Playground | Each Session presents a growing set of decisions and results. Explicit sources connect them. The view ignores old positions, publication order and shared version numbers when determining relationships. |
| Research proposal | [Plan items](../../packages/infra/src/train/plan.ts) record a question, proposed method, gaps and explicit version references. They cannot enter the approval or dispatch queue. |
| Artifact | A distinct result created, quoted or manually saved in a session has a stable ID, exact version and origin. It can show a data preview, plan, run progress or comparison. Several messages may point to the same version. |
| Task | A session can contain several tasks. A brief fixes the goal, available inputs, current approach, data uses, criteria and delivery constraints. Changing the allowed miss rate creates a version. Transcribing the recording calls for a separate task. |
| Experiment | Test one hypothesis against the referenced version of the brief and its evaluation criteria, such as “Changing the threshold reduces false stops without increasing missed interruptions.” Record the baseline, factors allowed to vary, budget and stopping conditions. |
| Run | Pin the target task, applicable experiment revision, input and code digests, approved scope and remote call. Standalone reports can refer directly to tasks. Keep site attempts and resume tracking under the original run. |
| Site asset | A run can produce datasets, evaluations, models or inference settings. A content digest verifies the version. Record its source and loading requirements. Other experiments may reuse the asset with authorization. |

**Trace a decision back to its inputs.** For a Service quality evaluation, follow the run ID to the experiment revision, task criteria, dataset version, model digest and report. A later edit from another session preserves the criteria behind that result. A rerun gets a new ID. Sessions retain approvals and model-visible evidence. Site receipts determine execution state.

**Writes.** The Host checks the current Session and revision before publishing [one decision](persistence/README.md#publish).

### Multiple tasks from one request

The [scope design](../playground/README.md#scope) reuses tickets across four checks. Extend the proposed brief with selection, questions, evidence dependencies and expected outputs. Policy and escalation checks can finish independently. Eligibility depends on a checked policy revision. Reply checks use policy and eligibility. Create distinct tasks only when units, scoring or delivery differ. Keep ordinary processing steps as progress within a run.

- **Authorization stays scoped.** Track selected work through DSH Jobs and execute approved parallel work on Infra. Keep current session-level training exclusion. Parallel checks do not justify weakening that lock or launching an agent loop per step.
- **Contain failures to dependents.** Locate artifacts by task, version and run. Keep successful results readable and name missing inputs for blocked work. On policy revision, flag only results that depend on it. Retain original inputs and conclusions without treating old reports as fresh acceptance.
- **Assign one owner per fact.** The brief stores selections and references. Jobs tracks activity. The site confirms calls and resources. The client reads summaries through existing subscriptions. Derive views from these records and avoid a second workflow engine or duplicated logs in sessions.

<a id="exploration"></a>
## Explore by scenario or training method

Starting from refund promise extraction or direct preference optimization (DPO) leads to the same exploration proposal. Users may leave [scenario and method](../capabilities/README.md#discovery) open, combine them, lock them independently or describe custom choices. Parameter updates such as LoRA remain separate. Users describe their deliverable in chat.

[Exploration actions](../../packages/infra/src/client/Playground.tsx) share a catalog of scenarios, methods and parameter updates. They produce an editable chat draft. The [Host preview](exploration/README.md#proposal) checks selections and lists outstanding requirements. User materials determine what can be tested. Site evidence determines which combinations can run. UI suggestions are not yet bound to site evidence. Even with Infra connected, missing pairs block DPO.

**[Session G guidance](../roadmap/session-g/README.md).** Public examples belong to the Eidolon client. Browsing sends no examples to the model or Host. Explicit additions and references use the main composer. Each reference provider checks read access on submission. B verifies autonomous clarification and recovery after compaction.

Saving a proposal creates a [local version](persistence/README.md#proposals). Sending a draft shares the selected material with the model. Execution requires separate approval.

<a id="decisions"></a>
## Choosing the next step

**Decide from evidence.** Identify the requested deliverable, fixed constraints and authorized actions in chat. Existing information may settle the question. When verification matters, propose plausible explanations, a baseline, the smallest comparison that distinguishes them and a stopping rule. Steps can repeat, branch or be omitted.

**Separate observations from judgments.** The plugin extracts verifiable summaries, scope and versions from authorized tool results. The agent explains what the evidence supports, what remains uncertain and why to continue, change course, wait or stop. Decisions can cite several earlier versions. A failed attempt, incomparable results or a target already met can end a line of work. Execution claims require receipts. Ordinary discussion and file browsing do not publish artifacts automatically.

**Current implementation.** [Observations](../../packages/infra/src/train/observation.ts) exist independently of a plan. Local checks publish summaries. Remote attempts retain their own receipts. User-supplied measurements stay in the original message. Judgments state their source and limitations and can cite only prior evidence. The side panel follows exact versions in both directions without executing anything. Assess what the evidence supports separately from the value of further study.

**Feedback on ordinary reads and writes.** The [plan tool](../../packages/infra/src/train/work-tools.ts) returns a [review](../../packages/infra/src/train/advice.ts) of the affected decisions, cited designs, observations and attempts. It needs no extra model call. The optional advice operation remains read-only. Verdict, recommendation and justification are separate. A recommendation grants no execution rights. The client matches authorized Session occurrences by revision and commit. A marked edit identifies a save result and the preceding user message. A read, check or receipt for the same commit offers a related message link only. User statements cited for individual fields are verified separately.

**Let results change the next move.** If an advantage holds in one condition, state its limits and propose a check that could overturn the explanation. Preserve the baseline if a hard constraint fails. Reconcile an unknown attempt first. A new decision neither starts computation nor inherits approval. DSH owns chat, tool dispatch, approval, logs and compaction. The plugin retrieves exact versions and the interface follows those links read-only.

Estimate scale from the material. Use metadata to estimate bytes, length distribution and effective sample count. Measure memory, throughput and failure rate on an approved small batch. A hundred thousand clips from a handful of calls still yield few independent conversations. Sampling more conversations can improve coverage. Sharding and streaming address resource pressure alone. Report measurements before changing the budget.

Check prerequisites even when the user specifies an algorithm. A user may ask to train on preference pairs while providing just one expert answer per input. Explain the gap, keep the request intact and let the user choose between collecting comparisons and learning from demonstrations. See [tasks and methods](../capabilities/README.md).

**Make constraints measurable.** Suppose the user requires CPU inference under 20 ms and a package under 50 MB. Agree on device, threads, preprocessing, latency percentile and whether the feature extractor counts. Train and replay on Infra. Use the target device for inference acceptance only. If a group reports more false stops, use only authorized, verified group data. Never infer identity from voice. Replay the previous version on matching windows and check other groups. Report insufficient evidence when grouping is unreliable.

<a id="roles"></a>
## Models training models

AI for AI means using AI to help a user improve another model. The design assigns data and permissions by role. The chat model helps the agent investigate, write and explain a proposal. A teacher model can generate demonstrations or rankings from authorized material. A student model updates its parameters remotely. Changing the model in one role leaves other roles and deployed versions unchanged.

Record the teacher version, input sources, generation conditions, human review and reasons for rejecting examples. Keep the synthetic origin even after human edits. Group derivatives with their source. Review a small batch before scaling up. A reward model may guide optimization. An independent scorer checks executable constraints. People or human-calibrated judges assess subjective criteria blind. A generator cannot certify its own results. Refer major disagreements to a human and report uncertainty when verification is unavailable.

**C2 evaluation order.** Fix the fields, baseline, held-out material and critical errors before asking the teacher for proposals on approved inputs. Work can stop after reviewing examples. A review covers only the specified data and purpose. Training requires separate confirmation of the brief, recipient, code version and compute. Review new data again.

**Disagreement review.** Track the input source separately from the teacher that proposed its label. Compare training rows with an available reference and count missing references separately. Prioritize disagreements when selecting excerpts. A targeted sample can expose a systematic error, but its frequency in the sample cannot estimate the batch error rate. A reference can itself be wrong. Correct the source and publish a new version if the reviewer rejects the batch. Keep the prior decision.

**Comparing methods.** Keep the same session, source file, input columns and split settings. Record a separate brief version, usage decision, training authorization and run for each method. Pin the pretrained model revision, label vocabulary and independent scoring policy. Compare only runs with matching evaluation inputs and criteria. Report internal agreement and held-out performance separately. An evaluation used to choose a method needs a fresh holdout before release.

| Question | Minimum evidence | Decision |
| --- | --- | --- |
| Are labels usable? | Generation method, input scope, example source, teacher version, sample and review outcome | A reviewer can reject the batch. Identify automated checks as such and retain the label source. |
| Did the student train? | Site run, device, optimizer steps, updated parameters and artifacts | For low-rank adaptation verify the frozen base and retain evidence before and after training. |
| Is the candidate reusable? | Reload read-only in a separate process and verify versions and predictions | Preserve the run on failure and withhold recommendations. |
| Should it replace the baseline? | Compare fields on the same independent inputs and count critical errors with their denominators | Keep the baseline when a critical limit is exceeded. Empty groups, uncertain independence and absent comparisons leave the decision open. |

<a id="integration"></a>
## Reusing DSH

[DSH](../../../docs/architecture.md) provides sessions, tools and Jobs. The [Playground service](../../packages/infra/src/train/playgrounds/index.ts) stores records in a separate SQLite domain.

[Tool access](../../packages/infra/src/train/tool-record.ts) binds the invoking main Session, workspace, turn and directory. [Client reads](../../packages/infra/src/train/access.ts) check identity and access on the Host.

| Integration | Existing behavior and design constraints |
| --- | --- |
| New session and sidebar | The [client](../../packages/infra/src/client/index.ts) uses `ctx.effect` to register the Training tab, `conversation.chat.turnTail` results and the [`conversation.hero.options` slot](../../../packages/client/ui-conversation/src/client/contract/slots.ts) for bound sessions. Keep the unbound page unchanged and release registrations when disabling the plugin |
| User input | The [feedback action](../../packages/infra/src/client/feedback.ts) rechecks the connection, Session, directory and selected records before appending suggestions and references through `conversation.input.requestDraftInitialization`. Reuse this action so users edit and send the draft themselves. Preserve existing input and the selected chat model. |
| Results and navigation | [Tool output](../../packages/infra/src/train/output.ts) uses `render` for model-visible content. `presentationMeta` stores session, plan, item revision or run references in the `tool/result` event’s `meta`. The [turn action](../../packages/infra/src/client/training-turn.ts) matches successful results by call ID. Replay requires no parsing of replies. References grant no read access |
| Queries and access | The [read-only Remote](../../packages/infra/src/train/remote.ts) checks owner identity and Session access and resolves the local working directory from Session projections. The client supplies a selection and cannot specify a file path. Reads stop on a directory, run or permission mismatch. |
| Refresh and close | [Resource subscriptions](../../packages/infra/src/client/resource.ts) use `ctx.resources`. Jobs updates trigger a fresh read. The UI reads snapshots, drops late responses after reconnecting and releases subscriptions on close. Viewing Playground neither starts nor resumes training. |

**Managed execution.** [Work tools](../../packages/infra/src/train/work-tools.ts) save a proposal without a site. Use a selected experiment item for custom Python and [specialist tools](../../packages/infra/src/train/operations.ts) for supported methods. [Shared execution](../../packages/infra/src/train/execution.ts) binds one approval to the calling Session and exact order, tracks a single DSH job per attempt and distinguishes stopping compute from detaching a reader. The plugin commits the authorized request before dispatch. Standalone CLI operations remain independent. Terminal text cannot establish a run or its results.

**Execution and recovery.** [Reports](../../packages/infra/src/train/reports.ts) recheck the revision, file bytes, destination and limits after approval. The [launcher](../../packages/infra/train/launch.py) writes a marker before deployment. Follow uses the original call or a matching receipt. [Release checks](../../packages/infra/src/train/release.ts) validate stopped state, zero tasks and matching identifiers. The [controller](../../packages/infra/train/experiment.py) writes only declared files to the run directory. The launcher reads them back and checks sizes, digests and metrics. Missing outputs leave a failed attempt with partial evidence. Verify these behaviors with synthetic orders before site qualification.

**Context.** Keep method-specific instructions in the owning skill and tool description. Use explicit citations and small, logged tool responses to identify current work. Reading Playground or saving positions never supplies model input. Recheck authoritative records after compaction. Any change to DSH context handling requires separate review and a separate commit. Preserve [request assembly](../../../docs/architecture.md#turn-flow) and the [Session log](../../../docs/architecture.md#session-log).

**What reaches the model.** The [Eidolon plugin](../../packages/infra/src/train/capabilities.ts) registers a conditional system prompt section through Cordis. The [skill](../../packages/infra/skills/eidolon-training/SKILL.md), tool definitions and logged results also affect model input. The client's [message context registry](../../../packages/client/ui-conversation/src/client/conversation/message-context.ts) can append visible text at submission. It leaves the draft alone when no provider contributes. Eidolon uses explicit references and draft previews. [Chat navigation](../../../packages/client/ui-chat/src/client/contract/navigation.ts) and the [workspace indicator](../../../packages/client/ui-conversation/src/client/skeleton/EmptyHero.tsx) only affect the interface. The DSH request builder, agent loop, compaction and Session format remain unchanged.

**Next decision.** The agent infers intent and available inputs from the conversation. The plugin’s [read-only `train_plan` advice](../../packages/infra/src/train/advice.ts) checks those observations against the current Session’s visible plan, selections, open attempts and specialist record. Supply `advise` alone. The tool result logs the versions and recommendation. Ordinary coding needs no such call. Queries, browsing and draft changes create no entries. Saved decisions and received results update their own records. Any deliverable may cite earlier decisions. Dependencies, files and approval are checked separately.

**Decisions and execution inputs.** A proposal may record relative filenames. Its version identifies the choice while the contents remain unverified. Proposals cannot run or pass files to later items. Execution verifies its own manifest. A change to a proposal’s method, model or files requires a `revise` source pinned to the current version. Independent choices get separate ids. See the [upgrade guide](../../../docs/upgrade-guide/v0.4.0-alpha.1/eidolon-playground/guide.md).

Existing [approval](../../packages/infra/src/train/approval.ts) uses `tools/pre-execute` and `ToolExecution.token` to bind a card to one execution. Training and report submissions recheck their [recipient](../../packages/infra/src/train/identity.ts) and inputs. For teacher, student and evaluation workflows also check base models, data uses, evaluation design and resource limits separately. One approval covers the listed operations. A refusal or a change requires fresh confirmation. Chat messages, replayed results and site connectivity cannot authorize additional runs or deployments.

The Host calls the site client through [`ctx.eidolonInfra.python`](../../packages/infra/src/service.ts). The design retains this interface. If the site is unavailable, keep the plan and leave training pending without switching to local training. For multi-node execution, the site allocates resources, retries work and releases resources. The trainer partitions data, synchronizes parameters and saves checkpoints. DSH follows the approved run without creating a Session per machine.

<a id="navigation"></a>
## Chat and the Playground side pane

**A8 and A9 responsibilities.** Eidolon validates deliverables, sources, attempts and access. Edits check the plan revision. References pin an item version and, for results, a terminal attempt. Two attempts can be compared independently. A shared graph edge must retain both receipts. Trace user statements to the original message separately from tool measurements. Mark unavailable evidence and never substitute the latest record. Native questions resolve ambiguity. Execution approval binds the destination, inputs and resources. Session B evaluates general planning and compaction.

**Read model.** Build nodes from authorized decisions, observations and published results. Key each by owner, immutable record and, when specified, attempt. Reuse one source across consumers. A revision directly follows its source. For replacement, show the retained parents explicitly cited by the new input and keep the displaced reference for explanation only. Never infer links from chronology, execution order or layout. Comparisons cite each input separately. Collapse retries under the same decision and retain access to the cited attempt. Unknown history stands alone.

**Branch and dependency design.** An alternative and a follow-up step can both cite the original proposal and the same code. At publication, distinguish the chosen starting point, the intent to try an alternative or continue, and the inputs required for execution. When the references alone leave the intent unclear, show only known sources.

**Chat owns changes.** Resolve named sources against visible history. When ambiguous use [ask_user_question](../../../packages/interaction/tool-ask-user/README.md) with alternatives and consequences. An unanswered question blocks the dependent choice. A selection binds a reference, never an execution grant. Validate the snapshot and authority again on publication and dispatch. Keep DSH context assembly, compression, Session events and the agent loop unchanged. P3 belongs to Session B.

**Playground and messages.** [Playground](artifacts/README.md) uses the DSH side pane. The plugin places published results at the matching tools, builds the Playground overview for this Session and checks access. The generic [Chat navigation service](../../../packages/client/ui-chat/src/client/contract/navigation.ts) checks the event and focus in the current Session without reading training records. Missing targets keep the reader in place.

| State | Authority and lifetime | What changes it |
| --- | --- | --- |
| Active Session | DSH navigation | Open or create a conversation |
| Overview | Authorized research nodes and results | A persisted publication or receipt |
| View | Local to the window | Zoom, inspect, select or return to a message |
| Reference | Native draft | Explicitly add a pinned source |

### From view to tool

1. Open the Session and inspect its published history.
2. Preview any references and send the draft. The client rechecks access.
3. Resolve the invoking Session on the Host. Recheck inputs and approval before execution.
4. Publish the result to the initiating Session and refresh its authorized views.

### Existing result links and references

[Chat actions](../../packages/infra/src/client/ArtifactAction.tsx) locate the matching version and run in the same Session. [Navigation](artifacts/README.md#navigation) returns to the source message. Adding an item to chat preserves the selected version. You can remove it before sending.

### Side pane integration and checks

- **Navigation.** Keep `sidebar.right.pane.tab`. For messages, check [`sidebarRight.mounted`](../../../packages/client/ui-sidebar-right/src/client/service.ts) and pass verified references through public `openTab`. Previewing S1 keeps S2. Use [native navigation](../../../packages/client/ui-workspace/src/client/navigation.ts) on an explicit session switch. [Tab restoration](../../../packages/client/ui-sidebar-right/src/client/tab-domain.ts) omits navigation arguments. Revalidate targets when reopening.
- **Refresh.** A change notification identifies the Session to reread.
- **Draft.** Verify the connection, receiving Session and source version before sending.
- **Checks.** Switch Sessions with pending input and confirm the original draft and selection survive.

<a id="evaluation"></a>
## Data and acceptance

[Data splitting](../../packages/infra/src/train/split.ts) uses stable input values for hash partitions and supports chronological splits. Reusing the same inputs and settings across Sessions preserves assignment. Check changed files separately. Training and prediction share a writable environment, so internal acceptance alone cannot establish an independent blind test.

**Data use and approval.** [Splitting](../playground/README.md#collaboration) requires an explicit decision on data use. Cross-session references retain verifiable restrictions. If verification fails, keep the request blocked. On reopen, show the affected input and the reason from the saved check. Only the native pending interaction indicates a live approval.

The plugin pairs the original tool call, approval and error result. It shares the Host's `HarnessError` through the LLM peer so that installed tools retain structured failures. Storage preserves a rejected reference as a validation failure. Chat reports no submission only with evidence of refusal or a failure before dispatch. An ambiguous failure after approval requires checking the original request.

The design treats data selection, disclosure to the chat model, generation by a teacher and training at the site as separate permissions. DSH logs must reconstruct every model request. Viewing the Sidebar does not add its contents to the prompt. Index self-test mistakes by run, evaluation version and data digest under access controls. Return only requested groups and excerpts. Current [pagination](../../packages/infra/src/train/view.ts) still rereads local files. The full [error summary](../../packages/infra/src/train/operations.ts) can include unrelated columns, making it unsuitable for sensitive tasks as it stands.

Use self-tests to choose methods and thresholds. Freeze the candidate model, preprocessing, inference program, dependencies, thresholds and scoring version. Reload them read-only in isolation. Prediction receives only acceptance inputs. An independent scorer holds the answers and returns aggregates. Label the evaluation internal if one party can still alter both sets of material. Tuning after seeing scores requires fresh independent acceptance data.

Confirm the site receipt, program exit status and expected artifacts before recording a successful run. A fresh environment tests reloadability. Report gains only for a baseline and a candidate with the same task, examples and scoring version. Meeting the criteria requires sufficient evidence and compliance with every hard limit. A live service additionally requires the approved deployment version and an actual invocation.

### Execution and delivery for labeled text

`train_brief` resolves `text-route` from the installed plugin. The workspace supplies only the table. The original Session pins code, partitions, class meanings and criteria. `train_run` uses the existing orders, approvals, recovery and stop handling. The host checks predictions against partitions and distinguishes internal acceptance from independent evaluation of single-GPU students. The two paths share delivery operations and have separate eligibility checks.

A new chat references a specific version in a published record. A one-off trial rechecks source, site, access and weights and keeps the receipt in the receiving chat. Deployment starts in the source chat. Check model files and reproduced predictions, then verify the private function version and first call. An uncertain outcome blocks redeployment. Chat and the picker build links from records only when the latest receipt confirms availability.

The DSH Web owner page identifies the approved function by Session, run and service name. Check origin, length and access on submission. Allow one concurrent page call per service. Recheck service identity before returning. An optional in-memory invitation grants limited text submissions to one service without workspace access. Possession of a link does not establish organizational identity. Managed endpoints, member grants and traffic switching require separate site support.

<a id="recovery"></a>
## Disconnection and cancellation

[Jobs](../../../packages/jobs/jobs/README.md) tracks background work. A status request can [resume tracking](../../packages/infra/src/train/operations.ts#L258) for the originating session. Viewing history cannot launch a run. Disconnecting, ending tracking, cancelling and resuming from a verified checkpoint have separate effects. Only the site can confirm execution and release. See [execution and delivery](../infra/README.md).

Static review identified the following risks for verification. Local [tracking tests](../../packages/infra/tests/train.spec.ts) use a simulated site and cannot establish that real resources were released.

- [The launcher](../../packages/infra/train/launch.py) persists a nonce before submission. It can recover a lost call ID from a matching receipt once the worker writes it. Until then treat submission as unknown, check the same dispatch and never automatically resubmit.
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

Follow the [workspace instructions](../../README.md) when merging upstream changes. Check isolation, navigation and receipt recovery.
