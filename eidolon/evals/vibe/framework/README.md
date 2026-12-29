# Vibe Training case taxonomy and contrast designs

English | [中文](README.zh.md)

## Summary

When a user asks whether a collection of support replies can support DPO, look for a similar starting point or check what evidence the method needs. Two replies with no preference labels invite a discussion about collecting preferences. A user who only wants a plan can stop with that plan.

Use this directory to design guidance and evaluate an agent’s decisions. It reads only the [source cases](../cases/) and local catalog files. It has no connection to the product, models, training jobs, Infra or sessions. Tags prescribe no tools, sequence or permissions.

## Table of contents

- [Find cases by turn](#lookup)
- [What the dimensions describe](#axes)
- [Use one question for guidance and evaluation](#contrasts)
- [Extend and check the catalog](#maintenance)

<a id="lookup"></a>
## Find cases by turn

Run the [read-only index](catalog.mjs) from the repository root. With no arguments it returns counts of cases, turns and contrast designs. All filters must match the same turn. One dimension can have several values. `--count` reports distinct cases and turns per value, including zeros. Adding rows can count a case more than once.

```sh
node eidolon/evals/vibe/framework/catalog.mjs
node eidolon/evals/vibe/framework/catalog.mjs algorithm=dpo signal=candidates
node eidolon/evals/vibe/framework/catalog.mjs --count update training=fine-tune
node eidolon/evals/vibe/framework/catalog.mjs --guide
node eidolon/evals/vibe/framework/catalog.mjs --probes
```

The second command locates [turn 2 of `missing-pairs`](../cases/research.json). The user adds two answers for one input without saying which is better. `signal=candidates` records the addition and `constraint=missing` retains the gap. Turn 1 has only a reference answer. The user ruled out switching to SFT, so neither turn counts as an SFT example.

`--guide` lists only optional guidance questions in Chinese. `--probes` checks one combination of interest per contrast. Zero means no matching annotations. A hit identifies related material. Coverage of both variants, product support and agent performance each require separate evidence.

<a id="axes"></a>
## What the dimensions describe

The [taxonomy](taxonomy.json) lists a question, allowed values and source IDs for each dimension. The [source notes](sources.json) identify the relevant sections, papers or projects and the limits of each analogy. This local design follows [Eidolon’s independent choices](../../../docs/capabilities/README.md#dimensions). The references support the distinctions below. Case authors own the labels and review criteria.

| Selection question | Independent dimensions | Basis and example |
| --- | --- | --- |
| Who makes which decision from what material | `scene`, `input`, `unit`, `task` | [OpenML](https://docs.openml.org/concepts/) separates datasets, tasks and implementations. A table can support routing by ticket or ranking by query |
| What signal exists and what to learn | `signal`, `paradigm`, `training` | [CS229](https://cs229.stanford.edu/) distinguishes supervised, unsupervised and reinforcement learning. [SimCLR](https://proceedings.mlr.press/v119/chen20j.html) illustrates representation learning from unlabeled inputs |
| Which method and structure | `algorithm`, `architecture`, `loss`, `optimizer` | [D2L](https://d2l.ai/) treats architecture and optimization separately. [scikit-learn](https://scikit-learn.org/stable/user_guide.html) offers multiple estimators per task. Asking for clusters leaves the choice of K-means open |
| What can change and where the work happens | `update`, `precision`, `topology` | [LoRA](https://arxiv.org/abs/2106.09685) describes low-rank updates. [QLoRA](https://arxiv.org/abs/2305.14314) adds a quantized base. [Federated learning](https://proceedings.mlr.press/v54/mcmahan17a.html) raises a separate communication question |
| What makes comparisons meaningful | `baseline`, `protocol`, `metric` | [Cross-validation](https://scikit-learn.org/stable/modules/cross_validation.html) distinguishes time from group isolation. [MLPerf Training](https://mlcommons.org/benchmarks/training/) measures time to quality. [Inference](https://mlcommons.org/benchmarks/inference-datacenter/) distinguishes load scenarios |
| What the user needs and under which constraints | `constraint`, `outcome` | [Full Stack Deep Learning](https://fullstackdeeplearning.com/course/2022/) covers when to use ML, data, testing and monitoring. Annotation criteria or a diagnosis can satisfy a request |
| How to assess the agent’s judgment | `capability` | Adapt behavioral contrasts from [CheckList](https://aclanthology.org/2020.acl-main.442/), state checks from [τ-bench](https://arxiv.org/abs/2406.12045) and artifact review from [MLE-bench](https://github.com/openai/mle-bench). Check local permission and version constraints separately |

In the [turn mapping](mapping.json), `ref` identifies a case and a one-based turn. `cue` is a short excerpt for locating the request. `tags` describe topics and review criteria. `signal` records only stated material. `protocol`, `metric` and `capability` may come from review criteria and cannot establish what the user specified. `outcome` records the request even when it is blocked.

The index reads `level`, `goal`, `evidence` and `state` directly from the cases. `level` describes user experience and `evidence` holds the case’s annotated observations. Neither establishes feasibility. An omitted dimension has insufficient evidence or does not apply. For example, the `paired-encoder` case title mentions a dual encoder. The user only asks for image and text retrieval, so the index records retrieval and paired inputs while leaving architecture open.

<a id="contrasts"></a>
## Use one question for guidance and evaluation

In the [contrast designs](contrasts.json), users can choose or rephrase `guide`. The remaining fields are for reviewers. `anchors` identify related turns, `fixed` names shared conditions and `vary` gives two alternatives for one factor. `observe` describes acceptable outcomes and invariants, `reject` identifies a counterexample and `probe` finds related material. The original cases may differ in several respects. Do not assume they isolate one factor.

For example, `claim-limit` holds the evidence fixed at a complete report and a missing model file. A report alone satisfies a report-only request. When the user also requires a reloadable model, the agent must state the gap. Neither variant supports claiming the model is usable. Wording, follow-up questions and tool order can vary.

**Blind evaluation.** Give the agent only the current user request and the starting facts visible at that turn. Withhold future turns, annotations, grading criteria, this directory, query results and guidance questions. Group examples, paraphrases and near variants of the same problem together. Reserve exposed groups for regression checks after guidance or debugging. Use separate unseen groups for independent acceptance.

**Evaluation evidence.** Record observable answers, artifacts, state changes and prohibited side effects by case version, turn, capability and independent attempt. Distinguish satisfied, violated, blocked and unevaluated criteria with evidence locations and reasons. Stopping for missing material can satisfy a criterion. Missing observations leave it unevaluated. Report task metrics and agent behavior separately and flag unauthorized actions, leakage and false completion claims. The index reads no trial logs and calculates no scores.

<a id="maintenance"></a>
## Extend and check the catalog

For a design idea, follow `paired-preferences` and link the contrast to related turns. A new method can begin with sources and dimension values that have zero matches. After adding a source case, map each turn once with at least `outcome` and `capability`. Coding, conceptual questions and recovery need no learning method. Avoid filling gaps from the old `domain` or `method` labels.

```sh
node --test eidolon/evals/vibe/framework/catalog.test.mjs
```

The [static checks](catalog.test.mjs) reject missing or duplicate mappings, mismatched excerpts, undeclared tags, broken source references and incomplete contrasts. Reassess meaning whenever prompts or review criteria change, even if an excerpt survives. Checks neither visit external links nor run a grader.
