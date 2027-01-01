# 离线回放

[English](README.md) | 中文

回放在 DSH 里运行打包好的插件，模型和站点都换成脚本。它检查模型和用户看到的每一段文字、弹出几张确认卡，以及哪些命令到达站点。不需要账号、模型或算力，全部跑完约十秒。

## 运行

先构建仓库，再打包插件，把它添加到一个单独的 DSH home：

```sh
pnpm -C eidolon run build
pnpm -C eidolon/packages/infra pack --pack-destination /tmp/eidolon
DSH_HOME=/tmp/eidolon/sdk pnpm dsh plugin --profile sdk add /tmp/eidolon/eidolon-apps-dsh-infra-0.1.0.tgz
EIDOLON_LIVE_SDK=/tmp/eidolon/sdk pnpm -C eidolon run test:replay
```

插件改动后要重新打包和添加。每个场景都在自己的临时 home 里运行，不会改动 `EIDOLON_LIVE_SDK`。

`node eidolon/evals/replay/run.mjs tried cited` 只运行指定的场景。有意改变文字以后，加 `--record` 重写预期文件，再检查差异。

## 场景

| 场景 | 检查什么 |
| --- | --- |
| `question` | 概念问题直接回答，不调用工具，不访问站点。同时核对插件提供的工具、规则和技能 |
| `declined` | 看数据，申请运行，用户拒绝。重启后仍没有提交，智能体能看到用户拒绝过 |
| `tried` | 批准、得到结果、写下结论。再用训练出的模型回答两批输入，两批只需一张确认卡。最后取回文件 |
| `recovered` | 提交后连接断开。不能重复提交，重启后插件找回同一次运行的结果 |
| `cited` | 程序出错后修正，重跑不再询问。用户引用失败的那次提问，读到的正是那次 |
| `earlier` | 打开一段调用过已不存在的工具的旧对话，继续提问，原有内容不变 |

## 文件

| 文件 | 内容 |
| --- | --- |
| `run.mjs`、`stage.mjs` | 运行场景并比较结果。`stage.mjs` 负责说话、回答确认卡、放行站点结果和重启 |
| `scenarios.mjs` | 每个场景的对话和它自己的断言 |
| `model.mjs`、`site.mjs` | 脚本化的模型和站点 |
| `profile.mjs`、`patch.yml` | 临时 DSH home 和配置 |
| `expected/`、`capabilities.expected.jsonl` | 每个场景的完整对话，以及每次请求提供给模型的工具、规则和技能 |
| `earlier/` | 旧对话的录像 |
