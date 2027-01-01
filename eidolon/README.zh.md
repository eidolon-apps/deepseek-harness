# 基于 DSH 的 Eidolon

[English](README.md) | 中文

你可以在对话中定义任务、只要一份清洗后的数据或评测报告，再决定是否训练模型。DeepSeek Harness（DSH）提供会话、工具、审批和工作区，训练在已连接的 Eidolon Infra 上运行。

在**标准模式**下直接说出需求。每个主会话在右侧栏都有自己的[训练场](docs/playground/README.zh.md#entry)。插件和评测集中在这个目录，便于同步上游更新。

首次使用请看[连接 Eidolon Infra](docs/infra/connect/README.zh.md)，登录并核对工作空间。

## 内容

| 路径 | 说明 |
| --- | --- |
| [`packages/infra`](packages/infra/README.zh.md) | 连接 Eidolon Infra 账号、为 agent 提供 `eidolon` 命令，并通过对话训练模型的 DSH 插件 |
| [Studio 的 Apple Silicon 版本](docs/studio/distribution/implementation/README.zh.md) | 运行 `pnpm -C eidolon run package:studio:mac` 构建并验证本地签名预览版，随包提供 Infra 与 Python CLI |
| [`evals/dialogue`](evals/dialogue/README.zh.md) | 由真实模型与模拟用户进行的对话，用来检查 agent 如何引导一次训练 |
| [Vibe Training 离线案例库](evals/vibe/README.zh.md) | 用自然语言案例、已知材料、分支修改和拒批记录核对下一步。`pnpm -C eidolon run test:vibe` 无需模型或站点 |
| [离线回放](evals/replay/run.mjs) | 构建 DSH，将插件安装在独立的 SDK 目录，将 `EIDOLON_LIVE_SDK` 指向该目录。运行 `node eidolon/evals/replay/run.mjs`，再加 `--iteration` 运行一次。运行 `node eidolon/evals/replay/sessions.mjs`，再加 `--teacher` 运行一次。无需账号凭据。 |
| [研究方案回放](evals/replay/sessions.mjs) | 使用上述独立 SDK 目录运行 `node eidolon/evals/replay/sessions.mjs --research`。验证替换、修订、对比与五次编辑后的指定版本查询。重开会话核对记录并检查站点调用为零 |
| [自定义实验回放](evals/replay/sessions.mjs) | 在同一隔离环境运行 `node eidolon/evals/replay/sessions.mjs --execution`。检查程序与审批范围、拒绝后无派发、重开后无虚构运行。只模拟站点身份 |
| [材料用途回放](evals/replay/reserved-rows.mjs) | 在同一隔离 SDK 运行 `node eidolon/evals/replay/reserved-rows.mjs`。只改变是否同意保留评估行，核对执行审批卡数量、零提交及重开后的状态 |
| [分支与原话回放](evals/replay/fact-links.mjs) | 在同一隔离 SDK 运行 `node eidolon/evals/replay/fact-links.mjs`，核对相同来源的两种意图、改口、伪造消息地址和重开后的原话定位 |
| [申请恢复](evals/replay/report-recovery.mjs) | 在同一隔离 SDK 运行 `node eidolon/evals/replay/report-recovery.mjs`，替换受限材料后拒批，重开两份记录并核对零提交 |
| [尝试历史](evals/replay/report-attempts.mjs) | 运行 `node eidolon/evals/replay/report-attempts.mjs`，模拟提交结果未知、失败留有部分输出和单独批准重试，重开并分别查验两次尝试 |
| [同条件改版回放](evals/replay/iteration.mjs) | 使用上述 SDK 目录运行 `node eidolon/evals/replay/run.mjs --iteration`，检查来源运行、内部退化、更换基座被拒绝以及只读核对旧版验收。无需凭据 |
| [原表训练回放](evals/replay/text.mjs) | 运行 `node eidolon/evals/replay/run.mjs --text`。模拟回执检查漏判偏好、模型校验缺失和无效设置。无需账号，不执行训练 |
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

在仓库根目录执行 `pnpm install` 和 `pnpm run build`，准备好 DSH Web。按上文安装 Eidolon 工作区的依赖。以下命令都在仓库根目录执行。

### 固定使用一个本地 Web 服务

[开发启动脚本](dev/web.sh)默认使用 `~/.dsh/eidolon-dev`。如果设置了 `DSH_HOME`，请在每个终端使用同一个绝对路径。重启时保留该目录，即可沿用 Web profile、会话、训练场和登录签名密钥。

首次启动会自动创建目录、安装并启用插件。默认连接 `https://api.eidolon.internal`，在**插件 → Eidolon Infra** 登录即可。需要更换站点时，可在 `$DSH_HOME/infra.yml` 覆盖[插件配置](packages/infra/README.zh.md)中的 `serverUrl`。

| 使用场景 | 命令 | 结果 |
| --- | --- | --- |
| 首次启动或停服后更新 | `pnpm -C eidolon dev:web` | 构建并打包插件，通过 DSH 安装后启动 Web profile |
| 直接启动已安装的版本 | `pnpm -C eidolon start:web` | 跳过构建和安装 |
| 服务运行期间，在第二个终端更新 | `pnpm -C eidolon reload:web` | 重新构建并安装插件，然后更新 Web 补丁副本，请求 [DSH 热更新](../packages/boot/hmr/README.zh.md) |

两个启动命令都会在修改 profile 前检查 3104 端口。端口已被占用时，命令会退出。开发期间让服务持续运行，更新后在服务所在终端查看加载结果。如果 DSH 提示需要重启，停止该实例后，用相同的目录执行 `start:web`。

启动脚本管理 `DSH_HOME` 下的 `eidolon-web.generated.yml`。DSH 会比较补丁内容，因此每次安装成功后，脚本都会更新这份副本中的注释，保留 `infra.yml` 原样。若当前服务用旧版静态补丁启动，等进行中的操作结束后停服，执行一次 `pnpm -C eidolon dev:web`。之后更新用 `reload:web` 即可。若已打开并登录浏览器标签页，可在 `dev:web` 或 `start:web` 后追加 `--no-open`，沿用原标签页。

在本机桌面启动时，DSH 会自动打开默认浏览器，写入登录 Cookie，再跳转到 `http://127.0.0.1:3104/`。请将这个不含凭据的地址存为书签。启动脚本会关闭登录链接的打印，避免泄露其中的凭据。

- **403 Forbidden** 可能出现在从其他网站点击链接时。DSH 在登录前检查请求来源，拒绝带有 `Sec-Fetch-Site: cross-site` 标记的请求。请使用书签，或将不含凭据的地址直接粘贴到浏览器地址栏。
- **401** 表示浏览器直接访问上述地址时没有有效的登录 Cookie，页面会提示登录。可以使用 DSH 自动打开的浏览器。需要换浏览器时，在新浏览器申请配对，然后在已登录浏览器的「设置 → 远程连接」中核对并批准配对码。

### 单独测试安装包

要手动测试打包文件，请在另一个终端中使用独立的 `DSH_HOME`。这个示例使用 DSH Web 的默认设置。

```bash
(cd eidolon && pnpm build && cd packages/infra && pnpm pack --pack-destination /tmp/eidolon)
export DSH_HOME=/tmp/eidolon/home
pnpm dsh plugin --profile web add /tmp/eidolon/eidolon-apps-dsh-infra-0.1.0.tgz
pnpm dsh web
```

也可以按文件夹添加插件，这样重启后就会使用新的构建结果。不要在同一个 profile 中从文件夹切换到打包文件：pnpm 会因此删除插件文件夹中的 `node_modules`。在 `eidolon` 中执行 `pnpm install` 可以恢复。

## 验证开发站点

将插件安装包添加到独立的 `sdk` profile。把 `EIDOLON_LIVE_SDK` 指向这个 DSH home，把 `EIDOLON_LIVE_INFRA` 指向已连接的账号插件 home，登录文件保留在原处。从仓库根目录运行[联调脚本](evals/live/run.mjs)。请使用获准处理所选数据并执行相应计算的开发账号。默认场景使用合成数据。

- 脚本使用独立主会话检查方案版本、冲突、布局、恢复和会话隔离。
- 不加 `--compute` 时，脚本检查账号并准备任务。加上 `--reports --compute` 后，脚本用同一批记录提交两项报告，重连后分别核对结果和资源释放。
- `--isolation` 用两个客户端检查并发编辑和历史隔离，不提交 GPU 训练。
- 如果两份报告均已接单但重连超时，请停止原测试的 SDK Host，仅对自己创建的隔离测试目录使用 `--reports --compute --resume <旧测试目录>`。脚本复制测试状态、核对两个调用、追踪待收回执并验证两份报告和资源释放，不新增审批或计算提交。
- `--compute --lose-receipt` 训练一个分类器，检查原调用能否找回。再加 `--reload` 可在独立容器中只读加载模型，预测两条新输入。`--compute --cancel` 分别通过训练工具和 DSH 后台任务取消两次训练。脚本每次运行新建一个测试训练场，停止作业后会保留文件。
- `--gpu --compute` 执行[双字段抽取实验](evals/live/gpu/scenario.mjs)。脚本在站点用合成示范训练分类教师，生成候选标签。测试适配器分别确认标注用途和单卡学生训练。训练小型低秩适配器后，独立的 CPU 函数只读重载并复现原预测。评分函数另在封存工单上检查整条及字段错误、关键误报。核对训练场记录、站点状态和活动任务数。这个实验验证工程流程，自动确认不能用作人工审核证明。
- 训练已有成功和释放回执而训练场还没收齐结果时，停止该次测试的 SDK Host。用 `--resume <旧测试目录> --compute` 在新副本中核对原订单和会话，继续原运行的查询与独立复测。只对自己创建的隔离测试目录使用。恢复会读取原目录的材料并使用远端 CPU，不重新提交 GPU 训练。

### 用公开评论比较两种监督微调方法

可选的[评论实验](evals/live/llm/prepare.py)使用 Kotzias, D. (2015) 的 [Sentiment Labelled Sentences](https://doi.org/10.24432/C57604)，由 UCI Machine Learning Repository 按 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) 提供。使用 UCI 原始压缩包。脚本整理空白字符、去除重复文本，按正负类等量抽取 512 条 Amazon 商品评论供教师标注，另留 100 条 Yelp 餐饮评论独立复测。教师看不到已有标注。复测使用固定关键词规则作对照，50 条负面评论中最多允许 5 条误判为正面。

大样本联调用 [Amazon Polarity 固定版本](https://huggingface.co/datasets/mteb/amazon_polarity/tree/ec149c1fe36043668a50804214d4597804001f6f)。在仓库外的同一来源目录保存 `train.jsonl` 的前 112 MiB 和 `test.jsonl` 的前 5 MiB，文件名不变。脚本核对两段字节的摘要，只用完整记录，筛选 80 到 182 个字符的可打印 ASCII 短评，排除疑似联系方式，去重并平衡正负类。训练来源 16,000 条，原测试分区另封存 1,000 条且不与训练来源重合。500 条差评中最多允许 50 条误判为好评。此样本用于检查系统行为，不代表完整语料分布。

1. 使用已连接的 `eidolon` 命令，将 `PLUGIN` 指向已安装的插件目录。缺少权重时按[预训练语言模型](packages/infra/README.zh.md#pretrained-language-models)准备。教师为 `Qwen/Qwen2.5-1.5B-Instruct`，版本 `989aa7980e4cf806f80c7fef2b1adb7bc71aa306`。学生为 `Qwen/Qwen2.5-0.5B-Instruct`，版本 `7ae557604adf67be50417f59c2c2f167def9a775`。
2. 运行 `eidolon python eidolon/evals/live/llm/prepare.py <原始压缩包或来源目录> "$PLUGIN" <新私有目录>`，封存复测材料并在 GPU 上运行教师。要单独核对大样本规则基线，运行 `python3.13 eidolon/evals/live/llm/prepare.py --report <来源目录> <新建的评测表路径>`。评测表的 `label` 是原极性，`baseline` 是规则判断。训练表的 `label` 是教师建议，`current` 是原极性。输出放在仓库外。
3. 运行 `node eidolon/evals/live/run.mjs --compute --gpu --llm <准备好的目录>`。适配器为两种方法分别确认标注用途和训练。核对数据分区一致、运行回执独立、权重只读重载、独立评分和应用停机。脚本确认不能用作人工审核或发布授权。
4. 需要验证私有交付时，在上一步的新实验中附加 `--delivery run-1` 或 `--delivery run-2`。脚本对指定的通过复测的模型分别申请试用、私有部署、调用和停用。它使用已连接的工作空间和真实 GPU，不能与 `--resume` 合用。中断后先核对原函数和停机回执，避免重复部署。

第一版复测完成、第二版提交后若跟踪中断，关闭隔离的 SDK 主机并保留原工作目录。运行 `node eidolon/evals/live/run.mjs --compute --llm <准备好的目录> --resume <原测试目录>`。脚本核对原始文件，使用独立的训练场数据库副本，续查第二次调用、确认资源释放并执行独立推理和评分。恢复流程不能批准新的训练。

### 用已标注的留言表开始

在已连接的 Web 中打开只含一份已标注 CSV 的文件夹，说明哪类留言要人工检查、数字标签的含义以及是否先训练。核对数据量、站点、时间和建议的错误上限再确认。在训练场选一条自测错例，回到对话说出更在意哪种错误。重训后比较漏掉和多挑的条数。按[试用及发布说明](packages/infra/README.zh.md#iteration)在新对话试用，在原对话决定是否发布。以下教师流程适合另有教师和独立验收材料的用户。

### 在 Web 对话中体验评论训练

使用上文第 1、2 步得到的教师材料。将 `EIDOLON_LIVE_PLUGIN` 指向已安装的插件目录，`EIDOLON_LIVE_INFRA` 指向已连接的账号插件主目录。运行 `node eidolon/evals/live/llm/workspace.mjs <新工作区> <准备好的目录>`。[工作区准备脚本](evals/live/llm/workspace.mjs)核验已有教师调用，只将公开评论表、学生程序和任务说明放入新目录，不启动训练。两个目录应相互独立。如需独立复测，在 Web 配置的 `eidolon-train` 条目下设置 `config.holdoutFile`，填写私有准备目录中 `holdout.json` 的绝对路径。修改后重启 Web 主机。在现有 `eidolon-train.config` 中合并这些字段。同一条目的后续补丁会替换整段配置，须保留原目录和资源选项。大型记录超过读取限制时，按需调整 `maxViewBytes`。

1. 在 DSH Web 新开会话，选择对话模型，在右栏打开**训练场**。
2. 试着说“用这里的公开评论和已有教师标注，帮我用 LoRA 微调一个区分好评差评的小模型。请建议验收标准，先让我审核标注，再确认训练。”核对分歧后决定是否允许使用标注。再在单独的训练卡核对站点、显卡和时间上限。若只想查数据，可说“只给我一份数据质量报告，不要训练。”
3. 等训练结束，在原对话说“请重新加载模型，用封存评论和原方案做独立比较，执行前先让我确认。不要重训或发布。”核对复测授权、原验收预测的复现条数和封存样本的错误数。小样本有 100 条封存评论，大样本有 1,000 条。
4. 从内部验收详情打开自测错例，选一两条并让智能体分析。在评测页选择**基于第 1 版改进**，只修改一个条件。核对保留项，分别确认标注用途、再次训练和复测。打开**实验对比**，同时看总体错误和关键误报。
5. 在通过复测的卡片上选**模型与服务**，每行输入一条新评论，选**预览试用**。需要交付时，选**预览私有部署**。部署成功后输入新评论，选**预览调用**，最后选**预览停用**。每步在原会话核对草稿，发送后单独确认。按[试用与交付说明](packages/infra/README.zh.md#iteration)查看预测和停用结果。
6. 在同一工作区另开对话，点**添加数据、模型或评测**，选通过复测的模型，点**填入试用请求**。每行补充一条新评论后发送。确认运行编号、权重和样本，批准单次试用。核对预测、资源释放回执和原会话的训练记录。

## 合并 DSH 新版本

```bash
git remote add upstream https://github.com/deepseek-ai/deepseek-harness.git
git fetch upstream --tags
git merge <DSH tag>
```

然后把 `eidolon/packages/*/package.json` 中的 `@deepseek-ai/*` 版本和 `engines.dsh` 范围改为该版本，在 `eidolon` 中执行 `pnpm install`，并运行上面的检查。

本仓库是公开的。不要把站点地址、凭据和产品计划写进来。
