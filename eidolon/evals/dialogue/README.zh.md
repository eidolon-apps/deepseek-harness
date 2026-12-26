# 对话用例

[English](README.md) | 中文

这些用例检查 agent（智能体）如何引导一次训练对话：能否理解、能否记住、是否少提问、是否等待确认，以及是否如实说明结果。真实模型在装有该插件的 DSH 中扮演 agent。另一个模型扮演用户，它只知道用例写明的内容。Eidolon Infra 由脚本代替，因此不会提交任何内容，也不消耗算力。

| 文件 | 内容 |
| --- | --- |
| `cases.ts` | 用例：此前发生了什么、用户说什么和知道什么，以及结束后必须成立的条件 |
| `grade.ts` | 检查项。其中六项适用于所有用例 |
| `scripted.ts` | 代替 Eidolon Infra 的插件 |
| `run.ts` | 运行用例，并写出 `<case>.txt`、`<case>.json` 和 `summary.json` |
| `models.patch.yml` | DSH 的 GLM 提供方 |

## 运行

先按[主 README](../../README.zh.md#try-a-plugin-in-dsh) 的说明，把打包好的插件添加到一个单独 DSH home 的 `sdk` profile。不要在那里登录；`run.ts` 会拒绝带有 `eidolon` 命令的 home。不过 agent 可以运行任何命令，它曾经在磁盘上搜索另一个已登录的 home。`scripted.ts` 会拒绝写出该客户端名称的命令，但脚本可以绕过这一检查，因此在意这一点时，请在没有已登录 home 的电脑或容器中运行这些用例。检查项按规则判断，所以在修改 agent 之前，请先阅读未通过用例的对话：出错的也可能是规则或模拟用户。

```bash
export EIDOLON_EVAL_HOME=/tmp/eidolon/home EIDOLON_EVAL_OUT=/tmp/eidolon/evals GLM_API_KEY=…
export TSX_TSCONFIG_PATH=$PWD/tsconfig.json
cd eidolon/evals/dialogue
node --import tsx/esm run.ts --parallel 4
node --import tsx/esm run.ts labels-are-wrong lower-the-bar
```

完整运行一次大约需要 15 分钟。`--provider` 和 `--model` 为 agent 选择其他模型；用户始终由 GLM 扮演。
