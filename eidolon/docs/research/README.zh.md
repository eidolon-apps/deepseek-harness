# 训练产品调研与 Eidolon 的设计取舍

[English](README.md) | 中文

[返回产品纲领](../README.zh.md)

## 概要

“分错的工单少了，可为什么紧急工单反而更容易漏掉？”要回答这个问题，用户需要在同一处对照现用方案和候选，查到具体退化发生在哪一组。我们建议保留 DeepSeek Harness（DSH）的原会话，让用户从手里的材料和希望改变的行为开始。若调阈值、修数据或更新检索库就能解决问题，交付可以到此为止。下文区分现有插件行为、其他产品的公开证据和给 Eidolon 的设计建议。

## 目录

- [现有插件能证明什么](#baseline)
- [Monostate 的三类证据](#monostate)
- [ML Intern 的六个起点](#intern)
- [从其他产品借鉴哪些做法](#comparisons)
- [哪些反例会改变方案](#examples)
- [怎样判断可以交付](#delivery)

-----

<a id="baseline"></a>
## 现有插件能证明什么

[训练工作区](../../packages/infra/README.zh.md)把会话中的工具结果连到相应的任务书和运行。用户可以核对自测错例，把选中的记录号和建议放进可编辑的草稿。写进草稿、发送给对话模型、批准训练是三次不同的决定。评审训练效果时，先看手里的证据能回答哪一个问题。

| 可核对的材料 | 能确认什么 | 哪一步还缺证据 |
| --- | --- | --- |
| [训练模板](../../packages/infra/src/train/operations.ts)和[计分逻辑](../../packages/infra/src/train/score.ts) | 内置模板处理短文本分类，插件能分别统计漏报、误报和人工复核比例 | 换成抽取、排序或语音事件时，样本单位和判分规则都要重新验证 |
| [对话评测](../../evals/dialogue/README.zh.md)和[模拟服务](../../packages/infra/tests/support/scripted-infra.ts) | 可以检查对话模型是否会提问和等待批准。模拟服务也会写出调用号和完成结果 | 查不到对应的站点执行和用量时，本地完成记录无法证明消耗过远端算力 |
| [启动器](../../packages/infra/train/launch.py)和[容器程序](../../packages/infra/train/job.py) | 本机程序向站点提交函数，容器程序运行训练和预测。训练失败也可能作为函数结果返回 | 核对远端调用、程序结果和产物。历史作业或另一款客户端的成功记录不能证明当前插件能重载这份模型 |
| [错例页](../../packages/infra/src/train/view.ts)和[文件读取限制](../../packages/infra/src/train/record.ts) | 汇总和逐条错例读取的文件不同。即使原表没超限，训练单也可能超限 | 翻页耗时和单文件上限描述的是浏览体验。测训练吞吐量还要固定模型、硬件和工作负载 |

**合成反例。** 假设同一批 1,000 张工单里有 40 张紧急单。新模型错分的工单从 90 张减少到 60 张，其中漏掉的紧急单却从 1 张增加到 4 张。若双方事先约定紧急单漏报率不得超过 5%，候选的 10% 已经越线。保留现用版本，先查哪些紧急单被漏掉。漏报属于总错误的一部分，两个计数不能相加。

-----

<a id="monostate"></a>
## Monostate 的三类证据

[Monostate 首页](https://monostate.ai/)把定制训练、Playground 和开源框架放在一起。三种材料分别回答用户怎么表达目标、操作中能看到什么、开发者能复用哪段实现。

### 官网与博客

[训练页](https://monostate.ai/training)从分类、抽取和预测等用途展开，[数据页](https://monostate.ai/data)关注来源、覆盖缺口和合成，[工作流页](https://monostate.ai/workflows)展示模型、程序校验和失败时的替代路径。[Vibe Training 文章](https://monostate.ai/blog/vibe-training)讨论用户如何控制模型，[微调流程文章](https://monostate.ai/blog/training)把搜索、合成、训练、测试和导出放在一起。这些材料描述产品主张。成本、速度和准确率仍需用目标任务复测。

Eidolon 可以先问“给一条应该转人工的工单，再给一条看起来相似、却可以自动处理的工单”。对照两条样例，用户能指出哪些细节改变了决定。没有独立数据时，用户仍能得到一份可审阅的任务说明，不能由此估算上线后的漏报率。

### 训练页和原型演示补充了什么

[训练页交互记录](../references/monostate/training/README.zh.md)把三类展示分开。业务示例解释一个请求怎样拆成几项工作。模型目录回答可探索什么方向。文件演示展示如何从材料推荐方法。三者在公开页面上独立变化。对 Eidolon 而言，进入点可以独立，任务目标需要始终一致。例如，客户转化换成客户流失时要新建任务，只有明确的输入范围和标签才能决定哪项成绩可复用。

[官方原型视频](../references/monostate/demo/README.zh.md)补上了静态发布图缺少的先后关系。先选例子并发送，接着准备环境、说明计划、找资料和生成样本，然后才看见训练作业与监控。用户需要连续看到三种信息，分别是智能体打算做什么、平台已经执行什么、哪些结果足以支持交付。把它们合成一个“完成百分比”会掩盖失败发生的位置。

### Playground 的公开画面

[发布图集](https://www.producthunt.com/products/monostate)中的客户流失案例把预处理、曲线、混淆矩阵和单例检查放在对话旁边。其他画面展示模型文件和调用方式。值得借鉴的是让用户从“漏掉了哪类人”追到具体例子，再判断要修改哪一步。[逐图分析](../references/monostate/README.zh.md)区分了画面可见的信息和设计推断。

本次调研未在登录后的 Playground 复现这些操作。静态画面无法证明画布可以执行任意工作流，也无法证明每种训练方法都能上线。建议优先让 DSH 右栏按运行保留可回看的结果，点选混淆矩阵的一格只查看相应的自测样本。成绩趋势用来诊断，验收另看事先约定的指标。

### AITraining 源码

[任务定义](https://github.com/monostate/aitraining/blob/e516142dd944006823e4883dd054cf4cff4316f1/src/autotrain/tasks.py)覆盖文本、表格、视觉和句向量。[语言模型训练分派](https://github.com/monostate/aitraining/blob/e516142dd944006823e4883dd054cf4cff4316f1/src/autotrain/trainers/clm/__main__.py)区分监督微调（SFT）、偏好优化（DPO、ORPO）、奖励模型、强化学习（PPO、GRPO）和提示蒸馏。即使有训练入口，[GRPO 参数校验](https://github.com/monostate/aitraining/blob/e516142dd944006823e4883dd054cf4cff4316f1/src/autotrain/trainers/clm/params.py)仍要求提供环境模块和类。还需要验证评分能否识别错误行为。

建议先在 Eidolon Infra 上独立验证一种 SFT 训练器，核对依赖、数据格式、保存内容和断点恢复。DSH 保留会话和批准，Infra 管理执行。这样即使替换训练器，用户仍能从原任务书查到当时授权了什么。引入另一套网页、向导和调度器会让这条记录分散到多个系统中。

<a id="intern"></a>
## ML Intern 的六个起点

Hugging Face Chat UI 的 [ML Intern 示例](https://github.com/huggingface/chat-ui/blob/469eca8e665879b77ea799f1c26b4d354c3dedd3/src/lib/constants/mlAssistant.ts)给每个任务配上具体材料和预期产物。[点击处理](https://github.com/huggingface/chat-ui/blob/469eca8e665879b77ea799f1c26b4d354c3dedd3/src/lib/components/chat/ChatWindow.svelte)把示例写入输入框，用户可先改模型、数据集和要求再发送。下表按上游源码顺序列出六项，右栏是建议给 Eidolon 的改法。

| 上游入口 | 示例要求 | Eidolon 里值得保留的选择 |
| --- | --- | --- |
| 复现论文 | 缩小规模，报告与原结果的偏差 | 先定要复现的一个数字，列出允许缩小的条件 |
| 微调模型 | 指定基座和数据，评测检查点 | 先看现用方案的差距，核对基座和训练数据是否可用 |
| 制作演示 | 给指定模型建一个交互演示 | 默认私下试用。批量处理、交付文件和持续部署分别选择 |
| 生成数据 | 合成工具调用样本并发布到数据仓库 | 先预览少量样本。扩大生成与向外发布分别授权 |
| 运行评测 | 按指定基准给模型打分 | 对照组和候选使用相同输入，允许只交付评测报告 |
| 人工审数据 | 抽样展示标签，逐条判断是否正确 | 记录原标签、纠正和分歧。审过的合成样本仍保留合成来源 |

由此建议给 Eidolon 增加“定义任务”，让没有表格的用户也能开始。把生成和人审放到“准备数据”下，保留两项操作。把演示拓展为“试用与交付”。另外三个入口是“评测与对比”“训练与改进”“复现实验”。点击入口时只生成草稿。输入框已有文字时，先保留原文，让用户决定是否追加。详见[会话与工作区设计](../playground/README.zh.md)。

[ML Intern 使用指南](https://huggingface.co/docs/chat-ui/main/ml-intern/getting-started)把计划进度、脚本版本和使用过它们的作业放回会话。有 Trackio 日志的训练可显示实时指标。在同一输入上比较模型时，ML Intern 可以创建公开的演示空间。会话预算覆盖它直接启动的作业和沙箱，对话推理、作业另起的任务和其他产品另计。

Eidolon 可以沿用版本追溯和同输入对比，另行确认谁能访问结果。分别标明负责对话的模型、这次训练的基座和试用时实际加载的模型。授权卡说明工作空间、会发出的数据、硬件、次数和时限。若站点不能强制按金额停止，就说明这一限制，结束后显示可核对的实际用量。

上游[提交前提示](https://github.com/huggingface/chat-ui/blob/469eca8e665879b77ea799f1c26b4d354c3dedd3/src/lib/server/mlAssistantPrompt.ts)要求检查数据划分、列含义和首批执行情况。[评测场景](https://github.com/huggingface/chat-ui/blob/469eca8e665879b77ea799f1c26b4d354c3dedd3/evals/ml-intern/scenarios.ts)还包含显存不足、训练参数过期和算力请求过大的例子。这类场景适合检查智能体会不会停下来解释限制。提示里写了检查项，仍需用失败案例验证实际行为。

-----

<a id="comparisons"></a>
## 从其他产品借鉴哪些做法

以下资料按用户要做的决定排列。每项都提供一种可单独验证的做法。列入比较不代表产品排名、集成关系或默认启用。

| 用户的决定 | 一手资料中的做法 | 给 Eidolon 的建议 |
| --- | --- | --- |
| 值得重新训练吗 | [AWS SageMaker AI optimizer](https://docs.aws.amazon.com/sagemaker/latest/dg/sagemaker-ai-optimizer.html)从用途和样例提出质量、时延和成本标准，把在用模型放入对照 | 先算现有差距。资料过时先更新检索库，阈值不合适先重算，达标即可停止 |
| 谁来判断回复合格 | [Kiln](https://docs.kiln.app/docs/evals-and-specs/evaluations/)结合程序规则和模型评分，并与人工打分比较 | 结构和禁用项用规则检查。主观质量先盲评，用人审样本校准评分模型并保留分歧 |
| 数据够不够好 | [Unsloth Data Recipes](https://unsloth.ai/docs/new/studio/data-recipe)先验证处理步骤、预览样本，再构建整批数据 | 展示一条原始样本如何变成训练输入，保留来源和用途。先纠正转换错误，再扩大规模 |
| 哪种反馈能用 | [Hugging Face TRL](https://huggingface.co/docs/trl/dataset_formats)分别定义消息和偏好对的数据格式。[OpenPipe ART](https://art.openpipe.ai/fundamentals/training-loop/)记录执行轨迹并由应用计算奖励 | 检查每种方法所需的最小证据。缺可靠的得分规则时先回放和人审 |
| 合上电脑后谁继续执行 | [Fireworks Training API](https://docs.fireworks.ai/fine-tuning/training-api/introduction)允许本机编写训练循环，把模型计算交给远端 GPU | 借鉴训练逻辑与资源管理的分工。为支持离线等待，把控制循环也放进 Infra 任务，DSH 负责批准和续查 |

<a id="examples"></a>
## 哪些反例会改变方案

“我有一万张工单”只说明了材料的规模。让模型分单、抽取设备名称和预测下月工单量，需要三种不同的证据。下面的假设例子说明，什么信息值得追问，什么情况下可以换一种交付方式。

| 用户带来的材料 | 容易误判之处 | 会改变决定的检查 |
| --- | --- | --- |
| 一年内一家门店的一万张工单 | 一万张单足以估计年度季节性 | 按月汇总最多 12 个时点。核对停业和零单月份、预测跨度，按时间做[滚动回测](https://auto.gluon.ai/stable/tutorials/timeseries/forecasting-indepth.html)。分单成绩另存 |
| 同一批工单中的设备和故障描述 | 抽取只需把答案列换成一段文本 | 先约定缺失值怎样表示。逐字段核对漏填、误填和整单是否可用，保留规则或受约束生成的对照 |
| 一批工单，每张仅有一条专家改写后的回复 | 可以直接做[偏好优化](https://docs.together.ai/docs/fine-tuning/preference-tuning) | 这些示范可以用来评估[监督微调](https://huggingface.co/docs/trl/sft_trainer)。成对偏好需要相同上下文下的候选和选择。平局、两者都差和事实错误分开记 |
| 旧检索系统漏了一条相关案例 | 换个生成模型就能找回 | 核对当时的索引是否包含该案例。用[检索评测](https://sbert.net/docs/package_reference/sentence_transformer/evaluation.html)区分候选缺失和排序靠后。修订索引本身就能交付 |
| 几段带文字的语音 | 文字分类正确就能保证及时停播 | [音频分类](https://huggingface.co/docs/transformers/v4.26.0/tasks/audio_classification)需要音频输入。还要对齐播放、开口和停播时间，只使用当时可见的信号。分别测每小时误停、漏检、端到端延迟和目标设备推理耗时 |
| 工具调用的成功轨迹 | 任务得分高就能开始强化学习 | 在可重置环境中回放成功、失败和越权操作。越权也能拿高分时先修评分器，测试环境不给生产写权限 |

选择方法时，示范、偏好和奖励决定如何学习。[低秩适配（LoRA）](https://huggingface.co/docs/peft/main/en/conceptual_guides/lora)用小型低秩矩阵学习权重变化。设备和卡数决定在哪执行。用户可以只要批量文件，也可以要能重载的模型或私有服务。把这些选项放在同一组单选按钮中，用户就选不出“用 LoRA 做监督微调”。建议只把通过实测的组合标为可运行。详见[任务与方法](../capabilities/README.zh.md)。

当一个模型示范、另一个模型学习时，建议保留示范所依据的事实和生成条件。学生模型复述了教师的退款承诺，只能说明它学会了模仿。判定承诺能否兑现，还得对照当时有效的政策和订单状态。用同一个教师生成样本和打分，两个环节可能一起漏掉同一条限制。

-----

<a id="delivery"></a>
## 怎样判断可以交付

“这次跑完了”之后，用户还会问“明天能用它处理一批新单吗”。建议把下面四个问题逐项回答。每一项缺证据时，明确这一项还不能下结论。

| 问题 | 足以支持判断的证据 | 缺证据时怎样处理 |
| --- | --- | --- |
| 远端作业成功了吗 | 授权范围和站点调用对应，执行结果无训练错误，产物摘要和用量可核对 | 客户端断连后先查原调用。状态不明时保留待核对，避免重复提交 |
| 候选能复用吗 | 在独立环境按固定的基座、权重、预处理、推理程序和阈值重载，对新输入生成结果 | 标明现有材料是实验记录，列出缺少的加载条件 |
| 可以替换现用版本吗 | 同一任务和评测版本下，候选通过全部硬性要求，关键群体有足够样本 | 保留现用版本。按失败组查原因，样本不足时补独立证据 |
| 服务确实换版了吗 | 单独的部署批准、服务实际加载的版本，以及该版本对新请求的响应能相互核对 | 说明已交付的是文件、候选或试用结果，保留上线决定 |

评审可以用三个任务检验这套设计。短文本分类验证批准、断线续查和停止后的资源释放。用同一批工单抽取字段，检验能否更换评分方式并独立重载候选。带时间戳的语音回放检验能否发现时延和分组退化。没有获准使用的音频，就把结论限定在文字或决策回放。

[训练架构](../architecture/README.zh.md)说明跨会话如何保留同一次运行的证据。[Infra 上的执行与交付](../infra/README.zh.md)说明独立评测、恢复和资源回收所需的条件。
