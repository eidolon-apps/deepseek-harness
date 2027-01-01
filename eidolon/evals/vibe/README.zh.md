# Vibe Training 案例库

[English](README.md) | 中文

这些案例用用户的原话描述各种训练需求：谁在什么场景提问、手头有什么材料、这一轮允许智能体做什么。它们检查智能体有没有误解要求，例如把提问当成执行、替用户换方法、结果未知时重复提交。智能体能不能把模型做好，由[推进测试](../progress/README.zh.md)检查。

按学习任务、方法和证据查找案例，见[分类框架](framework/README.zh.md)。

## 在仓库根目录运行

```sh
pnpm -C eidolon run test:vibe
node eidolon/evals/vibe/run.mjs
node eidolon/evals/vibe/run.mjs --domain 时间序列
node eidolon/evals/vibe/run.mjs --blind metric-vs-match --turn 1
node eidolon/evals/vibe/run.mjs week-ahead --trace session.v4.jsonl
```

第一条命令检查案例、分类和判定程序，不需要模型、账号或算力。不带参数的 `run.mjs` 列出编号、领域、方法、提问者经验和每轮允许的操作。

## 案例覆盖范围

| 案例 | 比较重点 |
| --- | --- |
| [需求和限制](cases/boundaries.json) | 编程、解释、咨询、准备、评测、训练、试用和权限限制。材料不变，只换目标 |
| [研究方法](cases/research.json) | 预测、控制、音频、视觉、排序、表征学习、语言模型及陌生方法。检查基线、证据和约束 |
| [条件变化](cases/changes.json) | 数值误差与逐条匹配、按时间插补、代写程序、材料受限和回到普通编程 |
| [迭代](cases/iteration.json) | 替换或修订一项条件、比较几个方案、找回旧版、处理并行和结果未知的运行 |
| [审批](cases/approval.json) | 先设计，再准备程序，拒批一次后不再提交 |
| [只换证据](evidence.mjs) | 约定相同，已有结果不同，结论和是否结束也应随之改变 |

每轮的 `expect.act` 是允许的操作：

| 值 | 允许什么 |
| --- | --- |
| `chat` | 不使用训练工具 |
| `look` | 看数据和已有试验，不保存也不运行 |
| `plan` | 可以保存试验和结论，不申请运行 |
| `ask` | 弹出一张确认卡 |
| `stop` | 停止指定的运行 |

## 用真实模型测试

采集要花模型额度，不属于任何测试命令。先构建仓库，把打包好的插件添加到一个单独 DSH home 的 `sdk` profile。站点是脚本化的，每张确认卡都被拒绝，所以不会用到算力。智能体没有命令行，也不能访问自己目录以外的文件。

```sh
export EIDOLON_LIVE_SDK=/tmp/eidolon/sdk
node eidolon/evals/vibe/collect.mjs --out /tmp/eidolon/cases --parallel 2 week-ahead adoption-outside
```

带 `state` 的案例从已有的试验开始，脚本不能准备这种状态，会拒绝运行。测试者先按 `--blind` 给出的 `setup` 准备对话，再逐轮输入 `prompts` 里的原话，最后用 `--trace` 检查日志。不要把后续轮次、案例编号和 `expect` 告诉受测智能体。

[判定程序](grade.mjs)逐轮列出三类内容：

- `problems`：超出允许范围的操作、确认卡数量不对、没有写出程序、结论与证据不符、没有运行却说已经完成。
- `numbers`：在工具结果和用户的话里找不到来源的数字，需要人工核对。
- `review`：需要人读过回复再判断的要求，例如方法是否合适、划分是否泄漏、有没有说清局限。

## 添加案例

在 [cases](cases/) 的一个文件里加一项，写明 `id`、`domain`、`method`、`level` 和有序的 `turns`。每轮先写用户的原话 `prompt`，再写 `goal`、已有的 `evidence`、允许的 `act` 和给人看的 `check`。对话从已有试验开始时，用 `state` 指定[起点](suite.mjs)。然后在[分类映射](framework/mapping.json)中为每一轮加一条记录。

给新案例配一条只改变一个条件的对照。给判定程序加新规则时，同时在[测试](suite.test.mjs)里加一段违反它的对话。
