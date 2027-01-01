# 基于 DSH 的 Eidolon

[English](README.md) | 中文

描述想要的模型，由 AI 看数据、做试验、训练并说明结果，也可以只要一份数据或评测报告。DeepSeek Harness（DSH）提供会话、工具、审批和工作区，运行在已连接的 Eidolon Infra 上。[产品说明](docs/README.zh.md)介绍目标和取舍。

在**标准模式**下直接说出需求。每个主会话在右侧栏都有自己的[训练场](docs/playground/README.zh.md#entry)。其中列出每次试验和结论。插件和评测集中在这个目录，便于同步上游更新。

首次使用请看[连接 Eidolon Infra](docs/infra/connect/README.zh.md)，登录并核对工作空间。

## 内容

| 路径 | 说明 |
| --- | --- |
| [Studio 的 Apple Silicon 版本](docs/studio/distribution/implementation/README.zh.md) | 运行 `pnpm -C eidolon run package:studio:mac` 构建并验证本地签名预览版，随包提供 Infra 与 Python CLI |
| [`packages/infra`](packages/infra/README.zh.md) | 连接 Eidolon Infra 账号、为 agent 提供 `eidolon` 命令，并通过对话训练模型的 DSH 插件 |
| [推进测试](evals/progress/README.zh.md) | 真实模型在真实站点上完成一项任务，由智能体看不到的考题打分。离线部分用 `pnpm -C eidolon run test:progress` |
| [离线案例库](evals/vibe/README.zh.md) | 用户原话写成的训练需求，检查智能体有没有误解要求。`pnpm -C eidolon run test:vibe` 无需模型或站点 |
| [离线回放](evals/replay/README.zh.md) | 用脚本化的模型和站点重放已安装的插件，核对模型看到的内容。无需账号 |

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

## 检查一次改动

| 要确认什么 | 怎样检查 |
| --- | --- |
| 代码和界面 | 在 `eidolon` 中运行 `pnpm typecheck` 和 `pnpm test` |
| 模型看到的内容 | 构建 DSH，把插件安装包添加到独立 DSH home 的 `sdk` profile，将 `EIDOLON_LIVE_SDK` 指向该目录，运行 `pnpm -C eidolon run test:replay`。完整命令和重录方法见[回放说明](evals/replay/README.zh.md) |
| 智能体能否把事情做成 | 按[推进测试](evals/progress/README.zh.md)在真实站点运行。会消耗模型额度和算力 |
| 用户是否觉得顺手 | 在浏览器里用自己的话从提出需求做到拿到成果，判断标准见[路线图](docs/roadmap/README.zh.md#acceptance) |

## 合并 DSH 新版本

```bash
git remote add upstream https://github.com/deepseek-ai/deepseek-harness.git
git fetch upstream --tags
git merge <DSH tag>
```

然后把 `eidolon/packages/*/package.json` 中的 `@deepseek-ai/*` 版本和 `engines.dsh` 范围改为该版本，在 `eidolon` 中执行 `pnpm install`，并运行上面的检查。

本仓库是公开的。不要把站点地址、凭据和产品计划写进来。
