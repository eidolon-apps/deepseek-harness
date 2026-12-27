# 基于 DSH 的 Eidolon

[English](README.md) | 中文

你可以在对话中定义任务、只要一份清洗后的数据或评测报告，再决定是否训练模型。DeepSeek Harness（DSH）提供会话、工具、审批和工作区，训练在已连接的 Eidolon Infra 上运行。

这个 fork 将插件和评测放在当前目录，便于同步上游更新。

## 内容

| 路径 | 说明 |
| --- | --- |
| [`packages/infra`](packages/infra/README.zh.md) | 连接 Eidolon Infra 账号、为 agent 提供 `eidolon` 命令，并通过对话训练模型的 DSH 插件 |
| [`evals/dialogue`](evals/dialogue/README.zh.md) | 由真实模型与模拟用户进行的对话，用来检查 agent 如何引导一次训练 |
| [离线回放](evals/replay/run.mjs) | 构建 DSH 并在独立 SDK home 中安装插件后，将 `EIDOLON_LIVE_SDK` 指向该目录。从仓库根目录运行 `node eidolon/evals/replay/run.mjs --legacy` 检查旧会话、导入、引用和冲突。运行 `node eidolon/evals/replay/projects.mjs` 检查关联、目标与重启。另加 `--teacher` 回放教师示范审核和拒绝训练。均无需账号凭据 |
| [同条件改版回放](evals/replay/iteration.mjs) | 使用上述 SDK 目录运行 `node eidolon/evals/replay/run.mjs --iteration`，检查来源运行、内部退化和更换基座被拒绝的情况。无需凭据 |
| [站点联调](evals/live/run.mjs) | 脚本化模型用合成记录驱动 DSH SDK profile 和单次审批。显式开启计算后，在已连接的开发站点运行 |

## 开发

本文件夹是一个独立的 pnpm workspace。它安装与这个 fork 版本一致的已发布 DSH 包，因此构建时无需先构建 DSH。你需要 Node.js、pnpm 和 [uv](https://docs.astral.sh/uv/)。

```bash
cd eidolon
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

`eidolon` 命令自身的测试在一个 Python 环境中运行，该环境需要装有锁定的依赖和 pytest：

```bash
cd eidolon/packages/infra/python
uv venv .venv
uv pip install --python .venv/bin/python --require-hashes -r requirements.lock
uv pip install --python .venv/bin/python pytest
.venv/bin/python -m pytest tests
```

<a id="try-a-plugin-in-dsh"></a>
## 在 DSH 中试用插件

打包插件，然后添加打包得到的文件，用户安装的就是这个文件。请使用单独的 `DSH_HOME`，这样你自己的 DSH 保持不变。

```bash
(cd eidolon && pnpm build && cd packages/infra && pnpm pack --pack-destination /tmp/eidolon)
export DSH_HOME=/tmp/eidolon/home
pnpm dsh plugin --profile web add /tmp/eidolon/eidolon-apps-dsh-infra-0.1.0.tgz
pnpm dsh web
```

DSH 只有在根目录执行过 `pnpm install` 和 `pnpm run build` 之后才能提供网页。

也可以按文件夹添加插件，这样重启后就会使用新的构建结果。不要在同一个 profile 中从文件夹切换到打包文件：pnpm 会因此删除插件文件夹中的 `node_modules`。在 `eidolon` 中执行 `pnpm install` 可以恢复。

## 验证开发站点

将插件安装包添加到独立的 `sdk` profile。把 `EIDOLON_LIVE_SDK` 指向这个 DSH home，把 `EIDOLON_LIVE_INFRA` 指向已连接的账号插件 home，登录文件保留在原处。从仓库根目录运行[联调脚本](evals/live/run.mjs)。请使用获准处理所选数据并执行相应计算的开发账号。默认场景使用合成数据。

- 加 `--projects` 时，脚本通过 DSH 工作区和 Remote 在三个会话和两个项目间建立四条关联。它保存两版会话方案和一张卡的位置，检查锁定冲突、重复请求、重启恢复、成果位置与跨会话权限。脚本核对项目 A 的历史与回执，确认项目 B 未变化，且工作目录没有新增旧版记录。省略该选项会验证原有目录模式。
- 不加 `--compute` 时，脚本检查账号并准备任务。加上 `--reports --compute` 后，脚本用同一批记录提交两项报告，重连后分别核对结果和资源释放。
- `--projects --isolation` 使用已连接站点和两个 DSH 客户端，核对同项目的并发修改、布局、解除关联和会话隔离。该检查不提交 GPU 训练。
- 如果两份报告均已接单但重连超时，请停止原测试的 SDK Host，仅对自己创建的隔离测试目录使用 `--projects --reports --compute --resume <旧测试目录>`。脚本复制测试状态、核对两个调用、追踪待收回执并验证两份报告和资源释放，不新增审批或计算提交。
- `--compute --lose-receipt` 训练一个分类器，检查原调用能否找回。再加 `--reload` 可在独立容器中只读加载模型，预测两条新输入。`--compute --cancel` 分别通过训练工具和 DSH 后台任务取消两次训练。脚本每次运行新建一个测试项目，停止作业后会保留文件。
- `--projects --gpu --compute` 执行[双字段抽取实验](evals/live/gpu/scenario.mjs)。脚本在站点用合成示范训练分类教师，生成候选标签。测试适配器分别确认标注用途和单卡学生训练。训练小型低秩适配器后，独立的 CPU 函数只读重载并复现原预测。评分函数另在封存工单上检查整条及字段错误、关键误报。核对项目记录、站点状态和活动任务数。这个实验验证工程流程，自动确认不能用作人工审核证明。
- 训练已有成功和释放回执而项目还没收齐结果时，停止该次测试的 SDK Host。用 `--projects --resume <旧测试目录> --compute` 在新副本中核对原订单和会话，继续原运行的查询与独立复测。只对自己创建的隔离测试目录使用。恢复会读取原目录的材料并使用远端 CPU，不重新提交 GPU 训练。

### 用公开评论比较两种监督微调方法

可选的[评论实验](evals/live/llm/prepare.py)使用 Kotzias, D. (2015) 的 [Sentiment Labelled Sentences](https://doi.org/10.24432/C57604)，由 UCI Machine Learning Repository 按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 提供。使用 UCI 原始压缩包。脚本整理空白字符、去除重复文本，按正负类等量抽取 512 条 Amazon 商品评论供教师标注，另留 100 条 Yelp 餐饮评论独立复测。教师看不到已有标注。复测使用固定关键词规则作对照，50 条负面评论中最多允许 5 条误判为正面。

大样本联调用 [Amazon Polarity 固定版本](https://huggingface.co/datasets/mteb/amazon_polarity/tree/ec149c1fe36043668a50804214d4597804001f6f)。在仓库外的同一来源目录保存 `train.jsonl` 的前 112 MiB 和 `test.jsonl` 的前 5 MiB，文件名不变。脚本核对两段字节的摘要，只用完整记录，筛选 80 到 182 个字符的可打印 ASCII 短评，排除疑似联系方式，去重并平衡正负类。训练来源 16,000 条，原测试分区另封存 1,000 条且不与训练来源重合。500 条差评中最多允许 50 条误判为好评。此样本用于检查系统行为，不代表完整语料分布。

1. 使用已连接的 `eidolon` 命令，将 `PLUGIN` 指向已安装的插件目录。缺少权重时按[预训练语言模型](packages/infra/README.zh.md#pretrained-language-models)准备。教师为 `Qwen/Qwen2.5-1.5B-Instruct`，版本 `989aa7980e4cf806f80c7fef2b1adb7bc71aa306`。学生为 `Qwen/Qwen2.5-0.5B-Instruct`，版本 `7ae557604adf67be50417f59c2c2f167def9a775`。
2. 运行 `eidolon python eidolon/evals/live/llm/prepare.py <原始压缩包或来源目录> "$PLUGIN" <新私有目录>`，封存复测材料并在 GPU 上运行教师。要单独核对大样本规则基线，运行 `python3.13 eidolon/evals/live/llm/prepare.py --report <来源目录> <新建的评测表路径>`。评测表的 `label` 是原极性，`baseline` 是规则判断。训练表的 `label` 是教师建议，`current` 是原极性。输出放在仓库外。
3. 运行 `node eidolon/evals/live/run.mjs --projects --compute --gpu --llm <准备好的目录>`。适配器为两种方法分别确认标注用途和训练。核对数据分区一致、运行回执独立、权重只读重载、独立评分和应用停机。脚本确认不能用作人工审核或发布授权。
4. 需要验证私有交付时，在上一步的新实验中附加 `--delivery run-1` 或 `--delivery run-2`。脚本对指定的通过复测的模型分别申请试用、私有部署、调用和停用。它使用已连接的工作空间和真实 GPU，不能与 `--resume` 合用。中断后先核对原函数和停机回执，避免重复部署。

第一版复测完成、第二版提交后若跟踪中断，关闭隔离的 SDK 主机并保留原项目目录。运行 `node eidolon/evals/live/run.mjs --projects --compute --llm <准备好的目录> --resume <原测试目录>`。脚本核对原始文件，使用独立的项目数据库副本，续查第二次调用、确认资源释放并执行独立推理和评分。恢复流程不能批准新的训练。

### 在 Web 对话中体验评论训练

使用上文第 1、2 步得到的教师材料。将 `EIDOLON_LIVE_PLUGIN` 指向已安装的插件目录，`EIDOLON_LIVE_INFRA` 指向已连接的账号插件主目录。运行 `node eidolon/evals/live/llm/workspace.mjs <新工作区> <准备好的目录>`。[工作区准备脚本](evals/live/llm/workspace.mjs)核验已有教师调用，只将公开评论表、学生程序和任务说明放入新目录，不启动训练。两个目录应相互独立。如需独立复测，在 Web 配置的 `eidolon-train` 条目下设置 `config.holdoutFile`，填写私有准备目录中 `holdout.json` 的绝对路径。修改后重启 Web 主机。

1. 在 DSH Web 打开新目录，选择对话模型。在训练场创建项目。当前会话只关联这一个有效项目时，检查输入框上方是否显示它为默认项目。若看到的是选择项目的按钮，点击它指定本次项目。
2. 试着说“用这里的公开评论和已有教师标注，帮我用 LoRA 微调一个区分好评差评的小模型。请建议验收标准，先让我审核标注，再确认训练。”核对分歧后决定是否允许使用标注。再在单独的训练卡核对站点、显卡和时间上限。若只想查数据，可说“只给我一份数据质量报告，不要训练。”
3. 在训练场跟进进度。训练完成后，在原对话里继续。若仍显示默认项目，直接说“请重新加载模型，用封存评论和原方案做独立比较，执行前先让我确认。不要重训和发布。”核对单独的复测授权。分别查看原验收预测的复现条数和 100 条新评论上的错误数。通过评测不代表允许发布。

## 合并 DSH 新版本

```bash
git remote add upstream https://github.com/deepseek-ai/deepseek-harness.git
git fetch upstream --tags
git merge <DSH tag>
```

然后把 `eidolon/packages/*/package.json` 中的 `@deepseek-ai/*` 版本和 `engines.dsh` 范围改为该版本，在 `eidolon` 中执行 `pnpm install`，并运行上面的检查。

本仓库是公开的。不要把站点地址、凭据和产品计划写进来。
