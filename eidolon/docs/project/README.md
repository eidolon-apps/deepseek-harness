# Playground projects and DSH sessions

English | [中文](README.zh.md)

[Charter](../README.md) · [Side pane mockup](../playground/README.md#views) · [DSH integration](../architecture/README.md#navigation)

## Summary

In the Support workspace, Service quality and Escalation can share a directory and a review conversation. Each keeps its own tasks, versions and results. **Opening a project selects what you see. Links help you find it again. The target you send selects where to write.** The table below distinguishes available features from goals. [Legacy directory records](../architecture/persistence/README.md#legacy) require separate migration.

## Contents

- [What each choice means](#objects)
- [Find a project and continue](#resolve)
- [Two projects and three sessions](#links)
- [Tasks, experiments and assets](#assets)
- [Follow a failure to another project](#journey)
- [Leave, resume and clean up](#lifecycle)
- [Acceptance checks](#checks)

-----

<a id="objects"></a>
## What each choice means

A [DSH workspace](../../../docs/user/guide/index.md) organizes folders, environments and sessions. A workspace on one host can contain many Playground projects. Each project has its own identity and one owning workspace. A session belongs to at most one workspace and may be ungrouped. Arrows show membership. Dashed lines show editable links.

```mermaid
flowchart LR
  W["DSH Workspace"] --> A["Project A"]
  W --> B["Project B"]
  W --> S1["Session S1"]
  W --> S2["Session S2"]
  W --> S3["Session S3"]
  A -.- S1
  A -.- S2
  B -.- S2
  B -.- S3
```

| User choice | What it owns | When to use it |
| --- | --- | --- |
| Workspace | DSH environment, folders and session grouping | Use native navigation to change environments. Workspaces with the same directory remain distinct |
| Project | Eidolon tasks and results delivered, reviewed and archived together | Split quality and escalation if they ship independently. Keep the project for a change of training method |
| Session | DSH messages, calls, approvals, draft and attachments | Start a fresh conversation to change context. Continue one project or compare several in the same session |
| Task | One measurable question in a project, such as extracting refund promises | Use a separate task for tracking numbers, a revision for new refund criteria and an experiment for another teacher |
| Playground | Inspect projects, links and evidence beside the main conversation | Expand a case, filter or preview a project to change the view. Keep input and approvals in native chat |
| Infra workspace | Calls, volumes, models and services at a site, account and environment | Connect supplies identity. Pin the recipient on each execution. Changing DSH workspaces leaves resources in place |

**Which project?** The [DSH workspace guide](../../../packages/workspace/workspace/README.md) calls a native session group a project, identified by `WorkspaceId`. Keep Workspace in the native sidebar and put the Projects list in Playground. Cross-surface confirmations show “Workspace Support › Project Service quality”. People can start chatting and choose a project at first save.

**When should work split?** If quality and escalation share an acceptance decision and release, start with two tasks in one project. If they have independent delivery, owners or archival, suggest separate projects. The agent explains why and which materials are affected. The user decides. Directory, dataset size and session count cannot determine the split.

| Area | Available today | Next |
| --- | --- | --- |
| Entry and views | Create projects, manage links, find sessions and browse history in the pane. Add a separate write target to the editable draft. | Preview materials and intended uses for cross-project references. Offer to remove invalid links. |
| Records | Multiple projects share a directory. The [SQLite domain](../architecture/persistence/README.md#versions) retains versions. Import checked decisions, compare versions and cite an authorized standard or report. | Preview and submit new decisions based on past versions. Migrate execution histories with verifiable identities and destinations. |
| Execution | Separate approvals for reports, example review and classifier training. Show the student's internal performance separately from held-out checks. | Extend actions based on site capabilities, independence of evidence and actual constraints. |

-----

<a id="resolve"></a>
## Find a project and continue

**Start with allowed resources.** In the current workspace an explicit historical link takes precedence over the last view in this window. If the link fails, show the reason and offer a new choice. Recency and name similarity only affect sorting.

| Arrival | Interface and default action |
| --- | --- |
| No workspace or ungrouped session | Keep the native picker and ordinary chat. Offer to select a workspace and open a session there. A matching path cannot establish membership |
| No projects | Discuss, inspect existing material or create a project directly. At first save suggest a name, workspace and optional session. Confirm together or create an empty project and link later |
| No links | Show workspace projects with search, preview, link and create actions. Declining a link keeps ordinary chat available |
| One link | Show the overview, open decisions and recent results. Name the project and version before editing |
| Several links | Show linked projects first, then the rest of the workspace. Include names, recent results and pending decisions. Allow read-only comparison and clarify ambiguous edits |
| Continue from a project | Select a project in the bound session’s pane. Choose a linked session, link the current one or start a session here. Without a binding, open a session through DSH navigation first |
| Duplicate names, lost access, legacy data or failed read | Distinguish duplicates by purpose and short ID. Hide inaccessible names and counts. Retry failures and offer read-only review or import of legacy records |

<a id="links"></a>
## Two projects and three sessions

The [side pane mockup](../playground/README.md#views) uses this example. S2 appears once in the native sidebar. Both projects lead back to the same conversation. Project lists show only authorized session summaries.

| Support | A · Service quality | B · Escalation |
| --- | --- | --- |
| S1 · Define refund promises | Linked | Unlinked |
| S2 · Review refund promises | Linked, target for this edit | Linked, reference only |
| S3 · Check escalation rules | Unlinked | Linked |

- **View B.** Opening B from S2 previews it. The composer still shows A as the target. To edit B, select it explicitly and review retained references and invalidated confirmations. The draft stays in S2. Ordinary chat needs no target.
- **Link.** Manage links opens the same list from either end. Confirm a named pair, workspace and effect. Repeating a link adds no duplicate. DSH creates a new session first. Retry a failed link in that session.
- **Send and save.** Each change targets one project. Others can supply permitted version references. Clear the target after completion or cancellation. For “change both”, preview two diffs, confirm and report each independently. Keep one conversation.
- **Unlink A and S2.** Show affected draft references, pending actions and running jobs first. S2 remains in B and S1 remains in A. Removing the last link is allowed. Empty projects and unlinked sessions remain usable. Sent messages remain in history. Recheck access before reading again.
- **Separate sensitive material.** Links do not copy history to other sessions. Material already sent in S2 can remain in its model context across project switches. Start a new session with only confirmed references for independent context.

-----

<a id="assets"></a>
## Tasks, experiments and assets

**Decide what to answer before deciding to train.** The project overview shows tasks, pending decisions, live work and recent deliverables. Open a task for data, experiments, evaluations, models and deployments. A versioned output links back to the tasks and evidence behind it. Put reports and export first when training is unnecessary.

| Decision | Record or reference | What stays fixed |
| --- | --- | --- |
| Check policy and escalation together | A plan groups selected tasks and dependencies. Each independent question has a task. A task revision fixes inputs, goal, criteria and deliverable | Deselecting neither deletes nor stops work. A criteria change creates a revision and affects dependent results only |
| Change teacher or try LoRA | Under the same task revision, record an experiment with a hypothesis, fixed baseline and allowed differences. An experiment may have multiple runs | Chat, teacher, student and judge are distinct roles. Changing chat models leaves experiments and production unchanged |
| Rerun or reconnect | Record a new execution as a separate run with its authorization. Reconcile the original call on reconnect. Track site retries under that run | Checking status consumes no new execution approval. Recheck scope after a data, program or method change |
| Reuse data, reports or models | Link versions, permitted uses, sources, digests and locations. Accept an imported model without training history and label its external source | Keep sensitive conversation content separate. Avoid rankings across incompatible samples or scoring rules. Require loading evidence before offering trials |
| Try, batch or release | Record the actual model revision per trial, batch and deployment. Bind endpoints to audience, lifetime and rollback revision | Saving a model creates no service. Rollback changes the serving target while preserving evaluation and release history |

**Selection has three scopes.** Filtering and marking errors affect this view. After preview, adding a reference changes this session’s draft only. Task choices confirmed in conversation and saved to the project are visible on the next read in other sessions. Compare revisions on concurrent edits. Preserve unsaved changes in the stale session and review differences before writing again. Browsing history leaves current work untouched.

**Comparisons and references.** Compare two published versions in one project to identify changed results. Closing the comparison leaves the draft intact. To cite another project's standard, link the session to both projects and select the source version, destination and purpose. Later revisions of the source do not change that choice. Hide unavailable sources after a required link is removed. Existing conversation text retains its original visibility.

-----

<a id="journey"></a>
## Follow a failure to another project

1. **Set criteria in S1.** Task v2 in A distinguishes a promised refund from a completed one. Evaluate existing predictions if available and save the report in A.
2. **Diagnose in S2.** Link A and open self-test set D7. Candidate v4 raises field accuracy from 92% to 96% but false positives go from one to four in 200 unconfirmed cases, over the limit of one. Keep v3. The regression list alone can complete the work.
3. **Consult B in S2.** Ask whether such promises require escalation, link B and cite an allowed rule version. Save the diagnosis only in A. Case 47 stays in self-test. For improvement, use approved training material for teacher examples and review them before approving student training.
4. **Edit rules in S3.** Switch explicitly from B’s list to S3 with a confirmed rule reference. S2’s draft stays in S2 and grants no access to A. Return to S2 to continue the draft and recheck the target.

-----

<a id="lifecycle"></a>
## Leave, resume and clean up

| Action or event | Lifetime and recovery rule |
| --- | --- |
| Collapse the pane or close the page | Release hidden subscriptions and transient samples. Keep saved revisions, the owning draft session and remote execution. Recheck targets before fetching |
| New session, fork or compaction | New and forked sessions have distinct identities. Recheck historical links preserved by DSH. Forks inherit no membership or approvals. Compaction leaves existing links intact |
| Directory change or regrouping | Recheck material and draft references on directory change. Disable mismatched links and pending targets after regrouping. Confirm cleanup or reconnection. Never transfer projects by path |
| Archive session | Follow [DSH archive rules](../../../packages/api/workspace-controller/README.md). Stopping S2 can affect jobs in A and B. Hide archived sessions by default, retain links and revalidate on restore. Verify termination and release separately at the site |
| Rename or remove workspace | Renaming preserves identity. Removal keeps DSH sessions and folders. Projects await owner verification of original identity, resources and new membership. Adding the same folder does not reclaim them |
| Move a folder, copy a project or switch worktrees | Old links do not follow automatically. Show verified history and missing dependencies. Copies can retain the same remote volume identity. Require a new project identity and explicit imports before independent use |
| Disconnect, change accounts or lose access | Mark unresolved status as pending. Clear restricted content and stop old requests on revocation. Reconcile receipts at the original site. Never resubmit an unknown call automatically |
| Task completion or project archival | Distinguish success, failure, user stop and insufficient evidence. List active runs, endpoints and referenced assets before archival. Remove the project from frequent items and keep read-only history, run checks and service shutdown available. Restore the same history after verifying the folder, identity and asset availability |
| Remove records or remote resources | Confirm local records, host orders, volumes, models and services separately with dependencies. Defer deletion on unknown status or missing access. After unlinking, identify remaining active or billable resources |

-----

<a id="checks"></a>
## Acceptance checks

| Check in DSH | Required observation |
| --- | --- |
| Two projects with the same name in a folder and another workspace at that path | IDs distinguish them. A path grants no access. Two explicit imports of one C1 record create one project |
| Build the four links, restart, inspect both directions and unlink A from S2 | Three native sessions remain. A retains S1 and B retains S2 and S3. Job and sent message counts stay unchanged |
| One session reads history while another changes criteria | Keep history visible, reject stale writes and exclude outdated evidence from the new verdict |
| Reopen the pane at case 47, then preview another project | The original composer retains attachments and unsent text. Late responses and pending appends cannot enter the new project |
| Reject training, reload, fork, change accounts and return | Project history remains checkable. No new remote call appears. Recheck scope and recipient for a new execution |
| Test closing, reconnecting and stopping separately | Observe subscription release, original call recovery, stop receipt and usage separately. Endpoints outlive the view |
