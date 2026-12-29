# Eidolon Playground in DSH

English | [中文](README.zh.md)

[Back to the charter](../README.md)

## Summary

Keep goals, edits and approvals in the main conversation. Playground is the same session’s view of proposals, attempts and results. Cards appear when there is something to inspect, cite, change or compare. This page specifies the interaction design. See [coverage](../roadmap/README.md#stages) for delivery status.

## Contents

- [A task from start to reuse](#journey)
- [From a request to an informed decision](#collaboration)
- [Locate an artifact from chat](#views)
- [Revisit one step or rethink the plan](#iteration)
- [Reuse across sessions](#reuse)
- [Explore by scenario or training method](#entry)
- [From conversation to an editable plan](#start)
- [One request can lead to several tasks](#scope)
- [Card layout and live progress](#workspace)
- [Compare, correct and deliver](#compare)
- [Visual and interaction checks](#quality)

-----

<a id="journey"></a>
## A task from start to reuse

A user may start from an existing model, a report, code or a question. A first proposal can name missing evidence while offline. A question about a method or a request to edit code alone can stay in chat. The table illustrates one possible path. Each row is an independent stopping point.

| Stage | Business user | Specialist | Record and stopping point |
| --- | --- | --- | --- |
| Start | Describe the cost of missing negative reviews or explore by scenario | Select a method, base model and materials, then lock constraints | Edit the draft or save a plan for discussion |
| Inspect | Review the source, disagreements and business impact | Check labels, splits, leakage, baseline and the critical error denominator | Keep the data card and review. Request missing evidence or deliver a report if the baseline suffices |
| Decide | Choose sampling, a rule change or training | Fix scoring, controls, limits and acceptance criteria | Chat explains the impact and requests approval. Declining preserves existing evidence |
| Execute and revise | Follow the message to progress and quote an error back to chat | Check receipts, failures and self-test errors. Vary one condition | Update one run in place. Keep a new experiment separate from earlier versions |
| Evaluate and use | Decide whether fewer critical errors warrant a change | Separate self-test, internal acceptance and independent tests. Match weights, samples and scoring | Choose only on comparable evidence. Approve trial, private deployment, invocation and shutdown separately |
| Ask another question | Cite the report in a new conversation and ask about remaining risks | Bring a dataset, weight record and several evaluations together and check their conditions again | Follow a reference in the new Playground back to the question. Manage original work in the source conversation |

The [offline prototype](../prototype/index.html) opens with a comparison of two existing models. Replace set A with B, revise A separately, decline a request, or simulate two evaluations and trace their reports. The refund conversation demonstrates returning to one error. For implementation coverage see the [roadmap](../roadmap/README.md#stages).

### From a comment table to a private trial

The [prototype timeline](../references/monostate/demo/README.md#timeline) and [gallery](../references/monostate/README.md#gallery) inform side-by-side review of a task and its artifacts. General DSH chats remain available. Open the Playground on demand. Each main chat has one Playground with separate records of experiments, evaluations and deliveries.

1. Open a labeled table in a connected workspace. Explain which comments need review. Resolve unknown labels. The approval card lists the recipient, row counts, time and proposed error limit. Decline or ask for a report first.
2. After approval, inspect progress, scores and self-test errors from the experiment card. Discuss row numbers alone or preview excerpts before sending them. Discussion leaves the table intact.
3. Ask to miss fewer ads even if more comments require review. Confirm a revision under the same conditions. Compare selected, missed and extra cases. Keep the original if nothing improves. Experts can inspect methods, resources and criteria or choose a teacher and independent evaluation.
4. In another chat choose data, a model or an evaluation by source and version. Approve inputs for a one-off trial and check resource release. The original chat retains training and release decisions. Open the same service for a published version.
5. In the original chat specify the version, audience and one trial input. Approve separately. The link appears after a successful first call. The page explains access and stopping. Stopping disables old links and keeps the records.

<a id="collaboration"></a>
## From a request to an informed decision

**Chat records the reasons for a decision.** The Playground keeps the plans, jobs, reports and trials that informed it. One request can produce several cards.

The [public review experiment](../../README.md) illustrates the intended experience. Counts come from one LoRA integration run. The dialogue and actions illustrate the design. The agent chooses the next step from the available evidence and the user’s goal for each task.

| User question | Chat response | Where the action leads in Playground |
| --- | --- | --- |
| “I want to detect negative reviews.” | Ask “Which costs more, missing a negative review or flagging a positive one?” Suggest checking existing labels for disagreements. Offer “View data quality” | **Data** shows the source, splits and comparable subset. Users can finish with a list of issues |
| “Can we trust the labels?” | “The teacher disagrees with 6 of 342 comparable training labels.” Offer “View sample” | **Data** shows 3 sampled examples, including 2 disagreements. Compare judgments and evidence. Separate disagreements, sampled rows and confirmed mistakes |
| “Let a small model learn from these.” | Explain the base model, comparison, resources and stop conditions. Offer “Compare tuning plans” | **Experiments** compares last-block tuning with LoRA. Reviewing a plan, permitting label use and approving remote training are separate decisions |
| “Has training finished?” | “LoRA training finished and saved the weights.” Offer “View training results” | **Experiments** locates the run status, curves and artifacts. Identify missing measurements |
| “Can we use it now?” | “On 100 restaurant reviews, keyword rules made 29 mistakes and LoRA made 3. But among 50 negative reviews, positive predictions rose from 1 to 3. Evidence is insufficient. Investigate first.” Offer “Compare evaluations” | **Evaluation** shows the same run’s independent assessment, baseline, denominators and limitations. Restrict sealed data to permitted aggregates. Offer “Find similar errors in development data” |
| “Explain the cause before retraining.” | The user selects authorized development cases and chooses “Ask AI to analyze”. Chat preserves the draft and previews the references and an editable question | **Evaluation** keeps filters and selection. After sending, distinguish evidence, hypotheses and proposed checks. Users can finish with the report |

**Two links, two results.** “View training results” locates the training card. “Compare evaluations” locates the report. Progress updates the original card.

**Reference and interpretation.** [Gallery images 03 and 10](../references/monostate/README.md#comparisons) show the same artifact count at different preprocessing stages. Image 11 retains earlier curves and shows zoom and arrange controls. The [video from 00:14 to 00:32](../references/monostate/demo/README.md#timeline) moves from search and planning to split panes and data progress. Job and training metrics appear from 00:33 to 01:10. These observations inform the inline cards, browsable overview and in-place updates. Reverse citation, permission previews, revision targeting and session ownership are Eidolon decisions. The visuals cannot confirm those behaviors in Monostate.

-----

<a id="views"></a>
## Locate an artifact from chat

Open “Review refund promises” (S2) in the Support workspace. The user cites the field rules, existing training record and revision 1 of the report from “Define refund promises” (S1) as read-only references. The agent reviews that report without retraining. Select “Self-test comparison · Rev 1” to bring the matching card into view. Both cards show the selection. “Back to chat” returns to this mention in S2. Opening the source conversation requires a separate switch to S1. Training curves stay visible and a separate transfer replay can continue updating.

![Chat and the Playground select the same report revision alongside the task, test set, training curve, model and transfer replay](chat-first.svg)

### Two views of one artifact

**Start from the requested outcome.** In chat, describe the goal, available material and stopping point. The agent chooses tools and revises its plan as needs change. A written standard with examples or a comparison of existing predictions against human answers can each finish independently. Training, trials and publication each keep their own checks and approvals.

| Action | Response | Return or failure |
| --- | --- | --- |
| Inspect a research proposal | Read the question and open the exact version named beside each reference, replacement, revision or comparison | In the current task record, choose **Discuss in chat** to preview a draft. Only sending it starts a turn. A proposal has no run control |
| Choose **Start** on executable work | Find or prepare the matching request in chat with its inputs, cost bounds and scope | Repeated clicks focus the same request. Changed inputs require a new confirmation. Declining preserves the design |
| Open Playground | Show selected material names and attachment counts from the draft. Adapt the next check to a model, data, evaluation or combination. Without a selection, distinguish an empty chat, a draft, a running turn and an ongoing discussion | Choose existing material or explore methods. Keep questions, edits and approval in chat. Opening the tab neither reads files nor sends a message |
| Select a report in chat | Locate the exact revision and step. Expand the group and scroll as needed | Use “Show in chat” in details to find the source message. Explain missing records |
| Select “View case 47” or “Inspect 4 errors” | [Focus](#compare) in the same tab. The former selects case 47. The latter opens the full group for selection | “Back to Playground” restores position and selection. For unavailable rows stop at the permitted summary for that revision and explain the gap |
| Select “Back to chat” on a card | Expand the turn, scroll to the referring message and highlight its card. When entering directly in the overview, target the message that produced this revision | For repeated references offer the original and other mentions separately. Explain missing anchors and avoid jumping to neighboring turns |
| Widen, maximize or close the sidebar | Reuse the [native sidebar](../../../packages/client/ui-sidebar-right/README.md). Keep the main conversation, attachments, approvals and questions in place | Closing releases view subscriptions. Recheck access on reopen. Approved remote jobs continue |
| Switch sessions in the left rail | Show the chosen conversation, draft and Playground. Returning lets users follow the original card again | Cancel unconfirmed citation actions from the previous session and ignore late view responses |

### From Playground to conversation

**Keep one input area.** Open a card from a message. “Back to chat” locates that exact occurrence. “Add to chat” inserts a removable citation. “Try another method” or “Change data” brings the selected version to the composer. Only the user sends the edited draft.

**Start from a card.** In the current record, choose **Request run** for a ready experiment. This prepares a draft for its exact version. Send it in chat to request a separate approval. For an uncertain submission use **Resume tracking**. For a failed or stopped attempt, **Request retry** names the prior run and requires fresh approval. Changed inputs need a new version. Check partial outputs, missing files and program metrics in details. Only complete results enter the reusable list.

**Preview what the model will receive.** List the source session if authorized, artifact revision, selected range and actual content. Default to permitted references only. Viewing a source does not authorize forwarding it. Hide the raw text option when forwarding is disallowed and limit holdouts to permitted aggregates. Cancel leaves the draft intact. Confirmation returns focus to the DSH composer with text and attachments preserved. Users can remove, undo or edit before they send. If access expires, block the affected reference and keep the rest of the draft.

**One destination.** An empty DSH session, message links and the native add-tab menu open the same Playground for this session. Use native selection for a missing workspace or session. The main chat and sidebar keep their positions. See [native navigation](../architecture/README.md#navigation).

-----

<a id="iteration"></a>
## Revisit one step or rethink the plan

**Follow the decision that changed.** No one needs to draw links or name a branch. The same result can inform several later decisions. Ask which use to change when one dataset feeds multiple tasks.

| Change in chat | What appears in Playground |
| --- | --- |
| Replace A with independent B | Show B next to A under the original choice. Keep any active run pinned to A |
| Correct labels in A | Show A2 from A. Keep A and its results readable |
| Reuse a base model with B and a new tokenizer | Show one new experiment, with all three exact inputs in its details |
| Compare two reports | Link both to one comparison. Explain differences in criteria before claiming improvement |
| Retry unchanged work | Keep both attempts on one card. Reconnecting reads the same attempt. A new environment or code revision changes the specification |
| Add methods and seeds | Show independent methods side by side. Expand a method for measurements and partial failures |

**Examples for an existing classifier.** Ask why a model missed ads without changing the plan. The following operations depend on the selected evidence.

| Request | Reuse | Record |
| --- | --- | --- |
| Review the goal, inspect data or examine self-test errors | Verify permitted material, source and split for the selected version. Identify missing evidence | Advice leaves the training version unchanged |
| Analyze scores or try a hypothetical metric | Class counts support precision and recall. A decision threshold needs the relevant scores. A different test set needs new predictions from the same model | Preserve the original verdict. Arrange a new evaluation only with a suitable model, data and permission. Identify its source run |
| Repeat the same settings | Latest specification and inputs still valid, previous run finished | Approve another run. For an older version seek agreement to save a new one from it first |
| Change one training setting | Verify the source data, split, inputs, code and evaluation conditions. Retain unrelated settings for a parameter change | Saving the training specification creates a version with its source. Approve training and compare results |
| Change examples, labels, method or formal criteria | Recheck affected steps. Retrain for changed training inputs. For an evaluation change, check whether existing predictions suffice | Save an adopted training specification as a new version. Explain comparison limits across samples or criteria |
| Try, publish, invoke or stop | Identify the authorized model and run, then check the requested operation | Record the receipt under the original version without retraining |

**Decide whether to adopt a change.** Test a hypothesis on the development split and compare under matching conditions. Passing acceptance may bring no practical gain. Treat a repeatedly consulted holdout as a regression check and confirm on fresh examples before adoption. See [Google’s tuning guide](https://developers.google.com/machine-learning/guides/deep-learning-tuning-playbook/scientific) and [dataset splits](https://developers.google.com/machine-learning/crash-course/overfitting/dividing-datasets). [DVC run caching](https://doc.dvc.org/user-guide/pipelines/run-cache) informs reuse and [MLflow Tracking](https://mlflow.org/docs/latest/ml/tracking/) informs run tracking. Eidolon defines the version rules above. Chat plans around available capabilities. Playground does not schedule arbitrary steps.

-----

<a id="reuse"></a>
## Reuse across sessions

Choose **Use from another chat** in a new chat or from **+** after sending a message. Select a version, choose **Add to chat** and write a question before sending. You can also [try a verified model with new inputs](../assets/README.md).

-----

<a id="entry"></a>
## Explore by scenario or training method

Use the main conversation to describe goals, clarify details and confirm execution. The agent can answer general questions, prepare a plan or evaluate an existing model before any training decision. Playground shows the current Session’s plans, progress and results. Inspect and compare results, follow links to their source or quote a version in chat.

For a model in the draft, explain that a trial needs examples and an evaluation needs references and criteria. Add a dataset and the check changes to permitted use and overlap with training. Removing the reference updates the guidance. Sent references use available materials from the most recent citation message for guidance. Earlier sources remain visible. A single saved proposal can show its outstanding inputs on the card.

Select the workspace in the left sidebar. The DSH picker remains available for setup and recovery. The [home frame](../../packages/infra/src/client/Playground.tsx) offers **Playground**, **Use from another chat** and **Choose a task or method**. After sending a message, open Playground from the top right even before saving a plan. Eidolon adds no working path to the home frame or chat title.

| Entry | First view | Next choice |
| --- | --- | --- |
| Explore by scenario | Search for refunds. Compare inputs and outputs for extracting promises, verifying payments, classifying reasons and finding policies | Select refund extraction to see an input and four fields. Stop with a table or see candidate methods, examples and baselines |
| Explore by training method | Search for preference or DPO. Review training signals and an example, then see which scenarios could supply that evidence | Select DPO to find matching scenarios. Keep the method alone while investigating available material |
| Existing plan or result | “Edit plan” opens an editable copy of the selected revision. Choose “Rethink this plan” beside v4 to discuss alternatives or select a method manually | Choose v4 as a baseline or starting point. Carry over only reusable conditions. Preserve existing results. Cancel restores the source card, zoom and filters |

**Retain choices across both directions.** Search, materials, stage and locks stay in the same plan. A scenario narrows method suggestions. A method changes scenario ranking and explanations of missing inputs. Keep conflicts inspectable. Clearing filters affects the list only. Changing a lock requires confirmation. Offer free entry or code when no candidates match. Report offline sites and access failures separately. See [filtering and recommendations](../capabilities/README.md#discovery).

**Choose a task or method.** Use the home action before the first message and the composer’s **+** menu afterwards. Start by use case or training method. Both lead to the same plan. Review your choices, add them to chat and send when ready. The [offline prototype](../prototype/index.html) uses simulated data and resets on reload.

### Check paths in the prototype

Start in a blank conversation and select “比较两个已有模型”. View the proposal, try another dataset or revise the current one, then start an evaluation. Decline once and check that no result appears. Approve a simulated evaluation for each input and compare their reports. Reload to reset before trying the following examples.

1. In the blank session, type a question about support refunds and choose to extract only explicit promises. Check the four fields on the right. Compare what the user gets from a single file with what they need for a reusable model.
2. In the blank session, explore by method, select DPO, view matching scenarios and choose refund promise extraction. Lock the method and select LoRA separately. Check what is missing, preview and save. Bring the revision back to Chat and simulate a change to SFT. Cancel once, then confirm the replacement. Compare methods across revisions and check that LoRA stays selected.
3. Switch back to refund review, try another method from candidate v4 and select DPO, then evaluation only. Inspect the original candidate, development report and new plan for their sources. Switch sessions twice and check that each Playground and draft survives.

### Identify the deliverable from the request

These six examples help the agent infer where to begin and when to stop. Users can describe a problem and leave both scenario and method open.

| Goal | Example request | Finish with | Optional continuation |
| --- | --- | --- | --- |
| Define a task | “It stops talking when I say uh-huh.” | Examples, error costs, criteria and gaps | Collect audio or test a trigger |
| Prepare data | “Deduplicate tickets and show conflicts only.” | Diffs, review queue and exportable version | Generate, label, review or create an evaluation set |
| Evaluate and compare | “What got worse after the model change?” | Matched report, regressions and evidence gaps | Adjust thresholds, add examples or leave as is |
| Train and improve | “Teach a smaller model the expert rewrites.” | Reloadable candidate, comparison and limits | Try, distill, compare a base or finish |
| Reproduce research | “Reproduce this one entry from table two.” | Configuration, deviations, results and rerun materials | Repeat with another seed or one ablation |
| Try and deliver | “Try a few inputs on this model, then process the batch.” | Trial, batch, model package or verified private service | Compare, release, roll back or stop |

Exploration prepares an editable draft. Preview additions to existing text or attachments and allow cancellation. Browsing, quoting cards and ambiguous requests to continue cannot extend authorization.

-----

<a id="start"></a>
## From conversation to an editable plan

In “Define refund promises”, the user clarifies the outcome in everyday language, then asks about DPO. The chat card still points to plan revision 1 with supervised fine-tuning (SFT). The sidebar shows an unsaved change to try DPO on that revision. Either entry can reach this point.

The examples below show the contents of the exploration dialog. Open it from chat and keep the right sidebar available for results.

![Search for a scenario and preview refund extraction fields](discovery.svg)

![Check the training data a selected method needs](start.svg)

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

1. **Preview.** Request a change in chat or select “Edit plan” in the overview. “Preview changes” lists old and new values, retained choices, missing material and required retests. Cancel preserves the saved revision. If the base revision changes while drafting, retain edits and show differences before confirmation.
2. **Save locally.** Confirmation saves a new version in this session without sending a message or calling a model. Earlier links keep their original versions.
3. **Return to chat.** Preview and append to the current draft, keeping its text and attachments. The user decides when to send.
4. **Run.** Check the site and request separate approval before submitting training.

-----

<a id="scope"></a>
## One request can lead to several tasks

The [support scenario](../references/monostate/training/README.md#scenarios) shows triage, replies and escalation in one plan, two jobs training, one queued and a trial entry at delivery. This detail shows choices inside a plan card. Use the [Playground overview](#views) for navigation. Once selected, two independent reports get separate cards. Both link back to the plan.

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
## Card layout and live progress

**Default view.** Keep the current path and show alternatives at the decision that changed. Collapse repeated measurements. Show only recorded outcomes. The first useful card can open Playground once in the active session. Respect a manually closed panel. Older links retain their exact versions even if other results arrive later.

**Selection and following.** Explicit navigation selects the requested revision. Other jobs completing in the background update status and unread counts only. Opt in to following the selected run. Manual panning, inspecting history and entering focus pause following. Offer “View latest” and “Compare” for updates. Messages and citations retain their original revisions. Windows share session content. Manual positions persist per local user and session. Layout conflicts affect arrangement only. Viewport, zoom, selection and following stay window-local.

**Focus.** Show details in the same tab. Keep “Back to Playground”, artifact name and revision, source and “Back to chat” in the header. Offer actions applicable to the revision. Label references to other sessions as read-only. Before comparing results, show whether they are comparable and then list matched differences. At small scales retain the title, state and key figures. Focus reveals details.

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

The first published result can open a closed sidebar on desktop. Saving a plan before sending the first message opens Playground. Reopening history and subsequent updates preserve the current view. Refresh each run card from actual receipts. Keep queues and failures separate so users can collect finished results independently.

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

**Available workflow.** Preview self-test mistakes before adding them to Chat. Decide whether to retrain. Choose the reference in the comparison. Enter one new input per line in the model view, preview it and add it to Chat. After sending, approve a one-off trial, deployment, invocation or stop separately.

**Review a result.** Each service card records one action and its outcome. When authorized predictions are available, choose “Predictions in chat” on the original trial, deployment or call card. Inspect the original reply in input order. Under “Model and service”, check “Latest action” before deciding what to do next. If the card shows an earlier action, expand “Original action” to check its receipt. Reopening a card never repeats the call. See [model trials](../../packages/infra/README.md#iteration) for coverage and data handling. The example below also illustrates planned batch files, exports and simultaneous comparison of multiple outputs.

The simulated comparison uses 250 development conversations with four fields each. Version 3 gets 920 fields right and version 4 gets 960. Among 200 unconfirmed refunds, false confirmations rise from one to four, exceeding the agreed limit of one. Keep version 3 and offer the regression report.

![Case 47 selected and cited in the draft alongside the original question](review.svg)

1. **Inspect.** Select “Inspect 4 errors” in the [overview](#views) and choose case 47. “We’ll refund ¥86 to the original payment method” establishes amount and method. Only status differs. v3 leaves it blank and v4 marks it paid. Sorting or paging must preserve the identity of case 47 in D7.
2. **Bring it to the draft.** Select “Add to chat”. Preview “Service quality / Self-test comparison Rev 1 / D7 case 47” without the original message text. The image shows the confirmed reference and the existing “Find the cause first. Don’t retrain.” Users can undo, return to the message or send. The sent message retains a link to the selected revision. If evidence is insufficient, the agent explains what is missing.
3. **Correct.** Users decide whether to flag this error. Confirmation adds a correction record or dataset revision linked to the source case. Past scores stay fixed. For sealed sets show permitted aggregates only and offer similar development cases.
4. **Try.** Enter new text in “Candidate v4”, then preview the trial. Check v3 and v4, input destination and execution scope. After authorized execution the trial card compares inputs, output differences and latency. Cite a field in the same conversation or export just the record. Trials do not affect self-test scores.
5. **Deliver.** Batch results list totals, failures and retries. Model packages specify the base, threshold and inference entry. Publishing requires explicit audience, expiry and withdrawal terms. Mark verification successful only after confirming the served revision and invocation receipt.

-----

<a id="quality"></a>
## Visual and interaction checks

The five mockups illustrate wide light layouts. Verify these states in the running DSH UI during implementation.

- **Check both selection orders.** In a new session select refund extraction and then DPO. In a session with results lock DPO first and then choose the scenario. Identical material, goals, site and locks should yield identical explanations. Allow cancel before switching to SFT. D7 remains excluded from training. Saving adds no message or job. Only sending produces a link from the message.

- **Comparison and hierarchy.** Prioritize decision, evidence and action. Reveal diagnostics on demand. Match units, axes and denominators. Distinguish percentages from percentage points. Use matrices, field diffs, rankings, timelines or forecast cutoffs as appropriate. Provide equivalent text and tables.
- **Width and access.** Reuse DSH themes, type, focus and icons. Narrow screens use native full screen with a one-column list and vertically aligned field comparisons. Citing reveals and focuses the original composer. Keyboard users can select, expand, inspect, cite, cancel, return and reorder without dragging. Include text for states and announce significant changes only. Check both themes, high zoom and long fields.
- **Waiting and failure.** Distinguish initial load, no results, query failure, denied access, offline state, stopping, stale revisions and missing sources. Explain recovery. On refresh failure keep permitted results with timestamps. Fetch only the current page of long lists. Ignore stale responses.
- **Exercise both directions.** Open training and evaluation from one reply and confirm two distinct targets. Select case 47, filter, cite, undo, add again and send. Reopen the cited revision and return to its message. After revision 2 and a restart, the earlier reference still opens revision 1. On lost access, avoid exposing data, substituting revisions or selecting an adjacent turn.
- **Check isolation.** Switch between two sessions. Confirm that each keeps its own cards and draft. Citing another session must leave its records and permissions unchanged.
