# Eidolon Playground in DSH

English | [中文](README.zh.md)

[Back to the charter](../README.md)

## Summary

Each DSH main session has its own Playground. Start by [describing a goal or exploring scenarios or training methods](#entry). Check suggestions in a [shared plan](#start), follow a chat card to the [canvas](#views) and bring [case 47](#compare) back for discussion. This design uses simulated data. See the [plugin documentation](../../packages/infra/README.md) for current capabilities.

## Contents

- [From a request to an informed decision](#collaboration)
- [Locate an artifact from chat](#views)
- [Manage links and the edit target](#linking)
- [Explore by scenario or training method](#entry)
- [From conversation to an editable plan](#start)
- [One request can lead to several tasks](#scope)
- [Canvas layout and live progress](#workspace)
- [Compare, correct and deliver](#compare)
- [Visual and interaction checks](#quality)

-----

<a id="collaboration"></a>
## From a request to an informed decision

**Chat records why a decision was made. The canvas keeps its evidence.** A plan, a tracked job, a report and a trial result can each have a card. Chat orders events in time. The canvas lets users compare several results at once. One session can span projects and one reply can provide several artifacts.

The [public review experiment](../../README.md) illustrates the intended experience. Counts come from one LoRA integration run. The dialogue and actions illustrate the design. The agent chooses the next step from the available evidence and the user’s goal for each task.

| User question | Chat response | Where the action leads in Playground |
| --- | --- | --- |
| “I want to detect negative reviews.” | Ask “Which costs more, missing a negative review or flagging a positive one?” Suggest checking existing labels for disagreements. Offer “View data quality” | **Data** shows the source, splits and comparable subset. Users can finish with a list of issues |
| “Can we trust the labels?” | “The teacher disagrees with 6 of 342 comparable training labels.” Offer “View sample” | **Data** shows 3 sampled examples, including 2 disagreements. Compare judgments and evidence. Separate disagreements, sampled rows and confirmed mistakes |
| “Let a small model learn from these.” | Explain the base model, comparison, resources and stop conditions. Offer “Compare tuning plans” | **Experiments** compares last-block tuning with LoRA. Reviewing a plan, permitting label use and approving remote training are separate decisions |
| “Has training finished?” | “LoRA training finished and saved the weights.” Offer “View training results” | **Experiments** locates the run status, curves and artifacts. Identify missing measurements |
| “Can we use it now?” | “On 100 restaurant reviews, keyword rules made 29 mistakes and LoRA made 3. But among 50 negative reviews, positive predictions rose from 1 to 3. Evidence is insufficient. Investigate first.” Offer “Compare evaluations” | **Evaluation** shows the same run’s independent assessment, baseline, denominators and limitations. Restrict sealed data to permitted aggregates. Offer “Find similar errors in development data” |
| “Explain the cause before retraining.” | The user selects authorized development cases and chooses “Ask AI to analyze”. Chat preserves the draft and previews the references and an editable question | **Evaluation** keeps filters and selection. After sending, distinguish evidence, hypotheses and proposed checks. Users can finish with the report |

**Two links lead to two pieces of evidence.** In a single turn, “View training results” locates the training card and “Compare evaluations” locates the report. Place each card beside its tool result or conclusion with a name, revision or stage, key difference and action. Progress updates refresh a running card in place. The turn footer retains only older links without a matching card. A generic “OK”, repeated run ID or project homepage fails this test.

**Reference and interpretation.** [Gallery images 03 and 10](../references/monostate/README.md#comparisons) show the same artifact count at different preprocessing stages. Image 11 retains earlier curves and shows zoom and arrange controls. The [video from 00:14 to 00:32](../references/monostate/demo/README.md#timeline) moves from search and planning to split panes and data progress. Job and training metrics appear from 00:33 to 01:10. These observations inform the inline cards, browsable canvas and in-place updates. Reverse citation, permission previews, revision targeting and session ownership are Eidolon decisions. The visuals cannot confirm those behaviors in Monostate.

-----

<a id="views"></a>
## Locate an artifact from chat

Open “Review refund promises” (S2) in the Support workspace. The user cites the field rules, existing training record and revision 1 of the report from “Define refund promises” (S1) as read-only references. The agent reviews that report without retraining. Select “Self-test comparison · Rev 1” to bring the matching card into view. Both cards show the selection. “Back to chat” returns to this mention in S2. Opening the source conversation requires a separate switch to S1. Training curves stay visible and a separate transfer replay can continue updating.

![Chat and canvas select the same report revision alongside the task, test set, training curve, model and transfer replay](chat-first.svg)

### Two views of one artifact

| Action | Response | Return or failure |
| --- | --- | --- |
| Open Playground | Use the session’s single tab. Show the overview first and restore the window’s view on subsequent opens | With no artifacts offer [starting points](#entry). No project or compute allocation is required |
| Select a report in chat | Select its exact revision. Highlight it in place if visible. Otherwise pan only as far as needed and adjust zoom if necessary | Temporarily reveal a filtered card with an explanation. Back restores filters, viewport and focus |
| Select “View case 47” or “Inspect 4 errors” | [Focus](#compare) in the same tab. The former selects case 47. The latter opens the full group for selection | “Canvas” restores position and selection. For unavailable rows stop at the permitted summary for that revision and explain the gap |
| Select “Back to chat” on a card | Expand the turn, scroll to the referring message and highlight its card. When entering directly on the canvas, target the message that produced this revision | For repeated references offer the original and other mentions separately. Explain missing anchors and avoid jumping to neighboring turns |
| Widen, maximize or close the sidebar | Reuse the [native sidebar](../../../packages/client/ui-sidebar-right/README.md). Keep the main conversation, attachments, approvals and questions in place | Closing releases view subscriptions. Recheck access on reopen. Approved remote jobs continue |
| Switch sessions in the left rail | Show the chosen conversation, draft and canvas. Returning lets users follow the original card again | Cancel unconfirmed citation actions from the previous session and ignore late view responses |

### From canvas to conversation

**Separate navigation, citation and execution.** Selection marks the corresponding message. Only “Back to chat” scrolls the conversation. “Add to draft” attaches the selection. “Ask AI to analyze” also suggests an editable question. Users can read a report, save a conclusion or stop with any deliverable. Opening, dragging and citing never send messages, change the destination project or approve execution.

**Preview what the model will receive.** List the source session if authorized, project if any, artifact revision, selected range and actual content. Default to permitted references only. Viewing a source does not authorize forwarding it. Hide the raw text option when forwarding is disallowed and limit holdouts to permitted aggregates. Cancel leaves the draft intact. Confirmation returns focus to the DSH composer with text, attachments and explicit destination preserved. Users can remove, undo or edit before they send. If access expires, block the affected reference and keep the rest of the draft.

**One destination.** An empty DSH session, message links and the native add-tab menu open the same session canvas. Use native selection for a missing workspace or session. The main chat and sidebar keep their positions. See [native navigation](../architecture/README.md#navigation).

-----

<a id="linking"></a>
## Manage links and the edit target

**First use.** Select a chat model below the message field. When “Default project” shows the only active project linked to this session, describe the goal directly. Continue with “Compare that with our current model” without selecting the project again. For a question such as “Why is the error rate higher?”, choose “Discuss only this turn” to omit the project. After that message sends, check the default above the next draft. With multiple projects, choose the destination for each message that needs one.

**Draft exceptions.** On restoring a plain draft in a linked session, the composer asks for a project or discussion only. The draft stays in place until confirmed. A session known to have no links can continue ordinary chat. Native references and drafts started before a default was known have no automatic target. Report references are read-only and preserve an explicitly chosen target. A connection change, stale reference or loss of write access before submission leaves the text and attachments available for review.

**No linked project.** Discuss the goal and keep session plans and read-only references. When saving to a project, offer “Create and link”, “Link existing project” and “Continue discussion” inline. Confirm the name, workspace and intended changes. Preserve the existing draft and require an explicit destination before writing. Linking neither imports project history nor approves remote submission.

**Browse without redirecting edits.** In the example, session S2 “Review refund promises” links to A “Service quality” and B “Escalation”. Open Projects beside the canvas heading to see both. Previewing B keeps the S2 canvas, the explicit destination “Service quality” and the draft “Find the cause first. Don’t retrain.” Label project, artifact source and write destination with text. The letters in the table identify this example.

**Find sessions from a project.** A also links to S1 “Define refund promises” and B to S3 “Check escalation rules”. Mark the current session in [linked sessions](../project/README.md#links). Show permitted summaries from other sessions. Choosing a read-only reference previews source and revision in the draft. Sending adds a fixed link to the S2 canvas. Preview the source before switching sessions by choice. “New session” confirms creation with only the selected project linked and starts an empty canvas.

| Intent | Action and feedback | Cancellation or failure |
| --- | --- | --- |
| Inspect links from B | Preview B to see S2 and S3. Preview S3’s authorized summary. Backtrack to case 47 in A | Keep the S2 draft, attachments and target A. List updates leave focus in place |
| Add another project to S2 | Link project searches this workspace and separates existing links. Confirm the named project, session and link-only effect. Refresh both sides | Retry without duplicating the link or changing the target |
| Save in B | Select B above the composer. Preview which A references can stay and which require removal or fresh access. Confirm to show B | Cancel keeps A. If ambiguous, ask which project to change and offer Compare only |
| Switch to S1 | Choose Switch session in A’s linked sessions. Open S1’s canvas and draft and locate the permitted source there | Stay in S2 on failure. Reconfirm pending targets when returning |
| Unlink A and S2 | Manage links offers Unlink on the named row. Explain that both histories remain and running jobs continue. If the draft targeted A, mark the target as expired | Cancel retains links. Reload on failure. Relink if needed. Never redirect the draft to B |
| S1 already changed A | Notify S2 that criteria changed. Compare intended edits with the current version and offer to revise it | Keep draft and historical position. Clear restricted previews on revocation. Sent content follows session history rules |

For many projects, collapse unlinked items by default. Support search by name or objective, recent activity ordering, separate archived items and paging. Pin the current session above recent sessions. Show ownership and recent results. A search hit never selects an edit target.

-----

<a id="entry"></a>
## Explore by scenario or training method

An empty session keeps the native DSH composer. Type “Check refund promises in support chats” or choose “Explore by scenario” or “Explore by training method” underneath. Both actions remain in the [canvas toolbar](#views) in existing sessions. They open the same plan in the current tab. Switch direction at any point without choosing a skill level.

![New session with direct chat and two exploration options. A refund search previews a transcript and extracted fields, with actions to see methods or preview a draft](discovery.svg)

| Entry | First view | Next choice |
| --- | --- | --- |
| Explore by scenario | Search for refunds. Compare inputs and outputs for extracting promises, verifying payments, classifying reasons and finding policies | Select refund extraction to see an input and four fields. Stop with a table or see candidate methods, examples and baselines |
| Explore by training method | Search for preference or DPO. Review training signals and an example, then see which scenarios could supply that evidence | Select DPO to find matching scenarios. Keep the method alone while investigating available material |
| Existing plan or result | “Edit plan” opens an editable copy of the selected revision. “Try another method” starts a new plan citing candidate v4 | Choose v4 as a baseline or starting point. Carry over only reusable conditions. Preserve existing results. Cancel restores the source card, zoom and filters |

**Retain choices across both directions.** Search, materials, stage and locks stay in the same plan. A scenario narrows method suggestions. A method changes scenario ranking and explanations of missing inputs. Keep conflicts inspectable. Clearing filters affects the list only. Changing a lock requires confirmation. Offer free entry or code when no candidates match. Report offline sites and access failures separately. See [filtering and recommendations](../capabilities/README.md#discovery).

**Current scope.** The [plugin](../../packages/infra/src/client/Playground.tsx) exposes both actions in the blank session’s Train & evaluate menu and in the sidebar. Users can search, choose, lock and append to the composer. See the [development plan](../roadmap/README.md#stages) for manual version controls and references back to Chat. The figure shows the intended placement. The [offline prototype](../prototype/index.html) keeps both actions at the top for comparison. The conversation, evidence and saved plans use local examples and reset on reload.

### Check three paths in the prototype

1. In the blank session, ask about support refunds and choose to extract only explicit promises. Check the four fields on the right. Compare what the user gets from a single file with what they need for a reusable model.
2. In the blank session, explore by method, select DPO, view matching scenarios and choose refund promise extraction. Lock the method and select LoRA separately. Check what is missing, preview and save. Bring the revision back to Chat and simulate a change to SFT. Cancel once, then confirm the replacement. Compare methods across revisions and check that LoRA stays selected.
3. Switch back to refund review, try another method from candidate v4 and select DPO, then evaluation only. Inspect the original candidate, development report and new plan for their sources. Switch sessions twice and check that each canvas and draft survives.

### Six optional stage entries

Expand “Choose what to finish” to indicate a starting point and desired deliverable. Pick any stage or skip all six. Both scenario and method can remain open.

| Entry | Example request | Finish with | Optional continuation |
| --- | --- | --- | --- |
| Define a task | “It stops talking when I say uh-huh.” | Examples, error costs, criteria and gaps | Collect audio or test a trigger |
| Prepare data | “Deduplicate tickets and show conflicts only.” | Diffs, review queue and exportable version | Generate, label, review or create an evaluation set |
| Evaluate and compare | “What got worse after the model change?” | Matched report, regressions and evidence gaps | Adjust thresholds, add examples or leave as is |
| Train and improve | “Teach a smaller model the expert rewrites.” | Reloadable candidate, comparison and limits | Try, distill, compare a base or finish |
| Reproduce research | “Reproduce this one entry from table two.” | Configuration, deviations, results and rerun materials | Repeat with another seed or one ablation |
| Try and deliver | “Try a few inputs on this model, then process the batch.” | Trial, batch, model package or verified private service | Compare, release, roll back or stop |

Stage entries only prepare editable drafts. Preview additions to unsent text and offer cancel. Resume restores the task view. History, browsing and an ambiguous request to continue cannot expand authorization.

-----

<a id="start"></a>
## From conversation to an editable plan

In “Define refund promises”, the user clarifies the outcome in everyday language, then asks about DPO. The chat card still points to plan revision 1 with supervised fine-tuning (SFT). The sidebar shows an unsaved change to try DPO on that revision. Either entry can reach this point.

![Chat distinguishes a promise from a payment. The sidebar lists scenarios for DPO and identifies missing preference pairs for refund extraction. Keep DPO, switch to SFT or evaluate only](start.svg)

### Start from the desired outcome

Determine the outcome before asking about evidence. The same support message prompts three decisions.

| Dialogue | Playground change | Reason |
| --- | --- | --- |
| User asks about refunds. The agent asks whether to extract promises or verify actual payment | Show both interpretations and their evidence needs | Messages support the first. The second requires payment records |
| User requests explicit claims and blanks for omissions. Try “We will refund ¥86 to the original method” | Preview promise, amount, method and status. A blank status belongs to the unconfirmed group | One counterexample lets users correct the meaning. Missing evidence cannot imply payment |
| Agent asks whether to deliver a file or a reusable model | For a file show samples and columns. For a model check baseline, error limit, independent cases and resources | Different endpoints need different questions |

### Check requirements from a method

Users can lock DPO first and then choose refund extraction. The independent demonstration set T1 is approved for training and has one acceptable output per input. DPO requires a ranked pair of answers to the same input. Self-test set D7 is excluded from training. Offer three actions beside the missing requirement.

| Choice | Effect on the plan |
| --- | --- |
| Keep DPO and prepare pairs | Retain the method lock and task. Flag missing material. Check pair sources, permissions and ranking criteria. Training remains blocked |
| Switch to SFT | Explicitly replace the locked method and recheck T1 inputs and targets. LoRA is a separate [weight update choice](../capabilities/README.md#dimensions). Check the base model, target layers and site support independently |
| Evaluate only | Keep the question and remove the training action. Inspect comparable predictions and metrics. Deliver the report on its own |

Experts can also specify data revisions, code, base, teacher, student, judge, resources and acceptance criteria. Leave the chat model unchanged. A lock expresses a preference. Capability and permissions still need verification. Switching to “Forecast next month’s refund volume” changes outputs and scoring. Start a separate plan citing the original material.

### Edit the same plan from either side

1. **Preview.** Request a change in chat or select “Edit plan” on the canvas. “Preview changes” lists old and new values, retained choices, missing material and required retests. Cancel preserves the saved revision. If the base revision changes while drafting, retain edits and show differences before confirmation.
2. **Save in this session only.** “Confirm and save plan” creates a browsable session revision. Show the local plan and reference action near the draft. Saving adds no message, project write or model call. The original message still targets revision 1. Users can propose changes from a historical revision.
3. **Bring it to chat.** Preview the draft. Confirming an addition preserves text, attachments and explicit project choice. Users can edit or undo. Only sending records the actual request and cited revision in that turn. Preview and confirm any changes the agent suggests.
4. **Save to a project.** Choose whether to write separately. Recheck [links and destination](#linking), access and revision. A read-only reference requires a new proposal. Actual training requires remote checks and approval. See [native navigation and input](../architecture/README.md#navigation).

-----

<a id="scope"></a>
## One request can lead to several tasks

The [support scenario](../references/monostate/training/README.md#scenarios) shows triage, replies and escalation in one plan, two jobs training, one queued and a trial entry at delivery. This detail shows choices inside a plan card. Use the [canvas overview](#views) for navigation. Once selected, two independent reports get separate cards. Both link back to the plan.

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
## Canvas layout and live progress

**Overview.** Support pan, zoom, fit all, search, filters and arrangement. Training progress and evaluation for one run can sit side by side. Select a title to focus. Drag handles move cards. Scrolling inside a table leaves the canvas still. Preview an automatic arrangement and allow cancel or undo. Place new artifacts in free space near related ones. Leave manual positions intact. Positions have no execution semantics. List view orders the same cards by message and preserves filters and selection.

**Selection and following.** Explicit navigation selects the requested revision. Other jobs completing in the background update status and unread counts only. Opt in to following the selected run. Manual panning, inspecting history and entering focus pause following. Offer “View latest” and “Compare” for updates. Messages and citations retain their original revisions. Windows share session content. Manual positions persist per local user and session. Layout conflicts affect arrangement only. Viewport, zoom, selection and following stay window-local.

**Focus.** Show details in the same tab. Keep a return to the canvas, artifact name and revision, source and “Back to chat” in the header. Offer actions applicable to the revision. Label references to other sessions as read-only. Before comparing results, show whether they are comparable and then list matched differences. At small scales retain the title, state and key figures. Focus reveals details.

| Artifact | Card summary | In focus |
| --- | --- | --- |
| Plan | Decisions, confirmed constraints and next step | Inspect dependencies, parameters, revision changes and stopping criteria. Preview edits |
| Data | Version, origin, groups, changes and conflicts | Inspect transformations, sample, reject, revise, export or reference |
| Experiments | Baseline, hypothesis, actual stage and usage | Select a run, inspect curves, shards, time, retries and stop results |
| Evaluation | Hard checks, deltas, sample count and comparability issues | Trace a metric to a group and development case, compare evidence and outputs |
| Models | Current and candidate revisions, origin, verification and scope | Try a new input, compare on matching inputs, run a batch, export or reference in an experiment |
| Service | Served version, audience, expiry and status | Check recipients, request release, confirm invocation, roll back or stop |

**Reading results.** On the same 89 examples, suppose the baseline disagrees with the teacher on three labels and the student on eight. Their error rates are 3.4% and 9%. The student is 5.6 percentage points above the baseline and exceeds the 5% limit. Users can inspect self-test errors next. Keep scores separate when the metrics, scope, denominators or limits differ. Agreement with teacher labels cannot establish independent performance. For registered checks, users can ask the agent to inspect holdout data, weight reload and scoring before approving a separate evaluation.

### From preparation to delivery

Offer a link with the first inspectable plan, dataset or job. Expand the sidebar on user action. Refresh the run card from actual receipts. Keep queues and failures on separate job cards so users can collect finished results independently.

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

**Available workflow.** In the original training Session, select self-test errors and ask for causes or an improvement plan. After discussion, prepare a revision from the experiment, check the change and decide separately whether to train. Try an authorized reference directly from an experiment comparison. The model view takes one input per line. Preview a trial, private deployment, invocation or stop before adding it to the original draft. Each execution needs separate approval. See [model trials](../../packages/infra/README.md#iteration) for coverage and data handling. The example below also illustrates planned batch files, exports and simultaneous comparison of multiple outputs.

The simulated comparison uses 250 development conversations with four fields each. Version 3 gets 920 fields right and version 4 gets 960. Among 200 unconfirmed refunds, false confirmations rise from one to four, exceeding the agreed limit of one. Keep version 3 and offer the regression report.

![Case 47 is selected from four false positives. The draft cites this revision and retains its original text and explicit Service quality target](review.svg)

1. **Inspect.** Select “Inspect 4 errors” in the [overview](#views) and choose case 47. “We’ll refund ¥86 to the original payment method” establishes amount and method. Only status differs. v3 leaves it blank and v4 marks it paid. Sorting or paging must preserve the identity of case 47 in D7.
2. **Bring it to the draft.** Select “Add to draft”. Preview “Service quality / Self-test comparison Rev 1 / D7 case 47” without the original message text. The image shows the confirmed reference and the existing “Find the cause first. Don’t retrain.” Users can undo, return to the message or send. The sent message retains a link to the selected revision. If evidence is insufficient, the agent explains what is missing.
3. **Correct.** Users decide whether to flag this error. Confirmation adds a correction record or dataset revision linked to the source case. Past scores stay fixed. For sealed sets show permitted aggregates only and offer similar development cases.
4. **Try.** Enter new text in “Candidate v4”, then preview the trial. Check v3 and v4, input destination and execution scope. After authorized execution the trial card compares inputs, output differences and latency. Cite a field in the same conversation or export just the record. Trials do not affect self-test scores.
5. **Deliver.** Batch results list totals, failures and retries. Model packages specify the base, threshold and inference entry. Publishing requires explicit audience, expiry and withdrawal terms. Mark verification successful only after confirming the served revision and invocation receipt.

-----

<a id="quality"></a>
## Visual and interaction checks

The five mockups illustrate wide light layouts. Verify these states in the running DSH UI during implementation.

- **Check both selection orders.** In a new session select refund extraction and then DPO. On an existing canvas lock DPO first and then choose the scenario. Identical material, goals, site and locks should yield identical explanations. Allow cancel before switching to SFT. D7 remains excluded from training. Saving adds no message or job. Only sending produces a link from the message.

- **Comparison and hierarchy.** Prioritize decision, evidence and action. Reveal diagnostics on demand. Match units, axes and denominators. Distinguish percentages from percentage points. Use matrices, field diffs, rankings, timelines or forecast cutoffs as appropriate. Provide equivalent text and tables.
- **Width and access.** Reuse DSH themes, type, focus and icons. Narrow screens use native full screen with a one-column list and vertically aligned field comparisons. Citing reveals and focuses the original composer. Keyboard users can select, expand, inspect, cite, cancel, return and reorder without dragging. Include text for states and announce significant changes only. Check both themes, high zoom and long fields.
- **Waiting and failure.** Distinguish initial load, no results, query failure, denied access, offline state, stopping, stale revisions and missing sources. Explain recovery. On refresh failure keep permitted results with timestamps. Fetch only the current page of long lists. Ignore stale responses.
- **Exercise both directions.** Open training and evaluation from one reply and confirm two distinct targets. Select case 47, filter, cite, undo, add again and send. Reopen the cited revision and return to its message. After revision 2 and a restart, the earlier reference still opens revision 1. On lost access, avoid exposing data, substituting revisions or selecting an adjacent turn.
- **Check session isolation.** Test the six entries with zero, one and multiple links. Preview B in S2 and return to A with the draft destination intact. After switching to S1, a job finishing in S2 leaves focus alone. Rearrange in a second window and check independent zoom and selection. Closing and reopening submit no jobs. Use session snapshots for model inputs, browser checks for layout and focus, and Infra receipts for execution.
