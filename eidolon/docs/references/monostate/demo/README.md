# Monostate’s 70-second training demo

English | [中文](README.zh.md)

[Back to the Monostate index](../README.md) · [Training page analysis](../training/README.md)

## Summary

The [training page](https://monostate.ai/training) embeds a [hackathon prototype demo](https://www.youtube.com/watch?v=3jdZdDx0UWw) published by Monostate on September 21, 2025. A request for a report analyzer leads to visible dataset search, sample generation and training. The workspace opens alongside the original conversation. The clip ends with training curves. Independent evidence of success on the requested task remains missing.

## Contents

- [Six visible stages](#timeline)
- [Three moments open to misinterpretation](#evidence)
- [Three views of the product](#surfaces)
- [How Eidolon should continue](#acceptance)

-----

<a id="timeline"></a>
## Six visible stages

These stages follow **visible changes in the user's experience**. Links jump to key frames. Ranges are approximate player times. The edited video cannot establish backend event order, elapsed compute time or current service availability.

| Stage | Action and screen | What the user learns | Decision for Eidolon |
| --- | --- | --- | --- |
| 1 · 00:00–00:10 Choose a goal and edit | The [opening](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=0s) shows a composer, attachment, train mode, model and five examples. A pitch deck request at [00:05](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=5s) changes to specialist report analysis at [00:07](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=7s). The pointer moves to send at [00:10](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=10s) | Selecting a suggestion shows its text before submission. The draft repeats its opening words | Suggestions edit drafts. Replace the suggested fragment while retaining user additions. Distinguish attaching, sending and using compute |
| 2 · 00:11–00:13 Prepare a workspace | At [00:12](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=12s) a full-page preparation message precedes a conversation with a version selector | Work has begun, but the pending dependency and compute receipt remain unclear | Keep the conversation. Show task, site, checks and blockers. Opening a view consumes no GPU |
| 3 · 00:14–00:16 Explain the plan and search | A Hugging Face search card and a mention of synthesis appear at [00:14](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=14s). By [00:16](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=16s) the UI names a training action, model, 10–15 minute estimate and proposed testing, saving and export | The plan and intended destination are visible. Data fitness and job acceptance remain unresolved | Explain the reason in chat and give each action a verified status. Separate the conversation model from the student base |
| 4 · 00:17–00:32 Open a split view and prepare data | At [00:17](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=17s) two cards show zero results for the same query and synthesis targets 100 examples. Training and testing tabs open beside chat. No active training appears at [00:29](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=29s), and there is still no dashboard at [00:32](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=32s) | Preparation and training differ, but the right panel can suggest stalled work | Show the current artifact, sample preview and issues before training. Offer a revised query, import, small synthesis or a gap report on an empty search |
| 5 · 00:33–00:48 From samples to a job | Logs and a pending monitoring link appear at [00:33](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=33s). At [00:37](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=37s) a dataset link and preview are visible. A start card at [00:42](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=42s) names a Gemma 3 270M instruction model, synthetic dataset, three epochs and job ID. Logs show steps and metrics at [00:47](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=47s) | Model and progress are identifiable. Preview access cannot prove review, and a job ID cannot establish usability | Link data revision, review, approval and site receipt. Allow dataset delivery alone. Retain site status while monitoring connects |
| 6 · 00:49–01:10 From logs to diagnostics | At [00:49](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=49s) adapter file progress follows a time jump. W&B appears at [00:56](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=56s). Training token count, mean token accuracy and loss are visible at [00:59](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=59s) and [01:08](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=68s). The [01:09](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=69s) frame still shows training | The training process is inspectable. The reviewed frames show no independent test, reload or live request | Lead with stage, version and metrics. Reveal logs on demand. Separately offer reload, matched trials, export and serving checks |

-----

<a id="evidence"></a>
## Three moments open to misinterpretation

The description lists curation, normalization, synthesis, training and inference. The timeline records observations sampled across playback in the browser. The example illustrates the interface only. This review does not assess professional fitness.

- **Empty search and synthesis coexist.** Synthesis is mentioned at 00:14, before zero-result cards appear at 00:17. The frames cannot distinguish fallback, parallel planning or delayed rendering. Duplicate cards do not prove duplicate calls. Deduplicate display by call and distinguish no match from denied access or failure. Only the first warrants a zero count.
- **Chat and execution can differ.** Training text at 00:16 precedes the empty state at 00:17. A job ID appears by 00:42. At 00:49 the screen shows an approval indicator and a relative age of about twelve minutes. The clip does not establish who authorized which resources or when. Use a site receipt for acceptance and site timestamps for runtime.
- **Three different units.** A target of 100 examples describes generation. A total of 100 steps describes training progress. The accuracy chart concerns training tokens. These cannot be converted into one another. No reviewed frame establishes fresh labeled cases, a task score or a serving receipt for the version. A testing tab establishes an entry point only.

-----

<a id="surfaces"></a>
## Three views of the product

These sources answer different questions. Connecting them is a design proposal. They cannot establish one continuous session on one release.

| Source | Product question | DSH decision |
| --- | --- | --- |
| [Five business demos](../training/README.md#scenarios) | Which capabilities and inputs serve this request? Can each be checked separately? | Present rules, retrieval, existing models and training as optional work. Let the user finish with one |
| [Prototype split view](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=17s) | When should chat yield inspectable work? | Offer a linked view at the first verifiable result. Let users choose when to expand or pin it |
| [Gallery frames 09, 03, 10, 05, 08 and 11](../README.md#comparisons) | How can users revisit data, metrics, examples and history? | Update artifacts by revision. Preserve filters and scroll on return from a failed case |

-----

<a id="acceptance"></a>
## How Eidolon should continue

Replay a similar experience with a support assistant that confuses a promised refund with payment. Use the same goal and material for these three reviews. Each review can end independently.

1. **Evidence only.** On no match, report scope and reason. On a request for a small synthetic preview, show generation settings, sources and rejected examples. Allow export and verify that no training job exists.
2. **Improve one behavior.** Compare policy, rules and the current model on matched inputs. When training is needed, have a teacher supply demonstrations, an agent check duplicates and samples, and a student train on Infra. Recover the same call after monitoring disconnects. Keep candidates with better training metrics but worse critical errors in experiments.
3. **Usable result only.** Start with a candidate, reload independently and try a new input. Show model revision, supporting fields and failures. Allow batch export. Report a usable endpoint only after a request for persistent serving and verification.

See [Playground interaction](../../../playground/README.md#workspace), [execution and recovery](../../../infra/README.md#recovery) and [delivery criteria](../../../README.md#outcomes).
