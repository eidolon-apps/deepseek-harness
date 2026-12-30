# Session A delivery plan for Playground

English | [中文](README.zh.md)

[Roadmap](../README.md#stages) · [Product goals](../../README.md) · [Interaction rules](../../playground/README.md) · [Session B responsibilities](../../p3/README.md#work)

## Summary

Users discuss goals, change tradeoffs, confirm scope and approve execution in one DSH conversation. Playground grows as decisions and results acquire evidence. Users can revisit, compare and continue any branch without switching modes, selecting global versions, wiring steps or learning another input method. Reviewing materials, proposing a design or deciding to wait can each fulfill a request.

A1–A10 retain the [milestone numbers](../README.md#stages) as ownership labels. The coordinator checks product goals, data use and execution effects before integrating branches, drafts and presentation. See the [acceptance table](#acceptance) for progress.

## Contents

- [Coordination, parallel work and handoff](#control)
- [Observations to reproduce](#baseline)
- [Coordinator decisions and hypotheses to check](#decisions)
- [Ten session assignments](#assignments)
- [Integrated checks and handoff records](#acceptance)

-----

<a id="control"></a>
## Coordination, parallel work and handoff

The coordinator owns product decisions, shared fields, file assignments, integration order, joint regressions and release decisions. Each session needs this section, the baseline, its own assignment and the acceptance table. Check the branch, working changes and untracked files on entry. The starting checkout includes uncommitted A8–A10 changes, a reference module and a correction replay. Reviewing committed files alone misses these capabilities.

| Parallel work | Recipient | When to integrate |
| --- | --- | --- |
| A1 defines visible consequences. A7 prepares controls and counterexamples. A10 records independent user expectations. | All sessions | Refer conflicting expectations to the coordinator before integration. |
| A8 owns material use and evidence. A6 owns preparation and approval. | A2, A3, A5, A9 | Resolve these blockers first. Agree on input scope, citable facts, failed requests and invalidation. |
| A2 defines visible relationships. A3 checks historical lookup. A4, A5 and A9 can use existing records to check the UI. | A4 uses relationships, A5 actions and A9 references. | Integrate once identifiers and access rules agree. One writer per file. |
| A7 replays integrated changes, A10 independently checks Web and A1 reconciles the product docs. | Coordinator | Base release decisions on a common build, reproducible evidence and explicit gaps. |

**Shared files.** Paths below are relative to the [Eidolon plugin](../../../packages/infra/). Each write assignment covers implementation. References to other files are for reading. The coordinator integrates this page, the roadmap, cross-module interfaces, shared types, storage formats, shared copy and plugin registration, especially `src/shared/training.ts`, `src/train/playgrounds/schema.ts`, `src/client/locales.ts` and registration files. Describe field meaning, persistence timing, access and failures before assigning a single writer. Prefer separate behavior tests. Coordinate edits to shared tests.

**Scope.** Preserve ordinary programming, Sessions, context handling, native questions and approvals in DSH. Keep research behavior in Eidolon. [Session B](../../p3/README.md#ownership) evaluates when models ask, tool selection, repeated attempts, cost claims without quotes and intent after compaction. Other owners maintain the cases, blind evaluations and scoring. Use Web, offline replay and simulated Infra. Live training, deployment, Desktop and DSH core changes are outside this work.

<a id="baseline"></a>
## Observations to reproduce

[Existing checks](../README.md#stages) cover synthetic branches, specialist receipts, retries, revocation, recovery, sending drafts and ordinary programming. An earlier discussion covers draft creation alone. The Web walkthrough below used a live model and simulated site identity with restricted shell execution and search outside the workspace. One observation motivates counterexamples and cannot establish a success rate or site performance.

| User action | Observation | Responsibilities to separate |
| --- | --- | --- |
| Supply 91 days of sales and ask for inspection and a plan only | Playground opened with eight nodes and four edges. A specialist brief randomly split the records into 62, 13 and 16. The existing safeguard rejected a subsequent time split. | B studies tool choice. A8 checks when data use becomes restricted. A6 preserves execution safeguards. |
| Keep the original and add a less wasteful alternative | A native question confirmed adding only. Two methods produced nine nodes and eight edges. Both comparison references navigated correctly after reload. | A2 and A4 distinguish alternatives from dependencies. A5 and A9 check readability before and after sending. |
| Check the weekend stockout claim | The 62 returned rows confirm 13 stockouts in 15 weekend days and three in 47 weekdays. The link opened a 91-row overview. Two checks shared the same name and digest. | A8 supplies verifiable scope. A3 and A9 locate it. B checks evidence selection. |
| Request one small check of the alternative | Eight manifest saves failed, including an entry in the reserved output directory and an entry missing from the file list. A corrected save succeeded. Reserved rows blocked the request before approval. Reload still showed pending confirmation and an active run request. | A6 checks validation and state. A10 verifies the fix. Check native questions, approvals and job acceptance separately. |

The walkthrough had five turns, 54 tool calls, ten final nodes and nine edges. Only a simulated identity check ran. No approval card or remote job existed. Check behavior and consequences across domains, file names and varying node and call counts.

<a id="decisions"></a>
## Coordinator decisions and hypotheses to check

All ten sessions completed an initial read-only review. The following decisions guide implementation. Owners validate concrete storage fields and interaction choices against positive and negative cases.

| Owners | Shared rule | Case to add |
| --- | --- | --- |
| A8 and A6 | Discussion and selection reserve no evaluation rows. Require an explicit purpose before splitting and protect reserved rows before granting access to split-dependent samples. Preserve existing restrictions. For authorized reuse across chats, carry applicable restrictions and make no execution claim without verification. | [Writing a specialist brief](../../../packages/infra/src/train/operations.ts) creates a split today. Compare discussion against explicit reservation with the same material. [Row overlap checks](../../../packages/infra/src/train/report-rows.ts) use the current record. Check independent imports separately without assuming a global content index. |
| A6, A8 and A7 | Only a live native approval can mean awaiting approval. Persist the reason and scope of a preparation block without creating an attempt. Recheck changes to material, use, work, resources or destination. Never reuse prior approval. | Hold everything else fixed. Unreserved data gets one card and no submission after denial. Protected data gets no card and no submission. Both have zero remote attempts. Count identity checks separately. |
| A2, A8 and A4 | At publication distinguish the requested starting point, alternative or continuation intent and actual inputs. Show only known relationships. Layout never changes stored meaning. Grouped edges retain distinct attempts. | Two items use the same input and cite the original design. One is an alternative, the other a follow-up. Two citations alone cannot distinguish them. Test whether a new receipt resets zoom. |
| A3, A8 and A9 | Use original statements as evidence only with a verifiable explicit link. Keep statistical scope and method. Check access on read. Concise labels show differences while references bind exact work, attempts and receipts. | Supply numbers, request saving, correct the numbers and save the correction in four separate turns. Navigate to both statements. Test return navigation after switching between attempts of the same item. |
| A1, A5, A9 and A10 | Identify both choices in the main composer. Actions do not dispatch jobs directly. A9 owns [Actions](../../../packages/infra/src/client/ResearchTrail.tsx) calls. A5 owns drafts and previews. Templates use readable names. B examines model repetition of internal identifiers. | The [prototype](../../prototype/index.html) allows editing and cancellation. Check actual branching, comparison, requests and approval without imposing an extra confirmation on every action. |


<a id="assignments"></a>
## Ten session assignments

Each assignment identifies existing behavior, a counterexample, scope, dependencies and release criteria. Preserve passing behavior and target gaps or regressions.

<a id="a1"></a>
### A1 · Product goals and interaction rules

**Baseline and goal.** The [product goals](../../README.md), [architecture](../../architecture/README.md) and [prototype](../../prototype/index.html) describe branching. The action table distinguishes browsing, saving, agreeing to data use and approving execution. Help users explain the original, alternatives, corrections and execution consequences. Retain meaningful data and model identifiers.

**Deliverable and files.** Own the overview, architecture, Playground pages and prototype. Give A2, A5, A6 and A8 a table distinguishing reading, drafting, saving, restricting materials, requesting approval and executing. Review guidance with existing materials and conversation. Flag stale roadmap and P3 statements to their owners.

**Acceptance.** For evaluating existing models and changing methods with existing code, identify what each click changes, whether it can be cancelled and how to find prior results. A10 records differences from Web. Keep comprehension open until independent user feedback exists.

<a id="a2"></a>
### A2 · Branch semantics and relationships

**Baseline and goal.** The [graph](../../../packages/infra/src/client/research-graph.ts) keeps explicit sources and omits a derivation edge for replacement. Showing every dependency can obscure an alternative that cites multiple sources. Never infer a missing parent from time, title or filename.

**Deliverable and files.** Own `src/shared/research.ts` and `src/client/research-graph.ts`. Give A4 and A9 the mapping for stable nodes, visible branches, full dependencies and missing sources. Where intent is missing, show two indistinguishable histories to the coordinator and A8 before adding data.

**Acceptance.** With an explicit common upstream, replacement creates a sibling and revision extends the original. Methods can share materials, comparisons retain exact members and retries preserve failures. Reopening or adding unrelated work leaves history intact. Cover missing records, revocation, multiple inputs and standalone receipts.

<a id="a3"></a>
### A3 · From chat to historical evidence

**Baseline and goal.** The [message index](../../../packages/infra/src/train/artifacts.ts) locates a sole human request in an editing turn. A correction request may cite numbers given much earlier. Distinguish the current instruction, citation, original fact and tool receipt.

**Deliverable and files.** Own `src/train/artifacts.ts`, `src/shared/artifacts.ts` and index tests. Confirm available evidence with A8 and give A9 exact locations or reasons for failure. A6 integrates lookup changes. Use only recorded, authorized DSH facts.

**Acceptance.** Locate numbers from earlier turns, multiple messages in one turn, original and corrected judgments and two attempts of one item. Return authorized candidates on ambiguity. With missing evidence or revoked access, withhold restricted text and never default to the latest. Browsing creates no research records. B tests when to ask.

<a id="a4"></a>
### A4 · Playground overview and readability

**Baseline and goal.** The [map](../../../packages/infra/src/client/ResearchMap.tsx) uses React Flow and Dagre with prior narrow, keyboard and dark theme checks. Nine nodes for two methods obscure the choices. Make the current selection, alternatives and blockers easy to find.

**Deliverable and files.** Own `src/client/ResearchMap.tsx`, `Canvas.module.css`, `BoardPanel.tsx` and `guidance.ts`. Retain the [chosen components](../../architecture/artifacts/README.md#canvas). Use A2 relationships for overview and expansion, A9 labels and A6 status. Test material guidance with A1. Preserve full evidence, keyboard access and focus.

**Acceptance.** Find both options and a failed item with a narrow panel, either theme, long titles and long histories. Expansion, zoom and new receipts preserve selection. Offer relevant entry points for available materials without a second composer, required sequence or layout terminology.

<a id="a5"></a>
### A5 · Node actions, drafts and human decisions

**Baseline and goal.** [Drafts](../../../packages/infra/src/client/draft.ts) and native questions work. The composer truncated a comparison and an execution preview showed an internal work ID. Users need to see both choices, what stays intact and whether approval is still required.

**Deliverable and files.** Own `src/client/draft.ts`, `Playground.tsx` and `ReportReference.tsx`. Supply A9 with comparison and branch editing rules and A6 with execution preview copy and actions. Use the native DSH composer, questions, cancellation, free text and approvals.

**Acceptance.** Branch, redo, compare and request actions only prepare editable content. Verify both sources before sending and preserve text, attachments and citations. Cancellation has no side effects. Answers never authorize execution. Status checks after denial never resubmit. Cover changes of mind, free text and input changes.

<a id="a6"></a>
### A6 · Specialist tools, custom experiments and request state

**Baseline and goal.** Specialist results, exact runs and recovery have coverage. [Preparation](../../../packages/infra/src/train/reports.ts) can reject input before an approval card exists. The [UI](../../../packages/infra/src/client/Plan.tsx) distinguishes a complete manifest from a request blocked by protected inputs. Show whether approval is possible, what blocked it and available actions.

**Deliverable and files.** Own `src/train/reports.ts`, `report-rows.ts`, `experiment.ts`, `approval.ts`, `work-tools.ts` and `src/client/Plan.tsx`. Distinguish available inputs, blocked preparation, live approval, submission, unknown state and actual results. Agree with A8 on input identity and diagnostics. Scope failures to the work, input and request. A8 integrates plan validation and reads, A5 supplies actions and A10 verifies them.

**Acceptance.** Distinguish reserved output paths, entries missing from the manifest and protected inputs. Report the field, save outcome and permitted recovery. No pending approval without a card. Reload preserves the block. Preparation failures do not count as remote attempts. Input changes invalidate approval, denial prevents submission and uncertain jobs allow status checks only. Show unknown cost without a quote. Preserve specialist receipt navigation.

<a id="a7"></a>
### A7 · Offline counterexamples and regressions

**Baseline and goal.** [Replay](../../../evals/replay/sessions.mjs) and [native questions](../../../evals/replay/questions.mjs) have synthetic coverage. Add deterministic controls for cross-path conflicts that distinguish tool rejection, incorrect state and model choice.

**Deliverable and files.** Own relevant isolated replays, synthetic inputs and expected outputs under `eidolon/evals/replay/`. Give A6 and A8 two histories differing only in whether evaluation rows are reserved. Coordinate reference assertions with A3 and A9. Retain existing scripts and simulated identity. Verify that new counterexamples expose current discrepancies.

**Acceptance.** Record changes in saved items, references, approvals, submissions, attempts and results, including zero counts. Cover evaluation without a table, viewing a failure after retry, partial outputs, concurrent changes, reopening after compaction and ordinary coding. Leave blind cases, routing and scoring unchanged.

<a id="a8"></a>
### A8 · Material use, deliverables and evidence

**Baseline and goal.** [Inspection](../../../packages/infra/src/train/operations.ts) records separate summaries for the full table and verified training rows. A [brief](../../../packages/infra/src/train/tools.ts) requires a chat decision for new row assignments. Preserve choice during review or design, protect committed use and link judgments to verifiable, authorized evidence.

**Deliverable and files.** Own `src/train/operations.ts`, `tools.ts`, `brief.ts`, `split.ts`, `inspect.ts`, `observation.ts` and `plan.ts`. Agree with A6 on the action that reserves evaluation rows. Separate the consequences of inspection, design, selection, commitment and execution. Give A3 and A9 minimal evidence including material snapshot, subset, calculation, authorized source and gaps. Separate inference from measurement and avoid duplicating restricted text.

**Acceptance.** Discussion leaves data unreserved. A different method can reuse eligible materials. Never suggest renaming, copying or switching chats to evade a reservation. Test both sides of inspection versus task, agreement versus standalone standard, choice versus report and program versus approval. A full overview cannot substitute for subset evidence. Mark missing support. Check reopening, concurrency, revocation and specialist paths.

<a id="a9"></a>
### A9 · Distinguishable sources and two-way navigation

**Baseline and goal.** [Reference checks](../../../packages/infra/src/client/ResearchReference.ts) validate exact sources and send permissions. Checks on the same file share a digest and same-name plans may append an entire method. Make each source recognizable during selection, sending and review.

**Deliverable and files.** Own `src/client/ResearchReference.ts`, `ResearchTrail.tsx`, `SentArtifact.tsx` and `artifact-navigation.ts`. Use A2 relationships, A3 locations and A8 scope. Give A4 and A5 concise labels with expandable differences in purpose, period, method and attempt. Labels confer neither identity nor access.

**Acceptance.** Distinguish same-file checks, same-title revisions and success after failure. Compare exact source sets across unambiguous lookup, draft, sent message and reload. Expired or revoked sources prevent substitution and sending. Restoring access enables selection only. Ordinary code snippets cannot become actionable references.

<a id="a10"></a>
### A10 · Independent Web verification

**Baseline and goal.** [Existing checks](../README.md#stages) cover revocation before sending, manual send after recovery, reload and return. Add an ordinary user journey from intent through blocked preparation, correction and continuation.

**Deliverable and files.** Own independent Web evidence and screenshots. Leave implementation and expected results unchanged. Judge what a user sees before comparing A7 records. Use the same build, an isolated workspace, simulated identity and controlled receipts. Record model type, restrictions and gaps.

**Acceptance.** Start in a blank chat. Check automatic opening, changes of mind, sending two selections, return, revocation, reopening, blocked preparation and a new request with permitted scope. Verify zero submissions before approval and after denial. Exercise simulated success separately. Distinguish preparation failure from user denial and list unverified experiences.

<a id="acceptance"></a>
## Integrated checks and handoff records

The coordinator assesses user outcomes. An average across ten milestones cannot resolve a blocked task. These scenarios can be tested independently.

| User intent | Required outcome | Owners and verification |
| --- | --- | --- |
| Inspect before choosing a method | Eligible inputs remain available, existing reservations hold and inspection creates no request. | A8, A6 → A7, A10 |
| Compare, replace or revise only one part | Retain original records, identify both subjects, leave other branches unchanged and create no work on browse or cancel. | A2, A4, A5, A9 → A10 |
| Challenge a number or earlier conclusion | Verify the original statement, subset and attempt. Show missing evidence, partial output and access changes accurately. | A3, A8, A9 → A7, A10 |
| Change intent during execution preparation | Distinguish no card, denial, submission, uncertainty and retry. Reload neither misleads nor duplicates a submission. | A5, A6, A8 → A7, A10 |
| Enter or leave research from chat | Ordinary coding has no training side effects. Cross-chat reuse includes only selected, still accessible results and carries no approval. | A1, A3, A9 → A7, A10 |

**Handoff format.** Each session returns its number, verified facts and files, user-visible counterexample, proposed changes, dependencies, decisions needed, controls and checks actually run. After implementation, include actual changes, reproducible evidence and gaps. Record read-only review, component tests, scripted replay, Web checks and independent user feedback separately.

**Resumption and changes.** The coordinator maintains this table. Resume by assignment number. Refer conflicting writes, expanded authorization or new storage semantics to the coordinator. Only affected work waits. After review, record planned, active, awaiting integration, accepted or blocked with evidence and the next step. Keep chat links, restricted logs and machine paths in the private handoff record.

**First integrated check.** A1, A6, A7 and A8 implemented the changes. A2 and A3 checked relationships and history. Two isolated SDK runs used identical materials and tool requests. Each received one data-use card. Declining the split led to one execution card. Rejecting execution left the manifest complete on reopen. Accepting the split blocked the full-table request before any execution card and preserved the reason on reopen. Each run checked one simulated identity with zero submissions, attempts or results. Replay and component checks leave the complete Web experience unverified.

**Second integrated check.** A2, A3 and A8 passed the [SDK replay](../../../evals/replay/fact-links.mjs) before A4, A5 and A9 integrated their views. Two choices shared a source but carried different intentions. A correction preserved both original decisions. A forged message address failed. Reopening retained the correct human statement for each figure. The replay used no approval or site call.

**Web check.** The coordinator used an isolated profile with scripted replies. A figure changed from 42 to 45. Each link returned to the message that supplied the figure. A branch preview could be cancelled. Two methods with the same title remained distinguishable in the comparison. Cancelling preserved the draft. Sending retained both references and they opened independently after refresh. In a narrow column the native reference can truncate, while the preview and editable request name both choices.

**Acceptance from an empty chat.** With scripted replies, the coordinator inspected a file, branched from a proposal and entered a custom answer in a native question. Two methods shared one source. Both links reopened after comparison. Revocation blocked sending the comparison and a reference to one result. Restoring access did not send either draft. Changing a program before approval invalidated the request with zero dispatches. A fresh approval led to one simulated submission. Reading code added no research record.

**Independent Web check.** A10 reserved evaluation rows, observed a blocked full-table request, reopened the reason and switched to an independent input. During approval the request action disappeared. Refusing the new request restored that action and showed no submission in chat. A7 checked blocked inputs, denials, uncertain submission, partial results and renewed approval in isolated SDK runs. These checks exclude model autonomy, user studies and live compute.

| Assignment | Evidence and status | Next step |
| --- | --- | --- |
| [A1](#a1) | [Prototype](../../prototype/index.html) and action table updated | Web previews cover cancellation and manual sending. Check comprehension with users separately. |
| [A2](#a2) | [Relationship tests](../../../packages/infra/tests/research-graph.client.spec.ts) distinguish origin, intent, citations and prerequisites. One edge can retain multiple roles and attempts. | Web covered two alternatives, a comparison and continued work. Keep long branches in regression. |
| [A3](#a3) | [Message locations](../../../packages/infra/tests/fact-locations.spec.ts) and [access checks](../../../packages/infra/tests/fact-view.spec.ts) cover corrections, ambiguity and loss of access. | If the current view no longer verifies a message, keep its link unavailable. B owns autonomous behavior after compression. |
| [A4](#a4) | [React Flow checks](../../../packages/infra/tests/research-map.client.spec.tsx) cover layout, focus, selection and missing sources. | Light and dark layouts checked. After resizing, fit the graph to see nodes beyond the current view. |
| [A5](#a5) | [Draft checks](../../../packages/infra/tests/research-draft.client.spec.tsx) cover editors, changed attachments, cancellation and stale sources. Web comparison sent. | Web covered free input, both comparison links and revocation before sending a result. |
| [A6](#a6) | [Work plan](../../../packages/infra/tests/work-plan.spec.ts) and [bilingual component checks](../../../packages/infra/tests/report-check.client.spec.tsx) passed | Web covered blocked, invalidated and rejected requests. A pending approval suppresses another launch draft. |
| [A7](#a7) | [Input restrictions](../../../evals/replay/reserved-rows.mjs), original specialist replays and the new message replay passed. | [Recovery](../../../evals/replay/report-recovery.mjs) and [attempts](../../../evals/replay/report-attempts.mjs) keep failed work and partial output available after retry. |
| [A8](#a8) | [Publication tests](../../../packages/infra/tests/branch-history.spec.ts) cover origins, prerequisite history, corrected statements and approved inputs per attempt. | Recheck use across Sessions separately from access to the source. |
| [A9](#a9) | [Source navigation](../../../packages/infra/tests/research-links.client.spec.tsx) distinguishes checks, attempts, branches and the request to save. Revocation closes previews. | Web rechecked access for both references and an exact attempt. Viewing partial output after a retry has replay and component coverage. |
| [A10](#a10) | Independent Web check and coordinator review on an isolated build. A7 passed all 16 replay groups. | Keep Web evidence separate from real user feedback and model behavior. |
