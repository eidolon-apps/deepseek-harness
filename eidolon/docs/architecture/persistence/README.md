# Playground storage and recovery

English | [中文](README.zh.md)

[Architecture](../README.md) · [Reuse across sessions](../../assets/README.md)

<a id="identity"></a>
## Identity and access

DSH owns the conversation, main Session identity, workspace membership and working directory. The training tools resolve the calling Session. The owner client can request an authorized main Session by ID. The Host verifies access and checks the workspace against stored ownership. The working directory only locates inputs. Two Sessions in one directory have separate histories.

<a id="store"></a>
## Native SQLite

The [bundle](../../../packages/infra/cordis.patch.yml) isolates the DSH Storage and Storage Domain services and the SQLite provider. [The plugin](../../../packages/infra/src/train/playgrounds/index.ts) locks the database path for one writer. It opens the training, proposal and layout domains in `$DSH_HOME/data/eidolon/playgrounds.sqlite`. A missing storage service blocks access. The Host never looks for another history in the working directory.

<a id="versions"></a>
<a id="publish"></a>
## Publishing a decision

A design reference pins the owning Session and item revision. A result also pins a terminal attempt. Retries retain the original receipt and partial output. An explicit revision identifies a correction and preserves the original. Use verifiable positions for user statements without duplicating message text in Playground storage.

Tool availability follows the active Agent. The directory feed reports whether this Session has a published record or saved proposal, without creating a task or persisting a UI preference.

The [schema](../../../packages/infra/src/train/playgrounds/schema.ts) separates plan versions, task versions, runs, run events and asset versions. A commit lists immutable changes and its parent. A mutable head per Session identifies the published commit and revision. Reading a pinned version follows that Session’s chain. Unreachable writes and foreign commits cannot appear in the view.

[Publication](../../../packages/infra/src/train/playgrounds/store.ts) serializes edits and verifies access, the observed revision and the operation ID. The [plan reader](../../../packages/infra/src/train/plan.ts) resolves each proposal source by Session, item ID and item version in earlier plan revisions. A single edit cannot refer to itself or a sibling created with it. A reference records intent only. The tool cannot select a proposal as a report or use it as an execution prerequisite.

See the [upgrade guide](../../../../docs/upgrade-guide/v0.4.0-alpha.1/eidolon-playground/guide.md) for configuring a fresh development database. Only the current domain format is accepted. Independent evidence uses the same asset versions. Reuse the latest observation for identical scope and contents. A content change retains the earlier version. Checks leave the plan revision unchanged. Agent judgments cite fixed versions and cannot overwrite measurements. References to run evidence pin a terminal attempt. The Host checks item, version and run together on write and replay. Omitting the run cites the item alone. The DSH Session format stays unchanged. The Eidolon artifact projection rebuilds its index from the log. The message requesting a save and the human statements supplying facts have separate addresses.

**Table checks.** The observation scope includes the selectors and the training row digest when applicable. The record retains counts, filter count and a link to the verified brief. It omits preview cells and filter literals from the observation. Replay checks the file, training digest and row totals against that brief.

**Before approval.** A `report-check` event records an input restriction for a work item, its revision, ordered file digests and optional retry target. A repeated identical block adds no record. A successful recheck clears the block. Neither event creates a run or grants permission. A pinned receipt shows only the cited attempt.

**Attempts and results.** Custom code uses the existing task, experiment version, run and asset tables. The private order stays on the Host. The approved record includes input, implementation and order digests, resources and the approval call. A retry links to the latest failed or stopped run with `retryOf` and retains prior receipts. An unknown outcome cannot be retried. The terminal record and asset index must agree on run and manifest digest.

<a id="concurrency"></a>
### Decision history and actual inputs

A Session publishes edits in order. When the user names a starting point, `branch.from` pins an earlier item and optionally a terminal attempt. `branch.intent` distinguishes an alternative from continuing the work. The starting point stays fixed through later edits. A missing origin stays unspecified. Neither publication order nor shared files determine a branch.

`sources` records the purpose of each citation. A replacement can share an upstream decision without using the discarded input. A revision points to its original. Comparisons retain each selected member. Publication resolves `dependsOn` against the edited plan, rejects missing or cyclic prerequisites and pins them in `prerequisites`. Neither citations nor prerequisites transfer files. An approved attempt records ordered file digests in `approvedInputs`. A report records its inputs separately. Approval alone does not establish what a program read or produced.

A field can cite a human message using `facts`. The [message index](../../../packages/infra/src/train/fact-locations.ts) checks the current Session, message address and digest at publication and on read. A changed field loses its link unless explicitly rebound. A link confirms the message identity only. If the message is no longer verifiable, the reader omits its address and marks the field in `unavailableFacts`. The saved item remains subject to its own access check.

### Durability and scale

[Storage Domain](../../../../packages/storage/storage-domain/README.md) provides individual durable writes. Stage immutable rows and their commit first. Publish the session head last. Ignore unreachable rows. Only dispatch an approved, published intent. Reopen after an uncertain write before deciding whether the operation took effect.

Use the same operation ID for retries of one edit, reject different content and recheck both the revision and permissions inside the queue. Merge a late receipt only into its original attempt. Reconnect with the same dispatch ID. A confirmed retry creates a separate attempt. Keep a partial or ambiguous outcome visible.

Store small summaries and content digests. Page logs, curves and files separately. Index published facts by stable ID and rebuild discardable indexes on mismatch. Version domain decoders independently of Session formats and projection checkpoints. Read mixed generations only when each row is unambiguous. Preserve existing records and reject unsupported versions.

<a id="proposals"></a>
<a id="layout"></a>
## Proposals and layout

[Board storage](../../../packages/infra/src/train/playgrounds/board.ts) retains each confirmed proposal and its parent or fork source. Saving sends no message and approves no job. The client ignores historical positions and writes no new positions. Each window has its own selection and viewport.

<a id="runtime"></a>
## Recovery

Resume an order from the initiating Session. Match the version, run ID, site and local receipt before checking the remote call. Progress events prompt a refresh. Closing a tab does not cancel work. Preserve local orders, source files and site volumes along with the database. Before a backup, stop the writer and include journal files.

<a id="access"></a>
## Cross-session reads

[Asset discovery](../../../packages/infra/src/train/assets.ts) requires a shared workspace and read access to both Sessions. It projects only selected fields from published records. The client checks the selected content and permissions again at send time. A reference cannot change the source, resume its order or transfer an approval.

The user message stores the [reference body](../../../packages/infra/src/shared/assets.ts). The Host identifies each question by receiving Session and message position. It verifies the source version, body digest and access before displaying the card. Discovery starts with published Sessions in the current workspace. On an explicit historical search, the Host enumerates candidates through the DSH workspace service and checks each one. Reopening a reference adds only the specified historical sources. The Host reads the loaded projection or a read-only Session log without importing a project database.

Only [one model selected in the current user message](../../../packages/infra/src/train/selected-model.ts) is eligible for a cross-session trial. The Host checks the message position, version body, workspace access and source publication. Identity, weights, independent results and order are checked before approval and dispatch. Each trial needs new approval. Its intent and final receipt are keyed by model in the receiving Session, with raw inputs and predictions in the conversation only. An unresolved receipt blocks resubmission.

<a id="delivery"></a>
## Verification

Use [SDK replays](../../../evals/replay/sessions.mjs) to exercise edits, stale requests and a restart. In [the plugin tests](../../../packages/infra/tests), check conflicting writes, missing permissions, unrelated Sessions, missing records and unconfirmed receipts.
