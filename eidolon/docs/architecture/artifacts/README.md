# Artifact navigation and session recovery

English | [中文](README.zh.md)

[Training architecture](../README.md#navigation) · [One Artifact in two views](../../project/README.md#artifacts) · [Interaction design](../../playground/README.md#collaboration)

## Summary

A user opens report version 2 in turn 3 and quotes two errors from it in turn 8. Both messages lead to the same report. Return to message goes to turn 8. Original result goes to turn 3. Even after the project publishes version 3, the user can inspect the same two errors.

The [Session canvas](../../../packages/infra/src/client/SessionCanvas.tsx) shows local proposals and authorized project results. A version can have multiple citations. Returning to a message distinguishes generation from citation. Cross-Session previews, filtering and progress following remain on the [roadmap](../../roadmap/README.md#stages).

## Table of contents

- [Addressing an Artifact](#identity)
- [Placing a result in Chat](#chat)
- [Restoring a canvas](#projection)
- [Reusing DSH and the training tab](#canvas)
- [Navigation and drafts](#navigation)
- [Background progress and interruptions](#progress)
- [Acceptance criteria](#checks)

-----

<a id="identity"></a>
## Addressing an Artifact

Within one Host, the primary user session’s `SessionId` determines its Playground. Opening it requires no new canvas ID. Subagents, Jobs, duplicate tabs and remote processes share the primary canvas. A subtask contributes through an explicit result or reference in the primary session. Project links determine [available scope](../../project/README.md#links).

| Question | Proposed minimum address | When it changes |
| --- | --- | --- |
| Which Artifact | Branded, stable Artifact ID, kind, originating session and actual generating turn when present. Manual saves identify a local version | Revisions of the same report retain its ID. A run’s curve, evaluation and model each have a distinct ID. Repeated queries reuse their IDs |
| Which version | Artifact ID, immutable version key and source reference. For projects, include the project ID, published commit and specific object version. A content digest can verify the source | Changes to findings, inputs or criteria produce versions. Polling, moving and quoting preserve versions |
| Which occurrence | Current session, `turn/start` sequence, result or message event sequence, root call or message ID and the Artifact reference within that event | Each actual generating event and sent reference has its own position. Manual saves have none. An event can carry several Artifacts. Each version appears at most once per canvas |
| Which detail | View, group and stable sample IDs within the pinned version | Filtering, pagination and sorting preserve sample identity. Row numbers, names, pixels and “latest” cannot identify evidence |

**Assigning identity.** Prefer a stable published object ID and Artifact kind. For version-only keys, follow verified predecessors to their origin. When revisions lack an established relationship, the Host allocates and persists a stable ID during publication. Titles cannot establish lineage. Retraining creates a separate run. Comparisons pin both versions. Record project revisions separately for concurrency control under [business versions](../persistence/README.md#versions).

**Working without a project.** A conversation can offer a proposal or data preview. Recover recorded tool results authorized for display in this session by originating session, root call and output item ID. Ordinary replies remain messages. Never infer structured Artifacts from prose. Keep temporary selections in the window and label expired sources. At the first project write, confirm project creation or linking and record the source on publication. Subsequent decisions reference the new version while old messages retain their original references. Opening, dragging and previewing create no project or compute request.

<a id="chat"></a>
## Placing a result in Chat

**Message links.** [Tool output](../../../packages/infra/src/train/output.ts) stores the replayable publication location in `presentationMeta`. The model sees the text from `render`. [Message cards](../../../packages/infra/src/client/ArtifactAction.tsx) require a matching call, a successful appended result and a verifiable version. A brief can open both the goal and the data. Result kinds distinguish links at the same location. The [turn footer](../../../packages/infra/src/client/TrainingAction.tsx) skips recognized publications and preserves legacy links.

1. **Extend results.** Add an optional, versioned list of Artifact references to `tool/result.data.meta` for confirmed root tool results. Keep the original `eidolonTraining` field for older readers. The Host derives references from actual results and validates kinds, versions, ownership and counts. Keep display metadata limited to locations safe for that session. Load restricted samples on demand. Facts the model needs must appear in a sent user message or recorded tool output.
2. **Place at the result.** Follow the [native question reply](../../../../packages/client/ui-user-questions/src/client/question-reply.ts) and its [registration](../../../../packages/client/ui-user-questions/src/client/index.ts). Register a nonexclusive `target: 'chat'` definition through `ctx.uiConversation.events.register` in the Eidolon client. Match supported root `tool/call` events to successful appended `tool/result` events by call ID. Use `buildViewNode` with the call location and the result sequence as `anchorSeq`. Set [`groupTree: 'turn'`](../../../../packages/client/ui-chat/src/client/contract/group-tree.ts) to keep it in the turn outside the process disclosure. Display several Artifacts in result order and preserve later message positions.
3. **Preserve tool details.** Extend `ChatNodeDataMap` and register `conversation.chat.node` only for the new kind. Preserve the native [tool tree](../../../../packages/client/ui-tool/src/client/tool/ToolCallTree.tsx), approvals, errors and trajectory. The `tool.call.toolview` slot replaces an atomic view inside the collapsible process. Leave it and the Agent Loop intact. Avoid synthetic assistant messages and a second transcript.
4. **Handle compatibility and duplicates.** Suppress only results covered by new cards from the turn footer. Keep other legacy links in mixed turns. Retain unmatched results until history prepends supply the missing call head. Preserve native records for failures, nested calls, unknown formats and text without a source. Legacy locations open only verified records. Never substitute a nearby turn or matching name.

<a id="projection"></a>
## Restoring a canvas

**Ownership.** The [training plugin](../../../packages/infra/src/train/index.ts) registers a [Host-only projection](../../../packages/infra/src/train/artifacts.ts). An [authorized query](../../../packages/infra/src/train/projects/board-remote.ts) pages through actual positions for the main session and linked project. DSH must prepare the session on resumption. An inactive session is unavailable. The loaded Chat window does not limit results. The [turn outline](../../../../packages/session/session-turn-outline/README.md) contains previews and cannot locate Artifacts.

**Merging local proposals.** Fetch explicitly saved versions from the [session proposal domain](../persistence/README.md#proposals) and merge authorized results by Artifact ID and version. Confirming a save creates no message. A local version without a message shows Saved in this session and Bring back to Chat. Hide Return to message. Sending a quote adds only an occurrence. Recheck project access for project sources. Prior conversations stay intact.

- **Recover facts.** Recover positions from committed tool events and structured references the user actually sent. Share a pure decoder between both readers. Retain pending calls and required addresses, clearing unmatched calls at turn end. Each quote keeps its own return position. Resolve only sent references with verifiable source versions. Pasting an identifier grants no access.
- **Bound costs.** Return the original state for unrelated events. Store small addresses, with space proportional to the number of Artifact occurrences plus pending calls. Replay once in event order and handle only references in the current event. Avoid copying all history per append. Measure append and replay cost with segmented storage. Page addresses on demand and exclude samples, curve points and message copies. Measure long-session cold starts, peak memory and checkpoint sizes.
- **Manage lifetime.** The service declares a `sessionProjections` dependency, awaits registration, lets DSH prepare history and keeps a private read handle. Recovery is synchronous and deterministic, without network, site or message effects. Check `stateVersion`, checkpoints and suffix replay on format changes. Release registration on plugin disposal. Show loading or unavailability during incomplete recovery. Clients must never scan the full log on a miss.
- **Read evidence.** The [existing Remote](../../../packages/infra/src/train/remote.ts) rechecks [owner, session, workspace and project](../../../packages/infra/src/train/project-access.ts) per request. Read authorized summaries from published versions and receipts. Chat and canvas subscribe to the same [resource snapshot](../../../packages/infra/src/client/resource.ts). Display historical findings and current state separately. Apply [personal layout](../persistence/README.md#layout) and fetch details for visible items on demand.

A fork uses DSH’s `inheritedEventCount` to identify inherited events. Parent events do not populate the new canvas. An inherited message can open only an authorized publication in the original workspace. A missing source or version stops navigation. Project links, execution approvals and manual layout remain with the original session.

**Forks and revocation.** Use `inheritedEventCount` from `init` to identify the inherited prefix. A fork gets a new canvas. Recheck inherited cards for read-only access and avoid automatic placement, job duplication, relinking or inherited approval. Cross-session references pin the original version. Check the receiving session, Artifact and originating session separately. A reader may have access to a report alone. On revocation, close previews, invalidate caches and block restricted draft references immediately. Text already in the session falls under DSH session visibility. Minimize disclosure at creation.

<a id="canvas"></a>
## Reusing DSH and the training tab

Keep the existing [TrainingTab](../../../packages/infra/src/client/TrainingTab.tsx) in its sidebar slot. One authorized artifact list per session supplies the canvas, chronological list and focused detail. Keep the existing viewer for details initially and put project management in the existing picker. Placement and any visible links convey position and origin. Training tools and native approvals control execution.

**Two evaluations in one commit.** For the review classifier, internal acceptance uses teacher labels. Independent evaluation scores held-out data after reloading the weights. Even when two tool results share a project commit, the assessment identified by each message determines the card, its position and the return link. The original acceptance result remains accessible when the independent evaluation precedes a request for training results in Chat. Repeated views of the same result still share a card.

| Interaction | Available mechanism | Eidolon responsibility |
| --- | --- | --- |
| Fit, zoom and rearrange | [Public primitives](../../../../packages/client/ui-primitives/src/client/index.ts) export [ZoomControls](../../../../packages/client/ui-primitives/src/client/ZoomControls.tsx), menus and buttons. The sidebar expands the entire tab | Fit the bounds of visible cards. Keep positions in canvas coordinates. Drag a header to move its card or the background to pan. Keep scrolling, selection and buttons inside a card independent |
| Inspect or revise | Reuse [plans](../../../packages/infra/src/client/Plan.tsx), [scores](../../../packages/infra/src/client/Scores.tsx), [teacher and student comparison](../../../packages/infra/src/client/Learning.tsx) and [error review](../../../packages/infra/src/client/ErrorReview.tsx) | One typed read result supplies summaries and details. Fetch by version and check both sides of a comparison. Keep native errors, approvals and localized copy. Unknown kinds show verified summaries and limits |
| Read and operate | Use [DSH responsive features](../../../../packages/client/ui-responsive/README.md), native focus and the actual pane width for layout | Provide a single-column list in narrow panes, keyboard navigation and reordering. Retain selection between views. Load only the index for offscreen items and keep the focused item mounted through sample and chart updates |
| Export files | [Deliverables](../../../../packages/client/ui-deliverables/README.md) handles explicit workspace file deliveries | Reports, curves and services can exist without files. Use the file entry only for authorized exports. Model text, file names and optional [action cards](../../../../packages/client/ui-action-cards/README.md) cannot establish execution |

**A0 reuse checks.** [Zoom control tests](../../../../packages/client/ui-primitives/tests/zoom-controls.client.spec.tsx) exercise custom fitting, menu and focus ownership, and transient scale during gestures. [Document viewport tests](../../../../packages/client/ui-sidebar-documentpreview/tests/zoom-viewport.client.spec.tsx) cover wheel deltas, anchoring and resizing during zoom. Neither handles card collisions or keyboard reordering. Keep public `ZoomControls` and let the canvas specify fit bounds. Avoid private imports or copying gestures from the [prototype](../../prototype/index.html).

**Viewport decision.** Using the plugin’s esbuild, minify [DSH’s single-document viewport](../../../../packages/client/ui-sidebar-documentpreview/src/client/zoom/ZoomViewport.tsx) and `dist/panzoom.es.js` from [the website’s](../../../../website/package.json) `@panzoom/panzoom` 4.6.2 as separate ES2022 ESM modules with automatic JSX, no legal comments and no bundling. They measure 4,571 and 9,699 bytes respectively, or 1,941 and 3,689 after `gzip -9cn`. These are single-module sizes. The first option requires extracting gestures and fitting both axes. The second needs card interaction exclusions and coordination with DSH shortcuts. Provide a focusable list first. Decide on a viewport dependency after testing trackpad gestures, card scrolling, keyboard use and focus in the assembled sidebar.

<a id="navigation"></a>
## Navigation and drafts

**Message to canvas.** Reuse the [sidebar entry point](../../../packages/infra/src/client/index.ts). Confirm the mounted primary session and pass a one-shot session, version, detail target and return address to `sidebarRight.openTab`. Wait for the canvas and data, then focus the Artifact, group and sample in order. Reveal hidden items temporarily. For missing samples, stop at the verified report and explain what is missing. A newer request, session change, reconnect or manual movement cancels pending navigation. With follow mode off, announce new results without moving the viewport.

**Canvas to message.** Prefer the incoming occurrence and offer Original result only for an actual generating event. Without a reachable message, arrow keys move card focus only and preserve the composer and reading position. Across sessions, preview only an authorized summary. Use [workspace navigation](../../../../packages/client/ui-workspace/src/client/navigation.ts) after an explicit switch. Without source-session access, stay on this canvas and withhold the original text and session name.

| Existing feature | How Chat returns to the selected result |
| --- | --- |
| [Conversation focus](../../../../packages/client/ui-conversation/src/client/contract/views.ts) handles one-shot requests. [Trajectory](../../../../packages/client/ui-trajectory/src/client/trajectory-snapshot-builder.ts) can locate tools and requests | The side pane calls [`chatNavigation.reveal`](../../../../packages/client/ui-chat/src/client/contract/navigation.ts) with the current Session, turn start, event sequence, call or message ID and optional control key. Chat handles navigation. The plugin distinguishes results from one event |
| [Chat navigation](../../../../packages/client/ui-chat/src/client/chat/use-chat-navigation.ts) scrolls by turn and may fall back to a later turn | Reuse [`loadThrough`](../../../../packages/api/session-controller/src/client/contract/session.ts) to load through the turn start. Wait for the [Chat flow](../../../../packages/client/ui-chat/src/client/chat/ChatFlow.tsx) to mount the target. Use native viewport handling to expand, scroll and focus. Verify the target before reporting success. Forbid plugin DOM queries, guessed heights and adjacent-turn fallback |

**Exact return.** [Eidolon](../../../packages/infra/src/client/artifact-navigation.ts) passes the current Session’s turn and event sequences plus a message ID or a call ID and result kind. Rebinding, disconnecting or cancelling stops the request. [Native Chat](../../../../packages/client/ui-chat/src/client/chat/use-chat-navigation.ts) loads history, reveals hidden rows and checks the target. Ordinary navigation may use `scrollToTurnAtOrAfter`. Exact navigation never falls back to a neighboring turn. When Chat is unmounted or unsupported, the version and draft stay available.

DSH versions without exact focus can offer a clearly labeled trajectory action or turn hint. Retain version details for truncated history, offer loading for unloaded records, stop reads on lost access and offer retries for timeouts. Preserve drafts and attachments while the user types.

**From a sample to chat.** A [self-test reference](../../../packages/infra/src/client/ErrorReference.ts) identifies the project, brief version, run and source record. Only completed training runs expose self-test records. Independent evaluation provides aggregates. Record numbers are the default. A separate choice includes previewed input excerpts, references and predictions. The [native composer](../../../packages/infra/src/client/draft.ts) keeps existing text. Adding and sending both check session, access, run and records. The sent reference opens the original record and its return action locates the question.

**Restoring and sending.** The [native composer context](../../../packages/infra/src/client/defaults.ts) distinguishes new input from a restored draft. A pending directory lookup cannot establish absence of project links. [Asynchronous checks](../../../packages/infra/src/client/binding.ts) bind the session, connection generation and original editor. Submission rechecks the project and references. A late reply cannot redirect or clear input.

<a id="progress"></a>
## Background progress and interruptions

The [demo at 00:17 through 00:47](../../references/monostate/demo/README.md#timeline) shows sample preparation, a job ID and execution logs. Verify each through the data version, site acceptance and run progress respectively. Search results can appear immediately. Keep the last verified state visible while monitoring is disconnected.

1. **Start.** [Publish the run intent](../persistence/README.md#runtime) after native approval. Show a progress card when the launch tool returns a run reference. Keep the native execution state until then. Verify site acceptance separately.
2. **Updates.** Job and project changes trigger a read of the same run into its original card. The training program reports steps, total steps and batch cross-entropy. The [worker](../../../packages/infra/train/job.py) checkpoints progress at 15-second intervals with up to 64 samples. The UI shows known stages without interpolating missing measurements, estimating percentages or sending per-step messages. Acceptance is independent of training loss.

   A [task report](../../../packages/infra/src/client/BoardPanel.tsx) can resolve a completion from the linked project’s published history. It needs a unique match for the task, version and run. The launch message retains its return path without a fabricated conversation event. Training details keep the selected loss sample by optimizer step until the user resumes following the latest value.
3. **Finish.** Published reports and models become independent Artifacts available from the run on its originating canvas. Only that session gets them automatically. When completion has no message of its own, label the actual destination as the launch or status query. Only actual tool results or sent references add conversation positions. Plain background text creates no card. If project publication survives a missing session result, retain the project record and use an authorized status query for a new entry. Never fabricate the original message or resubmit training.
4. **Disconnect.** Discard old subscriptions and late responses by connection generation and session. Reconcile receipts on reconnect. Show unknown acceptance or termination as pending verification. Replay, switching, closing and restoring a canvas cannot submit, stop or deploy anything.

### Comparable runs and delivery

[Run comparison](../../../packages/infra/src/train/comparison.ts) resolves the recorded brief and baseline for a completed run. When a revision names its source run, saving and launching check data and partition digests, code, task conditions, teacher, base model and evaluation rules. Chat and canvas use [one decision](../../../packages/infra/src/shared/comparison.ts). Deltas require matching projects, conditions, measures and denominators. If either reload is missing, only internal scores are comparable. Local registration and a site receipt are separate. Checking alone cannot confirm acceptance.

[The delivery tool](../../../packages/infra/src/train/delivery.ts) checks the original training Session, project revision, run, site, weights and inputs for a single approval. It records the request as a project asset version before dispatch. With no verifiable receipt, the UI retains an unknown state and allows only a stop request. Confirmed cancellation before submission, release or shutdown permits a new request. Evaluation, trial, deployment, invocation and stopping have separate records.

[The location projection](../../../packages/infra/src/train/artifacts.ts) uses `stateVersion: 4` to rebuild delivery cards and message positions from native tool results. Replay makes no site calls. Each card retains its own observation. [The model view](../../../packages/infra/src/client/ModelDelivery.tsx) rereads the currently authorized record and distinguishes historical receipts from subsequent stops. Project delivery records carry summaries. Read individual inputs and predictions in the original Session.

<a id="checks"></a>
## Acceptance criteria

- Use real DSH sessions and keyless replay for multiple calls in one turn, process folding, mixed legacy and new results, history prepends, forks and checkpoint recovery. Full replay and checkpoint plus suffix must recover identical positions. Native tool records remain readable with the plugin disabled.
- On Web and Desktop, open an exact sample version from a historical quote and return to that message. Cover unmounted messages, cross-session denial, missing samples, rapid switching, manual scrolling, attachment drafts and keyboard use. Simultaneous layout edits in two windows leave business revisions unchanged.
- With connected Infra, verify one authorized training intent across turns, two windows and reconnects. Match site calls, terminal state, output and release receipts. Interrupt after project publication, duplicate notifications and revoke access. Check for extra submissions and unauthorized disclosure.
