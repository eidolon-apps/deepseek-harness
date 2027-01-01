# How Monostate turns a request into training tasks

English | [中文](README.zh.md)

[Back to the screenshot index](../README.md)

## Summary

The [Monostate training page](https://monostate.ai/training) offers three experiences. Five business demos break down a request, a catalog groups examples by model type, and a file animation illustrates method selection for tabular data. Choosing a scenario leaves the catalog filter unchanged. Eidolon can show what each step should solve before a run and check the final result against the original goal.

## Table of contents

- [What visitors can do](#path)
- [Five scenarios](#scenarios)
- [Catalog and planned items](#catalog)
- [How data affects the choice](#data)
- [How to read the numbers](#evidence)
- [Design choices for Eidolon](#eidolon)

-----

<a id="path"></a>
## What visitors can do

This review used the public English page in a signed-out desktop browser. The browser blocked form submissions, media and navigation away from this page. The review involved no personal details, uploads, calls to example endpoints or access requests. The click results below apply to this observation. The captures preserve the site’s demonstrations for internal research. All rights remain with their respective owners.

1. **Start with a problem.** The page illustrates a support agent inventing a returns policy and introduces specialists for different jobs. The Playground link points to a separate site. Sign-up leads to a waitlist. A hero button displayed the literal label `cta.seeInAction`. Clicking it produced no visible jump to the demo. The footer offers access requests and demo bookings.
2. **Switch scenarios.** Selecting a business button types a request into a read-only field. A response, recommendations, preparation steps, training and delivery follow. Another selection changes the demo. The button order varied across page loads.
3. **Filter independently.** Selecting the semantic filter and then the document demo left only the similarity card in the catalog. Restoring all cards let the document animation continue. These selections offered no way to add similarity matching to the document pipeline.
4. **Find the end of the demo.** Each scenario ended with an API address, a shareable workflow address and a trial button. Clicking all five buttons produced no observed navigation request, new tab, dialog or interactive trial. Signed-in behavior remains unverified.

-----

<a id="scenarios"></a>
## Five scenarios

Each scenario links to a capture. The final column pairs the depicted result with questions for a reviewer.

| Scenario and request | Data and suggested approach | Result and review question |
| --- | --- | --- |
| [Support](support-plan.png) should follow product policies | Use product documentation and past tickets. Route by category and priority, retrieve knowledge and generate a reply with a language model adapter. Use sentiment and complexity to decide when to escalate. | The demo claims helpdesk integration. Does correct routing imply a policy-compliant reply? Which urgent requests failed to reach a human? |
| [Sales](sales-request.png) wants to predict paying leads | Simulated uploads cover customers, transactions and engagement. The demo finds, normalizes and augments samples and recommends binary classification with XGBoost. | The [result](sales-result.png) predicts churn. Conversion and churn concern different populations, labels and time windows. Which outcome does the score measure? |
| [Medical](medical.png) needs billing codes from records | The demo connects to health records, masks identifiers and retrieves medical vocabulary. Suggestions include clinical entity recognition, urgent versus routine triage with XGBoost and masking rules. | The final workflow covers triage, masking and summaries. Where is the billing code evaluation? A displayed masking rate cannot establish privacy safeguards. |
| [Documents](documents.png) needs invoice and contract fields | The demo shows 156 uploaded examples. It proposes LayoutLM for field extraction, a document type classifier and rules for required fields and formats. | The panel reports 8,450 documents and 24 fields. Where did the other documents come from? How do correct fields compare with whole documents needing no rework? |
| [Legal](legal.png) needs contract search and summaries | The demo scans storage, splits documents, embeds passages and synthesizes labels. It proposes local e5-large retrieval, TinyLlama with LoRA for summaries and a separate multilabel classifier. | The result combines retrieval and summarization. If a summary omits an exception, did retrieval miss the clause or did the model omit it after reading it? |

### Three moments in the support demo

| [Plan](support-plan.png) | [Queue](support-queue.png) | [Delivery](support-result.png) |
| --- | --- | --- |
| ![Routing, response and escalation suggestions](support-plan.png) | ![Two jobs training while escalation waits](support-queue.png) | ![Support agent endpoint, sharing and trial panel](support-result.png) |

The three suggestions share one card and later have individual job states. At 35% progress, two show training and one is waiting. The panel already reports 96% accuracy. The final screen still shows a seven-minute estimate. Overlapping cards draw attention to the new step but obscure earlier work. Reviewers of real runs need to revisit each step’s inputs, results and failure reasons.

-----

<a id="catalog"></a>
## Catalog and planned items

The [unfiltered catalog](../site/categories.png) advertises 13 specialists. The five regular filters return 13 cards in total. Another filter shows [five planned items](planned.png). Restoring the full list gives 18 cards. One filter is active at a time, with a black background. Cards grow slightly on hover. Clicking each of the 18 titles opened no detail page, dialog or training form.

| Filter | Count | Uses and examples on the page |
| --- | --- | --- |
| Language models | 3 | Adapt a marketing assistant to business data. Control tone with emotion labels. Train a scorer to rate replies against user criteria. |
| [Text](text-filter.png) | 4 | Assign quality bands to papers. Estimate citation impact through risk scoring. Pull out chemicals, genes and methods. Explain LaTeX in everyday language. |
| Vision | 3 | Classify cells in microscope images. Locate and count them. The medical imaging card uses MRI scans to illustrate lesion detection. |
| Tabular | 2 | Estimate the chance of an experiment succeeding. A forecasting example concerns protein folding but gives no time axis or horizon to assess time series support. |
| Semantic | 1 | Find related papers by similarity for a literature review. |
| Planned | 5 | Adjust behavior through rewards. Adapt voice to emotion or language. Render product concepts from text. Turn documents into instructional videos. Design custom models for research. |

The regular cards describe uses. Elsewhere the page mentions seven interests covering chat customization, diffusion research, agent intent, underserved languages, personality research, school selection and medical billing. Counting these as seven additional live tools would overstate the scope. For example, the catalog lists a reply scorer while learning behavior from rewards remains in the planned group.

-----

<a id="data"></a>
## How data affects the choice

The [file demo](table-choice.png) discusses synthesizing examples from a description, tuning with LoRA or QLoRA, exporting GGUF or adapters and serving an API. Alongside this text, the animation recommends a classifier for a table. The page leaves the mapping between tasks, methods and deliverables open.

1. The drop area lists CSV, JSON and Parquet. Clicking its prompt opened no file picker. Without any input file, the animation showed a table with 24,847 rows and 42 columns and a progress bar.
2. A card assigns a 98% match to classification and offers regression for numerical predictions. The page omits the target column and the basis of the match. A match score cannot establish prediction accuracy.
3. The [training panel](table-progress.png) shows epoch 12 of 50 along with accuracy, loss, a validation score and F1. The [deployment panel](table-result.png) displays an endpoint, latency, throughput and availability. The animation then returns to the drop area.

**One table can support several goals.** Predicting whether a customer will buy next month needs a defined purchase event and time window. Predicting their spending needs a numeric target and a refund rule. If transaction history covers only buyers, establish the full prospect population and observation cutoff before assessing conversion. Define the target and population before choosing a method.

-----

<a id="evidence"></a>
## How to read the numbers

| Public claim or display | What the comparison shows | What verification needs |
| --- | --- | --- |
| Accuracy moves from 78% to 96% | This is an 18 percentage point gain. It cannot support the hundredfold accuracy claim at the top. | A shared test set, baseline version, scoring rules and group results. |
| Responses take 50 milliseconds instead of two to five seconds | The ratio ranges from 40 to 100. The advertised upper bound applies at one end of the interval. | Hold input and output lengths, hardware, concurrency and cold start conditions fixed. Report a latency distribution. |
| Cost comparisons use different factors | The headline gives a factor of three. The example monthly figures of $10,000 and $499 yield a ratio of about 20. | Match traffic, service hours and cost boundaries. Include training, deployment and idle capacity. |
| Support, document extraction and legal summaries have scores | The displays cover classification accuracy, extraction rates and summary similarity. | Identify the denominator, stage and cost of errors for each. Similarity alone cannot establish coverage of essential clauses. |

-----

<a id="eidolon"></a>
## Design choices for Eidolon

1. **Start with work the user can confirm.** For a request to reduce false refund promises, split the task into policy lookup, eligibility, replies and escalation in the existing conversation. Replay disputed tickets against the current policy. If stale information caused the errors, refresh the index and retest.
2. **Explain each recommendation.** Show the sample unit, permitted inputs, current approach, candidate method and missing evidence. Routing needs actual destinations, generation needs acceptable demonstrations and preference evaluation needs comparable replies in the same context. Let the user choose one task.
3. **Record changes in the goal.** A switch from conversion to churn calls for a new measure after confirming the population, labels and time window. When document counts change, account for additions, synthetic examples and exclusions. Reserve independent samples for acceptance.
4. **Deliver the useful artifact.** Distinguish proposed, approved, running and verified work. Require matching run and evaluation evidence for verification. Pin the version during trials, retain failing examples and let users return corrections to the original conversation. A report, rule or index can be the final deliverable.

See [scenarios and evidence](../../../capabilities/README.md#scenarios) and [workspace comparisons](../../../playground/README.md#compare).
