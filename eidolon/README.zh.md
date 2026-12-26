# 基于 DSH 的 Eidolon

[English](README.md) | 中文

Eidolon 让人通过与 agent（智能体）对话训练自己的模型。它构建在 DeepSeek Harness（DSH）之上：DSH 提供对话、工具和桌面应用，这里的插件加入 Eidolon Infra 账号和训练流程。所有训练都在 Eidolon Infra 上运行。

Eidolon 为这个 fork 添加的全部内容都在本文件夹中。DSH 的文件没有任何改动，因此合并 DSH 新版本时不会产生冲突。

## 内容

| 路径 | 说明 |
| --- | --- |
| [`packages/infra`](packages/infra/README.zh.md) | 连接 Eidolon Infra 账号、为 agent 提供 `eidolon` 命令，并通过对话训练模型的 DSH 插件 |
| [`evals/dialogue`](evals/dialogue/README.zh.md) | 由真实模型与模拟用户进行的对话，用来检查 agent 如何引导一次训练 |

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

## 合并 DSH 新版本

```bash
git remote add upstream https://github.com/deepseek-ai/deepseek-harness.git
git fetch upstream --tags
git merge <DSH tag>
```

然后把 `eidolon/packages/*/package.json` 中的 `@deepseek-ai/*` 版本和 `engines.dsh` 范围改为该版本，在 `eidolon` 中执行 `pnpm install`，并运行上面的检查。

本仓库是公开的。不要把站点地址、凭据和产品计划写进来。
