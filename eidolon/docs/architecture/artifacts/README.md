# Artifact navigation and session recovery

English | [中文](README.zh.md)

[Playground](../../playground/README.md) · [Storage](../persistence/README.md)

## Summary

A report can appear in one turn and be cited later. Preserve both occurrences. A new result never moves the original reference.

[Research progress](../../../packages/infra/src/client/ResearchTrail.tsx) reads [node relationships](../../../packages/infra/src/client/research-graph.ts) authorized for this Session. Messages, saved proposals and [receipts](../../../packages/infra/src/client/Receipt.tsx) all open the same navigator. Browsing grants no execution authority.

## Table of contents

- [Addressing an Artifact](#identity)
- [Placing a result in Chat](#chat)
- [Restoring Playground](#projection)
- [Reusing DSH and the training tab](#canvas)
- [Navigation and drafts](#navigation)
- [Background progress and interruptions](#progress)
- [Acceptance criteria](#checks)

-----

<a id="identity"></a>
## Addressing an Artifact

A Host uses the main DSH Session ID to locate its Playground. [Cross-session reuse](../../assets/README.md) is explicit.

| Question | Proposed minimum address | When it changes |
| --- | --- | --- |
| Which Artifact | Branded, stable Artifact ID, kind, originating session and actual generating turn when present. Manual saves identify a local version | Revisions of the same report retain its ID. A run’s curve, evaluation and model each have a distinct ID. Repeated queries reuse their IDs |
| Version | Session, immutable commit, artifact kind, version and optional run | A changed decision creates a version. Reading, quoting and rearranging keep it fixed |
| Which occurrence | Current session, `turn/start` sequence, result or message event sequence, root call or message ID and the Artifact reference within that event | Each actual generating event and sent reference has its own position. Manual saves have none. An event can carry several Artifacts. Each version appears at most once per canvas |
| Which detail | View, group and stable sample IDs within the pinned version | Filtering, pagination and sorting preserve sample identity. Row numbers, names, pixels and “latest” cannot identify evidence |

**Assigning identity.** Prefer a stable published object ID and Artifact kind. For version-only keys, follow verified predecessors to their origin. When revisions lack an established relationship, the Host allocates and persists a stable ID during publication. Titles cannot establish lineage. Retraining creates a separate run. Comparisons pin both versions. Record training revisions separately for concurrency control under [business versions](../persistence/README.md#versions).

<a id="chat"></a>
## Placing a result in Chat

Use a separate chat action for each visible result. Preserve the exact version when reopening.

1. **Extend results.** Add an optional, versioned list of Artifact references to `tool/result.data.meta` for confirmed root tool results. Keep the original `eidolonTraining` field for older readers. The Host derives references from actual results and validates kinds, versions, ownership and counts. Keep display metadata limited to locations safe for that session. Load restricted samples on demand. Facts the model needs must appear in a sent user message or recorded tool output.
2. **Place at the result.** Follow the [native question reply](../../../../packages/client/ui-user-questions/src/client/question-reply.ts) and its [registration](../../../../packages/client/ui-user-questions/src/client/index.ts). Register a nonexclusive `target: 'chat'` definition through `ctx.uiConversation.events.register` in the Eidolon client. Match supported root `tool/call` events to successful appended `tool/result` events by call ID. Use `buildViewNode` with the call location and the result sequence as `anchorSeq`. Set [`groupTree: 'turn'`](../../../../packages/client/ui-chat/src/client/contract/group-tree.ts) to keep it in the turn outside the process disclosure. Display several Artifacts in result order and preserve later message positions.
3. **Preserve tool details.** Extend `ChatNodeDataMap` and register `conversation.chat.node` only for the new kind. Preserve the native [tool tree](../../../../packages/client/ui-tool/src/client/tool/ToolCallTree.tsx), approvals, errors and trajectory. The `tool.call.toolview` slot replaces an atomic view inside the collapsible process. Leave it and the Agent Loop intact. Avoid synthetic assistant messages and a second transcript.
Only show a link when its source and version can be verified.

<a id="projection"></a>
## Restoring Playground

The [Host](../../../packages/infra/src/train/playgrounds/board-remote.ts) checks the main Session before paging through result locations.

Merge [manual proposals](../persistence/README.md#proposals) with authorized records by exact version. When no card or message location is available after a complete read, [the sidebar](../../../packages/infra/src/client/BoardPanel.tsx) shows the published work record. When the event arrives, the card offers the message link. An interrupted publication among other cards still requires opening **View current task**. A citation grants no live read without an accessible source.

Use the decision that changed as the primary display anchor. Show additional consumed inputs on demand. A comparison can point to several reports. Unknown display kinds retain a safe summary and verified file actions. Never load scripts or UI components supplied by a model.

- **Recover facts.** Recover positions from committed tool events and structured references the user actually sent. Share a pure decoder between both readers. Retain pending calls and required addresses, clearing unmatched calls at turn end. Each quote keeps its own return position. Resolve only sent references with verifiable source versions. Pasting an identifier grants no access.
- **Bound costs.** Return the original state for unrelated events. Store small addresses, with space proportional to the number of Artifact occurrences plus pending calls. Replay once in event order and handle only references in the current event. Avoid copying all history per append. Measure append and replay cost with segmented storage. Page addresses on demand and exclude samples, curve points and message copies. Measure long-session cold starts, peak memory and checkpoint sizes.
- **Manage lifetime.** The service declares a `sessionProjections` dependency, awaits registration, lets DSH prepare history and keeps a private read handle. Recovery is synchronous and deterministic, without network, site or message effects. Check `stateVersion`, checkpoints and suffix replay on format changes. Release registration on plugin disposal. Show loading or unavailability during incomplete recovery. Clients must never scan the full log on a miss.
- **Reading.** [Check access](../../../packages/infra/src/train/access.ts) for every request. Load samples on demand only.

A fork has its own Playground. Inherited history conveys no approval or authority over the original run. Expired permissions block new reads and pending references. Text already sent remains subject to DSH conversation permissions.

<a id="canvas"></a>
## Reusing DSH and the training tab

Open the [Playground tab](../../../packages/infra/src/client/TrainingTab.tsx) to inspect tasks and cite results in chat. Select results from other Sessions in the composer’s **+** menu.

**Component choice.** [Coze Studio](https://github.com/coze-dev/coze-studio/blob/main/frontend/packages/workflow/playground/package.json) depends on workspace adapters and its own renderer. [FlowGram](https://github.com/bytedance/flowgram.ai) (MIT) supplies editing and workflow services. [Dify](https://github.com/langgenius/dify/blob/main/web/app/components/workflow/index.tsx) integrates React Flow with application-specific state and synchronization. Use the underlying [React Flow package](https://github.com/xyflow/xyflow/blob/main/packages/react/package.json) and [Dagre](https://github.com/dagrejs/dagre) (both MIT) directly. Keep their notices. No editor, scheduling logic or assets are copied from either application.

Use [Dagre layout](https://reactflow.dev/examples/layout/dagre) with standard nodes, edges and the [read-only interaction settings](https://reactflow.dev/api-reference/react-flow). Disable wiring, moving and deleting nodes. Use DSH for the tab, theme, result details, navigation and composer. Fit the initial view, keep selection during receipt updates and offer keyboard navigation. Test branching, joins, long labels, narrow panes and teardown. A layout change never writes dependencies.

Keep two assessments from one run separate by their result identifiers. Each links back to its own message. Repeated views of a result share one node. [Publication history](../../../packages/infra/src/train/playgrounds/store.ts) resolves the brief commit used by each run. Sharing an input requires an explicit source run, the matching original brief, the same standard and identical file and split digests. Both receipts remain individually addressable. Unverified results stay separate.
<a id="navigation"></a>
## Navigation and drafts

**Round-trip checks.** Send single and paired references alongside an existing draft. Compare the submitted text, model input, saved references and return destinations. Revoke access before insertion, after insertion but before submission, and after reopen. Sent messages remain part of chat history. A historical reference grants no new read access. Questions, cancellation and browsing never dispatch a job.

**From chat.** The [sidebar](../../../packages/infra/src/client/index.ts) checks the mounted Session and passes a one-time target to `sidebarRight.openTab`. Resolve a cited item or attempt from that Session. For a publication that introduced several decisions, offer the matching nodes. A missing link never selects a nearby result. Keep a verified report open when a sample has disappeared. Cancel obsolete navigation on a new request or Session switch.

Opening a training submission follows the unique completion of that run and version in the same Session for both the card and its detail view. Returning to chat still targets the original message. Missing results never fall back to another experiment. Preselect only an explicitly named comparison run. Otherwise let the user choose. Never substitute the first available run for an expired choice.

**Playground to message.** Prefer the incoming occurrence and offer Original result only for an actual generating event. Without a reachable message, arrow keys move card focus only and preserve the composer and reading position. Across sessions, preview only an authorized summary. Use [workspace navigation](../../../../packages/client/ui-workspace/src/client/navigation.ts) after an explicit switch. Without source-session access, stay on this canvas and withhold the original text and session name.

| Existing feature | How Chat returns to the selected result |
| --- | --- |
| [Conversation focus](../../../../packages/client/ui-conversation/src/client/contract/views.ts) handles one-shot requests. [Trajectory](../../../../packages/client/ui-trajectory/src/client/trajectory-snapshot-builder.ts) can locate tools and requests | The side pane calls [`chatNavigation.reveal`](../../../../packages/client/ui-chat/src/client/contract/navigation.ts) with the current Session, turn start, event sequence, call or message ID and optional control key. Chat handles navigation. The plugin distinguishes results from one event |
| [Chat navigation](../../../../packages/client/ui-chat/src/client/chat/use-chat-navigation.ts) scrolls by turn and may fall back to a later turn | Reuse [`loadThrough`](../../../../packages/api/session-controller/src/client/contract/session.ts) to load through the turn start. Wait for the [Chat flow](../../../../packages/client/ui-chat/src/client/chat/ChatFlow.tsx) to mount the target. Use native viewport handling to expand, scroll and focus. Verify the target before reporting success. Forbid plugin DOM queries, guessed heights and adjacent-turn fallback |

**Exact return.** [Eidolon](../../../packages/infra/src/client/artifact-navigation.ts) passes the current Session’s turn and event sequences plus a message ID or a call ID and result kind. Rebinding, disconnecting or cancelling stops the request. [Native Chat](../../../../packages/client/ui-chat/src/client/chat/use-chat-navigation.ts) loads history, reveals hidden rows and checks the target. Ordinary navigation may use `scrollToTurnAtOrAfter`. Exact navigation never falls back to a neighboring turn. When Chat is unmounted or unsupported, the version and draft stay available.

DSH versions without exact focus can offer a clearly labeled trajectory action or turn hint. Retain version details for truncated history, offer loading for unloaded records, stop reads on lost access and offer retries for timeouts. Preserve drafts and attachments while the user types.

**From a sample to chat.** A [self-test reference](../../../packages/infra/src/client/ErrorReference.ts) identifies the session, brief version, run and source record. Only completed training runs expose self-test records. Independent evaluation provides aggregates. Record numbers are the default. A separate choice includes previewed input excerpts, references and predictions. The [native composer](../../../packages/infra/src/client/draft.ts) keeps existing text. Adding and sending both check session, access, run and records. The sent reference opens the original record and its return action locates the question.

Before sending, [bind the draft](../../../packages/infra/src/client/binding.ts) to the current Session, editor and connection. A stale response cannot replace user input.

<a id="progress"></a>
## Background progress and interruptions

The [demo at 00:17 through 00:47](../../references/monostate/demo/README.md#timeline) shows sample preparation, a job ID and execution logs. Verify each through the data version, site acceptance and run progress respectively. Search results can appear immediately. Keep the last verified state visible while monitoring is disconnected.

1. **Start.** [Publish the run intent](../persistence/README.md#runtime) after native approval. Show a progress card when the launch tool returns a run reference. Keep the native execution state until then. Verify site acceptance separately.
2. **Updates.** Job and session changes trigger a read of the same run into its original card. The training program reports steps, total steps and batch cross-entropy. The [worker](../../../packages/infra/train/job.py) checkpoints progress at 15-second intervals with up to 64 samples. The UI shows known stages without interpolating missing measurements, estimating percentages or sending per-step messages. Acceptance is independent of training loss.

   A [task report](../../../packages/infra/src/client/BoardPanel.tsx) can resolve a completion from the session’s published history. It needs a unique match for the task, version and run. The launch message retains its return path without a fabricated conversation event. Training details keep the selected loss sample by optimizer step until the user resumes following the latest value.
3. **Completion.** Publish results to the initiating Session. Reconcile missing updates against the original receipt.
4. **Disconnect.** Discard old subscriptions and late responses by connection generation and session. Reconcile receipts on reconnect. Show unknown acceptance or termination as pending verification. Replay, switching, closing and restoring a canvas cannot submit, stop or deploy anything.

### Comparable runs and delivery

[Run comparison](../../../packages/infra/src/train/comparison.ts) resolves the recorded brief and baseline for a completed run. When a revision names its source run, saving and launching check data and partition digests, code, task conditions, teacher, base model and evaluation rules. Chat and canvas use [one decision](../../../packages/infra/src/shared/comparison.ts). Deltas require matching sessions, conditions, measures and denominators. If either reload is missing, only internal scores are comparable. Local registration and a site receipt are separate. Checking alone cannot confirm acceptance.

[The delivery tool](../../../packages/infra/src/train/delivery.ts) checks the original training Session, training revision, run, site, weights and inputs for a single approval. It records the request as a training asset version before dispatch. With no verifiable receipt, the UI retains an unknown state and allows only a stop request. Confirmed cancellation before submission, release or shutdown permits a new request. Evaluation, trial, deployment, invocation and stopping have separate records.

The [Session board](../../../packages/infra/src/train/playgrounds/board-remote.ts) separates local actionable versions, references in user messages and historical tool receipts. References and receipts are read-only. The [historical reader](../../../packages/infra/src/shared/archive.ts) uses matched calls and results with recognized versions and metadata. It retains counts, model locations and digests without granting job access. Opening an empty Session subscribes to creation so an initial empty list refreshes when the Host Session becomes ready.

[The location projection](../../../packages/infra/src/train/artifacts.ts) uses `stateVersion: 7` to rebuild delivery cards and message positions from native tool results. Replay makes no site calls. Each card retains its own observation. [The model view](../../../packages/infra/src/client/ModelDelivery.tsx) rereads the currently authorized record and distinguishes historical receipts from subsequent stops. Delivery records carry summaries. Read individual inputs and predictions in the original Session.

<a id="checks"></a>
## Acceptance criteria

- Exercise long conversations, historical versions, repeated events and missing permissions.
- On Web and Desktop, navigate from a quote to the exact sample and back. Cover unmounted messages, denied access, missing samples, rapid switching, manual scrolling, drafts with attachments and keyboard access. Changing the viewport in either window must leave the research history intact.
- With connected Infra, verify one authorized training intent across turns, two windows and reconnects. Match site calls, terminal state, output and release receipts. Interrupt after session publication, duplicate notifications and revoke access. Check for extra submissions and unauthorized disclosure.
