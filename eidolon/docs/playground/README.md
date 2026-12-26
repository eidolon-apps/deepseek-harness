# Eidolon Playground in DSH

English | [中文](README.zh.md)

[Back to the charter](../README.md)

## Summary

Ask “Why keep v3?” in DSH chat. Use the right sidebar to review errors, consult another project or find the session where the criteria were agreed. Follow [project and session links](../project/README.md#links) in either direction. The proposed mockups use simulated data. See the [plugin guide](../../packages/infra/README.md) for current features.

## Contents

- [From a request to an informed decision](#collaboration)
- [Chat and the Playground sidebar](#views)
- [Manage links and the edit target](#linking)
- [Six ways to start and finish](#entry)
- [Conversation and expert controls](#start)
- [One request can lead to several tasks](#scope)
- [Project navigation and runs](#workspace)
- [Compare, correct and deliver](#compare)
- [Visual and interaction checks](#quality)

-----

<a id="collaboration"></a>
## From a request to an informed decision

**People use Chat to decide what to solve with AI. Playground shows progress and evidence for that work. People can bring their findings back to the conversation.** Users can read a conclusion or start from an existing result without creating a project, filling out a training form or knowing a run identifier.

The [public review experiment](../../README.md) illustrates the intended experience. Counts come from one LoRA integration run. The dialogue and actions illustrate the design. The agent chooses the next step from the available evidence and the user’s goal for each task.

| User question | Chat response | Where the action leads in Playground |
| --- | --- | --- |
| “I want to detect negative reviews.” | Ask “Which costs more, missing a negative review or flagging a positive one?” Suggest checking existing labels for disagreements. Offer “View data quality” | **Data** shows the source, splits and comparable subset. Users can finish with a list of issues |
| “Can we trust the labels?” | “The teacher disagrees with 6 of 342 comparable training labels.” Offer “View sample” | **Data** shows 3 sampled examples, including 2 disagreements. Compare judgments and evidence. Separate disagreements, sampled rows and confirmed mistakes |
| “Let a small model learn from these.” | Explain the base model, comparison, resources and stop conditions. Offer “Compare tuning plans” | **Experiments** compares last-block tuning with LoRA. Reviewing a plan, permitting label use and approving remote training are separate decisions |
| “Has training finished?” | “LoRA training finished and saved the weights.” Offer “View training results” | **Experiments** locates the run status, curves and artifacts. Identify missing measurements |
| “Can we use it now?” | “On 100 restaurant reviews, keyword rules made 29 mistakes and LoRA made 3. But among 50 negative reviews, positive predictions rose from 1 to 3. Evidence is insufficient. Investigate first.” Offer “Compare evaluations” | **Evaluation** shows the same run’s independent assessment, baseline, denominators and limitations. Restrict sealed data to permitted aggregates. Offer “Find similar errors in development data” |
| “Explain the cause before retraining.” | The user selects authorized development cases and chooses “Ask AI to analyze”. Chat preserves the draft and previews the references and an editable question | **Evaluation** keeps filters and selection. After sending, distinguish evidence, hypotheses and proposed checks. Users can finish with the report |

**One run can answer different questions.** Keep “View training results” and “Compare evaluations” distinct even in one turn. Combine repeated reports of the same status only. Fail the interaction check if both messages show only “OK” and the same “View run-2 · v2” action or both land at the top of the project.

**Lead with the conclusion.** A message explains the outcome, its significance and any pending decision. The sidebar leads with the viewed project, stage, key finding and next step. Open Overview on first entry to a project. An explicit message link expands and highlights the relevant evidence. Background updates preserve the current selection.

**Continue from the sidebar.** “Add to chat” references the selection. “Ask AI to analyze” also suggests a question. The composer separates the edit target or discussion mode from references. Preview the project name, version, sample range and content the model will receive. Users can remove a reference, undo or cancel without losing drafts or attachments. The model receives approved content only when the user sends it. Explain missing development evidence and offer to find further examples.

-----

<a id="views"></a>
## Chat and the Playground sidebar

The mockup expands both the project picker and linked sessions to show their relationship. Both start collapsed in everyday use. DSH groups sessions by workspace on the left. Messages, the composer and approvals stay in the conversation. Playground is a tab in the current session’s right sidebar. It displays projects, tasks, evidence and linked sessions. Users can find a project from a chat and trace a project back to its discussions.

![In Support, S2 targets A for edits. The right sidebar lists S2’s projects A and B at the top, case 47 in A in the middle, and A’s sessions S2 and S1 below](chat-first.svg)

**Find projects from a session.** In Support, S2 “Review refund promises” links to A “Service quality” and B “Escalation”. Expand the project picker to see both. Select A to see its results. Candidate v4 gets 40 more fields right but marks four unconfirmed refunds as paid. The limit is one, so the recommendation is to keep v3. Choose “View case 47” beside the message to expand the [source and field comparison](#compare) in the sidebar.

**Find sessions from a project.** Expand “Linked sessions” under A to see S2 and S1, with S2 marked as current. Preview the authorized summary of S1 “Define refund promises” before choosing “Switch session” to continue there. For a separate discussion, choose “New session” and confirm creation in this workspace with only A linked. Letters and numbers identify the example. Show names in the product and use short identifiers to distinguish duplicates.

**View B and keep A as the target.** Select B to see “Viewing B” and its linked sessions S2 and S3. The composer keeps A as the write target and retains “Find the cause first. Keep the model as is.” Preview the source, revision and content the model will receive before citing B. Choose discussion only to ask a question without a write target.

### Review results in the sidebar

| Action | Visible response | Preservation and limits |
| --- | --- | --- |
| Follow a chat result | Locate the project, task v2, dataset D7, models v3 and v4, false positives and case 47 in the current session’s sidebar | Read the authorized revision only. Explain missing versions, permission or data and offer a choice. Never silently substitute the latest revision |
| Widen the sidebar or use native full screen | Enlarge the same tab with its selected case, filters and reading position | Keep the session, attachments, draft, conversation model, pending approvals and questions. Resizing sends no message and starts no compute |
| Cite a case in the draft | Preview the task, revisions and record number. Confirm to reveal and focus the existing composer, then edit, undo or send | Exclude source text by default. Reading an authorized development case and sending it to a model are separate decisions. Cancel leaves the draft intact |
| Collapse the sidebar or close the tab | Restore focus to chat and keep the link beside the message. Recheck access on reopening | Release subscriptions while hidden. Closing the tab may discard temporary filters. Project records and approved jobs remain |
| Select another session in DSH | Follow native navigation and reload the selected session’s projects | Clear stale samples and pending selections. Leave the draft in its session and discard late responses from the prior session |

**Narrow screens.** Use the [DSH sidebar](../../../packages/client/ui-sidebar-right/README.md) in automatic full screen. Stack versions by field and retain denominators and conclusions. Exiting full screen on narrow screens collapses the sidebar, revealing the original chat and write target. Return to the case through the message.

**Entry points.** The bound blank session, chat results and the native add-tab menu all open that session’s Playground. Use DSH selection first if a workspace or session is missing. When the session has no links, list accessible projects without linking them automatically. See [sidebar integration](../architecture/README.md#navigation).

-----

<a id="linking"></a>
## Manage links and the edit target

**Three cues.** Name the viewed project in the heading, the current conversation in the session list and the selected target or discussion-only state above the composer. Use text alongside color. Preview and back leave links intact. Changing the target requires user action. Sending a message grants no execution approval.

| Intent | Action and feedback | Cancellation or failure |
| --- | --- | --- |
| Inspect links from B | Preview B to see S2 and S3. Preview S3’s authorized summary. Backtrack to case 47 in A | Keep the S2 draft, attachments and target A. List updates leave focus in place |
| Add another project to S2 | Link project searches this workspace and separates existing links. Confirm the named project, session and link-only effect. Refresh both sides | Retry without duplicating the link or changing the target |
| Save in B | Select B above the composer. Preview which A references can stay and which require removal or fresh access. Confirm to show B | Cancel keeps A. If ambiguous, ask which project to change and offer Compare only |
| Switch to S1 | Choose Switch session in A’s linked sessions. Check S1 and display its own draft. Keep A’s case only if authorized | Stay in S2 on failure. Leave its draft there. Reconfirm pending targets on return |
| Unlink A and S2 | Manage links offers Unlink on the named row. Explain that both histories remain and running jobs continue. If A was the target, return to discussion only | Cancel retains links. Reload on failure. Relink if needed. Never retarget B automatically |
| S1 already changed A | Notify S2 that criteria changed. Compare intended edits with the current version and offer to revise it | Keep draft and historical position. Clear restricted previews on revocation. Sent content follows session history rules |

For many projects, collapse unlinked items by default. Support search by name or objective, recent activity ordering, separate archived items and paging. Pin the current session above recent sessions. Show ownership and recent results. A search hit never selects an edit target.

-----

<a id="entry"></a>
## Six ways to start and finish

Keep the DSH composer in an empty conversation. After a session is bound, offer a compact training and evaluation action. Expand to six goal-based options, recent projects and resume. Users can type directly instead. Open existing work from the sidebar or history at the chosen version.

| Entry | Example request | Finish with | Optional continuation |
| --- | --- | --- | --- |
| Define a task | “It stops talking when I say uh-huh.” | Examples, error costs, criteria and gaps | Collect audio or test a trigger |
| Prepare data | “Deduplicate tickets and show conflicts only.” | Diffs, review queue and exportable version | Generate, label, review or create an evaluation set |
| Evaluate and compare | “What got worse after the model change?” | Matched report, regressions and evidence gaps | Adjust thresholds, add examples or leave as is |
| Train and improve | “Teach a smaller model the expert rewrites.” | Reloadable candidate, comparison and limits | Try, distill, compare a base or finish |
| Reproduce research | “Reproduce this one entry from table two.” | Configuration, deviations, results and rerun materials | Repeat with another seed or one ablation |
| Try and deliver | “Try a few inputs on this model, then process the batch.” | Trial, batch, model package or verified private service | Compare, release, roll back or stop |

An entry only prepares an editable draft. Preview appending to unsent text and offer cancel. Resume restores the task view. Selection, planning, submission and deployment are distinct actions. History, browsing and an ambiguous request to continue cannot expand authorization.

-----

<a id="start"></a>
## Conversation and expert controls

This plan has not run. Users see the agent's interpretation as they speak. They can lock any choice while the agent investigates the rest.

![DSH starting concept with a clarification dialogue and editable scenario, method and base](start.svg)

### Start from the desired outcome

Determine the outcome before asking about evidence. The same support message prompts three decisions.

| Dialogue | Playground change | Reason |
| --- | --- | --- |
| User asks about refunds. The agent asks whether to extract promises or verify actual payment | Show both interpretations and their evidence needs | Messages support the first. The second requires payment records |
| User requests only explicit claims and blanks for omissions. Agent tries “We will refund ¥86 to the original method” | Preview promise, amount, method and status. Keep the missing status blank as agreed. The comparison displays this blank as unconfirmed | One counterexample lets users correct the meaning. Missing evidence cannot imply payment |
| Agent asks whether to deliver a file or a reusable model | For a file show samples and columns. For a model check baseline, error limit, independent cases and resources | Different endpoints need different questions |

### Experts can lock a plan

Searchable scenario and method controls show selected values, evidence and missing items. Expand [independent choices](../capabilities/README.md#dimensions) for data version, base, method, updates, compute, evaluation and delivery. Copy experiments or import code. Select the conversation model, teacher, student, judge and serving model independently.

- **Runnable.** “Keep the schema, base and LoRA. Change only the training data.” Preview the diff, including reusable scores and checks to repeat.
- **Missing input.** DPO with demonstrations alone needs preference pairs for the same input. Offer to prepare pairs, switch to SFT or evaluate only. Keep the original choice until changed.
- **Goal changed.** “Forecast next month's refund volume.” Reference the source in a new task and show gaps in history. Keep existing runs and comparisons. Avoid ranking across goals.

-----

<a id="scope"></a>
## One request can lead to several tasks

The [support demo](../references/monostate/training/README.md#scenarios) groups routing, answering and escalation in one plan. The [prototype video](../references/monostate/demo/README.md#timeline) shows when the conversation expands into two panes. Combine the two ideas. Show the agent’s interpretation first and let the user select the work to perform.

![Simulated refund investigation with policy and escalation selected for independent reports](bundle.svg)

**Start with an editable plan.** For each item show the question, evidence, current method, prerequisites and deliverable. Users can merge, split, remove or just ask to check escalations. Keep a simple request to one action.

| User decision | Action and evidence | Independent outcome |
| --- | --- | --- |
| Check policy and escalation without training | Replay tickets independently. Check retrieval against the applicable policy and missed transfers against rules and timestamps | Deliver each report as it becomes ready. Missing transfer logs do not prevent a policy report |
| Rules are right but the reply is wrong | Pin verified policy and eligibility. Compare the original with constrained generation. If mistakes persist, suggest teacher demonstrations and student training | Matched differences, examples to review or a verified model. The user chooses when to stop |
| Add one policy | Preserve old reports. Flag retrieval, eligibility and replies that depend on the clause. Retain unrelated escalation findings | Repeat affected checks only and distinguish reused conclusions from changed ones |

For a shared goal, show both per-task findings and the end-to-end decision. A reply that invents a payment date fails even if retrieval and eligibility passed. The escalation report may still pass. Never average unrelated percentages into a single acceptance score.

-----

<a id="workspace"></a>
## Project navigation and runs

Keep the DSH session list, composer, approvals and background jobs. Use the existing training sidebar as the Playground entry and expand results when needed. The [launch gallery](../references/monostate/README.md#comparisons) shows data, charts and past artifacts together. Offer Overview, Data, Experiments, Evaluation and Models as relevant. Users can enter at any existing result. Expose deployment under Models based on site support and permissions.

| Region | First view | On demand |
| --- | --- | --- |
| Fixed heading | Project name and picker, history and more actions | Find projects in the picker, manage links and sessions under more actions, inspect versions, sites and run IDs in history |
| Overview | Plan, open decisions, recent results and suggested next action | Task dependencies, methods, parameters, alternatives, changes, resources and stop conditions |
| Data | Version, origin, groups, changes and conflicts | Inspect transformations, sample, reject, revise, export or reference |
| Experiments | Baseline, hypothesis, actual stage and usage | Select a run, inspect curves, shards, time, retries and stop results |
| Evaluation | Hard checks, deltas, sample count and comparability issues | Trace a metric to a group and development case, compare evidence and outputs |
| Models | Current and candidate revisions, origin, verification and scope | Try a new input, compare on matching inputs, run a batch, export or reference in an experiment |
| Deployments under Models | Serving revision, audience, lifetime and status | Review destination, request release, verify a call, roll back or stop |

### When to open the sidebar

At the first inspectable plan, dataset or job, offer a relevant action beside the message. Refresh the selection in an open Playground without taking focus. Keep the link when users close it. Label historical revisions explicitly.

| Actual state | Main view | Misleading implication to avoid |
| --- | --- | --- |
| Search returned no matches | Scope, reason and options to revise or synthesize a preview | Denied or failed requests look like zero results |
| Preparing data | Source, target, generated, accepted, pending, rejected and preview availability | Empty training panel or counting targets as accepted data |
| Approved, awaiting call receipt | Show preparation, submission time and pending reconciliation. Show image preparation only with site confirmation. Separate the training time limit from elapsed wait | Treating a local run record as active GPU training or estimating completion from a training limit |
| Job accepted, metrics pending | Run identity, queue or compute state, last update and stop | A missing monitoring page implies a failed job |
| Falling loss, unverified artifact | Training metrics by step, pending model and acceptance gaps | Token accuracy stands in for task accuracy |
| Reloadable candidate selected | Compare one fresh input across pinned versions in place. Offer batch or release separately | Opening a trial creates a persistent service |

**Before execution.** Show sources, recipients, experimental variable, base, compute, concurrency, included stages, artifacts and stop criteria. Existing authorization can cover stated work. Recheck changes to data or method before submission. Leave unverified cost, queue time and progress unknown.

**During execution.** Reserve chat updates for decisions and significant results. Update queue, execution, saving, evaluation and release in place. Preserve selection, filters and scroll. Offer a jump to new results. Saving can outlast the final step. On disconnect show the last update and unresolved status. Look up the original call first.

**Stop and resume.** Closing Playground ends the view subscription only. Cancellation displays site confirmation and resource release. Separate tracking from checkpoint restart. On lost access, remove restricted content and retain the permitted summary and recovery path. See [architecture](../architecture/README.md#recovery).

-----

<a id="compare"></a>
## Compare, correct and deliver

The simulated comparison uses 250 development conversations with four fields each. Version 3 gets 920 fields right and version 4 gets 960. Among 200 unconfirmed refunds, false confirmations rise from one to four, exceeding the agreed limit of one. Keep version 3 and offer the regression report.

![Development comparison concept with higher overall scores, a failed constraint and evidence users can return to chat](review.svg)

1. **Trace a conclusion.** Open the four errors from the constraint. For case 47 see the single changed field and source span. Expand authorized development cases only. Restrict sealed results to allowed summaries. Quoting source text in chat requires a logged, authorized read.
2. **Return to chat.** Check examples and preview the draft. Include task version, references and feedback by default. Preserve existing text and allow undo before sending. IDs grant no access. A correction can create a new dataset and cannot rewrite prior scores.
3. **Try and reuse.** Compare two pinned versions on a fresh input with processing and latency visible. Keep trials separate from acceptance. Batch delivery includes counts, failures and retry results. State base dependencies, thresholds and inference entry for packages. Before serving, identify audience, expiry and rollback.

-----

<a id="quality"></a>
## Visual and interaction checks

The four mockups illustrate wide light layouts. Verify these states in the running DSH UI during implementation.

- **Comparison and hierarchy.** Prioritize decision, evidence and action. Reveal diagnostics on demand. Match units, axes and denominators. Distinguish percentages from percentage points. Use matrices, field diffs, rankings, timelines or forecast cutoffs as appropriate. Provide equivalent text and tables.
- **Width and access.** Reuse DSH themes, typography, spacing, icons and focus. Stack versions by field in a narrow pane. Restore focus and drafts. Support keyboard selection, expansion and dismissal. Pair risk icons with text. Check light, dark, zoom and long labels.
- **Waiting and exceptions.** Distinguish initial loading, no results, failure, denied access, offline, stopping and changed version. Offer recovery. Keep still-authorized stale results with timestamps after refresh failure. Request one page at a time. Ignore stale responses from previous tasks.
- **Verification.** Exercise the six starts in bound sessions, empty projects, historical projects and reopened sessions. In S2, inspect B and return to case 47 in A. Confirm that the write target stays A and the draft survives. Check that enlarging, collapsing and reopening the sidebar send and submit nothing. Verify that hiding the pane releases subscriptions. Verify model-visible content with recorded sessions, layout and drafts in the browser and actual execution with Infra receipts.
