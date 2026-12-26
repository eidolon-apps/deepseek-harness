# Eidolon Playground in DSH

English | [中文](README.zh.md)

[Back to the charter](../README.md)

## Summary

The Playground is a task workspace alongside the current DSH conversation. Users can describe a goal or select a scenario, method and model. Both paths edit one reviewable brief. This is an interaction proposal with simulated data. See the [plugin guide](../../packages/infra/README.md) for current features.

## Contents

- [Six ways to start and finish](#entry)
- [Conversation and expert controls](#start)
- [One request can lead to several tasks](#scope)
- [Workspace and runs](#workspace)
- [Compare, correct and deliver](#compare)
- [Visual and interaction checks](#quality)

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

| Dialogue | Workspace change | Reason |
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
## Workspace and runs

Keep the DSH session list, composer, approvals and background jobs. Use the existing training sidebar as the Playground entry and expand results when needed. The [launch gallery](../references/monostate/README.md#comparisons) shows data, charts and past artifacts together. Organize the first version around task navigation, linked results and comparisons. Defer executable canvas editing.

| Region | First view | On demand |
| --- | --- | --- |
| Header | Task, version, site and freshness | Switch, recover a version or check authorization and execution identity |
| Plan | Understood goal, open items and suggested next action with rationale | Methods, parameters, alternatives, changes, resources and stop conditions |
| Data | Version, origin, groups, changes and conflicts | Inspect transformations, sample, reject, revise, export or reference |
| Experiments | Baseline, hypothesis, actual stage and usage | Select a run, inspect curves, shards, time, retries and stop results |
| Evaluation | Hard checks, deltas, sample count and comparability issues | Trace a metric to a group and development case, compare evidence and outputs |
| Artifacts | Usable version, scope, actions and serving revision | Try new inputs, batch, export, request release, roll back or shut down |

### When to open the sidebar

At the first inspectable plan, dataset or job, offer a relevant action beside the message. Refresh the selection in an open workspace without taking focus. Keep the link when users close it. Label historical revisions explicitly.

| Actual state | Main view | Misleading implication to avoid |
| --- | --- | --- |
| Search returned no matches | Scope, reason and options to revise or synthesize a preview | Denied or failed requests look like zero results |
| Preparing data | Source, target, generated, accepted, pending, rejected and preview availability | Empty training panel or counting targets as accepted data |
| Job accepted, metrics pending | Run identity, queue or compute state, last update and stop | A missing monitoring page implies a failed job |
| Falling loss, unverified artifact | Training metrics by step, pending model and acceptance gaps | Token accuracy stands in for task accuracy |
| Reloadable candidate selected | Compare one fresh input across pinned versions in place. Offer batch or release separately | Opening a trial creates a persistent service |

**Before execution.** Show sources, recipients, experimental variable, base, compute, concurrency, included stages, artifacts and stop criteria. Existing authorization can cover stated work. Recheck changes to data or method before submission. Leave unverified cost, queue time and progress unknown.

**During execution.** Reserve chat updates for decisions and significant results. Update queue, execution, saving, evaluation and release in place. Preserve selection, filters and scroll. Offer a jump to new results. Saving can outlast the final step. On disconnect show the last update and unresolved status. Look up the original call first.

**Stop and resume.** Closing the workspace ends the subscription only. Cancellation displays site confirmation and resource release. Separate tracking from checkpoint restart. On lost access, remove restricted content and retain the permitted summary and recovery path. See [architecture](../architecture/README.md#recovery).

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

The three concepts illustrate a wide light layout. Verify these states in the running DSH UI during implementation.

- **Comparison and hierarchy.** Prioritize decision, evidence and action. Reveal diagnostics on demand. Match units, axes and denominators. Distinguish percentages from percentage points. Use matrices, field diffs, rankings, timelines or forecast cutoffs as appropriate. Provide equivalent text and tables.
- **Width and access.** Reuse DSH themes, typography, spacing, icons and focus. Stack versions by field in a narrow pane. Restore focus and drafts. Support keyboard selection, expansion and dismissal. Pair risk icons with text. Check light, dark, zoom and long labels.
- **Waiting and exceptions.** Distinguish initial loading, no results, failure, denied access, offline, stopping and changed version. Offer recovery. Keep still-authorized stale results with timestamps after refresh failure. Request one page at a time. Ignore stale responses from previous tasks.
- **Verification.** Exercise the six starts in bound sessions, empty projects, historical projects and reopened sessions. Check for unwanted sends or submissions, subscription release and traceability. Verify model-visible content with recorded sessions, layout and drafts in the browser and actual execution with Infra receipts.
