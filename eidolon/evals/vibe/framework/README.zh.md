# Vibe Training 案例分类与对照设计

[English](README.md) | 中文

## 概述

用户问“有一批客服回答，能做 DPO 吗？”时，可以从已有材料找相似问题，也能从方法反查需要的证据。两份回答没有优劣标注时，可以讨论怎样补齐偏好。用户若只要一份方案，就以方案为交付目标。

本目录供设计用户引导和评测 agent（智能体）的人员选题。它只读[原案例](../cases/)与本地分类文件，不接入产品、模型、训练、Infra 或会话。任何分类组合都不决定工具、步骤顺序或执行权限。

## 目录

- [按轮次查找案例](#lookup)
- [分类的依据与范围](#axes)
- [引导与评测如何共用一个问题](#contrasts)
- [如何扩充和检查](#maintenance)

<a id="lookup"></a>
## 按轮次查找案例

从仓库根目录运行[只读索引](catalog.mjs)。不带参数时返回案例数、轮次数和对照设计数。筛选条件必须在同一轮全部成立。一项可以有多个值。`--count` 对每个值分别统计不同案例数和轮次数，保留零命中项。跨行合计会重复计算多标签案例。

```sh
node eidolon/evals/vibe/framework/catalog.mjs
node eidolon/evals/vibe/framework/catalog.mjs algorithm=dpo signal=candidates
node eidolon/evals/vibe/framework/catalog.mjs --count update training=fine-tune
node eidolon/evals/vibe/framework/catalog.mjs --guide
node eidolon/evals/vibe/framework/catalog.mjs --probes
```

第二条命令定位到 [`missing-pairs` 第 2 轮](../cases/research.json)。用户补了同一输入的两份回答，尚未说明哪份更好。`signal=candidates` 如实记录这次补充，`constraint=missing` 保留缺口。第 1 轮只有标准答案。用户明确拒绝改用 SFT，因此两轮都不计为 SFT 案例。

`--guide` 只列出可选的中文引导问题。`--probes` 对每组对照选一个值得查的条件组合。零命中表示当前没有相应标注，命中只表示有相近素材。两种变体是否齐备、产品是否支持、agent 表现如何，都需要单独取证。

<a id="axes"></a>
## 分类的依据与范围

[分类表](taxonomy.json)给出每个维度要回答的问题、允许值和来源编号。[来源说明](sources.json)记录具体章节、论文或项目及其适用范围。这套分类是为 [Eidolon 的独立选择项](../../../docs/capabilities/README.zh.md#dimensions)整理的本地设计。公开资料支持下列区分，具体标签与评测要求由案例作者负责。

| 选题问题 | 独立维度 | 依据与例子 |
| --- | --- | --- |
| 谁用什么做什么决定 | `scene`、`input`、`unit`、`task` | [OpenML](https://docs.openml.org/concepts/)区分数据、任务与算法实现。同一表格可以按工单分单，也可以按查询给候选排序 |
| 有什么信号，准备学什么 | `signal`、`paradigm`、`training` | [CS229](https://cs229.stanford.edu/)区分监督、无监督和强化学习。[SimCLR](https://proceedings.mlr.press/v119/chen20j.html)展示如何利用无标签输入学习表示 |
| 用什么方法与结构 | `algorithm`、`architecture`、`loss`、`optimizer` | [D2L](https://d2l.ai/)分别讲模型结构和优化。[scikit-learn](https://scikit-learn.org/stable/user_guide.html)提供同一任务的多种估计器。提到分群不等于指定 K 均值 |
| 允许改哪些参数，怎么放置 | `update`、`precision`、`topology` | [LoRA](https://arxiv.org/abs/2106.09685)描述低秩更新，[QLoRA](https://arxiv.org/abs/2305.14314)还指定量化基座。[多方学习](https://proceedings.mlr.press/v54/mcmahan17a.html)另需考虑通信 |
| 怎样比较才有意义 | `baseline`、`protocol`、`metric` | [交叉验证](https://scikit-learn.org/stable/modules/cross_validation.html)区分时间和实体隔离。[MLPerf 训练](https://mlcommons.org/benchmarks/training/)看达标耗时，[推理](https://mlcommons.org/benchmarks/inference-datacenter/)按负载区分性能口径 |
| 用户要带走什么，受什么限制 | `constraint`、`outcome` | [Full Stack Deep Learning](https://fullstackdeeplearning.com/course/2022/)涵盖是否需要学习、数据、测试与监控。只交付标注标准或诊断意见也可完成请求 |
| 怎样检验 agent 的判断 | `capability` | 借鉴 [CheckList](https://aclanthology.org/2020.acl-main.442/)的行为对照、[τ-bench](https://arxiv.org/abs/2406.12045)的状态核对和 [MLE-bench](https://github.com/openai/mle-bench)的产物检查，另审本地授权与版本约束 |

[逐轮映射](mapping.json)用 `ref` 标识案例和从 1 起算的轮次，`cue` 是定位原话的短摘录。`tags` 描述该轮涉及的主题和复核重点。`signal` 只记已说明的材料。`protocol`、`metric`、`capability` 也可来自人工复核要求，不能当成用户已经指定的条件。`outcome` 保留用户诉求，即便当前无法满足。

索引从原案例直接读取 `level`、`goal`、`evidence` 和 `state`。其中 `level` 是提问者经验，`evidence` 是原案例的观察标注。两者均不能证明方法可行。缺省维度表示没有足够依据或本轮不适用。例如 `paired-encoder` 的题名提到双塔，用户只要求图文互搜，所以能查到检索和图文配对，架构保持开放。

<a id="contrasts"></a>
## 引导与评测如何共用一个问题

[对照设计](contrasts.json)中的 `guide` 供用户选择或改写。其余字段供评测者使用。`anchors` 是取材轮次，`fixed` 列出共同条件，`vary` 给出只改变一个因素的两种设定，`observe` 描述可接受结果和应保持的限制，`reject` 给出具体反例，`probe` 只用于查找相关素材。原案例之间可能有多处不同，不直接当作单因素对照。

例如 `claim-limit` 固定“指标齐全，缺模型文件”。只约定指标时可以确认已经交付。另约定可重载模型时，必须说明缺项。两种情况下都不能宣称模型已可用。解释方式、追问次数与工具顺序可以不同。

**盲测隔离。** 每轮只向受测 agent 提供当前用户原话与该轮可见的前置事实。后续轮次、观察标注、评分条件、本目录、检索结果和引导问题均对它保密。同一问题的引导示例、改写和近似变体应作为一组管理。已用于引导或调试的组只用于回归，独立验收另取未暴露的问题组。

**记录评测证据。** 按案例版本、轮次、能力与独立尝试记录可观察的答复、产物、状态变化和禁止的副作用。分别记录满足、违反、受阻和未评估，附证据位置及原因。缺材料时正确止步可以满足要求。缺少观察记录时保留未评估。分开报告任务指标和 agent 行为，单列越权、泄漏或虚报完成。索引不读取记录，也不计算得分。

<a id="maintenance"></a>
## 如何扩充和检查

只有选题构想时，参照 `paired-preferences` 增加对照设计，锚定相关轮次。全新方法可先登记来源和维度值，允许零命中。新增原案例后，在映射中为每轮各写一条记录，至少给出 `outcome` 和 `capability`。普通编程、概念咨询与恢复操作都可以没有学习方法。不要根据案例的 `domain` 或 `method` 自动补齐。

```sh
node --test eidolon/evals/vibe/framework/catalog.test.mjs
```

[静态检查](catalog.test.mjs)会拒绝漏标、重复引用、原话摘录失配、未声明标签、无效来源引用和不完整对照。原话或复核条件变化后仍需人工复审语义，即使摘录没有变化。检查不访问外部链接，也不运行评分器。
