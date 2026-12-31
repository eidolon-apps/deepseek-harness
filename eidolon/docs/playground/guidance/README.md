# Playground guidance using the case library

English | [中文](README.zh.md)

[Playground interactions](../README.md#entry) · [Capability dimensions](../../capabilities/README.md#dimensions) · [Case design](../../../evals/vibe/framework/README.md#axes)

## Summary

A user can start with a concern, a file or a specific method. “Tickets go to the wrong team” might call for a review of existing assignments or preparation of new examples. Guidance explains what each choice delivers, what information is missing and whether it affects data. The user chooses how far to go in the main chat and can change their mind, skip a question or ask for an explanation.

This page separates current capabilities and interaction goals. [Session G](../../roadmap/session-g/README.md) tracks implementation and independent acceptance.

## Contents

- [Current behavior and evidence](#current)
- [What users see when starting](#start)
- [Use twenty dimensions to inform decisions](#dimensions)
- [Vary one condition](#contrast)
- [From a suggestion to a record](#state)
- [Delivery plan](#delivery)

-----

<a id="current"></a>
## Current behavior and evidence

[Home](../../../packages/infra/src/client/Playground.tsx) offers **Materials** and **Ideas**. Open a question about tickets, sales or DPO in a blank chat. Home, the empty Playground and composer commands share [seven fictional situations](../../../packages/infra/src/client/ExplorationExamples.tsx) searchable by problem, material or method. The explorer remembers each topic’s condition while open and previews one of seventeen questions. The [scenario and method catalog](../../../packages/infra/src/shared/exploration-catalog.ts) supports bidirectional ranking and custom input. Users can lock the scenario, method, base model and parameter update independently.

The [native composer area](../../../packages/infra/src/client/GuidanceDock.tsx) hides suggestions during a run, question or approval. [Material questions](../../../packages/infra/src/client/MaterialDock.tsx) reflect [reference kinds and combinations](../../../packages/infra/src/client/guidance.ts). Users can expand them after typing. With attachments, guidance uses only the count and offers generic questions about purpose and review scope. DSH handles the files. Unknown or invalid references and native quotes suppress suggestions. [Playground](../../../packages/infra/src/client/BoardPanel.tsx) retains the material summary. Names, counts and types establish no facts about content, rights or intent.

**Explore this record.** Use this option for [one dataset or evaluation](../../assets/README.md) in the composer. In the Playground, select a table check with a known scope and row count and choose **Explore this check**. The [preview](../../../packages/infra/src/client/DirectionDialog.tsx) shows the published summary or the selected counts, the limits of the evidence and two or three editable questions. Nothing is preselected. Adding a question uses only its visible text and native reference. It does not read the source table, append the explanation or start a job.

**Change one condition.** When the same input has different answers in a full table, ask how to distinguish labeling disagreements from missing context, or consider coverage. If a filtered check finds no disagreements, ask what filtering excluded. Missing counts stay unknown. Findings apply only to the checked rows. Reserved examples may have influenced tuning. The [questions](../../../packages/infra/src/client/directions.ts) use recorded scope and measurements. Users can always ask something else.

[Sent references](../../../packages/infra/src/client/Evidence.tsx) follow the selected message. With no selection, the most recent citation determines the set. If any item cannot be verified, return links remain available and guidance about the set pauses. See [cross-chat recovery](../../assets/README.md).

**Changing direction.** Switch questions in one preview without editing the draft. If you chose requirements, returning to examples adds only your changes by default. Include a hypothetical question explicitly. Changing the condition clears that choice. Reopening returns to the last example added. When adding a question alone, compare it with the unchanged last example or material question and choose replacement or both. A new question about the same check can reuse its citation when it is the only reference in the draft. After edits, append or rewrite manually. On one research record, **Revisit materials** lets users discuss another batch, corrections or the distinction, or take just the reference. Previewing or adding to the draft leaves records and jobs unchanged.

[Selecting two nodes](../../../packages/infra/src/client/ResearchTrail.tsx) defaults to checking comparability. Users can also interpret existing evidence, design a fair comparison or check retest requirements. Only the previewed request changes. Both sources remain pinned. Running requires separate approval. Explicitly choosing “Evaluate and compare” in [preferences](../../../packages/infra/src/client/ProposalReference.ts) still limits the request to existing results. The [readiness check](../../../packages/infra/src/train/exploration.ts) treats it as evaluation.

The [local index](../../../evals/vibe/framework/catalog.mjs) covers 20 dimensions, 29 public sources, 63 authored cases, 87 turns and 17 contrast designs. Twelve contrast probes find some related material. Five have no matching annotations for all their conditions (preference pairs, adapter objective, model family, optimizer budget and post-release review). A match cannot establish that both variants exist. Architecture and optimizer each have zero hits in the [turn mapping](../../../evals/vibe/framework/mapping.json). Public sources inform the classification. Case counts establish neither user demand nor method effectiveness.

<a id="start"></a>
## What users see when starting

| Situation | Proposed display | User action |
| --- | --- | --- |
| New chat without materials | Keep the composer available. Offer cross-chat reuse and optional **Examples**, clearly marked as fictional | Start in your own words or compare the consequences of two choices, adapt one or close |
| Files or results selected | Show available names and versions for references. Avoid describing attachments from a count. For two results, offer to check comparison conditions | Add a purpose, remove a source or request a limited inspection. Selection alone never reads files or splits data |
| Unsent text | Keep text, attachments, references and pinned choices available for direct edits | Preview additions when choosing an example. Edit freely or cancel to keep the original draft |
| Prior discussion without a node | Show the confirmed goal and one open decision when supported. If only chat presence is known, point back to chat without inventing a summary | Skip settled questions. While responding, asking or seeking approval, point to the native interaction and pause duplicate suggestions |
| Continuing from a node | Identify the starting point, evidence to reuse and possible changes. Name both sides of a comparison and distinguish an earlier failure from a later retry | Use existing branch, redo, reference and return actions. Keep relevant preferences |

When users open examples, show a small range of starting points. Each example explains a decision, a fact that changes direction, a deliverable and one action outside scope. Example figures, files, permissions and results stay out of user records. Let people explore the same examples by problem, available material or preferred method. Preserve selections when switching perspectives. Keep free input when nothing matches. Ordinary programming stays in DSH.

<a id="dimensions"></a>
## Use twenty dimensions to inform decisions

The [taxonomy](../../../evals/vibe/framework/taxonomy.json) checks design coverage. Show only the information that affects the current decision. Rows combine freely and missing conditions remain unknown.

| User decision | Dimensions | Effect on the experience |
| --- | --- | --- |
| What to deliver and what to avoid | `outcome`, `constraint` | Distinguish explanation, inspection, design, code, report and execution request. Preserve upload restrictions, training limits and budgets |
| Who uses the result and for what | `scene`, `task`, `unit` | Explain the distinction between each record, day, person or decision in everyday terms. One domain admits many tasks |
| What evidence exists | `input`, `signal` | Separate data format from supervision. Two answers may have no recorded preference |
| Which technical choices are fixed | `paradigm`, `training`, `algorithm`, `architecture`, `loss`, `optimizer`, `update`, `precision`, `topology` | Expand only when specified or consequential for feasibility. Pinning the update method leaves the objective and other choices open |
| How to tell whether it helps | `baseline`, `protocol`, `metric` | Ask about current practice, eligible samples and the costliest error. Identify specific differences before comparing |
| How to evaluate the assistant | `capability` | For evaluation only. Never turn this into user requirements, model instructions or tool arguments |

**Choose one question.** Keep explicit limits. Pause dependent operations when access or save status is uncertain. Ask whether different answers change the deliverable, usable evidence, comparison or consequences. Proceed if they make no difference. Use authorized records to avoid repeat questions. For a real tradeoff, use native DSH questions with consequences, free input and deferral. Prioritize ambiguity that risks excess work or misuse of materials. For equivalent reversible choices, state an assumption the user can correct. Discussion can end with open questions.

<a id="contrast"></a>
## Vary one condition

**From example to personal request.** A user writes “I only have weekly sales. Skip forecasting.” The stockout example explains which weeks merit a closer look and what evidence is missing. The preview introduces assumptions with “if” and makes no claim that inventory details exist. Cancelling preserves the original sentence.

**Read the draft on its own.** The selected question should state the assumptions, what varies and what the user allows. Both dispatch questions keep the historical logs and the aim of reducing wait times. Access to a resettable simulator does not grant permission to run it. The explanation in the window stays out of the message.

**From one sentence to chat.** The user selected a ticket table, mentioned human and system assignments and wants ideas for improvement. Chat can ask “Do you want to identify likely mistakes or prepare more reliable examples?” The former calls for discussing how to align both assignments and handle missing records. The latter raises label reliability and review needs. The user can also say “I'm unsure. Explain the difference.” None of these answers authorizes reading the table or training. Switching to another batch keeps the goal, replaces the reference and leaves prior findings with the original batch.

**Different directions for one problem.** A support manager wants fewer idle shifts. To understand past overstaffing, discuss whether historical shifts and actual demand align. For a forecast one week ahead, ask which figures are available when scheduling. Fields filled in after the week ends cannot count as known at decision time. If the user asks for ideas only and prohibits file access, explain the design and limitations directly. No algorithm selection is required.

**Start from a technical constraint.** A user specifies DPO, pins LoRA and asks only about feasibility. Ask whether two answers to the same question have a recorded preference. Explain the gap if missing or discuss pairing and labeling sources if present. Keep LoRA and avoid switching to supervised fine-tuning without consent. Answer a conceptual question directly.

Group the [17 contrasts](../../../evals/vibe/framework/contrasts.json) by when they help. Check both what changes and what must stay fixed. Identifiers are for designers and evaluators only.

| When | Contrasts | Distinction to check |
| --- | --- | --- |
| Expressing a goal | `same-tickets`, `paired-preferences`, `claim-limit` | Different deliverables from one source, recorded preferences, whether a report is sufficient |
| Designing or reviewing research | `forecast-cutoff`, `ranking-unit`, `evidence-granularity`, `new-people`, `policy-support` | Availability at decision time, recall versus ranking, labeling granularity, unseen individuals, ability to experiment in an environment |
| Comparing technical options | `adapter-objective`, `model-family`, `optimizer-budget` | Hold update constraints, test population or budgets fixed as appropriate. Explain which condition changes |
| Diagnosis and review | `knowledge-or-behavior`, `independent-review`, `post-release` | Missing retrieval versus unused evidence, independence of samples and availability of verified outcomes |
| Revising, requesting and recovering | `version-lineage`, `authority`, `retry-receipt` | Identify the right source, distinguish review from an execution request, check the original job when status is unknown and discuss retry only after confirmed failure |

<a id="state"></a>
## From a suggestion to a record

**Content source.** Case maintainers derive public examples and questions from contrasts. Review and localize them separately in the Eidolon plugin. Each entry needs a stable identifier, applicable facts, the question, consequences of each answer, facts never to imply and editable wording. The product does not read case files, future turns, annotations, probe results or scoring rules. Terminology aids lookup and explanation. Site support requires separate evidence.

**Question review.** Check whether each question distinguishes the actual change. In `model-family` the estimator varies. A preference for interpretability or fewer missed positives cannot select it. In `adapter-objective` both demonstrations and preferences exist, so distinguish the learning objective. In `independent-review` the acceptance goal is fixed, so check prior sample use. In `version-lineage` identify the revision source. Asking whether to replace or revise leaves it unknown. Try another domain. Rewrite suggestions that depend on a case name, filename extension or fixed next step. Expand public material only with authorized, de-identified feedback.

**Basis for recommendations.** Distinguish user statements, measured observations, assistant suggestions and unconfirmed information. Link statements to the original message and observations to the precise node or attempt. Keep raw attachments, browser drafts and unverified history away from background recommendation models. Initially use only visible local selections and authorized structured records. Leave interpretation of chat to the normal conversation without hidden instructions.

**Consequences.** Browsing, switching perspectives and cancelling affect local display only. Preview new text and real references. Confirming adds to the draft, which the user sends separately. Edits, material changes and session switches invalidate stale previews. Recheck access before sending. Keep the draft on failure and never resend on recovery. Sending grants no compute, data-use or publication permissions. Update nodes only on recorded work under the [research relationships](../README.md#iteration). Reading and explanation can add zero nodes. Recheck only judgments and requests that depend on a replaced input. Retain other branches.

<a id="delivery"></a>
## Delivery plan

[Session G](../../roadmap/session-g/README.md#order) owns G1, G2 and the product handoff. Session B owns P3 autonomy. Separate public regression from unseen evaluation by [question group](../../../evals/vibe/framework/README.md#contrasts).
