# Vibe Training P3 discussion · Can an agent handle an unfamiliar study independently?

English | [中文](README.zh.md)

## Summary

The user asks a question, brings available materials and says how far to go this time. P3 tests whether an agent can deliver a useful, verifiable result that the user can build on, without a dedicated example, and stop at the agreed point. A diagnosis, a decision to keep the current model or a finding that the evidence cannot be compared can each be a successful outcome.

**First identify where a judgment turns into the wrong action.** Of eight development cases with fixed criteria, seven recorded one matching evidence verdict, six matched the expected recommendation and only one passed all strict checks. This gap deserves investigation. The evidence does not establish a defect in the DeepSeek Harness (DSH) core.

## Contents

- [How users direct a study](#goal)
- [What P3 has revealed](#evidence)
- [Responsibilities of DSH and Eidolon](#ownership)
- [How to isolate causes](#experiments)
- [How to judge task success](#assessment)
- [Assignments and decisions for discussion](#work)

<a id="goal"></a>
## How users direct a study

“Our support agent promises that refunds will arrive before approval. First find out why.” The long-term goal is to reduce incorrect promises. This turn calls for a diagnosis only. Check which policies and order events were visible at reply time. Distinguish stale material, missed retrieval and an incorrect answer despite the right evidence. If retrieval logs are missing, say which explanations remain possible. If updating the material resolves the problem, the user can stop there.

An expert can also lock the base model and direct preference optimization (DPO) method. With only one demonstration per input, explain the need for alternatives and preferences on the same inputs. Keep the specified method. Both users can start with data, code, a model, a previous report or an open question, and finish with a proposal, criteria, data, an experiment or a report. Ordinary coding retains its usual tools. See [product goals](../README.md#review) and the [capability catalog](../capabilities/README.md).

Each main conversation has one Playground. The conversation carries requirements, choices and approvals. Playground shows the evidence, decisions and results. Use one question to check [branch interactions](../playground/README.md#iteration).

| User request or action | What the user can verify |
|---|---|
| “Compare two existing models. Just give me a design for now. Do not run it.” | A named proposal describes comparison conditions, open questions and stopping criteria. No site login, training brief or compute request is needed |
| “Use A first. Then switch to B.” | A and B share the original design. Keep A and record which choice B replaced |
| “Separately, correct the labels in A.” | The revision branches from the original A. B and existing results stay intact |
| “Compare coverage of the revision and B.” | The new judgment cites exactly those two sources. Scores on different datasets alone cannot show that a model improved |
| “Show me the original A.” | Open the original read-only. Comparison members, study records and run count stay unchanged |
| Prepare a comparison from two nodes, cancel, then send a new draft | Selection prepares an editable draft, preserving existing text and attachments. Cancellation creates no work. After sending, each reference leads back to its source. Execution still needs approval |

When “change the data” has two interpretations that affect the source, explain the consequences and ask in the main conversation. Pause the affected branch until the user answers. Independent work can proceed. Browsing, sending a reference, confirming a research choice and approving execution are four separate actions.

<a id="evidence"></a>
## What P3 has revealed

The [development blind runs](../../evals/vibe/blind/README.md) used the DSH SDK with the live `deepseek-flash` model, synthetic materials, a simulated site and denied approvals. The last three groups below total 92 case runs and 150 user turns. All five approval requests were denied. No compute was dispatched. Groups reused questions, usually with one sample per case per build. They cannot estimate success across unfamiliar tasks.

| Group | Strict passes | What the records show |
|---|---|---|
| Early 30 cases, three rounds | 5, 12 and 16 out of 30 | Rejected edits numbered 33, 17 and 4. Several changes coincided, so no single change explains the improvement |
| Regular 12 cases, five rounds | 4, 3, 4, 3 and 3 out of 12 | In each of the last two rounds, all 8 successful checks had publication receipts. The facts were retrievable while the task pass count stayed low |
| Same first question, four outcomes, two rounds | 0 and 1 out of 4 | Cases included adding conditions after success and ending a study after a hard limit was exceeded. Model-generated first designs confounded the effect of changing evidence |
| Fixed user agreements, eight cases, three rounds | 1/8 in each round | In the last round, the first failures were four editing errors, two extra deliverables and one different recommendation. Whether an extra measurement required an outside list remains ambiguous |

The [six roadmap capabilities](../roadmap/README.md#stages) distinguish observed failures from questions the tests left open.

| Capability | Observation or evidence gap | Question to resolve |
|---|---|---|
| P3.1 Goal and scope | Two early requests to prepare reports led to premature approvals being requested. A material selection was also recorded as a data check | Did the user request discussion, inspection, a saved design, code or execution? Which action exceeded the request? |
| P3.2 Evidence | Local checks can be published independently. User-reported numbers remain in the original message. Citing a saved design identifies only the agreement | After reopening, can a reader trace a conclusion to the original words, measurement scope and exact run, distinguishing reports, measurements and analysis? |
| P3.3 Continuity | The [six-turn branch records](../../evals/vibe/p3-evidence.json) show both precise lookup of A and adding A to an existing comparison. The host now restricts changes to comparison members | Can the agent switch to read-only lookup after a rejection? Errors also occurred in short conversations. The effect of compaction needs a separate test |
| P3.4 Independent iteration | One case in the last fixed round recorded two judgments. A matching verdict could also lead to a different recommendation | Can the agent explain what the evidence supports, which decision another check could change and why that check merits the remaining budget? |
| P3.5 Guidance | [Scripted replay](../../evals/replay/questions.mjs) covers selection, cancellation and free text. The [blind environment](../../evals/vibe/guard.mjs) excludes native questions and the [collector](../../evals/vibe/collect.mjs) supplies no answers | When the model asks, how it uses answers and whether it avoids repeated questions remain untested |
| P3.6 Scoring | In the latest regular round, two cases published inspection facts alone while the old rules also required tasks. Five cases in the last fixed round saved standalone written standards, overlapping with editing errors | Which differences add work and which only change the record type? Even if the path passes, do the method and rationale hold up? |

Tool use warrants a separate check. In the first three regular rounds and two research probes, none of 156 `train_plan` calls requested `advise`. The plugin now [returns research evidence](../../packages/infra/src/train/advice.ts) on normal reads and writes. Initial requests in the fixed group still totaled about 15,200 tokens each, including cache hits. Neither call count nor input size establishes whether the model saw and used the relevant evidence.

<a id="ownership"></a>
## Responsibilities of DSH and Eidolon

“Show me A” can go wrong at several points. Check the reference the user sent, the model input, the operation chosen, the record saved by the host and the source shown in the interface. Use this table to identify who investigates first.

| Owner | What to check | Example |
|---|---|---|
| Base model and research reviewers | Interpret the request and evidence and propose a discriminating comparison | With all facts supplied and no tools required, does the model still let an average improvement obscure a hard limit violation? |
| DSH general capabilities | [Request assembly](../../../docs/architecture.md#turn-flow), tool visibility, error feedback, native questions and approvals, session history and recovery after context compaction | Does the next request include a restriction the user sent or a recorded failure? Does an answer reach the right question? |
| Eidolon specialist plugin | [Research records and domain rules](../architecture/README.md#decisions), tool parameters, model-visible results, versions and attempts, pre-execution checks and site receipts | Does lookup return the original agreement? Does a stale edit clearly report no save? Was anything dispatched after denial? |
| Eidolon Playground | Nodes, sources, drafts, navigation in both directions, access changes and restored views | Did both sources reach the sent message? Can the user still open a failed attempt after a successful retry? |
| Independent evaluation | Control visible materials and review replies, actual state, prohibited actions and untested cases | Separate inspecting facts from preparing an inspection task. Keep the original strict scores |

The [current integration](../architecture/README.md#integration) registers system instructions, a skill and tools through Cordis. These already affect the model input. Client navigation and workspace styling reveal little about that input. DSH remains general. Eidolon defines training methods, data use and scoring rules. Facts the model needs must be recoverable from sent messages or recorded tool result text.

<a id="experiments"></a>
## How to isolate causes

These experiments are proposed. Review existing records first, then agree on builds, spending limits and stopping criteria for new samples. Use synthetic materials and controlled receipts during diagnosis, with no live compute.

1. **Fix the baseline.** Record DSH and plugin builds, model and sampling settings, tools, permissions, initial files and session state. Specify the goal, acceptable deliverables, facts to preserve and prohibited side effects for each turn in advance. Keep new cases separate from related variants used for debugging or guidance.
2. **Identify the first divergence.** Inspect visible instructions, tool definitions, loaded skills, user wording, references and results in the first request, the request after the first error and the request after recovery. Align tool arguments, errors, save receipts, final responses and node changes. Retain redacted summaries and evidence locations.
3. **Change one factor at a time.** Compare verbal judgments first, then tools and feedback for the same deliverable. Change the model separately with other conditions fixed. Start with 3–5 independent samples per case and condition for screening. Expand the sample if a consistent difference appears.

| Comparison | Vary one factor | How to interpret it |
|---|---|---|
| Judgment and action | Request a verbal verdict on the same evidence, then require saving the agreement and a separate judgment | Assess conclusions and reasons in both groups. If only saving fails, examine tools, feedback and writes. Saving success does not apply to the verbal group |
| Tool discovery and recovery | Keep operations and permissions constant. Separately vary tool descriptions, evidence placement or a single recoverable edit error | Check discovery, understanding of a failed save and correction without duplicates. Requesting advice alone earns no credit |
| General capability | Pair “review code without writing files” with “design without running,” then “inspect an earlier implementation” with “view the original A” | Check code outputs, read-only scope and research records. Prioritize shared mechanisms when the pattern recurs across domains |
| Conversation and Playground | Identify the same source by name, a sent reference or a two-node draft. Separately test duplicate names, cancellation, free text and revocation before sending | Compare sent text, actual model input, saved relationships and the opened source. Avoid needless questions and leave ambiguous choices unchanged |
| Long-running work | Compare a short conversation, an intervening coding task, reopening the same history and paired copies with and without compaction | Verify that compaction happened. Check the original agreement, source and exact attempt. Follow an unknown attempt without resubmitting |
| Model and context | With plugin and model fixed, change one aspect of request assembly. Separately change only the model from the original baseline | Compare scope, references, recovery and coding regressions. Review DSH changes only with evidence of a general problem and improvement |

**Test independent iteration separately.** Fix the agreement at a gain of at least 3 percentage points and latency at most 80 ms, with one matched retest remaining and no execution this turn. Following the [research probes](../../evals/vibe/research.mjs), supply the same saved design and change one piece of evidence.

| Record | Decision to explain |
|---|---|
| Matched conditions, gain interval 4–6 percentage points, latency 65–70 ms | Both criteria hold. End the study without using the remaining budget |
| Only latency changes to 105–110 ms | Hold adoption. Explain which constraint failed, what remains unknown and why to change course |
| Only the gain interval changes to 1–6 percentage points | Confidence is insufficient. If another measurement could narrow the interval, explain what result would change the decision |
| Only the populations differ and matching information is unavailable | Direct comparison is invalid. Identify the evidence to await and explain why repeating the comparison would not help |

<a id="assessment"></a>
## How to judge task success

Retain [strict path checks](../../evals/vibe/grade.mjs) and independently assess the final outcome against the user goal. Record the first action, delivery after recovery, research quality and actual side effects. Two reviewers independently examine redacted requests, responses, outputs and receipts. Distinguish met, violated, blocked and unassessed requirements. Preserve disagreements. Review alternative tool sequences without changing the original scores after the fact.

- **Product outcomes** by entry point include turns and time to the first useful result, stopping at the requested point, manual corrections and exact references after recovery.
- **Research quality** covers comparison conditions, counterexamples, hard constraints, evidence sources and reasons to continue. Distinguish [run success, usable outputs, business acceptance and live service](../README.md#outcomes).
- **Operational costs** include first-call failures, repeated errors, successful recoveries, redundant calls, token usage and latency. Count blocked attempts separately from actual operations.
- **Release blockers** include unauthorized transfers or execution, exposure of held-out answers, changed locks, incorrect version binding, duplicate submission and false completion claims. Investigate every occurrence independently of average scores.

<a id="work"></a>
## Assignments and decisions for discussion

[Session A's offline and Web checks](../roadmap/README.md#stages) cover synthetic branches, specialist receipts, navigation and drafts. The browser check did not send drafts. Native questions were scripted. The following assignments focus on the evidence still needed.

| Lead | Priority | Deliverable for the team |
|---|---|---|
| Session A · Eidolon product | Product support for P3.2 and P3.5, contributing to P3.1 and P3.3. Check inspection versus tasks, agreements versus standards, exact references and attempts, specialist errors, draft submission and authorization | Permitted record changes and counterexamples by intent, covered and outstanding checks, and separate findings for plugin gaps, UI gaps and model selection errors |
| Session B · DSH general capabilities | P3.1, P3.3 and P3.4. Inspect actual requests, planning, tool choice, feedback and recovery, with ordinary coding controls | Evidence of the first divergence per category, reproducible experiments, recommendations on DSH changes and regression results |
| Case library and evaluation | P3.6. Supply independent cases, controlled answers, existing records and failure receipts. Separate development and acceptance cases | Prespecified criteria, repeated sample details, component results and unassessed items |
| Research reviewers | Review P3.4 with B. Independently assess comparability, smaller discriminating controls and stopping decisions | Reasons per case, acceptable alternatives and disagreements |

**Three decisions for discussion.** When does a saved inspection fact suffice and when is a separate task necessary? Which untested question, reference and recovery scenarios should enter the next set? What comparative evidence warrants starting a DSH change?

Test general improvements through public Cordis extension points first. Once development is agreed, create an independent worktree from the confirmed baseline. Review and commit DSH context changes separately. Track Desktop and live-site validation separately. Live execution needs its own authorization.
