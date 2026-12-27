# Sessions, Playground and artifacts

English | [中文](README.zh.md)

[Development plan](../README.md#next) · [Chat and canvas](../playground/README.md#collaboration) · [DSH integration](../architecture/README.md#navigation)

## Summary

**Each main DSH user session has one Playground.** Chat records the conversation in order. The canvas gathers the work it produces. Open a report from its message, select two examples on the canvas and ask a follow-up in the same conversation. Switching sessions switches both views. A project lets several sessions contribute to work that needs a lasting record.

This page describes the product design. The [current plugin](../../packages/infra/README.md) already supports project links, targets and result navigation. The canvas, artifact references and restoration rules below are design goals. [Legacy directory records](../architecture/persistence/README.md#legacy) require explicit migration.

## Contents

- [What each choice means](#objects)
- [Start with a conversation](#resolve)
- [From exploration to a proposal](#proposal)
- [One artifact, two views](#artifacts)
- [Two projects and three sessions](#links)
- [Tasks, experiments and assets](#assets)
- [Follow a failure to another project](#journey)
- [Leave, resume and clean up](#lifecycle)
- [Acceptance checks](#checks)

-----

<a id="objects"></a>
## What each choice means

A [DSH workspace](../../../docs/user/guide/index.md) groups sessions and can host many projects. A session belongs to at most one workspace and may be ungrouped. Each project has one owning workspace on one host. Here, three sessions have three canvases. Four editable links connect the sessions to two projects. The first canvas shows the original report and the second references the same version.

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
  S1 --> P1["Playground 1"]
  S2 --> P2["Playground 2"]
  S3 --> P3["Playground 3"]
  P1 -->|source| R["Artifact · report v1"]
  P2 -.->|read only| R
```

| User choice | Responsibility | When to use it |
| --- | --- | --- |
| Workspace | DSH environment, folders and session grouping | Use native navigation to change environments. Workspaces with the same directory remain distinct |
| Session | DSH messages, calls, approvals, draft and attachments | Start a new context, continue one project or compare several. Agent subtasks contribute results to the initiating conversation |
| Playground | One canvas for this session, initially empty, with zero or more artifacts | Open it on demand. Zoom, arrange results side by side or go back to the message that produced one |
| Artifact | One identifiable work product, such as a proposed plan, data preview, training curve or evaluation report | Open the same work in chat and on the canvas. Check its version and evidence before quoting or reusing it |
| Project | Optional grouping for tasks and outputs delivered, reviewed and archived together | Link several sessions to one project. Switch the project being reviewed while keeping the same conversation and canvas |
| Task | One measurable question in a project, such as extracting refund promises | Use a separate task for tracking numbers, a revision for new refund criteria and an experiment for another teacher |
| Infra workspace | Calls, volumes, models and services at a site, account and environment | Connect supplies identity. Pin the recipient on each execution. Changing DSH workspaces leaves resources in place |

**Which project?** The [DSH workspace guide](../../../packages/workspace/workspace/README.md) calls a native session group a project, identified by `WorkspaceId`. Keep Workspace in the native sidebar and put the Projects list in Playground. Cross-surface confirmations show “Workspace Support › Project Service quality”. People may save an idea in the session and choose a project when publishing to it.

**When should work split?** If quality and escalation share an acceptance decision and release, start with two tasks in one project. If they have independent delivery, owners or archival, suggest separate projects. The agent explains why and which materials are affected. The user decides. Directory, dataset size and session count cannot determine the split.

-----

<a id="resolve"></a>
## Start with a conversation

**“Can you tell whether a customer was promised a refund?”** The agent can first propose how to distinguish a promise from a completed refund. That proposal belongs to this conversation. The user can refine it, take it away or stop here. Opening the canvas requires no project or compute allocation.

| Situation | Interface and default action |
| --- | --- |
| No session | Open or start a conversation through DSH. An ungrouped session can discuss and display proposals. Choose a workspace before linking a project |
| First useful result | Offer a named action in the originating turn, such as “Review refund criteria”. Open that artifact in this session’s canvas. Respect an explicit close |
| First task save or request for durable execution, no links | Offer “Link an existing project” and “Create a project” in chat. Preview the workspace, name, session and material to save. Confirm the link and target before saving. Declining leaves the proposal available |
| One active link | Default new ordinary messages to this project and offer discussion for just this turn. See [draft exceptions](../playground/README.md#linking) |
| Several active links | Discuss freely. Before a change, choose one target for this message. Browsing, references and earlier turns never decide the target |
| Continue from a project | Preview its results and allowed sessions. Explicitly resume a session, link the current one or start a fresh one. A new link adds no historical cards to the canvas |
| Duplicate names, lost access or failed read | Distinguish duplicates by purpose and short ID. Hide inaccessible names and counts. Offer retry. Keep a failed historical link visible as unavailable |

**Project writes and execution are separate decisions.** Recheck the target and revision before a write. If a message lacks a target, let the user send a targeted confirmation in the native composer. Keep the original message intact. Saving in the session, publishing to a project and authorizing remote work each have their own scope. Review the site, inputs, resources and stop conditions before execution.

-----

<a id="proposal"></a>
## From exploration to a proposal

**A proposal is an editable artifact.** Start by [exploring scenarios or methods](../capabilities/README.md#discovery) or simply ask for a refund promise check. When editing a proposal, show changes from Chat and direct selection against the version the user opened. With multiple proposals, clarify which one “change this” refers to. Viewing another card preserves the proposal being edited.

| User action | What persists | Effect on other objects |
| --- | --- | --- |
| Browse scenarios or methods | Searches, filters and highlights stay in the window. Applying a choice updates an editable draft | Creates no duplicate session, project, task or job. Cancel a preview to restore the original choices and text |
| Edit the proposal | The draft retains locks and unresolved questions. The agent may propose alternatives and identify conflicts | Suggestions preserve locks. If another window has saved changes, compare the two versions and preserve unsaved edits |
| Confirm a session save | Create a fixed, reopenable version in this session, even with unresolved requirements | Show it as unsent on the canvas and near the composer. Omit return to message when there is no source. Saving creates no project version and calls no model |
| Bring into Chat | Preview a version and allowed content, insert them into the composer and record a citation only when the user sends | Remove the citation before sending if desired. Later edits preserve the version in the message. The agent reads authorized records before proposing changes |
| Save to a project | Preview the destination, source version, new or revised tasks, evidence and differences. Publish after validation | Project plans organize scope and task versions. Further session edits stay local until published again. Reuse across sessions requires an authorized version |
| Try another method | Derive a new proposal from a report or candidate and preserve its source, comparable criteria and data restrictions | Saving a proposal creates no run. A different hypothesis merits another experiment on the same task. Forecasting next month's refund volume needs its own task, sample unit and criteria |

**Example.** Candidate v4 in the review session comes from the session that defined refund promises. Try another method, preserve the extraction rules and save DPO with its missing data as session proposal version 1. Explicitly switch to SFT and save version 2. Both versions remain available. Candidate v4, the report and evidence for case 47 stay unchanged. Publish only the confirmed scope of version 2 to the service quality project. Even a single default project never implies publication or training authorization. See [architecture and permissions](../architecture/README.md#exploration).

<a id="artifacts"></a>
## One artifact in two views

[Monostate images 03 and 10](../references/monostate/README.md#comparisons) show preprocessing progress with three artifacts in both views. Image 11 still shows early curves at delivery. The [demo at 00:17 and 00:42](../references/monostate/demo/README.md#timeline) separates preparing samples from seeing a job ID. These observations inform how Eidolon presents progress and history. Session ownership is an Eidolon design choice.

**Several messages can reference the same version.** The canvas places that version once. “Back to message” returns to the turn that opened it. “Original discussion” leads to the source if authorized. See [artifact identity and locations](../architecture/artifacts/README.md#identity).

| Moment | Chat and canvas behavior | What survives |
| --- | --- | --- |
| First appearance in Chat | Show a named card in the turn that produced or cited the artifact. Open that exact version on the canvas | Keep stable identity and source session. Each real generation or citation retains its turn. A manual save can have no message yet |
| Progress | Refresh the same progress view as the site reports changes. Keep earlier statements in chat. Distinguish “at this turn” from “current status” | One run can yield separate artifacts for training, evaluation and the model. A progress update creates no new report version |
| Revision | Confirming revised criteria or publishing a revised report preserves the previous version. Offer to compare it with the new one | A historical card opens its exact version. A missing version stays unavailable. A new execution has its own run identity |
| Follow-up | Go to the source message, or select rows and preview a question in the current draft. Show the version, allowed rows and what the model will see | Navigation keeps the draft intact. Only sending records the selected reference in chat. Panning, selection and layout stay outside model context |
| Reuse elsewhere | Choose an authorized fixed version and an explicit destination. The receiving canvas shows a read-only reference at its own position | Preserve the original source when referencing it again. Neither a chain of copies nor a transfer of approvals is needed. To change it, create a new proposal with a source reference |
| Hide or lose access | Hiding a card removes its placement. Reopen it from its message if still permitted. Show an unavailable reference when access or evidence is missing | Hiding keeps history, versions and jobs. When reopening, check access to the source separately from access to its conversation |

<a id="links"></a>
## Two projects and three sessions

The [side pane mockup](../playground/README.md#views) uses this example. S2 appears once in the native sidebar. Both projects lead back to the same conversation. Project lists show only authorized session summaries.

| Support | A · Service quality | B · Escalation |
| --- | --- | --- |
| S1 · Define refund promises | Linked | Unlinked |
| S2 · Review refund promises | Linked, target for this edit | Linked, reference only |
| S3 · Check escalation rules | Unlinked | Linked |

- **View B.** Preview B in S2. Its canvas, draft and selected target A stay in place. To edit B, select it explicitly and review retained references and invalidated confirmations. Only “Switch to S3” opens S3’s conversation and canvas.
- **Link.** Manage links opens the same list from either end. Confirm a named pair, workspace and effect. Repeating a link adds no duplicate. DSH creates a new session first. Retry a failed link in that session.
- **Send and save.** Each change targets one project. Others can supply permitted version references. Each new message resolves its own target from the current links and any explicit choice. For “change both”, preview two diffs, confirm and report each independently. Keep one conversation.
- **Unlink A and S2.** Show affected draft references, pending actions and running jobs first. S2 remains in B and S1 remains in A. Removing the last link is allowed. Empty projects and unlinked sessions remain usable. Sent messages remain in history. Recheck access before reading again.
- **Separate sensitive material.** Links do not copy history to other sessions. Material already sent in S2 can remain in its model context across project switches. Start a new session with only confirmed references for independent context.

-----

<a id="assets"></a>
## Tasks, experiments and assets

**The task defines success, the experiment defines a comparison, and the run records an execution.** Use [project versions in the SQLite domain](../architecture/persistence/README.md#versions) to trace a result back to its inputs, decisions and evidence. Repositioning a report leaves all three business records unchanged. The user can finish with a report alone.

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

Open the [offline prototype](../prototype/index.html) in a browser to try the S2 review in step 2. It uses simulated data in Chinese. Refreshing resets the layout and draft. No message or job leaves the page.

1. **Set criteria in S1.** Task v2 in A distinguishes a promise from a completed refund. Evaluate existing predictions and save report v1 to A. The figures here use simulated development samples.
2. **Diagnose in S2.** Cite report v1. In D7, 250 conversations with four fields each give 1,000 judgments. Correct fields rise from 920 with v3 to 960 with v4. In 200 unconfirmed cases, false positives rise from one to four against a limit of one. Keep v3. Open the “Marked as refunded without confirmation” group from the report card. In case 47 the agent promises to return 86 yuan. Version 3 leaves the status blank and v4 says refunded. Add the reference beside “Check the cause first. No retraining.” Return to the S2 message that cited the report or explicitly open the original in S1.
3. **Consult B in S2.** Ask whether such promises require escalation, link B and cite an allowed rule version. Save the diagnosis only in A. Case 47 stays in self-test. For improvement, use approved training material for teacher examples and review them before approving student training.
4. **Edit rules in S3.** Switch explicitly from B’s list to S3 with a confirmed rule reference. S2’s draft stays in S2 and grants no access to A. Return to S2 to continue the draft and recheck the target.

-----

<a id="lifecycle"></a>
## Leave, resume and clean up

| Action or event | Lifetime and recovery rule |
| --- | --- |
| Collapse or close | Release hidden subscriptions and transient samples. Keep the session, its layout, saved versions and running jobs. Reopening reaches the same canvas. An explicit historical link takes priority over the last view |
| Switch sessions or receive late results | Restore the chosen session’s authorized items. Background receipts update their originating run. Only the initiating session gets the new item. Other windows and sessions keep focus, drafts and existing references |
| Open two windows | Both read the same session content. Manual positions persist per local user and session. Zoom, viewport, selection and following live updates are window-local. Resolve position conflicts by reloading the layout without changing evidence or resubmitting work |
| New session, fork or compaction | A new or forked session starts with its own canvas. A fork can open retained cards read-only after checking access. Links, placements, jobs and approvals never carry over automatically. Compaction leaves relationships intact |
| Directory change or regrouping | Recheck material and draft references on directory change. Disable mismatched links and pending targets after regrouping. Confirm cleanup or reconnection. Never transfer projects by path |
| Archive session | Follow [DSH archive rules](../../../packages/api/workspace-controller/README.md). Stopping S2 can affect jobs in A and B. Hide archived sessions by default, retain links and revalidate on restore. Verify termination and release separately at the site |
| Rename or remove workspace | Renaming preserves identity. Removal keeps DSH sessions and folders. Projects await owner verification of original identity, resources and new membership. Adding the same folder does not reclaim them |
| Move a folder, copy a project or switch worktrees | Old links do not follow automatically. Show verified history and missing dependencies. Copies can retain the same remote volume identity. Require a new project identity and explicit imports before independent use |
| Disconnect, change accounts or lose access | Mark unresolved status as pending. Clear restricted content and stop old requests on revocation. Reconcile receipts at the original site. Never resubmit an unknown call automatically |
| Task completion or project archival | Distinguish success, failure, user stop and insufficient evidence. List active runs, endpoints and referenced assets before archival. Remove the project from frequent items and keep read-only history, run checks and service shutdown available. Restore the same history after verifying the folder, identity and asset availability |
| Delete a session | List session-only proposals, affected references and published project versions. After DSH confirms deletion, remove session proposals, layout and session links. Source messages are unavailable. Published business versions retain their access checks |
| Remove records or remote resources | Confirm local records, host orders, volumes, models and services separately with dependencies. Defer deletion on unknown status or missing access. After unlinking, identify remaining active or billable resources |

-----

<a id="checks"></a>
## Acceptance checks

| Check in DSH | Required observation |
| --- | --- |
| Choose a method in an empty session, save manually, decline project creation and reopen | One session and canvas retain the unsent proposal. Zero new messages, projects, model requests, jobs or remote executions |
| Open the report from two S2 turns, move it in S2 and publish v2 in S1 | Both links still open the same v1 item. Return to the invoking turn. S1 keeps its layout. Revoking S2 access hides evidence without substituting v2 |
| Open S2 in two windows and switch one to S3 before a result arrives | S2's item updates once. Neither window jumps to it. S3 gains no S2 results or draft |
| Two projects with the same name in a folder and another workspace at that path | IDs distinguish them. A path grants no access. Two explicit imports of one C1 record create one project |
| Build the four links, restart, inspect both directions and unlink A from S2 | Three native sessions remain. A retains S1 and B retains S2 and S3. Job and sent message counts stay unchanged |
| Send two ordinary messages in S1, then choose discussion for one turn. Continue in S2 | Both S1 messages name A at their respective revisions. The discussion message has no edit target. S2 can discuss both projects and must choose a target before editing |
| One session reads history while another changes criteria | Keep history visible, reject stale writes and exclude outdated evidence from the new verdict |
| Reopen the pane at case 47, then preview another project | The original composer retains attachments and unsent text. Late responses and pending appends cannot enter the new project |
| Reject training, reload, fork, change accounts and return | Project history remains checkable. No new remote call appears. Recheck scope and recipient for a new execution |
| Test closing, reconnecting and stopping separately | Observe subscription release, original call recovery, stop receipt and usage separately. Endpoints outlive the view |
