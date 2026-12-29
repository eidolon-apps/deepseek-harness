# Eidolon product charter · AI for AI

English | [中文](README.zh.md)

## Summary

**Vibe Training.** Describe a question or a change you want. The agent works from the evidence available, proposes a way to test it and adapts the work as results arrive. You can start with a model, code, a dataset or a goal and stop at a proposal, a report or a reusable artifact. This charter describes product goals. See [plugin capabilities](../packages/infra/README.md) for implemented paths.

**One conversation, one Playground.** Keep ordinary coding and research in the same DSH session. Describe goals, change requirements and approve execution in chat. Playground shows what each decision used and produced. Open a card from a message or bring an exact result back to the composer. No project switch or training mode is required.

**The first useful artifact can be a proposal.** An agent can publish a proposal before connecting to compute. Later choices can replace an input, revise it, try another method or compare several results. Progress updates the current card. A new decision preserves its source. Discussion, browsing and ordinary coding create no spurious work.

In the [offline prototype](prototype/index.html), try comparing two existing models, changing the evaluation set and returning to the original proposal. The refund example also demonstrates quoting a single case. All actions are simulated.

Review the [user journey](playground/README.md#journey), [reuse across sessions](assets/README.md) and [browser evidence](roadmap/README.md#full-run). For engineering review, see [storage and recovery](architecture/persistence/README.md).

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

Start with “I already have two models. Plan a comparison on new data. Do not run it yet.” The proposal identifies the inputs, protocol and unresolved choices. No labels, split, training run or site login is mandatory to discuss it.

For a different question, “How can support avoid promising refunds it cannot deliver?”, someone can start with a reply or choose a method such as direct preference optimization (DPO). Both lead to the same [discussion in chat](playground/README.md#start).

1. **Ask which error costs more.** If policies change often, compare against current policies on historical cases. If stale information caused the errors, the user can finish with updated retrieval. Consider training if the model still makes invalid promises given the right policy.
2. **Support several outcomes for the same goal.** An operator can take a set of disputed cases with explanations. An engineer can pin a base model for fine-tuning. A reviewer can reuse both outputs for a blind comparison. All three see the same task version, groups and evidence gaps.
3. **Place artifacts in the turn that produced them.** One request can yield a proposal, samples, training progress and a comparison. Give each artifact a name and a source. Update progress in place and preserve earlier findings. Zooming, arranging, hiding and returning leave experiments intact and send no content to the model.
4. **One Playground per main session.** The Playground follows the active conversation. Multiple tasks can share one conversation. Users choose specific datasets, models or evaluations to bring into another session.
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

The [roadmap](roadmap/README.md#stages) orders engineering work. C1–C4 group the evidence we need across scenarios. A specialized trainer or private deployment cannot stand in for a new task reaching Playground.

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
| 03 Serve different skill levels | Offer both paths from one entry in new and existing sessions. Chat directly, find scenarios for a method, combine filters or enter a custom choice | Newcomers can stop at a report. Expert method and base choices survive to confirmation. Missing preference pairs surface a gap without silent substitution |
| 04 Learn from other products | Adopt editable starts from ML Intern, constrained comparisons from AWS, sample review and reusable versions from data and evaluation tools | Entry actions only edit drafts. Preview before expanding. Reuse an evaluation across prompts, rules, retrieval and training |
| 05 Start or finish anywhere | Each stage accepts existing inputs and delivers a reusable result | Evaluate an imported model alone. Finish with a cleaned export. Resume from the same version |
| 06 Generalize training | The [capability catalog](capabilities/README.md) separates scenarios, evidence, methods, resources and delivery. The agent adapts to evidence | Routing, extraction and forecasting on the same table use different units, splits and scores. Novel tasks allow custom validation |
| 07 Define scope and validate in batches | Review the full initial scope and gather evidence incrementally | Distinguish discoverable options from runnable combinations on this site. Each addition includes a failure case |
| 08 Use Infra throughout | The [execution design](infra/README.md) spans Sandbox, volumes, training, Model APIs, evaluation, batches and endpoints | Check data versions, calls, hardware, artifacts and release under the connected identity. Keep offline tasks pending. Never train on the developer machine |
| 09 Reuse Modal | Use compatible SDK, CLI and skills through the plugin. Resolve address, identity and available capabilities through Connect and the site | Verify minimal calls, failures and cleanup in the same workspace. Prevent ambient profiles or fallback to another site |
| 10 Use available compute | Authorized development checks can target real GPUs without artificial small-scale caps. Group operations within the granted scope and account for usage | Report resources, attempts, time and stop results. Compute authorization does not expand data transfer, deletion or publication rights |
| 11 Prioritize visual clarity | [Interaction designs](playground/README.md#views) show overview and focus, evidence and next action. Preserve user arrangements | Verify both themes, narrow panels, keyboard, long content and error states. Background updates preserve focus. Text and charts agree |
| 12 Keep DSH architecture | [Architecture](architecture/README.md) uses native navigation, sessions, storage, tools, approvals, Jobs and layout | Reopening restores the same history without resubmission. Disabling removes registrations |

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

**Current status.** Check the [plugin](../packages/infra/README.md) and [test workflow](../README.md) for coverage.

| Scope | What can be checked | Limits and remaining checks |
| --- | --- | --- |
| Research proposals | [Offline replay](../evals/replay/sessions.mjs) records five plan locations across six turns, checks sources after reopening and makes no site calls | A script supplies tool calls. Autonomous tool choice, remote receipts for custom code and comparisons of verified outputs need separate checks |
| A0 · Entry points and messages | [Empty Sessions and the side pane](../packages/infra/src/client/Playground.tsx) support scenario or method search, locked choices and drafts. Users can start in chat. [Native navigation](architecture/artifacts/README.md#navigation) distinguishes results in one message and returns from each card | Check cancellation during Session switches, missing targets, collapsed history and paging together in one long conversation |
| A1 · Session plans and placement | The [Host](../packages/infra/src/train/playgrounds/board-remote.ts) and Web UI support previews, saves, edits and alternative methods. Older versions and manual placement survive reopening | Check required material, site capabilities and permissions for each plan. A selected method may still be unavailable |
| A2 · Playground and chat | The [Playground overview](../packages/infra/src/client/SessionCanvas.tsx) groups steps by version with folding, run navigation, example inspection and optional manual arrangement. Chrome checks covered returning to a self-test row and confirming locked edits | Check collapsed messages, paginated history and references together in longer conversations |
| A3 · Access | Sending checks reference content, session and connection again | Test revocation during a site change |
| A4 · Reports and training | [Observed results](roadmap/README.md#observed) cover 16,000 reviews, a standalone report, teacher labels, single-GPU training, reconnecting and multiple cards. Revisions can pin the original conditions | Use self-test cases to investigate causes and independent evaluation to check regressions. A previously seen holdout cannot serve as fresh release evidence |
| A5 · Private delivery | [One Web Session](roadmap/README.md#observed) covered revision from self-test errors, retraining, comparison and an authorized trial, private deployment, invocation and shutdown. The comparison favored keeping revision one | Compare both versions side by side on the same inputs. The private exercise did not switch production traffic |
| Persistence | SQLite keeps versions and run receipts per session | No cross-host synchronization |
| Reuse across chats | Add data, models or evaluations from the same workspace. Try eligible models in a new chat | A trial needs its own approval. Deploy and stop in the original chat |
| C1 · Data and evaluation | Stop after cleaning, criteria or separate reports. Reconnect to site execution | The six entries express intentions. Check inputs, executable code and criteria for each new task |
| C2 · Models train models | Inspect teacher proposals, usage decisions, separate training approvals, independent reloads and critical false positives | Distinguish scripted confirmations from human judgments. Check each source and method separately and keep failed experiments |
| C3 and C4 · Delivery and expansion | [Trials and private functions](../packages/infra/README.md#iteration) support verified CPU text models passing internal acceptance and single-GPU students passing independent evaluation. Try across chats in a workspace. Approve deployment, invocation and stopping in the original chat | The signed-in trial page relies on the DSH host. Validate batches, managed endpoints, production traffic and rollback separately |

-----

<a id="next"></a>
## Next tasks and acceptance criteria

First check whether the same session can hold an evaluation proposal without execution, a revision from an earlier input and a comparison across two independent results. A user can stop after any one of those outcomes.

Follow the [staged delivery plan](roadmap/README.md#stages). Existing A0–A5 observations describe the specific paths exercised. They do not establish generic coverage.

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
