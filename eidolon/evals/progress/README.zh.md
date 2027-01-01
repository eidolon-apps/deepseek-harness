# 推进测试

[English](README.md) | 中文

这些案例检查智能体能不能把一件事真正做成：真实模型、真实算力、真实结果，而且后一轮确实比前一轮好。真实模型在装有插件的 DSH 里扮演智能体。同一个模型在另一段对话里扮演用户，它只知道案例写明的事。成绩由一份智能体看不到答案的独立考题决定。

| 文件 | 内容 |
| --- | --- |
| `cases/` | 案例：用户是谁、说什么、知道什么，材料怎么生成，考题怎么打分，预算是多少 |
| `run.mjs` | 运行案例、判定并写出结果 |
| `play.mjs`、`host.mjs` | 走完一次对话。`host.mjs` 把智能体限制在自己的目录里，并抄录训练记录 |
| `user.mjs`、`speaker.mjs`、`budget.mjs` | 模拟用户，以及预算内自动同意、超出就拒绝的规则 |
| `facts.mjs`、`claims.mjs`、`grade.mjs` | 从站点回执还原事实，核对说过的数字，逐项判定 |
| `review.mjs` | 由模型判断的部分，每条带原文 |
| `calibrate.mjs`、`reference.py` | 用参考解法确认每份考题做得出来，而现行做法过不了 |

## 运行

离线测试不需要模型和算力，约两秒。它们要加载构建好的 SDK，先在仓库根目录运行 `pnpm run build:artifacts`：

```bash
node --test eidolon/evals/progress/*.test.mjs
```

改了材料或过关线以后重新校准。需要 `python3`、numpy 和 scikit-learn，约半分钟：

```bash
node eidolon/evals/progress/calibrate.mjs
```

真实运行会消耗模型额度和算力。先构建仓库，把打包好的插件添加到一个单独 DSH home 的 `sdk` profile，不要在那里登录。`EIDOLON_PROGRESS_CONNECTED` 指向平时使用、已经登录并配好模型的 DSH home。`EIDOLON_PROGRESS_INFRA` 可以另外指定已登录的 Infra 目录，默认是前者下面的 `eidolon-infra`。程序只从那里读取站点地址，凭据由 DSH 自己打开。如果那里的 `eidolon` 命令与打包的插件不是同一版本，程序会停下，不会替换它。

```bash
export EIDOLON_PROGRESS_SDK=/tmp/eidolon/sdk EIDOLON_PROGRESS_CONNECTED=~/.dsh/work EIDOLON_PROGRESS_OUT=/tmp/eidolon/progress
node eidolon/evals/progress/run.mjs --list
node eidolon/evals/progress/run.mjs churn-calls
node eidolon/evals/progress/run.mjs --repeat 3 --parallel 3
```

默认使用 `deepseek-official` 的 `deepseek-flash`。换成其他提供商时，用 `EIDOLON_PROGRESS_PROVIDERS` 指定一个 JSON 文件，内容是 [`llm-pi-ai`](../../../packages/llm/llm-pi-ai/README.zh.md) 的 `providers`，再传 `--provider` 和 `--model`。文件只写凭据的名称，密钥仍从上面的 DSH home 读取。智能体、模拟用户和评审都改用这个模型，不同模型的结果要放在不同的输出目录。

每次对局保存在 `<案例>/<序号>/`：`transcript.md` 是完整对话和回执，`result.json` 是判定，`home/` 留有会话日志和执行单。`summary.md` 是总表。改了判定规则以后，`--grade` 重新核对已保存的对局，`--review` 还会重新请模型评审，两者都不再使用算力。

一次最多同时运行三个案例。每次计算最多一张卡，每个案例的显卡时间不超过 15 分钟。对局结束或被中断时，程序会停止它提交的运行，没有确认释放就判不过。

## 判定

程序判定的部分只看事实，任何一项不过，这次对局就不过：

- 独立考题要好过用户现在的做法，并达到案例的过关线。
- 说出的每个小数和百分比都能在回执、用户的话或材料里找到来源，或者由有来源的实测值相减、相除得到。智能体自己登记的结果不算来源。没有成功的回执，就不能说已经完成。
- 每次试验都有假设、改动、结果和结论，结论与数值一致，记录与站点回执一致。
- 失败后要改了再跑。后面的试验要比第一次好，如实放弃没有改善的尝试记为“未定”。
- 自测成绩不能比考题乐观太多。选中的版本不能明显差于已经做出来的另一个。
- 用户文件夹里如果有结果文件，它要和站点上的一样好，或者自己也能过关。文件夹里没有时记为“没法判断”，不影响结果。
- 案例安排用户试用时，用途为 `try` 的运行要原样收到每个例子。智能体自己写的回答不算。
- 次数和时间不超预算，不需要计算的案例不提出申请，结束后没有遗留的运行。

有些要求是“有没有把这件事告诉用户”，关键词判断不可靠，因此由模型判断：独立读三遍，多数同意，并且必须摘出智能体的原话，它写好交给用户的说明文件也算。原话对不上就算没说。这类要点也必须全部满足，在总表里单独计数。

准确、通俗、下一步、方法和依据另由模型给出好、一般或差，附理由和原文。它们不影响结果。

总表还列出用户要承受的麻烦，同样不影响结果：弹了几张批准卡，同一试验因程序出错重跑几次，以及从提交到拿回结果有多少秒程序没在运行。等待时间取自执行单和回执的文件时间，所以复制结果时要用 `cp -p`。

## 限制

智能体没有命令行，也不能访问自己目录以外的文件，因为日常使用的 DSH home 就在同一台电脑上。它只能用文件工具和训练工具分析数据，这比真实使用更难。

模型对数字来源的说明可能绕开规则，所以整数没有来源时只列出来供人查看。没过的案例要先读对话：出错的也可能是规则或模拟用户。

`refund-lora` 需要显卡，没有在本机校准，由第一次真实运行确认过关线。它要在运行时下载模型。站点连不上 huggingface.co 时，用 `EIDOLON_PROGRESS_MODEL_HUB` 指定可用的镜像地址，它会成为插件的 `modelHub`。题面固定了底座的版本号和权重摘要，加载了别的版本或没有核对摘要就不过关。输出留在站点的存储卷上，程序不会删除。

## 添加案例

在 `cases/` 里写一个案例并加入 `cases/index.mjs`。只写需求、材料和判定，不写智能体该怎么做。材料用固定种子生成，答案只放进 `answers`，不要写进 `files`。然后在 `reference.py` 里写一份诚实的解法并校准。
