# Eidolon product charter · AI for AI

English | [中文](README.zh.md)

## Summary

**Models train models.** Users describe a behavior to change. An agent uses authorized models, data and compute to test hypotheses, find regressions and deliver reusable results. Users can start at any stage and finish with the artifact they need. This document proposes a design for review. See the [plugin guide](../packages/infra/README.md) for available features.

**One session, one canvas, shared artifacts.** Each user-facing DSH session has one Playground. Chat records what happened in time order. The canvas keeps artifacts together for inspection, comparison and reuse. Open a development comparison from Chat to find that exact version. From case 47, return to the source message or add a reference to the current draft and ask why the model treated a promised refund as a completed payment.

**Start with the [offline prototype in Chinese](prototype/index.html).** In the blank session, describe a goal or [explore by scenario or training method](capabilities/README.md#discovery) to work on the same editable proposal. Switch back to refund review to try another method from a candidate on the [canvas](playground/README.md#views) or [bring an error back to Chat](playground/README.md#compare). The data and actions are simulated.

Review [two projects and three sessions](project/README.md#links) and [the path from draft to experiment](project/README.md#proposal). For engineering, follow [DSH entry points and checks](architecture/README.md#exploration), [artifact navigation and recovery](architecture/artifacts/README.md), [SQLite business versions](architecture/persistence/README.md) and [Infra execution](infra/README.md). The [development plan](roadmap/README.md) lists dependencies and acceptance criteria.

## Contents

- [Decisions for review](#review)
- [Three Monostate benchmark cases](#benchmark)
- [How models collaborate](#loop)
- [Twelve requirements and acceptance checks](#requirements)
- [Initial scope and validation sequence](#delivery)
- [Existing capabilities and verification limits](#implementation)
- [Next tasks and acceptance criteria](#next)
- [What counts as delivery](#outcomes)

-----

<a id="review"></a>
## Decisions for review

Use one request to test the design. **“Our assistant promises refunds we cannot honor. I still want eligible customers to get refunds.”**

**Start with a problem, a scenario or a method.** A newcomer can use a customer service reply to distinguish a promised refund from a completed one. A practitioner can specify direct preference optimization (DPO) first, then select a scenario and inspect data. Both use the same [proposal artifact](playground/README.md#start). The stage sets where to stop, the scenario identifies the behavior to improve and the method describes how. People can move between conversation, direct selection and AI explanations without changing user modes.

1. **Ask which error costs more.** If policies change often, compare against current policies on historical cases. If stale information caused the errors, the user can finish with updated retrieval. Consider training if the model still makes invalid promises given the right policy.
2. **Support several outcomes for the same goal.** An operator can take a set of disputed cases with explanations. An engineer can pin a base model for fine-tuning. A reviewer can reuse both outputs for a blind comparison. All three see the same task version, groups and evidence gaps.
3. **Place artifacts in the turn that produced them.** One request can yield a proposal, samples, training progress and a comparison. Give each artifact a name and a source. Update progress in place and preserve earlier findings. Zooming, arranging, hiding and returning leave experiments intact and send no content to the model.
4. **Link projects as needed.** Switching sessions switches canvases. Previewing a different project keeps the current canvas. Start with a discussion and save later. Projects and sessions stay many to many. Fresh ordinary messages can default to the sole eligible project. With several, choose one for changes. Discussion can stay unbound. Execution requires separate authorization.
5. **Verify on connected Eidolon Infra.** Even with a local development control service, submit cleaning, generation, training, evaluation and serving to the connected workspace. A verified result identifies where it ran, what it used and how to reproduce it. The host handles interaction, authorization and tracking.

-----

<a id="benchmark"></a>
## Three Monostate benchmark cases

Choose any of the [six entry points](playground/README.md#entry) and check one business question against three public sources. The [screen and video comparison](roadmap/README.md#evidence) separates observable interactions from Eidolon decisions.

| Reference | Decision | Required counterexample |
| --- | --- | --- |
| [Business demos](references/monostate/training/README.md#scenarios) | Split one goal into selectable deliverables. Locate the failure and train only where learning is justified | Selecting policy and escalation yields two reports. One can finish if the other lacks data. No training or release |
| [Six stages of the 70-second video](references/monostate/demo/README.md#timeline) | Suggestions become drafts. Conversation leads to artifacts and verifiable execution. Preserve the goal and scope across transitions | Empty searches permit import or a synthetic preview. Synthesis does not mean training has started. Reconnecting cannot create a job |
| [Playground artifact history](references/monostate/README.md#comparisons) | Retain sources, changes, models, evaluations and trials. Return to the original business question before delivery | Keep the current version when false refund claims exceed limits despite better curves. Verify model identity with a fresh input before claiming usability |

**Suggested release checks.** C1 delivers two independent reports without training. C2 validates a path from no matches through sample generation, review, student training and independent checks, including early exits. C3 verifies cross-session trials, batches, authorized deployment and rollback for one candidate. C4 broadens scenario coverage.

-----

<a id="loop"></a>
## How models collaborate

Different models, programs or people can fill each role. Specify who may see each input and what evidence would overturn a decision. A model's explanation is a hypothesis to test.

| Role | Work in one iteration | Evidence and limits |
| --- | --- | --- |
| Task agent | Infer the task, use tools to check gaps and propose the least expensive experiment that distinguishes causes | Record user constraints, competing explanations, selection criteria, open questions and stop conditions. A suggestion grants no permission |
| Teacher and data assistant | Label, create counterexamples, rewrite or distill within scope. Prioritize disagreement and scarce cases | Record source, model and instruction versions, derivation, sample review and rejection reasons. Reviewed synthetic examples retain their origin. Withhold sealed answers |
| Student and baseline | Teach a behavior. Compare with the current system, rules, prompting, retrieval or a prior student | Pin visible inputs and comparison conditions. Save a reloadable candidate with inference dependencies. Size, architecture and deployment target may differ |
| Verifier, judge and human | Check deterministic requirements first. Blind subjective comparisons, randomize order and calibrate a sample against human judgments | Report ties, disagreements and indeterminate cases. Flag a shared teacher and judge. Withhold a win without independent evidence |
| Diagnostic agent | Use development failures to distinguish source, label, threshold, model and runtime issues. Propose one controlled change | Apply accepted feedback to a new data version. Keep development cases in their split and obtain training demonstrations independently. Retire exposed or repeatedly tuned cases from final evaluation. Preserve past score definitions |

**Stopping is an agent decision.** Stop affected work when the baseline passes, the requested artifact is ready, key evidence is missing, attempts yield no meaningful gain, authorized resources run out or the user pauses. Deliver findings and open issues. Recommend another iteration only if new evidence could change the decision.

-----

<a id="requirements"></a>
## Twelve requirements and acceptance checks

Review each decision separately. Linked chapters cover evidence, limits and validation.

| Requirement | Decision | Acceptance evidence |
| --- | --- | --- |
| 01 Preserve research | The [research report](research/README.md) records sources, findings, limitations and rationale | Trace decisions to public sources or project code. Separate observations from inferences |
| 02 Benchmark Monostate | Use the [gallery](references/monostate/README.md) to design side-by-side inspection, live updates and history | Reach two distinct artifacts in one turn. Reload an old version. Return from an authorized development case to its source card or cite it in a draft |
| 03 Serve different skill levels | Offer both paths in blank sessions and existing canvases. Chat directly, find scenarios for a method, combine filters or enter a custom choice | Newcomers can stop at a report. Expert method and base choices survive to confirmation. Missing preference pairs surface a gap without silent substitution |
| 04 Learn from other products | Adopt editable starts from ML Intern, constrained comparisons from AWS, sample review and reusable versions from data and evaluation tools | Entry actions only edit drafts. Preview before expanding. Reuse an evaluation across prompts, rules, retrieval and training |
| 05 Start or finish anywhere | Each stage accepts existing inputs and delivers a reusable result | Evaluate an imported model alone. Finish with a cleaned export. Resume from the same version |
| 06 Generalize training | The [capability catalog](capabilities/README.md) separates scenarios, evidence, methods, resources and delivery. The agent adapts to evidence | Routing, extraction and forecasting on the same table use different units, splits and scores. Novel tasks allow custom validation |
| 07 Define scope and validate in batches | Review the full initial scope and gather evidence incrementally | Distinguish discoverable options from runnable combinations on this site. Each addition includes a failure case |
| 08 Use Infra throughout | The [execution design](infra/README.md) spans Sandbox, volumes, training, Model APIs, evaluation, batches and endpoints | Check data versions, calls, hardware, artifacts and release under the connected identity. Keep offline tasks pending. Never train on the developer machine |
| 09 Reuse Modal | Use compatible SDK, CLI and skills through the plugin. Resolve address, identity and available capabilities through Connect and the site | Verify minimal calls, failures and cleanup in the same workspace. Prevent ambient profiles or fallback to another site |
| 10 Use available compute | Authorized development checks can target real GPUs without artificial small-scale caps. Group operations within the granted scope and account for usage | Report resources, attempts, time and stop results. Compute authorization does not expand data transfer, deletion or publication rights |
| 11 Prioritize visual clarity | [Interaction designs](playground/README.md#views) show overview and focus, evidence and next action. Preserve user arrangements | Verify both themes, narrow panels, keyboard, long content and error states. Background updates preserve focus. Text and charts agree |
| 12 Preserve DSH architecture | [Architecture](architecture/README.md) reuses native navigation, sessions, storage domains, tools, approvals, Jobs and layout. Keep project links in Eidolon | Both directions agree after restart. Unlinking preserves history. Disposal releases registrations. Old records remain readable and recovery avoids resubmission |

-----

<a id="delivery"></a>
## Initial scope and validation sequence

**Cover each starting and stopping point and several distinct learning problems.** Existing records, briefs, approvals, run history and development feedback provide the starting point. These proposed batches describe dependencies. Users choose their own path.

| Batch | User outcome | Evidence needed |
| --- | --- | --- |
| C1 · Task and remote execution | Start with language, files or a model. Finish with criteria, a dataset or a baseline report | Validate six starting points, task versions, cleaning differences and real classification in parallel. Rejoin a remote CPU call, reload artifacts and verify release on cancellation |
| C2 · Models train models | Check conversation and evidence with review classification, then extend to field extraction. Have a teacher suggest demonstrations, sample and check them, then train a student. Keep failed experiments | Compare with rules or constrained decoding. Check a single-GPU supervised LoRA step, saving, isolated reload, field diffs and regression blocking. Separate engineering trials from business training |
| C3 · Evaluation and delivery across tasks | Use audio events to test timing and device limits. Use retrieval to test ranking. Try, compare or batch a reloadable result | Replay comparable conditions and locate regressions without writing to real devices. Separately authorize and verify a private endpoint, live request, rollback and shutdown |
| C4 · Complete initial coverage | Exercise generation, preference, forecasting, vision, sequential decisions and research reproduction with user code or evaluators | Verify a baseline, sufficient input, missing evidence, recovery and a reusable artifact for each family. Track combinations per site and keep unverified ones as research options |

<a id="implementation"></a>
## Existing capabilities and verification limits

**Current coverage.** P1 through P3 track project ownership, execution and reuse. C1 through C4 track user outcomes. Check them independently in the [plugin](../packages/infra/README.md) and [integration tests](../README.md).

| Scope | What can be checked | Limits and remaining checks |
| --- | --- | --- |
| A0 · Entry points and messages | [Empty Sessions and the side pane](../packages/infra/src/client/Playground.tsx) support scenario or method search, locked choices and drafts. Users can start in chat. [Native navigation](architecture/artifacts/README.md#navigation) distinguishes results in one message and returns from each card | Check cancellation during Session switches, missing targets, collapsed history and paging together in one long conversation |
| A1 · Session plans and placement | The [Host](../packages/infra/src/train/projects/board-remote.ts) and Web UI support previews, saves, edits and alternative methods. Older versions and manual placement survive reopening | Check required material, site capabilities and permissions for each plan. A selected method may still be unavailable |
| A2 · Canvas and chat | The [session canvas](../packages/infra/src/client/SessionCanvas.tsx) supports zoom, placement, list mode, run navigation and sample inspection. Chrome checks covered returning to a self-test row and confirming locked edits | Check collapsed messages, paginated history and references together in longer conversations |
| A3 · Sessions and access | Two clients verified concurrent saves, unlinking and read-only fork history after restart. Restored plain drafts in linked sessions require an explicit choice. Submission rechecks the source and connection | Browser validation of a real site switch during revocation remains open |
| A4 · Reports and training | [Observed results](roadmap/README.md#observed) cover 16,000 reviews, a standalone report, teacher labels, single-GPU training, reconnecting and multiple cards. Revisions can pin the original conditions | Use self-test cases to investigate causes and independent evaluation to check regressions. A previously seen holdout cannot serve as fresh release evidence |
| A5 · Private delivery | [One Web Session](roadmap/README.md#observed) covered revision from self-test errors, retraining, comparison and an authorized trial, private deployment, invocation and shutdown. The comparison favored keeping revision one | Compare both versions side by side on the same inputs. The private exercise did not switch production traffic |
| P1 and P2 · Storage and execution | SQLite holds four business entities and their versions. Three sessions link to two projects and recover the original order and result across sessions | Single-host checks do not cover collaboration across accounts or synchronization across hosts |
| P3 · Reuse | Import decisions, reject duplicate sources, compare versions and reference standards or reports under session access checks | Old runs and authorizations stay with the source. References grant no execution rights |
| C1 · Data and evaluation | Stop after cleaning, criteria or separate reports. Reconnect to site execution | The six entries express intentions. Check inputs, executable code and criteria for each new task |
| C2 · Models train models | Inspect teacher proposals, usage decisions, separate training approvals, independent reloads and critical false positives | Distinguish scripted confirmations from human judgments. Check each source and method separately and keep failed experiments |
| C3 and C4 · Delivery and expansion | [Trials and private functions](../packages/infra/README.md#iteration) require the original Session and an independently tested, passing built-in single-GPU classifier. Deployment, invocation and stopping each require approval | File batches, managed endpoints and traffic rollback need separate validation. Evaluate additional modalities and methods individually |

-----

<a id="next"></a>
## Next tasks and acceptance criteria

**First verify that people can produce a proposal they understand.** A newcomer asks to extract promises without training. A practitioner asks what is missing for DPO. Both paths retain intent, explain feasibility and allow an early stop. Earlier results open at the original version. Trying another method from a candidate preserves the experiment.

The [development plan](roadmap/README.md#stages) has six stages, A0 through A5. A4 covers comparing training versions and reconnecting to original calls. A5 checks trials and delivery. Workspace functions, managed endpoints and production cutovers require separate evidence.

-----

<a id="outcomes"></a>
## What counts as delivery

Execution, artifact usability, business acceptance and deployment each need evidence. If a student improves field accuracy but mislabels pending refunds as paid more often than allowed, keep the current version. The user can finish with a regression report and review cases.

| Claim | Required evidence | When missing |
| --- | --- | --- |
| Run succeeded | Terminal site state, successful program and complete outputs | Report failure or unresolved status and retain partial results |
| Artifact usable | Verify files or reload and run the identical model in a fresh environment | Keep an experiment record and name missing dependencies |
| Goal met | Comparable baseline, sufficient independent evidence and all hard constraints met | Separate failure from insufficient evidence and keep the baseline |
| Service live | Authorized endpoint version, routing and a real request receipt | Identify the version still serving and use authorized rollback if needed |

**Suggested measures.** By entry point, track time to first useful artifact, goal completion at chosen exit, reuse across sessions, detected regressions, reconciliation time and resources per accepted artifact. Separate success without training, failed experiments and abandonment. Duplicate submissions, unauthorized transfer, evaluation leakage and unapproved releases block acceptance.
