# Resolving, saving and running exploration proposals

English | [中文](README.zh.md)

[Training architecture](../README.md#exploration) · [Scenarios and methods](../../capabilities/README.md#discovery) · [Artifact addresses](../artifacts/README.md#identity) · [Entry points](../../playground/README.md#entry) · [Proposal lifecycle](../../project/README.md#proposal)

## Summary

In S2, a user can say “Find the sentences where support promises a refund date” or start with direct preference optimization (DPO). Both paths can yield the same exploration proposal. Switching entry points preserves the selections. Changes to evidence, site conditions, goals or constraints can affect the decision. The system distinguishes what is possible in principle, what the available evidence supports and whether this specific operation can run.

**Implementation scope.** Both entry points share the [explorer](../../../packages/infra/src/client/Exploration.tsx). Add a single goal to a draft or preview changes and save a Session version. Users can edit, fork and cite proposals on the canvas. The host checks the referenced project and commit, recorded data type and purpose. Client availability cannot establish that the site runs a method. Direct agent revisions and broader site checks still need [integration](../../roadmap/README.md#stages).

## Table of contents

- [Three sources and existing entry points](#sources)
- [Combining conditions and drawing conclusions](#proposal)
- [Chat and direct editing](#editing)
- [From proposal to task, experiment and run](#publication)
- [Authorization, execution and recovery](#execution)
- [Acceptance cases](#checks)

-----

<a id="sources"></a>
## Three sources and existing entry points

[The session menu and sidebar](../../../packages/infra/src/client/Playground.tsx) share a [catalog](../../../packages/infra/src/shared/exploration-catalog.ts). Users can look up scenarios by method and vice versa. Weight updates, base model, materials and goals have separate fields. Six stages indicate where to start. Confirmation produces a localized draft that can be edited before sending. Free text cannot establish a binding lock or execution authority.

| Source | Proposed owner | What it establishes |
| --- | --- | --- |
| Catalog | Keep versioned definitions in the Eidolon plugin with stable IDs, aliases, locale keys, required signals, inputs, outputs, applicability and optional implementation references. Both entry points, tool guidance and details read these definitions | Possible approaches and relevant follow-up questions. Search by business terms or method aliases. Synonyms affect ranking only. Clearing filters keeps selections. Preserve original user wording for unmatched terms |
| User evidence | Distinguish sent content, confirmed constraints, explicitly chosen material versions and tool measurements by source and purpose. [Existing inspection](../../../packages/infra/src/train/inspect.ts) distinguishes source statistics and training samples | Fields available at decision time, presence of demonstrations, preferences, rewards or scoring evidence and permitted roles. File names, row counts and model guesses are insufficient |
| Site facts | The [connection service](../../../packages/infra/src/service.ts) checks client readiness. [Destination checks](../../../packages/infra/src/train/identity.ts) identify the site and workspace. Reuse that connection to read authorized model, resource, runtime and API evidence on demand | Whether this model version, precision, trainer, device and recipient can work together. Retain check scope, time and result. Distinguish connectivity, explicit lack of support, denied inspection, missing verification and temporary unavailability |

**Data flow.** Reuse session access checks in the [existing Remote](../../../packages/infra/src/train/remote.ts), [resource subscriptions](../../../packages/infra/src/client/resource.ts) and connection generation. Isolate results by owner, session, site identity, environment, material versions and selections. Invalidate affected results when account, site or inputs change. Discard late responses. Browsing and editing work without a connected site. Only authorized read-only checks may refresh automatically. List recipients and purposes separately for uploads, test runs and model calls.

<a id="proposal"></a>
## Combining conditions and drawing conclusions

**Check entry point.** The [read-only preview](../../../packages/infra/src/train/projects/board-remote.ts) verifies access and choices before [Host resolution](../../../packages/infra/src/train/exploration.ts). Callers cannot supply their own approvals, site support or sample statistics. The current preview reports outstanding checks. A connection cannot establish that a runner supports the request. The following design covers multiple goals.

**Shared input.** The plugin Host resolves and validates a proposal using its base version, objective scope, user choices, locks, evidence references and site checks. Each objective can specify scenario, visible inputs, sample unit, output, learning signal, method, model roles, parameter updates, precision, evaluation and delivery independently. Missing values remain unknown. Language changes may alter terminology, labels and order while retaining IDs and original wording.

**Fields and evidence.** Distinguish user choices, user locks, agent suggestions and unresolved questions. Tool measurements carry separate evidence references. Models cannot attest to measurements. Proposal defaults apply only to objectives lacking explicit values. Show the source of each value. Local edits affect selected objectives only. Before editing a shared default, list affected objectives and preserve explicit choices and locks. Comparison candidates stay outside the execution scope until selected.

**Resolution order.** Normalize known IDs and aliases, preserving custom choices. For each objective check scenario inputs and outputs, signals required by the method, permitted uses and implementation and resource compatibility. Enforce every required condition. Show alternatives separately with their requirements and effects. Identical conditions and evidence produce the same decision. Selection order determines only which explanation appears first.

**Resolution output.** For each candidate, return stable choices, the check subject, findings, evidence locations and next steps. Report missing materials, prohibited use, unavailable implementations, unknown site support and verified conditions independently. Several reasons may apply. Filter by explicit constraints and rank by evidence availability and verification cost. The scenario constrains method suggestions and the chosen method constrains scenario suggestions. Keep conflicting locked choices visible. Successful validation permits an approval request at most. Only the actual call can establish approval.

| Conditions in S2 | Evidence and limits | Available action |
| --- | --- | --- |
| Refund promise extraction with DPO locked | T1 is approved for training demonstrations and has one suitable output per input. DPO lacks ranked answers for the same input. D7 is for self-testing only. Its four false positives cannot become training samples or preference pairs | Keep DPO and prepare pairs preserves the gap. Discuss ranking collection on authorized material. Verify permissions for collection, teacher generation or human labeling separately |
| Switch to SFT | Unlock DPO and explicitly select supervised fine-tuning (SFT). Inspect the demonstration format in T1. Preserve LoRA. Trainer, base model, adapter layers, resources and site support remain unverified | Preview differences and recheck affected conditions. Allow saving the proposal. Withhold training submission until verified |
| Evaluate only | Pin existing predictions, references, scoring and the self-test use of D7. Without reference answers, inspect distributions or examples only | Check only evaluation requirements and keep the training branch on hold. Self-testing cannot establish independent acceptance |

**Custom scenarios and methods.** An agent can use a paper, user code, a model, audio or a failure record to propose a testable hypothesis. Specify evidence available at prediction time, training signals, input and output requirements, reproducible code and dependencies, scoring and stop conditions. Support non-training comparisons, data preparation and multi-step training for one goal. Pin prerequisite outputs at each step. Offer a proposal or missing implementation guidance when code is unavailable. After authorization, test format, resource use and failure handling on an isolated Infra sample. Size shards and budgets from measurements. Catalog entries cannot substitute for code validation.

<a id="editing"></a>
## Chat and direct editing

The [client](../../../packages/infra/src/client/index.ts) uses `conversation.hero.options`, side tabs, the composer and native message extensions. Both entry points share [selection and locking rules](../../../packages/infra/src/shared/exploration.ts) and [draft preview](../../../packages/infra/src/client/draft.ts). Search and transient selections stay in the UI. Unbound views keep the native Session picker. The table describes the full interaction requirements.

| Action | User and system behavior |
| --- | --- |
| Start in conversation | The agent restates the decision and deliverable and asks only questions that affect the next step. Disambiguate competing proposals first. Use the training plugin’s tool registry for a read-only check. Return structured differences through [Artifact cards](../artifacts/README.md#chat). Ordinary replies remain messages. Suggestions cannot lock fields on the user’s behalf |
| Choose on a blank canvas | Preview selections, unknowns and what the model would see. Cancel restores previous choices. Insertion into the native draft preserves text, attachments, selected project and chat model. Keeping the draft publishes no version |
| Change a saved plan | Select a version for a direct edit or an AI request. Review additions, replacements and removals. Omitted fields retain their values. Changes to locked choices need separate confirmation. Check again if the inputs change |
| Confirm a proposal save | Save [a version in this session](../persistence/README.md#proposals) only. Saving sends no message, creates no project and changes no task or grant. The separate Save to project action follows [project publication rules](#publication) |
| Bring back to Chat | Reuse [native reference encoding and submission checks](../../../packages/infra/src/client/ProjectReference.tsx). Users may remove the reference or edit the question. Recheck session, draft revision, reference version, purpose and visibility before sending. Include only the previewed summary and pinned reference. Additional model-visible facts require an authorized, logged tool read |
| Try another method from history | Start an independent session proposal from model candidate version 4 or an older report. Identify the model as a training starting point or baseline. Pin source and prior constraints. Carry over no approvals. Recheck scope and model changes while retaining the original experiment |

**Discussion and revision requests.** A [plan reference](../../../packages/infra/src/client/ProposalReference.ts) includes a revision request only when the user chooses that action. Discussion may refer to an earlier version. The agent can suggest changes only for the latest version cited by the user in this turn of the main Session. Background notifications, inherited messages in a fork and references from earlier turns cannot select a plan.

**Reviewing changes.** The [suggestion tool](../../../packages/infra/src/train/revision.ts) checks the Session projection and authorized version. It accepts [editable fields](../../../packages/infra/src/shared/revision.ts) and rejects model-supplied identities, locks and grants. Empty text removes a field. The Session records the suggestion. Only a user who reviews and confirms the differences saves a version through `saveProposal`. Older versions remain readable. When another window saves first, review the latest version. A stale suggestion cannot replace it.

The existing `conversation.input.dock` near the composer can show a saved proposal’s unsent state and reference action. Keep the explicitly selected version when the user views other cards.

<a id="publication"></a>
## From proposal to task, experiment and run

**Determine ownership.** Discussion, local saves and review work without a project. Confirm creation or linking when saving to a project. Reuse the [single-project default](../../../packages/infra/src/client/defaults.ts) for one valid link. Multiple links require an explicit write target. Even a set of objectives writes to one project at a time. Drafts never switch targets implicitly. Tools acting on sent messages reuse [project checks](../../../packages/infra/src/train/project-target.ts). Direct project saves require an explicit management operation on the existing Remote using the same Host publication logic. Never synthesize a message or fall back to directory writes after failed validation.

| Stage | Existing support | Required extension |
| --- | --- | --- |
| Project plan and task | [`train_plan`](../../../packages/infra/src/train/work-tools.ts) maintains objectives, dependencies, selection and gaps by revision. [Work items](../../../packages/infra/src/train/plan.ts) support standards, data and baseline deliverables. Method and model are text | Publish user-selected objectives. Add training work items and structured choice references. Preserve necessary constraints, locks and sources. Check complete, acyclic dependencies and readable evidence. Allow saving gaps while blocking affected execution |
| Training brief | [`train_brief`](../../../packages/infra/src/train/tools.ts) accepts code, resources and parameters. The [brief](../../../packages/infra/src/train/brief.ts) records suggested values, table columns, classification measures and open points | Link the selected task version explicitly. Validate samples, groups, loss inputs and scoring per task. Apply legacy classification rules only to suitable tasks. A method summary cannot establish DPO support |
| Experiment and run | [Version writes](../../../packages/infra/src/train/projects/history.ts) reuse or create an experiment version when recording a run or report. Training briefs and plan items currently have distinct records | Identify the experiment version by confirmed hypothesis, method, model, update strategy, data, code and scoring. Retain older experiments and runs on hypothesis changes and reruns. Each real submission gets its own approved intent. Proposals require no run |

**Publishing one decision.** Reuse [native SQLite tables and single-row publication](../persistence/README.md#publish). Check proposal version, project revision, target work items and referenced versions independently. Publish changes for the decision together. Keep the previous proposal on failure. For domain changes, update validators, domain version and all consumers together. Preserve legacy text and leave unknown conditions unverified. Historical prompts establish no user commitment, approval or execution capability.

<a id="execution"></a>
## Authorization, execution and recovery

1. **Resolve a verifiable request.** Resolve objectives, partitions, permitted uses, model roles, base model, method and parameter updates, program digest, evaluation, resource limits and recipient from pinned versions. Check material access, disclosure to the chat model, teacher generation, student training, evaluation and publication separately. [Teacher review](../../../packages/infra/src/train/learning.ts) covers only the reviewed version and training partition.
2. **Check current evidence.** Explain missing conditions, conflicting uses, unknown site capabilities or absent executors and offer available actions. Block only dependent objectives. Retain drafts or incomplete proposals. Never fall back to another method, site or local training.
3. **Request separate approval.** Reuse [`tools/pre-execute`](../../../packages/infra/src/train/approval.ts) and [single-call checks](../../../packages/infra/src/train/runs.ts). Display exact versions, inputs, purpose, code, compute and recipient. Recheck login, links, resources, permissions and digests before submission. Refusal, expiry or changed conditions stop dispatch. Require new approval for changes. Keep the existing limit of one active training run per project.
4. **Recover.** Restore from the original project, run and site receipts. Jobs signal refresh. Site receipts establish status. [Reconcile the original call](../../infra/README.md#recovery) after a disconnect or unknown acceptance. New proposals cannot take over prior jobs. Viewing, restoring or replaying starts no test, training or deployment.

<a id="checks"></a>
## Acceptance cases

- Given fixed materials and site evidence, reach the same conditions and gaps from scenario, method and multi-turn Chat. Word order, language and filter resets preserve locks. Several objectives can override defaults independently. Changing shared choices rechecks dependents only.
- Check all three S2 paths with T1, D7 and DPO. Training with D7 must fail. Switching to SFT retains LoRA. An unverified site receives zero new training calls.
- Interleave edits across windows, cancel a preview, revoke material access, fork and restore history. A manual save creates no message. Sending adds only the corresponding reference. Competing project writes preserve newer decisions. Missing history never falls back to the latest version.
- Try an uncatalogued image and text retrieval task. A text-only base model preserves the conflict and permits a text comparison. Verify actual code, resources and authorization on connected Infra before execution. Native session replay never duplicates site calls.
