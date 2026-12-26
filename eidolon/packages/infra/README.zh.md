# @eidolon-apps/dsh-infra

[English](README.md) | 中文

一个包，两个 DSH 插件：`eidolon-infra` 连接 Eidolon Infra 账号，`eidolon-train` 用这个账号通过对话训练模型。

## 账号

`eidolon-infra` 加入：

- `eidolon` 命令，由 agent（智能体）在 shell 中运行；
- 插件页上的账号：登录、查看当前连接的账号、退出登录；
- `eidolon-infra` skill（技能），向 agent 说明这个命令及其限制；
- 审批请求：agent 运行会启动算力或删除内容的 `eidolon` 命令之前，先请求批准。

它的结构与 DSH 的飞书插件相同，并注册到同一个服务 `ctx.cliAccounts`。

## `eidolon` 命令

Eidolon Infra 与 Modal 客户端兼容，因此 `eidolon` 运行的是 Python 包 `modal` 的 1.7.1 版本。插件把它安装到独立的环境中，其中的包都已锁定版本并校验哈希。`eidolon` 与 `modal` 有四点不同：

- 它只连接配置好的 Eidolon Infra 地址。没有地址时它报错并停止，并且拒绝连接 modal.com。
- 它忽略 `MODAL_*` 变量和 `~/.modal.toml`，因此这台电脑上的其他账号既不会被使用，也不会被改动。
- `eidolon auth status`、`login` 和 `logout` 管理账号并输出 JSON。`logout` 还会在 Eidolon Infra 上撤销 token。
- `eidolon python script.py` 以相同的设置运行导入 `modal` 的脚本。

其他命令都原样交给客户端。

## 训练

`eidolon-train` 加入 `eidolon-training` skill，告诉 agent 如何引导一次训练，并加入七个工具：

| 工具 | 作用 |
| --- | --- |
| `train_inspect` | 检查表格：列、答案、重复、矛盾、随时间的变化，以及包含指令的行 |
| `train_brief` | 写出任务书的一个版本：目标、数据、限制和方法 |
| `train_baseline` | 衡量不经训练的做法，例如固定答案或关键词 |
| `train_run` | 在用户确认卡片之后训练一个版本并评判结果 |
| `train_status` | 报告版本、运行和结果 |
| `train_errors` | 展示某次运行在自测行中答错的行 |
| `train_stop` | 停止一次运行 |

无论 agent 怎么做，插件都保证：

- 用户确认卡片之后才会开始训练。卡片写明方法、硬件、时间上限，以及有多少行会离开这台电脑。
- 划分数据行的是插件，不是训练代码。验收行只交给预测步骤，并且不带答案，agent 从这些工具中得不到任何一条验收行。其他工具的调用如果写出存放验收行的文件夹，就会被拒绝。
- 只有验收行多到足以下结论时，才算满足一项限制：95% 置信上界必须在限制之内。否则结果为 `unclear`，并给出需要多少行。
- 每次请求都附带任务书，因此在很长的对话之后、在新的对话中、到了第二天，它都仍然有效。

一次运行是 Eidolon Infra 上的一个应用，带有自己的存储卷。关闭 DSH 后它继续运行；下一个在该文件夹中工作的 agent 会重新跟踪它，并得知它如何结束。`requirements.txt` 中的包在首次运行时安装，之后重复使用。

记录是项目文件夹中的 `.eidolon/project.jsonl`。训练单、结果和划分后的数据行在插件的 `home` 中。

## 哪些内容会离开这台电脑

| 内容 | 去向 | 时机 |
| --- | --- | --- |
| 任务书指定的数据行、类别名称和训练代码。自测行和验收行不带答案 | Eidolon Infra | 用户确认某次运行的卡片之后 |
| agent 读到的内容，包括任务书，以及 `train_inspect` 和 `train_errors` 展示的行 | 当前对话的模型提供方 | 随对话的请求发送 |
| `eidolon` 命令指定的代码和文件 | Eidolon Infra | agent 运行该命令时 |

运行在 Eidolon Infra 上的存储卷 `eidolon-train-…` 保存模型、训练代码、日志和模型给出的答案。插件不会删除它；`eidolon volume delete` 可以删除。在这台电脑上，删除 `eidolon-train` 的 `home` 文件夹会移除训练单、结果和划分后的数据行，删除项目文件夹中的 `.eidolon` 会移除记录。

## 配置

在 profile 的 `cordis.patch.yml` 中为 `eidolon-infra` 条目设置：

```yaml
- id: eidolon-infra
  config:
    serverUrl: https://api.example.com
```

| 设置 | 含义 |
| --- | --- |
| `serverUrl` | Eidolon Infra 站点的 API 地址。必填：没有它时，页面会提示还没有设置地址 |
| `python` | 用来安装命令的 Python，3.11 到 3.15。默认使用 DSH 桌面应用自带的 Python，其次是 `PATH` 中第一个合适的 Python |
| `home` | 存放命令、命令设置和登录信息的文件夹。默认是 DSH home 中的 `eidolon-infra` |
| `consoleUrl` | 供开发使用：浏览器通过本地端口访问控制台时的控制台地址 |
| `caFile` | 供开发使用：没有公开证书的站点所用的证书颁发机构 |
| `tunnelDomain`、`tunnelPort` | 供开发使用：把该域名下所有主机的 443 端口转到这台电脑的某个端口 |

`eidolon-train` 条目的设置全部可选：

| 设置 | 含义 |
| --- | --- |
| `home` | 存放训练单、结果和划分后数据行的文件夹。默认是 DSH home 中的 `eidolon-train` |
| `cpuCores`、`cpuMemoryMiB` | 不使用 GPU 的运行所用的资源。默认 2 核、4096 MiB。agent 可以在任务书的某个版本中申请更多内存，卡片会写明数值 |
| `gpuCores`、`gpuMemoryMiB` | 每张 GPU 配备的 CPU 核数和内存。默认 4 核、24576 MiB |
| `modelHub` | 在容器内代替 huggingface.co 的地址，用于无法访问它的站点 |

## 账号的文件

这些文件都在 `eidolon-infra` 的 `home` 文件夹中：

| 文件 | 内容 |
| --- | --- |
| `site.json` | 上面的设置，由插件在每次启动时写入 |
| `credentials-<site>.toml` | 登录信息，只有该用户可读。拿到这个文件的人可以使用该账号 |
| `cli/` | Python 环境。删除后插件会重新安装 |

## 已知限制

- agent 与使用者以同一个系统用户运行，因此它能读取登录文件。skill 要求它不要读取，但没有机制阻止它。
- 审批请求依据命令文本判断。它能防止误操作；如果 agent 把调用写进脚本再用其他方式运行，审批拦不住。在 DSH 中关闭审批后，这些命令会被拒绝。
- 安装需要能够访问 Python 包索引。
- 训练代码运行时可以访问互联网，因为它可能要下载基座模型。因此它也能把训练行发送到别处；代码由 agent 编写，请在确认之前阅读。
- 对 agent 隐藏验收行的是插件，而不是操作系统：脚本仍然可以打开该文件夹，而且这些行也在用户自己的表格中。
- 只能用内存放得下、且只有一个答案列的表格训练。目前唯一的模板用于把短文本分类。
- 尚未在 Windows 上测试。
