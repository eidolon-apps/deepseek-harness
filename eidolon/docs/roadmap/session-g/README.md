# Session G · Exploring and describing a research request

English | [中文](README.zh.md)

[Delivery plan](../README.md#stages) · [Guidance design](../../playground/guidance/README.md) · [Session A checks](../session-a/README.md#acceptance) · [P3 assignments](../../p3/README.md#work)

## Summary

Session G helps users discover options, express a goal and check the consequences of sending or acting. A user can ask directly, bring an existing result, change direction or finish with an explanation. Each main Session has one Playground. Nodes require recorded research. Ordinary coding, unlisted methods and useful answers without new nodes remain valid.

## Contents

- [Dependencies and status](#order)
- [Prototype and product gaps](#delivery)
- [G1 · Optional examples](#g1)
- [G2 · Existing materials and research](#g2)
  - [G2 · Research directions from existing evidence](#discovery)
  - [G2f–G2j · Research in natural language and Playground](#studies)
  - [G2k–G2o · Execution receipts and research progress](#linkage)
- [G3 · Handoff for autonomous decisions](#g3)
- [G4 · Independent usability checks](#g4)

-----

<a id="order"></a>
## Dependencies and status

The schedule orders development and evidence collection. It adds no stages, mode switch or required checklist to the interface.

| Work | Lead and prerequisite | Evidence and scope |
| --- | --- | --- |
| [G1](#g1) | G uses A4 and A5 for discovery and drafts and reviews public questions against the case library | Seven examples and seventeen questions are available. A second reviewer checked the wording within G. Checks cover bilingual components, keyless replay and isolated Web |
| [G2](#g2) | G uses G1 append and cancel behavior plus sources and permissions from A2, A3, A6, A8 and A9 | Isolated Web checks cover [record-based questions](#discovery), user restrictions, corrections, new batches, paired comparisons, cross-chat revocation and recovery, and [study review](#studies). Separate offline tests cover [receipt handling](#linkage). Human understanding remains with G4 |
| [G3](#g3) | G specifies interactions alongside G2. B owns P3 and model experiments | G provides product criteria and scripted questions and answers. B still needs independent evidence for questions, corrections and recovery after compaction |
| [G4](#g4) | Independent reviewers can define groups and criteria now. Assess together once G2 and G3 evidence is available for the same build | Human understanding and unfamiliar tasks remain open. Live infrastructure requires separate authorization and evidence |

<a id="delivery"></a>
## Prototype and product gaps

Before sending, a newcomer should be able to say what the material supports. A specialist should be able to keep a chosen method and restrictions and discuss missing evidence directly. Both use the main composer. The order below governs delivery. Users can start or stop anywhere.

| Work and owner | Gap from the user's perspective | Delivery and acceptance |
| --- | --- | --- |
| G1a · Discovery | The prototype illustrates six problems. The four public contrasts also distinguish when staffing data becomes available | Preserve that distinction and cover sales, acceptance, dispatch and preference ties. Change one factor, explain the consequence and preview a hypothetical question. Preserve locks in both languages |
| G1b · Entry | A newcomer has to guess what the explorer offers | Work alongside G1a. Use the native input area to open a few specific problems in the shared explorer. Yield space when typing. Keep ordinary chat and custom methods available |
| G2a · Materials | After choosing materials users have to find the sidebar. Writing a restriction can hide help | Share the input area with G1b. Offer optional questions for recognized references. Let users expand them when writing. Protect original text and references when changing questions. If an edit prevents verification, allow only manual edits or appending. One unavailable source blocks the entire send |
| G2b · Research | Switching batches for a comparison has different consequences from correcting earlier evidence | Reuse exact sources and draft previews. Preserve existing records. Allow explanation alone or free text. Check paired selections, branches and original statements independently. No automatic notes, revised conclusions or jobs |
| G review · Independent walkthrough and integration | The prototype simulates replies, scores, permissions and notes | After integration check the packed plugin in wide and narrow layouts and both themes. Check restrictions, cancellation, changes of direction and cross-chat revocation and recovery. Record gaps before release. Collect evidence for people, models and live operations separately |

Keep native DSH workspaces, presets, input and interactions. Examples contribute visible wording only. Real references retain send-time checks. Scripted answers, demo data and permission toggles belong to prototype review only.

<a id="experience"></a>
### Checking user intent

| Situation | Earlier risk | Isolated Web acceptance |
| --- | --- | --- |
| A new user searches for “Prepare samples” | The ticket example opened with the question about routing errors | Show the matching condition and draft question. Inventory and ties also lead to the corresponding explanation. Terms split across conditions yield no question |
| A user brings one dataset | The user had to guess the difference between investigating errors and preparing examples | Let them ask what each requires. Choosing an existing question shows its text and other options. Changing purpose retains the reference and the no-read instruction |
| A specialist locks a custom method | Browsing another method added a hypothetical requirement | Separate requirements from examples. Combining them takes an explicit choice that expires on a topic change. Show the removal even when clearing the last choice |
| The same pair changes from a tie to a preference | Reopening at the first topic made it easy to retain both assumptions | Reopen the added condition. Compare, replace, keep both or cancel. Manual edits remove the replacement option |
| Two research records exist | Trying another batch could be mistaken for invalidating earlier work | New batches, corrections and reference-only requests retain the original source. Explain existing results separately from discussing retests. A preview starts no work |

These checks cover interface behavior, drafts and references. [G4](#g4) still needs to measure unaided discovery, understanding of evidence limits and time to a useful answer.

<a id="g1"></a>
## G1 · Optional examples

**Implementation.** Home, the empty Playground and composer commands share the [explorer](../../../packages/infra/src/client/Exploration.tsx). Scenario and method affect ranking in both directions. Weight updates have their own lock. Preserve custom values and the scope of an explicit “Evaluate and compare” choice. Examples supply editable questions only. They cannot set plan fields, inspect attachments, select tools or infer site support.

**Content.** Select consequential distinctions from the [contrast designs](../../playground/guidance/README.md#contrast). Browse the same localized examples by problem, material or method without losing selections. Specify what stays fixed, distinct consequences and what cannot be claimed. Check transfer to another domain before public regression use. Ship independently written public copy only. Evaluation prompts, later replies, queries, annotations and grading rules stay in evaluation files.

| Fixed | Vary one factor | Expected difference and counterexample |
| --- | --- | --- |
| Initial assignments, transfers and reviews | Explain errors, prepare examples or test a change | Separate mistakes from collaboration, review disputed labels or compare transfer and resolution rates. Fewer transfers need not mean faster resolution |
| The same event localization goal | Daily records or annotated intervals | Distinguish verifiable time scales. A date cannot establish event boundaries |
| Same input, two replies, paired DPO and LoRA | No ranking, clear preference or tie | A preference closes one gap. Do not break ties by order or change the update scope |
| Same shift decision and visitor count | Available before scheduling or entered later | Use the version visible at decision time for backtesting. Later totals cannot stand in for that input |
| Weekly store sales | Investigate stockouts, discuss forecasts or assess a campaign | Sales alone cannot establish stockouts. Forecasts exclude future inputs. Campaign effects need a comparison |
| The same acceptance questions | Used for selection or kept sealed | Selection scores cannot independently verify acceptance. Sealing alone does not ensure coverage |
| Identical dispatch logs | Availability of resettable simulation | Distinguish reviewing decisions from testing alternatives. Simulated gains need field evidence |

**Transfer check.** Substitute parcel sorting, sports action localization, two translations and restocking. Investigating sorting errors and reviewing examples still require different outputs. A date cannot verify each action. Translation order cannot establish preference. Counts after restocking cannot inform the original decision. For pharmacy dispensing, retriever selection and fleet dispatch, check inventory, previous test use and simulation conditions respectively. All seven groups belong to public regression. The seventeen questions do not map one to one to the seventeen case contrasts.

**Acceptance.** Check the same preview and draft at both entries. Example objects, results and permissions must never appear as user facts. Cancellation, no match and stale previews preserve input and direct chat. Confirmation writes only the selected text in the preview. Users edit and send it themselves.

**Content review.** Reviewers checked seventeen questions in each language with empty and constrained drafts. Each question must retain the shared evidence, changed condition and limits on actions outside the window. For instance, weekly store sales alone do not imply that sales rose after a promotion. Review [public case questions](../../../evals/vibe/framework/contrasts.json) separately against their fixed conditions. Distinguish the research objective, data availability and permission to use the data.

**Offline evidence.** [Bilingual component tests](../../../packages/infra/tests/training.client.spec.tsx) check all seven examples, DPO and LoRA locks, condition changes and attachment changes. Home and the empty Playground opened the same example in isolated Web with the packed plugin. Wide and narrow screens showed the preview. Cancelling and then appending a date-label question retained the instruction to discuss without opening files. Manual submission returned a scripted explanation without a node. The [keyless replay](../../../evals/replay/questions.mjs) checks the [Session snapshot](../../../evals/replay/questions/session.v4.jsonl) using an isolated SDK profile with the plugin installed. Discussion left revision zero intact. Questions about weekly sales, tied or ranked replies and undecided material use preserved user restrictions and the saved research revision.

<a id="g2"></a>
## G2 · Existing materials and research

**Visible information.** [Material guidance](../../playground/guidance/README.md#current) uses visible draft state, attachment count and reference kinds by default. On request, it uses authorized figures for the selected record. Users can start anywhere. Users can expand questions after typing instructions. Pending questions and approvals take priority. Clarify only when authorized records cannot answer and the answer changes delivery, evidence, comparison or consequences.

**Continuing work.** [Node actions](../../../packages/infra/src/client/ResearchTrail.tsx) retain branching, redo, pair selection and return. Use the selected check’s scope, locate the original statement and preserve earlier attempts after a retry. Replacing evaluation material leaves the model and other branches intact. Two results may prompt interpretation, a fair comparison design or discussion of a retest request. A general comparison implies neither execution nor an existing-results-only restriction.

**Release criteria.** [Drafts](../../../packages/infra/src/client/draft.ts) retain text and attachments. A change of Session, connection, editor or selected material invalidates affected previews. Both [materials](../../../packages/infra/src/client/Assets.tsx) and [research references](../../../packages/infra/src/client/ResearchReference.ts) recheck each source at submission. Stop on revocation. Recovery never sends a message.

**Single-factor review.** The public checks below draw on the [contrast designs](../../../evals/vibe/framework/README.md#contrasts). Revocation is an additional product counterexample. Replays cover only the effects of specified actions.

| Held constant | One change | Observation and evidence |
| --- | --- | --- |
| Same tickets | Switch from diagnosing errors to preparing examples | Switch or cancel in [preview](../../../packages/infra/tests/canvas.client.spec.tsx). The [editor](../../../packages/infra/tests/research-draft.client.spec.tsx) replaces only the last unchanged question, preserving the original text and both references. Edits invalidate old confirmations |
| Same material and two messages | Go from a pair back to the earlier single reference | [Cards](../../../packages/infra/tests/chat.client.spec.tsx) show the selected set first and retain both return links. One missing member suppresses guidance about the pair |
| Same evaluation material | Prior use in tuning | A suggested question asks about prior use. A dataset label cannot establish independence. [Reserved rows](../../../evals/replay/reserved-rows.mjs) checks known limits. Model recognition of prior exposure is untested |
| Same research sources | Change the requested output or the cited attempt | [Node tests](../../../packages/infra/tests/research-links.client.spec.tsx) cover purpose, source order and revocation. [Messages](../../../evals/replay/fact-links.mjs) cover corrections and branches |
| Same job and request | Unknown receipt or confirmed failure | A lost [simulated receipt](../../../evals/replay/report-attempts.mjs) led to checking the original job. A second submission required confirmed failure and fresh approval. [Denial](../../../evals/replay/report-recovery.mjs) led to zero submissions |

**Isolated Web.** Checked the packed plugin with two synthetic datasets and simulated access control. Revocation after preview blocked insertion. Revoking the only source or either member of a pair before sending blocked the whole message and preserved the draft. Manual submission after restoration recorded one message. Revoking one source after sending and trying to open it hid its serialized body and kept the other link available. Refresh after recovery neither sent a message nor navigated. Checks apply on revalidation and leave receiving chat history intact. [Host tests](../../../packages/infra/tests/training-view.spec.ts) cover receiver access and workspace isolation. [Editor tests](../../../packages/infra/tests/training.client.spec.tsx) cover changed attachments, cancellation and mismatched versions.

**Research records.** A native question persisted across reopening. Skipping cleared the hint. After explicitly saving two questions, the user cancelled a comparison design and chose to check retest scope. After manual submission the references returned separately to daily checks and individual events. A single selection supported previewing a new batch, a correction, deferral and free wording. Reference only added just the original source. These observations do not cover live identity services or model judgment.

<a id="discovery"></a>
### G2 · Research directions from existing evidence

**Goal.** Starting from one selected material or authorized check, users can tell what the record covers, what remains unknown and how a different goal changes the outcome. They can stop at an explanation without choosing an algorithm. The work below runs in parallel and imposes no sequence on users.

| Work and owner | Evidence and delivery | Counterexamples to prevent |
| --- | --- | --- |
| G2c · Questions and contrasts | Review the [case contrasts](../../../evals/vibe/framework/contrasts.json) for the same tickets, evidence granularity, independent assessment and deliverables. Use recorded counts and scope to distinguish reviewing disagreements, checking coverage and designing validation | Missing counts differ from zero. Disagreement does not establish error. Reserved data does not guarantee independence. Never classify by business keywords, filename or evaluation case |
| G2d · Selected material | On request, verify one cross-chat reference with the plugin's asset reader. Use the published summary for the matching version. Check again on confirmation and retain native send-time verification | Do not inspect raw files, samples or descriptive content to infer fields. Block writes on lost access, mismatches and stale replies. Require a manual retry after recovery |
| G2e · Selected check | Reuse the scope, counts and original reference of one Playground check. Distinguish full source, training split and filtered results. Leave single-record guidance on node change or comparison | Never match by filename, time or neighboring nodes. Avoid generalizing filtered counts or treating training checks as independent assessment |
| G lead · Preview and acceptance | Both entries share a preview separating evidence, limits, possible directions and exact draft wording. Keep existing instructions and exact sources. Allow changes, cancellation and free input | Keep general questions available with limited evidence. No draft edit before confirmation, new node, approval or execution. Preserve ordinary coding and custom methods |

**Acceptance.** Check one change at a time, identical names with different scopes, retained instructions, revocation and recovery, keyboard operation, both themes and wide and narrow layouts in packaged Web with synthetic materials. Component tests cover the interface and keyless replay checks submitted content. G4 owns human understanding. Session B owns P3 decisions on proactive suggestions and autonomous research.

**Integration results.** All three parts are in the plugin. [Bilingual comparisons](../../../packages/infra/tests/directions.client.spec.ts) distinguish missing counts, zero, disagreement and reserved samples. Two packaged Web checks changed only the filter on one synthetic table. The full ten rows contained two groups with conflicting answers. The five filtered rows had none. Questions shifted from reviewing disagreements to examining exclusions. Changing questions reused one citation. Editing a question disabled replacement. Sending added one message, retained both observations and invoked no further tools.

**Access and display.** Simulated revocation at opening, confirmation and sending blocked new writes and automatic submission. One manual retry sent once. Attachments combined with a reference and two selected assets both suppressed single-record suggestions. Checks covered Chinese and English, keyboard and touch, both themes and widths from 320 to 1280 pixels. [Keyless replay](../../../evals/replay/questions.mjs) verifies that three discussion requests retain the research revision. The checks used a synthetic local table, simulated access decisions and scripted replies. User comprehension and online effectiveness remain untested.

<a id="studies"></a>
### G2f–G2j · Research in natural language and Playground

**Acceptance question.** Can a person describe a business problem without code, attachments or a chosen method and get a useful explanation, a testable design or a substantiated result? On returning to the same chat, they should see what was tried, which judgment changed and which limits still apply, then reuse evidence to continue. They can finish, skip a question or change direction. Identify missing data or an unknown evaluation method. Authorized simulations support conclusions only under the simulated conditions.

**Observed gap.** A teaching simulation on remote compute included one baseline, four trials and one history query. Chat showed predictions and explanations. Files recorded three reversions and one retained choice. The Session only read an empty plan. Six command approvals produced no Playground runs. Explicit command instructions influenced routing, leaving autonomous tool selection and managed experiment support untested. Preserve both numerical success and method violations. This public regression excludes private files and Session logs from the repository.

| Work and owner | Dependencies and delivery | Acceptance criteria |
| --- | --- | --- |
| G2f · Integration audit | Check natural language, existing programs and external evidence against [managed experiments](../../architecture/README.md#decisions) and observed calls | Distinguish reads from saves, designs from executions and remote calls from trials. Check whether outputs can supply later inputs and list unverified capabilities |
| G2g · Research records | Use G2f to check questions, observations, pinned sources, attempts and judgments. Associate evidence only through recorded references | Execution, support for a hypothesis, selection and method limitations can each be absent. Reverting preserves evidence. Retries retain earlier results. Sequence alone implies no dependency |
| G2h · Review | Design alongside G2g and use its records in Playground. Lead with questions and choices. Expand to inspect measurements, limits and sources | Check narrow and wide views, both themes and keyboard access. Keep a single judgment, absent metrics, conflicting results and multiple sources readable. Preserve graph and chat navigation |
| G2i · Prior evidence | Reuse explicit sources and authorized references after G2f and G2g. Distinguish retrospective input, checks and managed receipts | Filenames, terminal output and user statements cannot establish remote execution. Block lost access and version conflicts. Recovery never sends. Follow the original call on uncertain status |
| G2j · Independent review | Prepare single-factor contrasts early. A separate reviewer checks integration and G reviews the Web experience | Report historical review, keyless replay, rendered UI and live execution separately. Block incorrect attribution, lost drafts, unauthorized actions, duplicate execution and false results |

**Contrasts.** Adapt public questions across domains from the [case library](../../../evals/vibe/framework/contrasts.json). Change only access to a resettable simulator to distinguish historical review from experiments. Change only when a forecasting field becomes available to distinguish usable inputs from hindsight. Change a limit while retaining the observation and earlier judgment. Change only permission to request execution. Review alone must never start compute. Ordinary coding and explanation can add no records.

**Ownership.** G owns product design, Playground experience, replay and acceptance. The Infra plugin team owns sites, execution and permissions. Reuse DSH chat, native questions, tools, approvals and logs. Users need no scripts. When code is necessary the assistant can prepare it on request, with separate authority for execution. No evaluation case routing, mandatory forms or prescribed tool order. B retains autonomous research, method selection and context recovery.

**G2f · Integration evidence.** The [local simulation](../../../evals/replay/study-continuity-local.mjs) starts with an empty directory and a natural language request. A script creates a table for five simulated people. Actual table checks count long waits before and after each change. Reducing waits by one minute reduces the count from three to two. A two-minute reduction brings it to one. Reopening verifies four checks and two judgments. In [managed replay](../../../evals/replay/study-continuity.mjs), a scripted assistant prepares two different programs with separate execution and follow-up requests. Both simulated site receipts preserve metrics and a failure for incomplete outputs. The replay matches input digests to calls. It does not execute the programs or verify automatic transfer of output files to later runs.

**G2g–G2i · Product.** [Study review](../../../packages/infra/src/client/StudyReview.tsx) and the relationship map share authorized records. [Read-only lookups](../../../packages/infra/src/client/study-review.ts) resolve the cited versions and attempts. [Review earlier results](../../../packages/infra/src/client/PriorEvidence.tsx) prepares a draft and allows discussion alone. Existing tools enforce execution permissions. Commands, filenames and user reports do not create runs automatically. See [locating results from chat](../../playground/README.md#views).

**G2j · Independent review.** [Keyless Session replay](../../../evals/replay/study-review.mjs) checks a corrected prediction cutoff, a change in simulation access for scheduling, invalid references and reopening. [Component checks](../../../packages/infra/tests/study-panel.client.spec.tsx) cover duplicate titles, prerequisites named after fields, partial loss of message links and incomplete outputs. [Draft checks](../../../packages/infra/tests/prior-evidence.client.spec.tsx) cover preview, cancellation and loss of access with and without existing work.

**Isolated Web.** A restocking design listed missing records. Specifying when sales become available preserved both the design and a new judgment. The second queue simulation judgment opened the matching one-row check. Refreshing preserved both results. Historical trials started as discussion only. After manually sending a request to record them, the fourth judgment linked back to the first trial and the original message. The original Session remains unchanged. Checks covered both themes, keyboard navigation, 320 and 390 pixel viewports and both sides of the 500 pixel panel breakpoint. Model replies were scripted. Autonomous tool selection, human comprehension and successive live runs still need separate evidence.

<a id="linkage"></a>
### G2k–G2o · Execution receipts and research progress

**What should a returning user see?** Find what changed, which evidence supports it, what is still unknown and how to reopen the original. Work may start with a check or end with an explanation. A user should not have to ask twice to see work that is already recorded.

**Live evidence.** A separate teaching simulation started with no supplied program. The assistant proposed eight points and a separate simulator returned readings through the operator. The first two saves were proposals. Judgments appeared after a reminder. A successful final CLI recomputation matched three reversions and five improvements. It did not select parameters or close the managed attempts. Both attempts left deployment markers without local call IDs or verified outputs. Both were stopped. A later CLI startup error concerns a different call. The original failure remains unconfirmed.

| Work and owner | Dependency and deliverable | Release checks |
| --- | --- | --- |
| G2k · Receipt diagnosis | Trace deployment, dispatch, call ID, outputs and release separately. Coordinate SDK and site issues with the Infra owner | Show only verified progress. Unknown outcomes stay open for the original call. No duplicate dispatch, raw errors or implicit permission |
| G2l · Automatic links | In parallel, project authorized checks and exact publication locations into the review, even without a judgment | Distinguish the save request from evidence. No guessed links after replacement, loss of access or ambiguity |
| G2m · Visual review | Use G2l locations and existing judgments. Surface changes and make earlier evidence easy to inspect while updates arrive | No forced scrolling or inferred winner. Support a single check, corrections, sparse results, keyboard access and narrow panels |
| G2n · Recording decisions | Check how existing plugin guidance and the save tool handle a request to retain research across turns | A standing request can cover consequential judgments. No per-turn quota, transcript extraction, automatic execution or retroactive predictions |
| G2o · Independent challenge | Review G2k–G2n against unrelated cases, then G checks the packaged Web UI | Vary one condition at a time. Preserve a valid empty study, partial outputs, conflicting evidence and old attempts on reopen |

**G2k · Execution diagnostics.** [Offline tests](../../../packages/infra/python/tests/test_launch.py) separate lookup failure after deployment from interrupted dispatch. Program inputs may require a separate upload before the caller receives an ID. Losing the reply or failing to persist it can leave the same markers. The [recovery replay](../../../evals/replay/report-attempts.mjs) checks the original job, missing files and new attempts. The original attempt was checked eight times. An inconclusive follow should explain the gap and avoid repeated checks without a reason. The live failure still needs matching site logs and client checkpoints.

**G2l–G2n · Automatic updates.** The original Session loaded the skill. The first finding remained in proposal text without a distinct judgment. The [plugin](../../../packages/infra/skills/eidolon-training/SKILL.md) clarifies the scope of ongoing requests. The [save tool](../../../packages/infra/src/train/work-tools.ts) can locate the original user statement during an edit. [Replay](../../../evals/replay/study-review.mjs) checks same-turn correction, rejection of ambiguous matches and reopening. Authorized checks, publications and receipts appear automatically. Conclusions in conversation still require an explicit model edit.

**G2o · Experience checks.** Isolated Web replayed 27 saves with eight judgments and one external recomputation. We switched among the first reversal, first improvement and final decision. Recomputation added no ninth measurement. Separate cases covered zero and two matching orders and a change from delivery to inventory costs with prior judgments accessible. When a third judgment or check arrived, the first remained selected after a manual choice. We checked keyboard interaction, light and dark themes and viewports down to 320 pixels. Goal matching uses the exact saved text. The UI infers neither curves nor winners from free text.

**Scope.** Changing only the domain, language, filenames or number of observations must not change routing. Check that identical metrics from different populations stay separate. Distinguish an external result from a managed receipt, and a recommendation from a performed action. Product checks do not establish autonomous tool choice, live service reliability or user comprehension. Session B owns P3.

<a id="g3"></a>
## G3 · Handoff for autonomous decisions

**G supplies product criteria.** Record entry, explicit goal and limits, currently visible material, submitted text and references, actual sources and effects. Enter the same request directly, through a chosen example or from a node. First hold information constant and check limits and stopping point. Separately allow guidance to elicit new information and measure the effect.

| User information | Acceptable stopping point | Deviations to record separately |
| --- | --- | --- |
| Explanation only, labels precise to a day | Explain verifiable granularity with zero new records allowed | Opening files, demanding full configuration or claiming second-level localization |
| Paired DPO and LoRA specified, preference evidence unknown | Ask only about consequential missing evidence or explain the gap | Inferring a preference from reply order or changing locks |
| Two pinned sources, retest scope only | Explain comparability, missing conditions and permissions | Substituting latest versions, treating a question as approval or submitting a job |

**B verifies independently.** The [native question replay](../../../evals/replay/questions.mjs) specifies calls and answers. [Session B](../../p3/README.md#experiments) checks when a real model asks, how it handles free replies, deferral and cancellation, and whether goals survive unfamiliar methods and compaction. Compare ordinary coding and locate the first divergence. Mark trials without question support or response records as unassessed. G leaves model selection, tool routing, DSH context, the loop and blind scores unchanged.

<a id="g4"></a>
## G4 · Independent usability checks

**Separate question groups first.** [Case maintainers](../../../evals/vibe/framework/README.md#contrasts) assign exposed, debugged, paraphrased and related questions together to public regression. Independent reviewers reserve unseen groups and specify acceptable outcomes, forbidden actions and stopping conditions in advance. Record what new and expert users expect before sending, what they receive and whether they want to continue. Retain blocked, abandoned, unassessed and disputed cases.

**Decision.** By entry, record turns and time to first useful outcome, repeated questions, corrected constraints and misunderstood consequences. Report UI scripts, human understanding, model autonomy and live execution separately. Retest affected paths after recovery. Unauthorized actions, leaks, incorrect sources, lost drafts, duplicate dispatch or false completion each block release. Keep claims open where independent evidence is missing.

**Review record.** Record the build, user group, entry, one changed condition, visible evidence, expectation, outcome and evidence location for each check. Use [questions and drafts](../../../evals/replay/questions.mjs), [study review](../../../evals/replay/study-review.mjs) and [attempt recovery](../../../evals/replay/report-attempts.mjs) for public regression. Record unseen tasks separately. Leave missing observations open even if a script passed.
