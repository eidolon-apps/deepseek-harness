# SQLite storage and versioning for Playground

English | [中文](README.zh.md)

[Training architecture](../README.md) · [Link example](../../project/README.md#links) · [Artifacts and messages](../artifacts/README.md#identity)

## Summary

In a workspace, Playground uses DSH Storage Domain and native SQLite for projects, session links, tasks, experiments, runs and versions. DSH manages workspaces, session logs and Jobs. Infra runs work and keeps large artifacts. Compare decisions, reference standards or reports and import decisions from legacy directories. Restoring a past configuration and transferring execution identities remain separate work. The proposed [canvas layout](#layout) is independent. Opening Playground requires no project row.

## Table of contents

- [Identities and authoritative records](#identity)
- [Connecting native DSH SQLite](#store)
- [Business objects and versions](#versions)
- [Manually saved session proposals](#proposals)
- [Separating layout and business data](#layout)
- [Publishing one decision](#publish)
- [Run recovery and storage size](#runtime)
- [Concurrency and interruption](#concurrency)
- [Access and execution](#access)
- [C1 compatibility and import](#legacy)
- [Delivery and verification](#delivery)

-----

<a id="identity"></a>
## Identities and authoritative records

**Implementation location.** Keep the training plugin’s Host and client entry points. Centralize project resolution, links and revisions in `eidolon/packages/infra/src/train/` on the Host. Reuse client resource subscriptions and result navigation. Separate read-only queries from explicit management operations over Cordis Remote. Queries never write. Windows share storage through the Host.

**Naming and dependencies.** In the DSH [workspace guide](../../../../packages/workspace/workspace/README.md), project means a session group. Keep `WorkspaceId`, `SessionId` and `PlaygroundProjectId` distinct. An Eidolon project row records its workspace and session links. The primary session identifies the canvas even after closing the tab or adding a project. Keep project IDs out of native `sessionIds` and avoid adding fields to sessions. `findByMainDirectory` can return multiple workspaces. The first result from `resolveByPath` cannot establish ownership.

| Question | Authority | Decision |
| --- | --- | --- |
| Who owns S2 | [Workspace registry](../../../../packages/workspace/workspace/src/index.ts) via `resolveBySession(sessionId)` | Use the returned WorkspaceId. Neither an ungrouped session nor matching names or main directories establish membership. Leave [Workspace sessionIds](../../../../packages/workspace/workspace/src/spec.ts) to DSH |
| Who owns A | Eidolon project row | Look up `workspaceId` by a stable `PlaygroundProjectId` scoped to Host storage. Generate a separately branded ID. Titles, directories, C1 `viewId` and site workspaces cannot serve as keys |
| Which material S2 can read | [Working directory projection](../../../../packages/session/working-directory/src/index.ts) and the [existing read-only Remote](../../../packages/infra/src/train/remote.ts) | Use a live or complete current projection. Verify `workingDirectoryHost`, `workingDirectory` and local permissions. Recheck material by digest on directory change. Keep historical references when files are unavailable |
| What S2 said | DSH session log | Keep native messages, visible tool output, approvals and result references. The link covers the session. Locate a specific decision through its recorded call and project revision |
| Which Artifacts S2 displays | [Session projection](../artifacts/README.md#projection) for message positions, [local saves](#proposals) for manual versions, published versions and site receipts for evidence | Show authorized results, quotes and manual proposals in S2. Linking a project leaves its other results outside the canvas. Layout grants no access |
| Who is doing what | DSH [Goal](../../../../packages/goal/README.md), [Todo](../../../../packages/todo/README.md), [Plan](../../../../packages/plan/README.md) and [Jobs](../../../../packages/jobs/jobs/README.md) | Leave session goals, to-dos, plan mode and jobs on their native lifecycles. Project tasks have versioned acceptance criteria and can span sessions and jobs |
| Whether training finished | Project run reference, [Host order](../../../packages/infra/src/train/runs.ts) and site receipt | Projects retain decisions and ownership. The Host retains tracking evidence. Site receipts establish acceptance, completion and resource use. Closing a view, leaving a session or losing a Job does not establish release |

**The table describes the business design.** The [v1 schema](../../../packages/infra/src/train/projects/schema.ts) defines these tables and determines the actual fields. For example, task keys identify versions, run rows require an experiment version and receipts cover submission, completion or report completion. Resolve Artifacts from existing references first. Follow the [compatibility rules](#runtime) for missing stable identities and publication evidence. Use the schema for released field definitions.

<a id="store"></a>
## Connecting native DSH SQLite

**Scope storage with a Cordis group in the plugin.** The [base configuration](../../../../packages/bundle/base/cordis.patch.yml) uses JSON for workspaces and projection caches. Keep those settings and the session log unchanged. Compose these services in the [Eidolon bundle patch](../../../packages/infra/cordis.patch.yml), following an [existing isolation group](../../../../packages/experimental/session-search/cordis.patch.yml). Target a configurable local file at [`dshPath('data', 'eidolon', 'projects.sqlite')`](../../../../packages/util/home-paths/src/index.ts). Reject `:memory:` in production.

| Group order | Configuration and responsibility |
| --- | --- |
| `cordis:group` | Set `group: true` and isolate the three service keys `storage`, `storageDomain` and `storage.backend.sqlite` in `isolate`. Use distinct entry IDs |
| `@deepseek-ai/dsh-storage` | Mount the native storage service locally. Isolating only `storageDomain` duplicates the form on the outer hub |
| `@deepseek-ai/dsh-storage-domain` | Set `backend: sqlite` in the group. Leave outer `routes` intact. Check the active services and backend when opening the domain. |
| [Eidolon project service](../../../packages/infra/src/train/projects/index.ts) | Register `@deepseek-ai/dsh-storage-sqlite` in the group with `ctx.plugin`. Reuse backend configuration, file permissions, versioning and journal mode. Configure the path once for the database and writer lock. |
| `ctx.storageDomain.open` | Open the [project domain](../../../packages/infra/src/train/projects/schema.ts) once under the writer lock. [Training tools](../../../packages/infra/src/train/project-target.ts) and [side pane Remote](../../../packages/infra/src/train/project-access.ts) check access before sharing the service. Account, Workspace and Session retain their outer services. |

**Why scope the services.** The [domain plugin](../../../../packages/storage/storage-domain/src/index.ts) also supports `routes.eidolon_projects: sqlite`. A [configuration patch](../../../../vendor/include/src/patch.ts) replaces the complete `config`. A missing route selects the default backend. A missing declared backend can prevent the entire facility from mounting. The group preserves existing configuration during installation and removal. Uninstalling retains the database. A path or backend change does not migrate data. Never initialize a replacement when existing data cannot be opened.

**Installation checks.** The [standalone Eidolon workspace](../../../README.md) follows [profile resolution](../../../../packages/boot/app-boot/src/profile.ts). Declare runtime dependencies in the [manifest](../../../packages/infra/package.json) and check installable versions. Verify that `sqlite` is the group's only backend and `ctx.storage.domain` and `ctx.storageDomain` identify one service. Test recovery after reinstall. Events can cross group scopes. Filter by domain, table and current Host lifetime.

<a id="versions"></a>
## Business objects and versions

**One domain with native logical tables.** Declare `eidolon_projects` at `version: 1` using `defineDomain`. Define the tables with `domainTable` and Zod. The DSH [SQLite backend](../../../../packages/storage/storage-sqlite/README.md) owns physical tables, keyed persistence and database versioning. Eidolon defines business fields, references and allowed changes. Use distinct branded IDs across interfaces. The keys below are logical. DSH encodes and decodes each SQLite row.

| Logical table and key | Stored facts | Update rule |
| --- | --- | --- |
| `projects` · `projectId` | `workspaceId`, unique `linkedSessionIds`, `revision`, `headCommitId`, creation request ID and optional import origin | One mutable current row per project. Link edits advance the row revision and preserve task versions. Zero links are valid |
| `commits` · `commitId` | Project content revision with project ID, predecessor, title, archive state, changed object references, operation ID, time and origin | One row per settled change. The first revision may have no tasks. Read title and status from the published revision. Retain previous decisions and references. Browsing and drafts require no write |
| `plan_versions` · `planVersionId` | Plan ID, selected task versions, dependencies and delivery scope | A changed selection creates a revision. Removing an item preserves the task and results |
| `task_versions` · `taskVersionId` | Stable `taskId`, predecessor, objective, input and output definitions, permitted uses, baseline and acceptance criteria | Revise constraints or criteria in a new version. Create a task for an independent question. Preserve the scoring rules behind old reports |
| `experiment_versions` · `experimentVersionId` | `experimentId`, predecessor, `taskVersionId`, hypothesis, method, control, split, program and model versions, evaluation and budget | Revise settings under one hypothesis. A new hypothesis starts a separate experiment. Evaluation or cleaning can record inputs and controls without inventing a training stage |
| `runs` · `runId` | Originating project, session and call, pinned task and optional experiment versions, input digest, resource bounds, recipient, approval reference and idempotency key | One immutable intent per execution. A standalone report can reference only a task. Reconciliation keeps the ID. A rerun has its own ID and approval scope |
| `run_events` · `eventId` | `runId`, prior state reference, site call ID, attempt, state, evidence time, key results and release receipt references | Append evidenced transitions only. Deduplicate site receipts. Omit polls, log lines and per-step metrics |
| `asset_versions` · `assetVersionId` | Origin, owner project, digest, permitted uses, site location and source run for a dataset, model, report or deployment configuration | Reuse authorized references. Imports may lack a run. Changed content gets a new version. Recheck access before reuse |

**Version semantics.** `projects.revision` detects competing writes. `headCommitId` selects visible history. Human-readable task and experiment numbers advance within each stable identity. Every child row carries its owning `projectId`. Address a specific version by a unique Host-issued key. Cross-project references name the source and purpose. A label such as “v2” is insufficient. Domain and SQLite file formats are versioned independently by the domain declaration and DSH backend.

**Recheck a failure.** In A, task T v2 allows one false positive in 200 unconfirmed cases. Experiment E v1 pins T v2 and dataset D7. Run R1 produces a report for candidate model v4. Changing the limit to zero in S1 creates T v3. Returning to R1 from case 47 in S2 still shows a limit of one. Rescoring uses a new experiment version referencing T v3 and a new evaluation run. Reusing results or restoring earlier settings preserves the old records and confers no execution approval.

<a id="proposals"></a>
## Manually saved session proposals

**Proposed addition.** The [native draft](../../../../packages/client/ui-conversation/src/client/contract/views.ts) changes as the user edits. The [session projection](../artifacts/README.md#projection) can recover only results and references actually in the log. Users can save an [exploration proposal](../exploration/README.md#editing) on the canvas and decide later whether to send it to the model. Open a separate session proposal domain under the isolated SQLite backend and the [project service](../../../packages/infra/src/train/projects/index.ts) writer lock. Reuse native validation, logical tables and shutdown. Saving requires no new workspace, synthetic message, layout change or project creation.

| Proposed logical record | Contents and responsibility |
| --- | --- |
| Proposal head | Address by primary session and proposal ID within the Host. Keep the current revision and published version key. Check session access and share with authorized windows for this session. Store window state and personal layout separately |
| Proposal version | Append a unique key, session, proposal ID, parent version key, operation ID, request digest, confirmed constraints and locks, source versions and optional actual message address. For existing tool outputs, site assets and published decisions, keep pinned references and user edits only. Exclude logs, samples and grants |

**Saving and recovery.** Inside the shared write queue, verify the owner, current primary session, expected proposal revision, source access and operation digest. Reuse [single-row publication](#publish). Save an immutable version before publishing the head. Expose only reachable versions. Return an existing version for a repeated operation with the same request. Reject reuse with a different request. Preserve edits and show differences on conflict. On an unknown outcome, inspect the operation and head before retrying. Invalidate authorized views only on publication. A manual save leaves project revisions and model context unchanged.

**Lifecycle.** Existing installations without this domain start with no manual proposals. Report read failures and preserve available message and project sources. Apply the [interruption rules](#concurrency) for an unknown shared backend state. Forks do not copy local versions. Preserve history on archive. Before deleting a session, list its local-only proposals and dependencies. Saving to a project publishes the required confirmed business constraints and source references there. Keep the original proposal version readable and support independent project recovery. Deleting the source session preserves published project versions and confers no permissions over source materials.

<a id="layout"></a>
## Separating layout and business data

**Proposed personal layout.** Native [sidebar persistence](../../../../packages/client/ui-sidebar-right/src/client/persistence.ts) owns tabs and panes. Save manual placement as a preference for one local owner and primary session within the Host. Keep the initial owner-only restriction and resolve identity on the Host. Use automatic layout without writing another user's preferences when unbound, read-only or unable to verify ownership.

| State | Storage and updates |
| --- | --- |
| Canvas identity and initial arrangement | Derive from the session and [authorized Artifacts](../artifacts/README.md#projection). Arrange by first appearance and respect existing placements when adding items. An empty canvas and automatic placement require no writes |
| Manual adjustments | Open a separate layout domain in the [project service](../../../packages/infra/src/train/projects/index.ts) under its existing isolation group, SQLite backend and writer lock. Use a native table with one row per owner and session. Save a layout revision and only adjusted coordinates, sizes and visibility keyed by Artifact and version. Exclude samples, titles, credentials and business state |
| Window state | Zoom, viewport, selection, follow mode, return positions and temporary previews stay in the window. Clear previews on session switch and recheck sources and access when reopening. A message can reveal a hidden item temporarily. Users choose whether to restore it |

**Concurrency.** Preview a drag locally. Submit affected entries and the expected layout revision on release. Serialize first creation inside the service and check before using `put`. Compare revisions in `update` on existing rows. Notify the same owner's windows to reread after commit. Reapply disjoint edits after refreshing. For competing edits to one item, preserve the preview and offer the other window's arrangement or a retry. A layout save preserves project revisions and confirmed task inputs.

**Failure and cleanup.** Installations without layout rows use automatic placement. Report invalid layout records separately and preserve them while allowing the default view. An unknown shared backend outcome requires [suspending reads and writes](#concurrency). Keep layout across archive and disconnect. A fork uses a new session key. Remove restricted content immediately on revocation. Residual IDs grant no access. After confirmed permanent session deletion, clear its layout and unlink separately under the [session lifecycle](../../project/README.md#lifecycle). Retain projects, assets and jobs.

<a id="publish"></a>
## Publishing one decision

The [Domain API](../../../../packages/storage/storage-domain/src/domain.ts) overwrites a key on `put`. Its `update` runs a synchronous transform on one record in the domain queue. `deleteMany` covers deletions within one table. There is no general multi-table write transaction. **Persist immutable records first. Publish by changing a single project row. Readers follow that row.** This governs visibility. A crash can leave unpublished records.

1. **Check the request.** Read `revision` and `headCommitId` from the authorized project. Check actor, workspace, links, versions and inputs. Bind operation ID to project and request digest. Return an existing result for a published retry. Reject reuse with other inputs.
2. **Stage candidates.** Give each candidate a fresh key. Persist validated rows in dependency order with `table.put` and the `commits` row last. Reuse [C1 validation](../../../packages/infra/src/train/record.ts) and [plan rules](../../../packages/infra/src/train/plan.ts). One Host service mediates writes. Serialize key checks with insertion and accept an existing key only for identical content. Two proposals for T v3 require distinct physical keys.
3. **Publish.** In the pure `projects.update` transform compare row revision, previous pointer and required links. On match replace the pointer and increment the revision. Retain the view and draft and refresh differences on conflict. For creation serialize checks on request, origin and key, then use one `projects.put` for the first revision and optional first link. Never overwrite an existing project through `put`.
4. **Read and notify.** Walk predecessors from the published pointer and resolve the latest published version of each object ID. Verify ownership, reference type and reachability. Halt on missing records or cycles. Every row emits [`domain/changed`](../../../../packages/storage/storage-domain/src/events.ts). Only committed `projects` rows invalidate user views. Use [native resource subscriptions](../../../packages/infra/src/client/resource.ts) to notify authorized clients. Table order, maximum number and timestamps cannot establish publication.
5. **Recover and clean up.** Recover published history only. Interrupted and conflicting candidates remain invisible. Exclude writers and in-flight operations and traverse every project, history, import and cross-project reference before cleanup. Use `deleteMany` per table only for unreachable rows unrelated to pending execution. Preserve uncertain records. Local cleanup leaves Infra assets intact.

### Links and derived indexes

A holds `[S1, S2]` and B holds `[S2, S3]`. Unlink S2 from A with one revision-checked `update` to A. Return current state when a repeated action already holds. The native session list and B remain intact. Create sessions through [Session Controller](../../../../packages/api/session-controller/src/commands.ts) with `workspaceId` before linking. On link failure preserve the session and retry the link separately.

Derive workspace and session lookups from `projects.entries()`. Rebuild current task, experiment, run status, open runs and operation deduplication indexes from published versions. Cache by project row revision, invalidate on commit and check again on reconnect. Verify access and membership before returning lists. Avoid duplicate membership lists, run status tables or index files.

<a id="runtime"></a>
## Run recovery and storage size

**Record intent before dispatch.** Submit only a published `runs` record covered by [DSH approval](../../../packages/infra/src/train/approval.ts). Recheck recipient, scope, links, pinned inputs and project exclusion before dispatch. Reconcile uncertain requests by site, project, run and original call. Do not resubmit on missing evidence or assumed site idempotency.

| Event | Persistence and recovery |
| --- | --- |
| Acceptance or state change | Save evidenced `run_events` and deduplicate by site event ID or verified call, attempt and state. Late observations preserve terminal states. On a competing edit, reload the current project, recheck the original run and publish its receipt while retaining concurrent decisions |
| Completion or stop | Publish outcome, artifact references and terminal state together. Check training, reload, acceptance and release independently. A missing Job prompts reconciliation. Keep stop requests pending without termination evidence |
| Host restart or another session viewing | Derive pending runs from published intents and events. Restore tracking under the original owner via [Jobs and orders](../../../packages/infra/src/train/runs.ts). Other sessions see authorized status only. Replay and inspection start no jobs |
| Revert a decision | Use the historical source, preview differences and stale dependencies and publish a new decision. Keep original history. Existing runs, live endpoints and site resources remain unchanged |

**What remains outside the database.** Project rows, versions and receipt summaries live in Storage Domain. Keep the order and result handoff required by the [C1 launcher](../../../packages/infra/train/launch.py) until reconciliation. These serve process handoff and recovery only. Add no project JSONL, revision files or duplicate run history. Keep credentials in Connect. Retain large datasets, weights, checkpoints, detailed logs and batch reports at authorized locations or on Infra. Pin site, path, digest and purpose.

**Size follows record count.** [`open`](../../../../packages/storage/storage-domain/src/index.ts) calls `loadAll` and validates every row. Paging reduces transfer volume but leaves startup memory unchanged. A dataset of 100,000 samples adds version metadata and aggregates only. Measure cold start, peak memory, write latency and rebuild time against project counts, history depth and run rates. If history exceeds measured budgets, evaluate separating cold data into independently opened domains while retaining references and recovery checks.

**Upgrade and backup.** Use DSH `version` and `compatibleVersions` only when the new schemas accept all older rows, including unpublished ones. Quiesce and back up before incompatible changes. Migrate to a new domain version or domain and verify counts, references and scoring before cutover. Leave the physical format to the backend. Close domain and backend before a consistent database backup with any required journals. Verify references, site identity and outstanding runs on restore.

<a id="concurrency"></a>
## Concurrency and interruption

**One writer per backing store.** The queue serializes updates within one Domain instance. Separate contexts retain separate snapshots even in one process on the same path. If both read A at revision 1 and link S2 and S3 independently, the second write can overwrite the first. SQLite has the same limitation.

- Route windows, sessions and tools through one Host service. Ensure the parent exists and acquire [`withFileLock`](../../../../packages/util/atomic-write/src/index.ts) on the canonical database path before opening the business domain. Use `ctx.effect` to stop admission, drain writes, unsubscribe, close the domain and release the lock. The [SQLite plugin](../../../../packages/storage/storage-sqlite/src/index.ts) can open its connection earlier. Only cooperating domain writers are covered. Verify the holder and previous state after an unexpected exit.
- Writers must share a lock derived from the canonical database path, one host and one PID namespace. SQLite write locks cannot refresh another instance’s memory. On contention preserve drafts and direct users to the existing Host. Block concurrent hosts when exclusive ownership of shared storage cannot be verified. Other DSH lifecycles remain unchanged.
- Within one instance, the first edit of A from S1 or S2 advances its revision. The other draft stays available for comparison. Show a newer-version hint without navigating away from history. Recheck workspace membership before writing and returning results. Suppress stale links on change pending review.
- Apply [strict reads](../../../../packages/storage/storage-domain/src/spec.ts) to authoritative data. Fail on unsupported versions or damaged records without skipping or initializing an empty table. On `unknown-state` suspend reads and writes, reopen the backend and domain and verify durable revisions, links and open runs. Never resubmit work on an uncertain outcome.

<a id="access"></a>
## Access and execution

| Action | Host checks and effects |
| --- | --- |
| List projects or sessions | Start with owner-only access. Filter by connection, workspace and session access before returning names or summaries. Apply the same checks to search, counts and notifications. Use native selection without a binding. Discovery never creates or wakes an agent |
| Preview or read details | Allow authorized summaries and link lists for unlinked projects. Recheck an existing version link for read-only access in the current workspace without restoring links. Confirm relevant links and purposes before model reads, cross-project references or task writes. Return to the original workspace for another scope. Disallow cross-workspace links |
| Link, unlink or edit | Verify actor, workspace, project and session in explicit Eidolon management actions. Task edits also need a valid link, explicit target and expected revision. Recheck each time. Block new edits on loss of access, regrouping, archival or revocation |
| Reference a version from B in A | Require read access to both, write access to A and authorization for B’s intended use. Pin source project, version, digest and purpose. Recheck on read and submission. Validate training, self-test and acceptance groups across projects. Suspend new dependent runs on uncertain origin or lost access |
| Send to model | Send editable user references or use recorded results of explicit tool reads. Keep [`presentationMeta`](../../../packages/infra/src/train/output.ts) for UI navigation. Messages and tool output follow session visibility. Owner-only Remote checks cannot hide text already in the transcript |
| Submit, track or stop | Bind [native approval](../../../packages/infra/src/train/approval.ts) to the call, initiating session, one project, pinned inputs and recipient. Recheck before dispatch and persist intent first. Keep the initiating session, project and run IDs, site order and call ID. Reuse the initiating session’s Job. Other sessions can inspect authorized status. Route cancellation through the owner or an independently approved recovery path |

**Unlink after approval.** Invalidate unused confirmation before dispatch. Once submitted or uncertain, keep receipts on the originating project. Allow reconciliation and cleanup after archival. Merge receipts idempotently by project and run, validating transitions and preserving concurrent link changes. Never deliver to the currently viewed project. Site receipts determine termination and charges. Session archival follows [DSH activity checks](../../../../packages/jobs/jobs/src/archive-admission.ts).

**Cleanup.** Retain records on disconnect, `session/disposed` or temporary invisibility. Suspend mismatched links after regrouping or workspace removal. Let the owner verify identity in recovery and clean up stale links individually. Before reassignment verify outstanding jobs, asset access and new membership. Select eligible sessions again. No DSH session or worktree deletion is required.

**A preview grants no authority.** Suppose S2 asks to “save this version” while viewing B. If the sent target A conflicts with that instruction, ask whether to save a reference to B’s rule in A or edit B itself. Stay read-only until clarified. If another window has unlinked A from S2, the original window cannot submit the stale draft.

<a id="legacy"></a>
## C1 compatibility and import

1. **Identify the source.** [Preflight](../../../packages/infra/src/train/legacy.ts) resolves the local working directory from the native session projection. The [C1 reader](../../../packages/infra/src/train/record.ts) checks `.eidolon/project.jsonl`. Reject links, damaged records and oversized files. Source identity includes the original UUID and canonical path. Hash the contents separately. Copying a directory cannot copy execution rights.
2. **Confirm scope.** Only the owner can initiate import in the current workspace. Inventory plans, briefs, standards, baselines and excluded executions. Block on unresolved calls. Exclude standards that need omitted results. Stop other legacy writers and review the inventory before confirming. Import submits no work, carries over no approval and transfers no volume.
3. **Publish.** The [project service](../../../packages/infra/src/train/projects/store.ts) checks the source UUID in the write queue. An identical source returns its existing project. A different workspace, path or digest conflicts. Assign a new project identity. Store the decisions in their original order in existing tables. Reconstruct and verify the history, recheck the directory, digest and permissions, then publish the project and current session link in one row. Interrupted candidates remain hidden.
4. **Continue.** Current tools on the same Host stop writing to the imported legacy record. The original file and links remain available. Historical runs, approvals, orders and volumes keep their original identity. Treat later edits through old clients as divergence. Transferring complete runs would require checks of the original Host, order, call, scoring criteria and release. Keep unverified sources read-only.

<a id="delivery"></a>
## Delivery and verification

| Increment | Required observation |
| --- | --- |
| Verify the SQLite domain and publication | Test installed activation, disable and reinstall while preserving native workspace and session storage. Check four links, history reachability, repeat import, wrong routing, competing versions, second instance, corruption and interruption. Check for unexpected project JSON or version files |
| Connect tools and pane | In Web and Desktop preview B in S2 and return to A with draft and target intact. Follow task, experiment, run and asset links and trace a failure back to its versions. CLI and SDK specify the project on the same Host. Offer a supported entry for missing membership and keep standalone C1 usage |
| Verify real execution after integration | Submit once to A through connected Infra. View B in S2 and A in S1. Unlink, disconnect and recover. Reconcile the transcript, project revision, Job, site order, artifacts and release. No additional submission and no A results in B |

**Verification scope.** Check legacy directories and workspace projects using the installed plugin. Create two projects and three sessions through the DSH SDK, submit evaluation and training from the shared session and inspect results in another. Resume the original call after restart and check task and experiment references, assets and release receipts by project. Power-loss tests and full execution-history migration remain open.
