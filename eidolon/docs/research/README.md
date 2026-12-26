# Training products and design choices for Eidolon

English | [中文](README.zh.md)

[Back to the charter](../README.md)

## Summary

“We misroute fewer tickets. Why do we miss more urgent ones?” To answer that, users need to compare the current approach and a candidate on the same cases and see which group regressed. We propose starting in the existing DeepSeek Harness (DSH) conversation with the material at hand and the behavior the user wants to change. A revised threshold, corrected dataset or updated search index may be the entire deliverable. This report distinguishes current plugin behavior, public evidence about other products and proposed designs for Eidolon.

## Table of contents

- [What the plugin can demonstrate](#baseline)
- [Three kinds of evidence from Monostate](#monostate)
- [Six starting points in ML Intern](#intern)
- [What other products contribute](#comparisons)
- [Counterexamples that change the decision](#examples)
- [What qualifies for delivery](#delivery)

-----

<a id="baseline"></a>
## What the plugin can demonstrate

The [training workspace](../../packages/infra/README.md) links tool results in the conversation to the relevant brief and run. Users can review self-test errors and add selected row numbers and comments to an editable draft. Drafting feedback, sending it to the chat model and approving training are separate decisions. Each piece of evidence answers a different question.

| Evidence | What it establishes | What remains to check |
| --- | --- | --- |
| [Training templates](../../packages/infra/src/train/operations.ts) and [scoring](../../packages/infra/src/train/score.ts) | The bundled template classifies short texts. The plugin can measure missed cases, false alarms and the share sent for manual review. | Extraction, ranking and speech events each need a suitable unit of evaluation and scoring rule. |
| [Dialogue evaluations](../../evals/dialogue/README.md) and the [simulated service](../../packages/infra/tests/support/scripted-infra.ts) | A test can check whether the chat model asks questions and waits for approval. The simulator writes a call ID and a result too. | Local completion records alone cannot establish remote compute usage. Check the matching execution and usage at the site. |
| [Launcher](../../packages/infra/train/launch.py) and [container program](../../packages/infra/train/job.py) | A local process submits a function to the site. The container trains and predicts. A function can return a training error as its result. | Check the remote call, program result and artifacts. An earlier run or a different client cannot establish that this plugin can reload this model. |
| [Error review](../../packages/infra/src/train/view.ts) and [file limits](../../packages/infra/src/train/record.ts) | The summary and individual errors depend on different files. The order can exceed the limit even when the table fits. | Page latency and file limits describe browsing. Measuring training throughput requires a specified model, hardware and workload. |

**Synthetic example.** Suppose 40 of the same 1,000 tickets are urgent. A candidate cuts total routing errors from 90 to 60 but misses four urgent tickets instead of one. With an agreed limit of 5% missed urgent tickets, the candidate fails at 10%. Keep the current version and investigate the missed cases. The total already counts those misses, so adding the two counts would double-count them.

-----

<a id="monostate"></a>
## Three kinds of evidence from Monostate

The [Monostate home page](https://monostate.ai/) presents custom training, Playground and an open-source framework together. Each sheds light on a different question. How do users express a goal? What can they see as work progresses? Which implementation could developers reuse?

### Product pages and essays

The [training page](https://monostate.ai/training) groups work by uses such as classification, extraction and prediction. The [data page](https://monostate.ai/data) covers sources, gaps and synthesis. The [workflow page](https://monostate.ai/workflows) combines models, programmatic checks and fallbacks. The [Vibe Training essay](https://monostate.ai/blog/vibe-training) discusses control over a model. The [fine-tuning article](https://monostate.ai/blog/training) connects search, synthesis, training, testing and export. These are product claims. Cost, speed and accuracy need measurement on the intended task.

For Eidolon, a useful opening question is “Which ticket needs a person, and which similar ticket can we handle automatically?” The contrast can reveal which details change the decision. They can support a draft brief. Estimating the miss rate in production requires independent data.

### What the training page and prototype add

The [training page observations](../references/monostate/training/README.md) separate three presentations. Business examples decompose requests. The catalog suggests capabilities to explore. A file animation suggests methods from data. The public controls change independently. Eidolon can support separate starts while preserving a consistent goal. A switch from conversion to churn requires a new task. Only explicit population and labels can establish score reuse.

The [official prototype video](../references/monostate/demo/README.md) adds sequence missing from the still gallery. Selection and sending precede environment preparation, planning, search and synthesis. Job details and monitoring appear later. Keep intended actions, confirmed execution and delivery evidence distinguishable throughout. A single completion percentage hides where failures occur.

### Public views of Playground

In the churn example in the [launch gallery](https://www.producthunt.com/products/monostate), preprocessing, curves, a confusion matrix and individual cases appear alongside the conversation. Other views show model files and how to call a model. The useful idea is to trace a missed group to specific examples before choosing what to change. The [gallery analysis](../references/monostate/README.md) separates visible details from design inferences.

This review did not rerun the example in a signed-in Playground. Screenshots cannot establish whether the canvas runs arbitrary workflows or which methods can reach deployment. We propose keeping results by run in the DSH sidebar. Selecting a cell in the confusion matrix would show the corresponding self-test examples. Trends help diagnose a run. Acceptance depends on the agreed metrics.

### AITraining source

The [task definitions](https://github.com/monostate/aitraining/blob/e516142dd944006823e4883dd054cf4cff4316f1/src/autotrain/tasks.py) cover text, tables, vision and sentence embeddings. The [language model dispatcher](https://github.com/monostate/aitraining/blob/e516142dd944006823e4883dd054cf4cff4316f1/src/autotrain/trainers/clm/__main__.py) distinguishes supervised fine-tuning (SFT), preference optimization (DPO and ORPO), reward modeling, reinforcement learning (PPO and GRPO) and prompt distillation. The [GRPO validator](https://github.com/monostate/aitraining/blob/e516142dd944006823e4883dd054cf4cff4316f1/src/autotrain/trainers/clm/params.py) requires an environment module and class. The scoring logic still needs a test that exposes incorrect behavior.

First evaluate one SFT trainer on Eidolon Infra. Check its dependencies, data format, saved state and recovery from a checkpoint. Keep the conversation and approval in DSH and execution in Infra. Users can then trace authorization back to the brief even after a change of trainer. A second web app, wizard and scheduler would split that record across systems.

<a id="intern"></a>
## Six starting points in ML Intern

Each [ML Intern example in Hugging Face Chat UI](https://github.com/huggingface/chat-ui/blob/469eca8e665879b77ea799f1c26b4d354c3dedd3/src/lib/constants/mlAssistant.ts) names specific inputs and a deliverable. The [click handler](https://github.com/huggingface/chat-ui/blob/469eca8e665879b77ea799f1c26b4d354c3dedd3/src/lib/components/chat/ChatWindow.svelte) puts the example in the composer. Users can change the model, dataset and requirements before sending. The six examples below follow source order. The last column proposes how Eidolon could adapt them.

| Upstream entry | What the example asks for | Choice to preserve in Eidolon |
| --- | --- | --- |
| Reproduce a paper | Scale down and report where results diverge | Pick one result and state which conditions may change. |
| Fine-tune a model | Specify a base and dataset and evaluate the checkpoint | Check the gap against the current approach and access to the base and data. |
| Build a demo | Create an interactive demo for a specified model | Start with a private trial. Offer separate choices for a batch, files or a persistent deployment. |
| Generate a dataset | Synthesize tool calls and publish the dataset | Preview a sample. Authorize a larger batch and publication separately. |
| Run an evaluation | Score a model on a specified benchmark | Use the same inputs for the baseline and candidate. A report can be the final deliverable. |
| Review a dataset | Sample labels for a person to check individually | Preserve original labels, corrections and disagreements. Keep synthetic examples marked as synthetic after review. |

Add “Define a task” for people without a table. Keep generation and human review as separate actions under “Prepare data”. Extend demos to “Try and deliver”. The remaining entries are “Evaluate and compare”, “Train and improve” and “Reproduce an experiment”. A click prepares a draft. When the composer already contains text, preserve that text and let the user decide whether to append. See the [conversation and workspace design](../playground/README.md).

The [ML Intern guide](https://huggingface.co/docs/chat-ui/main/ml-intern/getting-started) connects plan progress, script versions and the jobs that used them to a conversation. Training with Trackio logs can show live metrics. A comparison on identical inputs can create a public demo Space. The conversation budget covers jobs and sandboxes that ML Intern launches directly. Chat inference, work started by those jobs and other products fall outside that budget.

Eidolon can adopt version tracking and comparisons on identical inputs while asking separately who can see the result. Identify the chat model, training base and model loaded for the trial separately. Show the workspace, outbound data, hardware, number of runs and time limit on the approval card. Disclose when the site cannot enforce a spending cap and report verifiable usage after the run.

The upstream [submission instructions](https://github.com/huggingface/chat-ui/blob/469eca8e665879b77ea799f1c26b4d354c3dedd3/src/lib/server/mlAssistantPrompt.ts) ask the agent to check splits, column meanings and the first execution before launching more jobs. The [evaluation scenarios](https://github.com/huggingface/chat-ui/blob/469eca8e665879b77ea799f1c26b4d354c3dedd3/evals/ml-intern/scenarios.ts) include insufficient GPU memory, obsolete trainer arguments and excessive compute requests. These cases test whether an agent pauses to explain a constraint. A written instruction still needs a behavioral test.

-----

<a id="comparisons"></a>
## What other products contribute

These sources follow the decisions a user faces. Each illustrates an approach that can be tested independently. Inclusion implies no ranking, integration or change to defaults.

| User decision | Practice in the source | Proposal for Eidolon |
| --- | --- | --- |
| Is retraining worthwhile? | [AWS SageMaker AI optimizer](https://docs.aws.amazon.com/sagemaker/latest/dg/sagemaker-ai-optimizer.html) derives quality, latency and cost criteria from the use case and examples and includes the current model in the comparison. | Measure the gap. Refresh stale sources or recalculate a threshold first. Stop if requirements are met. |
| Who judges a reply? | [Kiln](https://docs.kiln.app/docs/evals-and-specs/evaluations/) combines programmatic and model judges and compares judges with human ratings. | Check structure and prohibited content with rules. For subjective quality, use blind review, calibrate the judge against human ratings and keep disagreements. |
| Are the data suitable? | [Unsloth Data Recipes](https://unsloth.ai/docs/new/studio/data-recipe) validates processing steps and previews examples before a full build. | Show how a source example becomes training input. Record its origin and intended use. Fix conversion errors before scaling up. |
| What feedback can we use? | [Hugging Face TRL](https://huggingface.co/docs/trl/dataset_formats) describes message and preference formats. [OpenPipe ART](https://art.openpipe.ai/fundamentals/training-loop/) records trajectories for the application to score. | Check what each method requires. Start with replay and human review when scoring is unreliable. |
| What keeps running when I close my laptop? | The [Fireworks Training API](https://docs.fireworks.ai/fine-tuning/training-api/introduction) lets developers write a local training loop while remote GPUs handle model computation. | Separate training logic from resource management. Put the loop inside the Infra job so it can run while the client is offline. Keep approval and status checks in DSH. |

<a id="examples"></a>
## Counterexamples that change the decision

“I have 10,000 tickets” describes the volume of material. Routing tickets, extracting equipment names and forecasting next month’s volume require different evidence. These hypothetical cases show which questions matter and when a different deliverable makes sense.

| Starting material | Misleading conclusion | Check that changes the decision |
| --- | --- | --- |
| A year of tickets from one store | Ten thousand tickets establish annual seasonality. | Monthly aggregation gives at most 12 points. Check closures, zero-volume months and forecast horizon. Use [rolling backtests](https://auto.gluon.ai/stable/tutorials/timeseries/forecasting-indepth.html). Preserve routing results separately. |
| Equipment and failure descriptions in those tickets | One text answer per row suffices for extraction. | Define missing values. Check omissions and incorrect values per field, then check whether the entire record is usable. Compare against rules or constrained generation. |
| One expert rewrite per ticket | A single rewrite is enough for [preference tuning](https://docs.together.ai/docs/fine-tuning/preference-tuning). | Demonstrations suit [supervised fine-tuning](https://huggingface.co/docs/trl/sft_trainer). Paired preferences require alternatives in the same context and a choice. Distinguish ties, rejection of both answers and factual errors. |
| A search system missed a relevant case | A different generator will find it. | Check whether the case existed in that index version. Use [retrieval evaluation](https://sbert.net/docs/package_reference/sentence_transformer/evaluation.html) to separate missing candidates from poor ranking. A revised index can be the deliverable. |
| A few transcribed clips | Correct transcript labels guarantee timely playback interruption. | [Audio classification](https://huggingface.co/docs/transformers/v4.26.0/tasks/audio_classification) needs audio. Align playback, speech onset and stopping time. Replay only signals available at the decision point. Measure false stops per hour, misses, end-to-end delay and device inference time separately. |
| Successful tool traces | High scores justify reinforcement learning. | Replay successful, failed and unauthorized actions in a resettable environment. Fix a scorer that rewards unauthorized behavior. Keep production write access out of the test environment. |

Demonstrations, preferences and rewards shape the learning objective. [LoRA](https://huggingface.co/docs/peft/main/en/conceptual_guides/lora) learns updates through small, low-rank matrices. Device type and count describe execution. A user may want a batch file, a reloadable model or a private service. A single set of radio buttons rules out combinations such as supervised fine-tuning with LoRA. Mark a combination as runnable only after testing it. See [tasks and methods](../capabilities/README.md).

When one model demonstrates a task and another learns it, keep the facts and conditions behind each demonstration. A student that repeats its teacher’s refund promise has shown imitation. Checking the promise requires the policy and order status in force at the time. A teacher that generates and grades its own examples can miss the same restriction twice.

-----

<a id="delivery"></a>
## What qualifies for delivery

After “The run finished”, a user may ask “Can I use it for tomorrow’s tickets?” Answer each of the following questions separately. Leave a conclusion open when its evidence is missing.

| Question | Evidence to look for | If evidence is missing |
| --- | --- | --- |
| Did the remote job succeed? | The call matches the authorization, the program reports no training error, and artifact digests and usage can be checked. | Look up the original call after a disconnect. Leave the status unresolved and avoid a duplicate submission. |
| Is the candidate reusable? | A fresh environment reloads the specified base, weights, preprocessing, inference code and threshold and processes new inputs. | Describe the available experiment record and list missing requirements for loading it. |
| Can it replace the current version? | On the same task and evaluation version, the candidate meets every hard requirement with enough examples in each critical group. | Keep the current version. Investigate regressions and collect independent evidence for underrepresented groups. |
| Has the service switched versions? | Separate deployment approval, the version actually loaded and its response to a new request agree. | Identify the file, candidate or trial result delivered so far. Leave deployment undecided. |

Three tasks probe different parts of the design. Short-text classification tests approval, reconnection and resource release after a stop. Extracting fields from the same tickets tests whether the scoring method can change and the candidate can reload independently. Timestamped audio replay exposes delay and group regressions. Without authorized audio, limit conclusions to text or decision replay.

The [training architecture](../architecture/README.md) explains how to retain evidence for a run across conversations. [Execution and delivery on Infra](../infra/README.md) covers the conditions for independent evaluation, recovery and resource release.
