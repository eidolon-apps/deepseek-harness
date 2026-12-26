# SQLite storage and versioning for Playground

English | [中文](README.zh.md)

[Training architecture](../README.md) · [Link example](../../project/README.md#links) · [Side pane](../../playground/README.md#views)

## Summary

**Current integration.** In a workspace, Playground uses DSH Storage Domain and native SQLite for projects, session links, tasks, experiments, runs and versions. DSH owns workspaces, session logs and Jobs. Infra executes work and stores large artifacts. Cross-project references, restoring decisions and explicit C1 imports are planned.

## Table of contents

- [Identities and authoritative records](#identity)
- [Connecting native DSH SQLite](#store)
- [Business objects and versions](#versions)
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

**Naming and dependencies.** In the DSH [workspace guide](../../../../packages/workspace/workspace/README.md), project means a session group. Keep `WorkspaceId`, `SessionId` and `PlaygroundProjectId` distinct. Eidolon rows reference the first two. Keep project IDs out of native `sessionIds` and avoid adding fields to sessions. `findByMainDirectory` can return multiple workspaces. The first result from `resolveByPath` cannot establish ownership.

| Question | Authority | Decision |
| --- | --- | --- |
| Who owns S2 | [Workspace registry](../../../../packages/workspace/workspace/src/index.ts) via `resolveBySession(sessionId)` | Use the returned WorkspaceId. Neither an ungrouped session nor matching names or main directories establish membership. Leave [Workspace sessionIds](../../../../packages/workspace/workspace/src/spec.ts) to DSH |
| Who owns A | Eidolon project row | Look up `workspaceId` by a stable `PlaygroundProjectId` scoped to Host storage. Generate a separately branded ID. Titles, directories, C1 `viewId` and site workspaces cannot serve as keys |
| Which material S2 can read | [Working directory projection](../../../../packages/session/working-directory/src/index.ts) and the [existing read-only Remote](../../../packages/infra/src/train/remote.ts) | Use a live or complete current projection. Verify `workingDirectoryHost`, `workingDirectory` and local permissions. Recheck material by digest on directory change. Keep historical references when files are unavailable |
| What S2 said | DSH session log | Keep native messages, visible tool output, approvals and result references. The link covers the session. Locate a specific decision through its recorded call and project revision |
| Who is doing what | DSH [Goal](../../../../packages/goal/README.md), [Todo](../../../../packages/todo/README.md), [Plan](../../../../packages/plan/README.md) and [Jobs](../../../../packages/jobs/jobs/README.md) | Leave session goals, to-dos, plan mode and jobs on their native lifecycles. Project tasks have versioned acceptance criteria and can span sessions and jobs |
| Whether training finished | Project run reference, [Host order](../../../packages/infra/src/train/runs.ts) and site receipt | Projects retain decisions and ownership. The Host retains tracking evidence. Site receipts establish acceptance, completion and resource use. Closing a view, leaving a session or losing a Job does not establish release |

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

1. **Identify.** Current [`Project.read(folder)`](../../../packages/infra/src/train/record.ts) reads `.eidolon/project.jsonl`. Its UUID and canonical path determine `viewId`. Copies can share a UUID, orders and volumes. Check historical links through the original reader. Detecting a record only offers import.
2. **Preflight.** The owner selects workspace and source. Verify original Host, directory, UUID, `viewId`, complete digest, plan and orders. Quiesce old writers and reconcile open training and reports. Block partial imports on damage, conflicting identity, uncertain submission or possible legacy writes.
3. **Import.** Use the old reader to map briefs and plans to `task_versions` and `plan_versions` and reports and training orders to `runs` and `run_events`. Mark missing experiment evidence as legacy. Preserve scoring, run numbers, digests and site volumes. Trace records by original UUID, Host and sequence. Check counts, versions and references and reread the source digest. Publish one project row so failures expose no partial history. Deduplicate by original Host and UUID. Flag changed paths or digests. Assign clones a fresh identity for separate orders and volumes.
4. **Cut over.** Write only to the new project. Preserve the legacy file and keep legacy links read-only. Isolate [C1 directory summaries and automatic resumption](../../../packages/infra/src/train/index.ts). Resolve new context through confirmed references and original run ownership. Flag divergent legacy edits. Freeze new writes and check new runs before rollback. Old clients can read only the original history.

<a id="delivery"></a>
## Delivery and verification

| Increment | Required observation |
| --- | --- |
| Verify the SQLite domain and publication | Test installed activation, disable and reinstall while preserving native workspace and session storage. Check four links, history reachability, repeat import, wrong routing, competing versions, second instance, corruption and interruption. Check for unexpected project JSON or version files |
| Connect tools and pane | In Web and Desktop preview B in S2 and return to A with draft and target intact. Follow task, experiment, run and asset links and trace a failure back to its versions. CLI and SDK specify the project on the same Host. Offer a supported entry for missing membership and keep standalone C1 usage |
| Verify real execution after integration | Submit once to A through connected Infra. View B in S2 and A in S1. Unlink, disconnect and recover. Reconcile the transcript, project revision, Job, site order, artifacts and release. No additional submission and no A results in B |

**Evidence.** Temporary experiments used real DSH storage packages and Cordis with simplified records. Five tables exercised competing publications, recovery with unpublished rows and same-key overwrite risks. An eight-table experiment used native patch parsing and loading to unload and remount the isolated group under both JSON-only and SQLite-enabled parents. After reopening, task T was at v3 and run R1 still referenced T v2. The parent workspace and its three session memberships were unchanged. Tests resolved locally built modules. Full business validation, package installation, power loss, live sessions and Infra still need the checks above.
