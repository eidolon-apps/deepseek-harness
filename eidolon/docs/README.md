# Eidolon product charter · AI for AI

English | [中文](README.zh.md)

## Summary

**Models train models.** Users describe a behavior to change. An agent uses authorized models, data and compute to test hypotheses, find regressions and deliver reusable results. Users can start at any stage and finish with the artifact they need. This document proposes a design for review. See the [plugin guide](../packages/infra/README.md) for available features.

**Core experience.** Users work with AI in natural language to set goals and weigh tradeoffs. Chat explains results. Playground shows the evidence for the same work. Users can select evidence and continue in the original conversation. Start with the [review classification example](playground/README.md#collaboration) and [next tasks](#next).

**Review path**　Start with [two projects and three sessions](project/README.md#links) and their lifetimes, then review the [side pane](playground/README.md#views) and [links and edits](playground/README.md#linking). For engineering, see [SQLite storage and business versions](architecture/persistence/README.md), [DSH integration](architecture/README.md#navigation) and [Infra execution](infra/README.md).

Follow [entry](playground/README.md#start), [scope](playground/README.md#scope) and [comparison](playground/README.md#compare) to check [scenarios and methods](capabilities/README.md). See [product research](research/README.md) and the [screenshot index](references/monostate/README.md).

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

1. **Ask which error costs more.** If policies change often, compare against current policies on historical cases. If stale information caused the errors, the user can finish with updated retrieval. Consider training if the model still makes invalid promises given the right policy.
2. **Support several outcomes for the same goal.** An operator can take a set of disputed cases with explanations. An engineer can pin a base model for fine-tuning. A reviewer can reuse both outputs for a blind comparison. All three see the same task version, groups and evidence gaps.
3. **Keep Project in Playground.** One directory in a DSH workspace can support several independently delivered projects. Projects and sessions link many to many. Reach projects from a session and discussions from a project. Viewing, linking and writing are separate actions. Each change names one project. DSH owns workspaces, sessions, approvals and jobs.
4. **Verify on connected Eidolon Infra.** Even with a local development control service, submit cleaning, generation, training, evaluation and serving to the connected workspace. A verified result identifies where it ran, what it used and how to reproduce it. The host handles interaction, authorization and tracking.

-----

<a id="benchmark"></a>
## Three Monostate benchmark cases

Review the same business problem from three angles. Identify what users can observe and when work may proceed. The six entries describe intentions. The catalog lists capabilities. Playground shows selected work and actual evidence.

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
| 02 Benchmark Monostate | Connect conversation, progress, artifacts, comparison and trials using one case from the [gallery](references/monostate/README.md) | Open examples from a failed metric, try that version and return to the conversation. Recover the result after refresh |
| 03 Serve different skill levels | The [Playground](playground/README.md) accepts goals, scenario browsing, method selection or a mix | Beginners need no algorithm names. Questions preserve expert choices of method, code and model |
| 04 Learn from other products | Adopt editable starts from ML Intern, constrained comparisons from AWS, sample review and reusable versions from data and evaluation tools | Entry actions only edit drafts. Preview before expanding. Reuse an evaluation across prompts, rules, retrieval and training |
| 05 Start or finish anywhere | Each stage accepts existing inputs and delivers a reusable result | Evaluate an imported model alone. Finish with a cleaned export. Resume from the same version |
| 06 Generalize training | The [capability catalog](capabilities/README.md) separates scenarios, evidence, methods, resources and delivery. The agent adapts to evidence | Routing, extraction and forecasting on the same table use different units, splits and scores. Novel tasks allow custom validation |
| 07 Define scope and validate in batches | Review the full initial scope and gather evidence incrementally | Distinguish discoverable options from runnable combinations on this site. Each addition includes a failure case |
| 08 Use Infra throughout | The [execution design](infra/README.md) spans Sandbox, volumes, training, Model APIs, evaluation, batches and endpoints | Check data versions, calls, hardware, artifacts and release under the connected identity. Keep offline tasks pending. Never train on the developer machine |
| 09 Reuse Modal | Use compatible SDK, CLI and skills through the plugin. Resolve address, identity and available capabilities through Connect and the site | Verify minimal calls, failures and cleanup in the same workspace. Prevent ambient profiles or fallback to another site |
| 10 Use available compute | Authorized development checks can target real GPUs without artificial small-scale caps. Group operations within the granted scope and account for usage | Report resources, attempts, time and stop results. Compute authorization does not expand data transfer, deletion or publication rights |
| 11 Prioritize visual clarity | Show evidence, open issues and next action beside task status. Choose charts for the question | Verify both themes, narrow panels, keyboard, long content and error states. Text and charts use identical definitions |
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
| P1 and P2 · Storage and execution | SQLite holds four business entities and their versions. Three sessions link to two projects and recover the original order and result across sessions | Single-host checks do not cover collaboration across accounts or synchronization across hosts |
| P3 · Reuse | Import decisions, reject duplicate sources, compare versions and reference standards or reports under session access checks | Old runs and authorizations stay with the source. References grant no execution rights |
| C1 · Data and evaluation | Stop after cleaning, criteria or separate reports. Reconnect to site execution | The six entries express intentions. Check inputs, executable code and criteria for each new task |
| C2 · Models train models | Inspect teacher proposals, usage decisions, separate training approvals, independent reloads and critical false positives | Distinguish scripted confirmations from human judgments. Check each source and method separately and keep failed experiments |
| C3 and C4 · Delivery and expansion | Find a model artifact by run | Candidate trials, batch inference, endpoint deployment and rollback still need end-to-end validation. Check additional modalities and methods individually |

-----

<a id="next"></a>
## Next tasks and acceptance criteria

**The next delivery lets a first-time user work with a real agent.** Use [review classification](playground/README.md#collaboration) for C2 and a request for a data quality report alone for C1. Both paths share one conversation and sidebar. Keep P1 through P3 under regression tests. This sequence orders development and leaves users free to choose where to start.

| Order and ownership | Deliverable | Evidence to proceed |
| --- | --- | --- |
| Agree on result navigation first | Identify project, task version, run, result kind and permitted detail. Reuse [DSH messages and sidebar](architecture/README.md#navigation) | Status and evaluation for one run have distinct destinations. Old messages remain readable. Explain unavailable versions |
| Parallel A · Live conversation | Use the configured DSH chat model to clarify goals, inspect permitted material and explain tradeoffs, results and next steps. Respect expert constraints | Start in a blank session. Change direction, take only a report or decline training. Offer model selection if needed. Require no identifiers |
| Parallel B · Messages and drafts | Name actions for their results. Distinguish discussion, edit target and references in the composer. Bring a report back to the original draft for follow-up | Reach both results within one turn. Verify preview, cancellation and sending separately. Preserve A’s target and attachments when viewing B |
| Parallel C · Playground first view | Prioritize goal, progress, decisions and results. Expand management on demand. Accept message links and support return navigation | Users can identify the current work, risks and next action. Open evidence directly. Refresh preserves the project and selected version |
| Combined check · C1 and C2 | Check both directions against saved records, then use a real conversation to execute approved work through Connect on Eidolon Infra | Pass the Web checks below. Reconcile the UI, session, project revisions and site receipts |
| Next · Data, experiments and trials | In parallel, extend disagreement review and sample references, comparable experiments and regression analysis. Start C3 trials once candidates reload | Corrections create a revision and preserve old scores. Separate development and sealed data. Run both versions on one new input and allow stopping there |
| Expand methods and delivery | Add approved business data, teachers and student methods. Test extraction. Extend batches, endpoints and scenarios through C3 and C4 | Keep baselines, failures and recovery evidence for each combination. Verify separate approval, real calls, rollback and release. Advertise only verified capabilities |

**Acceptance for the next demo.** [Dialogue cases](../evals/dialogue/README.md) use real models and a simulated site. [Compute integration tests](../README.md) drive a real site by script. Retain both. Product acceptance also requires a continuous record connecting live dialogue, user approval and real site activity. Scripted approvals cannot count as human review.

1. **Ask for a report alone.** Start with the user’s own goal. During clarification, request a data check without training. Open the report from chat and reference the evidence in a draft. Verify zero training submissions.
2. **Exercise training.** Review teacher examples and their intended use. Separately approve student training. Record the GPU call, weight reload and independent evaluation. Open the experiment and then the evaluation from separate messages. Users can explain the overall outcome and the critical regression and may retain the current system.
3. **Return and recover.** Switch among [two projects and three sessions](project/README.md#links), disconnect, reopen and reach the original version from its message. Browsing and recovery never resubmit work. Keep [visual evidence](playground/README.md#quality) for wide and narrow panes, both themes and keyboard navigation, plus a keyless session replay.

Work on `eidolon_dev` and prefer changes under `eidolon/`. The lead coordinates result navigation and acceptance cases before assigning A, B and C to independent sessions. Combine their checks after individual validation and record outstanding [delivery criteria](#outcomes).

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
