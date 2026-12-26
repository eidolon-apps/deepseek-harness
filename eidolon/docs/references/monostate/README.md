# Monostate Playground screenshot index

English | [中文](README.zh.md)

[Back to the design overview](../../README.md)

## Summary

Follow a training request from conversation to model handoff in the [Product Hunt launch gallery](https://www.producthunt.com/products/monostate). The 11 numbered links follow the still images after the opening video. Four local captures from Monostate’s website and one screenshot of the open-source AITraining wizard provide context. The Eidolon design choices are proposals for review.

**Choose a question.** For decomposition, see [five scenarios and 13 page captures](training/README.md). For the transition from editing to training curves, see the [six-stage video timeline](demo/README.md#timeline). Numbers 01–11 below refer to the separate Product Hunt gallery, independently of video time.

## Table of contents

- [Screenshot notes](#gallery)
- [Comparisons](#comparisons)
- [Monostate website examples](#site)
- [AITraining examples](#aitraining)
- [Sources and limits](#sources)

-----

<a id="gallery"></a>
## Screenshot notes

Each numbered link opens the source image on Product Hunt’s image host. If the direct link fails, open the gallery and count from the first still. Image 04 shows a credential field and 07 shows raw provider output. Avoid sharing either image or copying values from it into a project.

| Source image | What a user sees | What the image leaves open | Eidolon design choice |
| --- | --- | --- | --- |
| [01 · Starting a conversation](https://ph-files.imgix.net/bc07b5f8-ce62-4981-b097-8e4538fd6d16.png) | The welcome screen puts four suggested tasks beside the model, mode and connector controls. | The connector count does not identify which files a training run can read. | Keep the existing chat input. Allow a file or a description at each of the six goal-based entries. |
| [02 · Learning curves](https://ph-files.imgix.net/5e29a945-53c3-45b0-8b28-889402196ccf.png) | Separate charts compare training and validation loss and accuracy. Each chart has an expand control. | The charts give no independent acceptance result. | Plot only measurements the trainer reports. Show acceptance separately, with the dataset and criteria it used. |
| [03 · Data checks](https://ph-files.imgix.net/3f1a26ef-88af-4c8b-b5c5-b1070233d255.png) | Chat describes finding customer churn data and spotting anomalies. The adjacent artifact shows row and feature counts, quality indicators and four preparation steps. | A completed step alone does not say which rows changed. | Let the user inspect affected rows and counts before accepting a cleaning rule into the brief. |
| [04 · Calling a model](https://ph-files.imgix.net/3c69c446-e503-4237-ac2d-a16a4fa12a97.png) | The handoff shows an endpoint, a key field, a prediction example and a cold start warning. | A copy control gives no evidence of credential lifetime or a successful request. | Offer a test in the same Session. Use an environment variable in example code and keep credentials on the host. |
| [05 · Classification errors](https://ph-files.imgix.net/98ba46b9-73f9-4327-a4e4-3531e2ea8421.png) | The canvas highlights a confusion matrix among 12 artifacts. Chat explains false alarms and missed cases. | The matrix and the accuracy label disagree. The image does not identify the cause. | Calculate counts and rates from the same predictions. Allow review of self-test examples and keep acceptance results aggregate. |
| [06 · Training runs](https://ph-files.imgix.net/50a0a77b-ac6b-4a17-89e1-67c3feb20d47.png) | Filters narrow the run cards by status. Cards show the training method, base model, epochs and deployment state. | A run marked 100% still says it is training. The percentage does not establish that a model is ready. | Keep recorded runs visible alongside live jobs. Separate training, saving, evaluation and deployment states. |
| [07 · Run details](https://ph-files.imgix.net/4b798cf2-a1f5-4b69-b8e3-a6606475f95a.png) | Hardware details, model files, an inference endpoint and raw provider output appear together. | A hardware snapshot cannot establish current capacity, cost or service health. | Give model files, trial access and published services distinct actions. Show selected diagnostics and omit raw provider responses. |
| [08 · A single test](https://ph-files.imgix.net/26dbe5fd-f95d-44e5-9e19-22bd39a14bdb.png) | The selected artifact shows the input, expected answer, actual answer and outcome. The summary includes pass rate and latency. | One example cannot establish which cases contributed to the summary. | Let users select self-test errors and review a correction in their chat draft before sending it. |
| [09 · Dataset candidates](https://ph-files.imgix.net/b85c68f9-a2e8-44df-89a7-085221ce6f23.png) | Chat shows a dataset match. The canvas lists two artifacts and a faint preview. | A match gives no evidence of import, permission to use the data or a completed check. | Separate candidate selection from import. Show the source and terms before the user confirms a dataset. |
| [10 · Preparation progress](https://ph-files.imgix.net/46e98140-4901-4dee-8086-35f74bc09603.png) | Two of the four steps are marked complete, up from one in 03. Both views show three artifacts. | The images do not reveal how updates arrive or whether the same record persists. | Update the existing artifact in place and preserve the reader’s scroll position. |
| [11 · Reviewing past work](https://ph-files.imgix.net/fc0b720e-2838-44bf-8e43-ec9a787ec552.png) | Chat shows a delivery summary while an earlier curve stays in view among 17 artifacts. The canvas has zoom, arrangement and overview controls. | These controls do not establish that users can edit or execute a workflow graph. | Keep the selected run and brief in view when new results arrive. Offer a separate action to jump to the latest result. |

<a id="comparisons"></a>
## Comparisons

For the churn example, compare 09 → 03 → 10 → 05 → 08 → 11. The artifact counts are 2 → 3 → 3 → 12 → 15 → 17. The pair 03 and 10 illustrates progress within one preparation view. The pair 05 and 08 illustrates the change from an error count to an individual case. This reading order groups related views. The six images may come from different runs.

Image 05 gives a concrete check for a dashboard. Its diagonal counts sum to 9,310 out of 10,000 cases, which yields 93.1%. The visible label reads 94.2%. Before comparing versions, check that the matrix and label refer to the same run, dataset and denominator.

-----

<a id="site"></a>
## Monostate website examples

These four captures show how Monostate describes its product on public pages. They provide no independent evidence of model performance, privacy protections or access through a Playground account.

### S1 · Choose an outcome

The [training page](https://monostate.ai/training) groups tasks by model family and gives each card an example. It marks some options as planned. In Eidolon, illustrate each task with a sample input and expected output, then identify what the user can try with the available data.

![Training task cards grouped by model family, with planned options marked](site/categories.png)

### S2 · Check a data transformation

The [data page](https://monostate.ai/data) places records in several formats beside a proposed training example. The source of the churn label is unclear. Eidolon should distinguish fields copied from source records from inferred labels and let the user check the mapping.

![Mixed data formats alongside a structured training example](site/normalization.png)

### S3 · Start with a description

The [synthetic data section](https://monostate.ai/data) illustrates a search for retail customer churn data. It shows three candidate datasets with match scores, row counts and feature counts. The frame shows no generated samples. In Eidolon, distinguish search results from generated examples. Label synthetic data and keep it out of the independent acceptance set.

![Three candidate datasets with row counts, features and match scores](site/generation.png)

### S4 · Handle uncertain predictions

The [workflow page](https://monostate.ai/workflows) illustrates stepwise checks, voting and routing by confidence. It gives no test conditions for the advertised improvement. For Eidolon, specify when to ask for human review and report how often that happens alongside the error rates.

![Diagrams of sequential checks, voting across models and confidence thresholds](site/workflows.png)

-----

<a id="aitraining"></a>
## AITraining examples

[AITraining](https://github.com/monostate/aitraining) is Monostate’s open-source training tool. Its setup wizard, monitoring view and local chat illustrate three separate tasks. These images cannot establish how Playground implements them. The [package metadata](https://github.com/monostate/aitraining/blob/main/pyproject.toml) in the reviewed source lists version 0.0.54. Only the chat image displays a version, 0.0.3.

### A1 · Choose a training task

The [terminal wizard](https://github.com/monostate/aitraining/blob/main/docs/images/terminal-wizard.png) pairs ten trainer types with examples and offers defaults, help and a way back. A status line reports that a credential is present without displaying its value. For Eidolon, start with the intended outcome. Routing a ticket and drafting a reply call for different examples even when they share the same source file.

![AITraining setup wizard with trainer choices and navigation commands](aitraining/terminal-wizard.png)

### A2 · Read a completed run

The [terminal dashboard](https://github.com/monostate/aitraining/blob/main/docs/images/tui-wandb.png) separates the run summary, model metrics and system measurements into three columns. A finished run can still miss the user’s target. Show the acceptance decision first in Eidolon and let users expand the diagnostic charts.

### A3 · Try a model

The [chat view](https://github.com/monostate/aitraining/blob/main/docs/images/chat-screenshot.png) places model selection on the left, the conversation in the middle and inference controls on the right. An empty conversation gives no evidence of response quality. In Eidolon, identify the model version in the test area so users know which artifact produced each reply.

The local PNG for A1 matches the original. The [local license](aitraining/LICENSE) differs from the [upstream Apache 2.0 license](https://github.com/monostate/aitraining/blob/main/LICENSE) only by a final newline. A2 and A3 contain personal directory paths, so this index links to the originals without storing copies.

-----

<a id="sources"></a>
## Sources and limits

The descriptions follow a review of the [Monostate launch gallery and maker comment](https://www.producthunt.com/products/monostate). The gallery includes Playground views and local development views in 06 and 07. The maker described visual pipeline editing as planned at launch. The screenshots leave current availability and the behavior of a signed-in account unverified.

This index is for internal product research. Assess permission to reuse the website captures and launch images separately from the AITraining license. The screenshots and marks belong to their respective rights holders. The links provide attribution and do not imply affiliation or endorsement. Check the [Product Hunt terms](https://www.producthunt.com/legal) and the rights holder’s permission before redistributing images.
