# Vibe Training 离线案例库

[English](README.md) | 中文

检查用户改变目标或补充材料后，智能体如何选择下一步。案例运行器只读取本地案例和已有日志，无需模型，不执行训练、不提交代码，也不批准请求。

真实模型的采集命令与离线检查分离。费用、隔离范围、复核结果和局限见 [P3 盲测记录](blind/README.zh.md)。

按学习任务、方法和证据查找对照，见[分类框架](framework/README.zh.md)。

## 在仓库根目录运行

```sh
pnpm -C eidolon run test:vibe
node eidolon/evals/vibe/run.mjs
node eidolon/evals/vibe/run.mjs --list
node eidolon/evals/vibe/run.mjs --domain 时间序列
node eidolon/evals/vibe/run.mjs --blind metric-vs-match --turn 1
node eidolon/evals/vibe/run.mjs branch-input --trace eidolon/evals/replay/research/session.v4.jsonl
node eidolon/evals/vibe/run.mjs approval-scope --trace eidolon/evals/replay/execution/session.v4.jsonl
```

默认运行把每轮标注的观察交给插件的[建议函数](../../packages/infra/src/train/advice.ts)，核对预期决策和状态未被改写。各轮分别使用声明的模拟前置状态。运行器不从原话推断意图，也不会假定上轮成功并自动补全状态。`--list` 列出编号、领域、方法、经验层次和轮数。

## 案例覆盖范围

| 案例 | 比较重点 |
| --- | --- |
| [需求和限制](cases/boundaries.json) | 编程、解释、咨询、准备、评测、拟合、指定模型和权限撤销。保持材料不变，切换目标 |
| [研究方法](cases/research.json) | 预测、控制、音频、视觉、排序、表征学习、语言模型及陌生方法。检查基线、证据和约束 |
| [条件变化](cases/changes.json) | 数值误差与逐条匹配、时序插补与查重、代写程序、访问受限和回到普通编程 |
| [迭代](cases/iteration.json) | 替换或修订单个输入、合并比较、追溯旧版、恢复并行作业以及区分部分成果和成功 |
| [审批](cases/approval.json) | 讨论设计、准备程序、精确拒批一次，重开后不再提交 |

## 盲测和证据

用 `--blind` 指定一个案例，配合 `--turn N` 只放出第 N 轮，从 1 开始。只将 `prompt` 交给受测智能体。用 `setup` 在隔离测试环境准备可见事实，并让生成的标识与实际历史一致。模拟状态不含真实数据集、文件或凭据。省略 `--turn` 可以向评测方导出整组场景。后续轮次、案例编号、观察标注和评分条件都对受测智能体保密。

用 `--trace` 指定一个案例和一份 DSH Session JSONL。[检查程序](grade.mjs)逐轮匹配原话、调用与回执，按要求核对保存的决策、引用版本、代写程序的写入、尝试和拒批记录。上面两份示例来自 SDK 脚本，验证工具行为。自主选路只能用另行采集的盲测记录评估。日志检查在事后进行。采集时应隔离站点、模拟操作并拒绝审批。

逐轮对照输出里的 `review` 和实际答复、成果，复核方法是否合适、划分是否泄漏、解释是否区分证据和假设、用户能否从指定决定继续。完成声明检查只覆盖常见措辞。分别报告自动检查失败、人工发现和未评估轮次，保留被阻断的案例。

## 回放已安装的插件

构建 DSH，把打包的插件安装在独立 SDK 目录，令 `EIDOLON_LIVE_SDK` 指向该目录。[SDK 回放](../replay/sessions.mjs)复制配置到临时目录，保存两项决定并检查只读建议。第二条命令用原生压缩处理临时会话，重开后核对相同版本。最后一条只统计模拟首轮请求的字符数，不输出内容。

```sh
node eidolon/evals/replay/sessions.mjs --advice
node eidolon/evals/replay/sessions.mjs --advice --compact
node eidolon/evals/replay/prompt-size.mjs
```

## 扩展案例库

在 [cases](cases/) 下新增 JSON 数组。每项包含唯一 `id`、`domain`、`method`、`level` 和有序的 `turns`。先写用户原话 `prompt`。在 `facts` 标注智能体需要理解的 `goal`、已知 `evidence` 和明确引用的目标。仅当明确请求执行时填写 `execute`，它不授予权限。仅在必要时用 `state` 指定[前置状态](suite.mjs)。

独立设置 `expect.route` 并填写具体的人工复核条件 `expect.check`。分支案例用 `relation` 标记改动，用 `sources` 把每种关系关联到先前的用户轮次。必须拒批时用 `deny`，普通任务用 `ordinary` 排除训练工具。给新场景配一条只改变一个条件的对照。引入新的日志检查规则时，在[测试](suite.test.mjs)中加入错误记录。
