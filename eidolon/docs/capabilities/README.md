# Scenarios, methods and initial capabilities

English | [中文](README.zh.md)

[Back to the charter](../README.md)

## Summary

“Train a support model” could mean routing, policy search, extraction, rewriting or checking actions. Identify the decision to change before defining a valid example. This proposed catalog specifies what the first release should understand and test. Algorithms are candidates for comparison. See the [plugin guide](../../packages/infra/README.md) for current tools.

## Contents

- [Explore by scenario or training method](#discovery)
- [What one set of returns can tell us](#decisions)
- [Independent choices](#dimensions)
- [Initial scenarios and checks](#scenarios)
- [Choosing a method](#methods)
- [Scale and data conditions](#scale)
- [Unlisted tasks](#extension)

-----

<a id="discovery"></a>
## Explore by scenario or training method

[Monostate’s training page](https://monostate.ai/training) groups 13 examples of specialized models under language models, text, vision, tabular data and semantic matching. It marks five more as coming soon. See the [training page review](../references/monostate/training/README.md) for individual examples. These groups help people find familiar terms. For a request like “reduce disputes over returns,” choosing a single data type up front hides other approaches.

Use the same proposal from a [blank session or an existing canvas](../playground/README.md#entry). Start with a goal or an artifact and skip classification entirely. The six stage choices only describe where to begin and when to stop. Scenario and method can be left open independently or combined.

| Entry | What appears first | What to decide next |
| --- | --- | --- |
| Chat directly | One example and two plausible interpretations. When someone asks to check refunds, ask whether to find promises or verify payments | Show an extraction example for promises. Request transactions only for payment checks. Stop at export for a one-time list |
| Explore by scenario | Browse [scenarios](#scenarios) by finding evidence and extracting fields, deciding and predicting, generating and rewriting, or taking action. Search by business terms, materials, inputs and desired outputs | Choose refund promise extraction and inspect when fields stay blank and which mistakes matter. Compare rules, retrieval and learning options against demonstrations, feedback and baselines |
| Explore by training method | Search [method families](#methods) and aliases. Show the intended change, learning signal, minimal example and constraints. Offer baselines that need no training separately | Start with DPO and find tasks with ranked answers to the same input. Keep just the method until data clarifies the goal. Lock LoRA independently as an update strategy |
| Continue from an artifact | Preview origin, permitted use and version. Try another method from a candidate, or use a report to select errors to reduce | Decide whether the candidate is a baseline or a starting checkpoint. Reuse allowed inputs, preserve old results and redefine outputs and acceptance for a different scenario |

**How the paths converge.** Given the same materials, goal, locks and site, choosing method or scenario first must produce the same missing requirements and feasibility judgment. Order only changes what gets explained first. Both entries share a search state and keep selections on switching. Clearing a filter affects the list alone. Removing a constraint takes explicit action. Preserve conflicting locks and explain why they conflict.

**How candidates appear.** Search terms and aliases rank results. Explicit constraints apply together. Prioritize inexpensive baselines that can be verified with existing material and explain their relevance. Show each candidate once. Keep blocked choices available for inspection, revision or later completion. When no options match, keep the input and offer a [custom task or code](#extension). Identify connection and access failures separately from empty results.

**Three outcomes for the same case.** In the [prototype](../prototype/index.html), T1 is a simulated set of authorized training demonstrations with one acceptable answer per input. D7 is a development set. Its four false confirmations can guide collection of independent training examples. Never move the cases into T1.

| Selection | What can be concluded | Next action |
| --- | --- | --- |
| Refund promise extraction, evaluation only | Existing predictions allow a check for false confirmations. A training choice can wait | Keep the model and criteria fixed. Deliver a report. Without ground truth, limit conclusions to examples or distributions |
| Refund promise extraction, DPO locked | T1 lacks preferred and rejected answers for the same input. Demonstrations for different inputs cannot form a pair | Keep DPO and prepare pairs first, explicitly switch to supervised fine-tuning (SFT), or evaluate only. Preview the effects before switching |
| Refund promise extraction, SFT with LoRA | T1 allows a demonstration format check. Trainer, base, target layers, resources and usage still need verification | Show what data the teacher, student and reviewer can each see. Save an unverified proposal for later. Require both readiness and execution authorization before submission |

**Test another question.** For retrieving similar returns from photos and descriptions, verify the historical corpus and relevance labels. If a locked text encoder cannot read images, keep the choice and surface the conflict. The user can select a multimodal model or evaluate text alone. Text results cannot establish image retrieval quality.

-----

<a id="decisions"></a>
## What one set of returns can tell us

### Find evidence and extract fields

For “Was this item returnable?” retrieve the policy effective on the order date. Compare semantic matching with keyword search for missed clauses. For “List the amount and deadline the agent promised,” extract entities and cite the source text for each field. Finding the right clause but inventing a refund date passes the retrieval check and fails both extraction and the overall review.

### Decide and predict

“Which returns should we look at first?” If teams specialize by reason, test classification against reviewed routing decisions. If reviewers can handle 20 returns a day, rank by risk and count how many of the top 20 later led to disputes.

For individual probabilities, use a tabular predictor on order and return records available at review time. Check the observed dispute rate among orders scored at 20%. If outcomes exist only for reviewed orders, sample unreviewed orders before claiming a rate for the whole batch.

“How many people do we need next week?” calls for daily forecasts by team and rolling backtests over previous weeks. Converting volume into headcount also requires handling times and shift constraints. Accurate per-order risk scores alone cannot validate a staffing plan.

“Find damage in photos” has two possible checks. Image labels can test visual classification for the presence of damage. Locating and counting each defect requires region annotations for object detection. A correct count with misplaced boxes fails localization. A medical imaging task needs its own permissions, expert annotations and patient-level separation of evaluation data.

### Generate and rewrite

For “Make replies more considerate,” try tone tags in prompts, then compare chat fine-tuning on expert rewrites. With human preferences over multiple replies to the same input, consider a reward model to rank replies or preference optimization to change how the model responds. Translating “request received” as “payment received” fails regardless of style ratings. Translation across languages must preserve meaning. Fixed field conversions can start with deterministic rules.

### Take action

“Issue a refund for me” requires checking eligibility, obtaining authorization, invoking a tool and verifying the receipt. Replay human demonstrations first. For this task, consider reinforcement learning only with a resettable environment and rewards that distinguish valid from unauthorized refunds. Test a simulated receipt that says “request successful, payment pending.” The verifier must fail any policy reporting payment as complete and withhold the success reward.

-----

<a id="dimensions"></a>
## Independent choices

Any dimension may remain unknown. The agent asks only about decisions that affect the next step. Users may lock any subset. Mark each value as specified, verified, suggested or pending. The proposal distinguishes [user choices, input readiness, site verification and action approval](../architecture/README.md#exploration). Keep intent and recheck readiness when the site changes or evidence expires.

| Dimension | Basis | Refund support example |
| --- | --- | --- |
| Start and finish | Available inputs and desired result | Bring failures and leave with a diagnosis |
| Scenario and goal | Decision, user and unacceptable error | Extract status without mistaking submission for payment |
| Input and time | Text, tables, audio, images, video, traces or a mix | Order events available before the reply |
| Output and unit | Class, structure, ranking, sequence, number, event or action | Status, evidence span and missing values per decision |
| Learning signal | Labels, demonstrations, choices, rules, rewards, unlabeled data or teacher feedback | Corrections and receipts, no preference pairs yet |
| Method and roles | Need for learning, teacher, student and evaluator | Test a validator, then teacher demonstrations for a smaller model |
| Updates and precision | From scratch, frozen features plus a head, full updates, adapters or quantization | Pin a base revision and permit LoRA |
| Evaluation and constraints | Groups, time, denominators, direction, minimum evidence, constraints and baseline | Group by order and count errors on unconfirmed orders |
| Execution and resources | Workspace, data access, available hardware, time and concurrency | Batch work on site and withhold raw text from outside models |
| Delivery and maintenance | Report, file, index, model, adapter, batch, endpoint or device package | Deliver a review file first and switch services only after confirmation |

-----

<a id="scenarios"></a>
## Initial scenarios and checks

Compose scenarios. “Look up policy and issue a refund” entails retrieval, generation and a constrained action. Score each and check the overall outcome. Each row illustrates an acceptance case. Industry, data format and trainer remain open. Batches follow the [validation sequence](../README.md#delivery).

| Scenario and batch | Evidence | Baseline and next experiment | Workspace check and deliverable |
| --- | --- | --- | --- |
| Preparation and review · C1 | Origin, permissions, inputs, changes, near duplicates and reviews | Raw versus cleaned distributions, rule checks versus teacher labels | Inspect diffs, exclusions, rare groups and conflicts. Export a manifest, reusable process or dataset |
| Classification, routing and risk · C1 | Groups, labels, multilabel relations and error costs | Rules and a light classifier, then encoder tuning if needed | Per-class errors, thresholds and abstention. Deliver labels, model with threshold or routed batch |
| Extraction, conversion and tool arguments · C2 | Source spans, null rules, schema and values | Rules and constrained decoding, then distillation or supervised tuning | Schema validity, omitted or invented fields and record pass rate. Deliver schema, validator and model |
| Search, matching and ranking · C3 | Queries, available corpus, relevance grades and hard negatives | Lexical and pretrained vectors, then dual encoder and reranker | Recall@K for coverage, NDCG@K for order and latency separately. Deliver encoder, index or reranker |
| Audio, speech and live events · C3 | Timed clips, playback, device and independent speaker groups | Replay existing triggers, then acoustic features plus a head or context fusion | Timeline with triggers and misses, false stops per hour, recall and latency. Deliver trigger, preprocessing and device report |
| Dialogue, writing, translation and domain behavior · C4 | Context, available facts, demonstrations, prohibited behaviors and valid alternatives | Prompting and retrieval, then supervised tuning or distillation | Compare facts, format, preference and latency separately. Deliver prompts, retrieval setup, adapter or model |
| Preferences and reward models · C4 | Candidates in the same context, raters, wins, ties and both bad | Check rater agreement before comparing preference optimization with scoring | Blind win, loss and tie rates, length bias and regressions. Deliver a generator or scorer |
| Tabular regression, probability and anomalies · C4 | Entity, time, available features, outcomes and review capacity | Mean or rules, then trees, calibration or anomaly ranking | Residuals, calibration and precision at review capacity. Deliver estimates with uncertainty or a review queue |
| Time series and demand · C4 | Entity, history, horizon, cutoff, closures and missing periods | Last value or seasonal baseline, then statistical or sequence models | Rolling backtests, absolute error, underestimation cost and interval coverage. Deliver forecasts and backtest report |
| Images, documents and multimodal tasks · C4 | Originals, pages, boxes or regions, capture source and text evidence | Existing recognizer or vision-language model, then detection or tuning | Overlay boxes, misses and evidence. Score detection or extraction by source. Deliver model and preprocessing |
| Agents, sequential decisions and tools · C4 | Initial state, permitted actions, resettable environment, traces and verifier | Replay and imitation, then consider learning from rewards | First divergence, success, unauthorized actions, steps and cost. Deliver policy, environment and regression set |
| Reproduction and custom research · C4 | Target, revision, data snapshot, seeds and environmental differences | Reproduce one number before a controlled ablation | Differences by seed and effects of scaling down. Deliver configuration, code changes, runs and report |

See [retrieval metrics](https://sbert.net/docs/package_reference/sentence_transformer/evaluation.html), [time series backtests](https://auto.gluon.ai/stable/tutorials/timeseries/forecasting-indepth.html) and [audio classification](https://huggingface.co/docs/transformers/v4.26.0/tasks/audio_classification). The task defines event scoring and business criteria.

-----

<a id="methods"></a>
## Choosing a method

Identify learnable feedback, then choose which parameters can change. Validate the combination against resources and delivery constraints. Experts can specify combinations directly. Each option lists prerequisites, support status and any blocking reason.

| Method family | Signal and minimum comparison | What changes the choice |
| --- | --- | --- |
| Keep weights fixed | Adjust thresholds on saved predictions, update sources, prompts, retrieval, rules or constrained decoding | Refresh stale knowledge first. Deliver the configuration when the baseline passes |
| Supervision and representation learning | Labels, continuous targets, boxes or relevance. Compare linear or tree models, heads, contrastive training and reranking | Inspect clusters or select examples for labeling if labels are unreliable. Separate coverage from ranking |
| Training from scratch, continued pretraining and self-supervision | Permitted corpora or signals and a predictive objective. Compare existing features, a small specialist and continued training | Check downstream gain, memorization and regressions even with abundant text. Justify large-scale pretraining separately |
| Supervised fine-tuning (SFT) and imitation | Demonstrations of outputs or trajectories. Compare prompting on the same base | Binary or preference feedback cannot supply an expert answer on its own. Identify which turns contribute to the loss |
| Distillation and weak supervision | Teacher demonstrations, labels, scores or available distributions. Compare original student, teacher and human checks | Use rules or independent labels when the teacher repeats errors. Text alone does not establish distribution distillation |
| Preference optimization and reward modeling | Ordered candidates under identical context. Compare DPO or ORPO for generation, or train a scorer for selection | Keep ties, both-bad outcomes and mismatched contexts out of forced winner pairs. Check judge and length bias |
| Policy optimization with feedback | Verifiable answers or a resettable environment, rewards and action limits. Consider GRPO or PPO | Test intentional failures and shortcuts. Stop for invalid rewards, rewarded violations or irreproducible environments. Repair the verifier first |

**Three additional choices matter.** Full tuning, freezing and LoRA determine trainable parameters. QLoRA combines a quantized base with adapters. CPU, single GPU, multiple GPUs and multiple hosts describe execution. Check inference precision, dependencies and device limits at export. Revalidate after a change to quantization, templates, tool protocols or inference code. See [TRL data formats](https://huggingface.co/docs/trl/dataset_formats), [GRPO trainer](https://huggingface.co/docs/trl/en/grpo_trainer) and [PEFT quantization](https://huggingface.co/docs/peft/en/developer_guides/quantization).

-----

<a id="scale"></a>
## Scale and data conditions

One source can support several goals. Estimate independent evidence separately from computation. These numbers illustrate review cases and set no product limits.

- **Three recordings.** Define events, propose counterexamples, try replay and list gaps. Augmented copies alone cannot establish generalization.
- **Ten thousand tickets.** Separate routing cases by event, customer or time and check extraction by field. A year at one store has at most twelve monthly points. For next-month demand, open a new task, distinguish missing months from zero counts and communicate uncertainty.
- **Long documents, video or growing data.** Estimate bytes, tokens, duration, long tails, decoding rate and available memory from on-site samples. Report progress and coverage for streams and shards. Freeze a cutoff and version later additions separately. Fetch summaries and a page of examples per group.
- **An existing model or serving regression.** Pin inference dependencies and comparable cases. Distinguish configuration, drift, stale knowledge and parameter issues first. Without labels, report distribution shifts and withhold accuracy claims.

-----

<a id="extension"></a>
## Unlisted tasks

Ask for a real input, a good outcome and an unacceptable one. Propose verifiable inputs, outputs, sampling units, scoring and delivery. Pause for missing details only when they affect validity or authorization.

Suppose a user wants a video explaining how to return an item. They want generated product illustrations, a narrator’s voice fine-tuned on licensed recordings and video generated from a script. Verify image generation, voice fine-tuning and video generation separately, even if script editing, product detection or speech event recognition already work. Leave unverified steps visible. The user can take the script alone or keep the full goal and supply a custom model architecture and scoring procedure.

1. **Assess feasibility.** Cross-check locks, data permissions, trainer version, model license, hardware and endpoints. Mark runnable, missing inputs, needs verification or unavailable here. Explain recovery. Bind validation to site, image, version and time.
2. **Prefer reuse.** Keep examples and evaluation when only the optimizer changes. For a new unit, define valid outputs and counterexamples. The agent can inspect user code or author minimal conversion and training programs in an Infra sandbox. Pin dependencies and reject damaged inputs or unknown outputs.
3. **Update from measurements.** Validate reading, inference, any required update, saving and independent reload on representative data before scaling. On failure, deliver the reason, a minimal reproduction and partial results. Success validates that combination only. See [execution and delivery](../infra/README.md).
