# 让 DSH Web 连接 Eidolon Infra

[English](README.md) | 中文

**使用团队的 Eidolon 版 DSH Web，打开插件页登录即可。** 已默认启用 Eidolon Infra，地址为 `https://api.eidolon.internal`。请确认运行 DSH 的电脑能访问并信任该内网站点。无需创建配置文件或提交训练。

## 先看你拿到的版本

| 你看到的情况 | 下一步 |
| --- | --- |
| 插件页有 **Eidolon Infra**，显示「未连接」或「已连接」 | 直接看[登录与验证](#login) |
| 插件页显示「还没有设置地址」 | 让运行 DSH 的人[配置站点](#site)，再用同一个 Web 配置启动 |
| 拿到包含 `eidolon/` 的源码 | 走[源码启动](#source)，脚本会安装插件 |
| 已装 DSH Web，插件页找不到 Eidolon Infra | 向团队索取匹配的 [插件包](#package) 或带 `eidolon/` 的源码 |

<a id="login"></a>
## 登录与验证

1. 在 DSH 打开**插件 → Eidolon Infra**。如果插件已停用，先启用。等连接程序安装完成，点**登录**。已显示「已连接」时直接核对工作空间。
2. 在浏览器中登录自己的 Infra 账号，选择要使用的工作空间并批准连接。若网页要求短码，输入插件页显示的短码。只在自己刚发起的登录页操作。
3. 回到插件页，确认显示**已连接**，且工作空间名称正确。此时已验证登录和站点通信。能否运行训练还取决于该工作空间的权限、配额和资源情况。

想继续使用主对话，请在**设置 → 模型**中确认对话模型可用。对话模型的密钥与 Infra 登录分别管理。无需把密钥或登录令牌发给助手，也无需另外申请 Modal 账号。

<a id="site"></a>
## 更换站点（可选）

以下步骤由运行 DSH Web 的人完成。若团队提供了可直接访问的 DSH 网页，请联系维护该网页的人。Infra 登录保存在 DSH 主机上。同一个系统用户共用同一插件目录时，会共用登录。多人使用时请先确认有独立的账号环境。

只有切换站点时才需要配置。源码启动脚本会读取已有的 `$DSH_HOME/infra.yml`，默认位置为 `~/.dsh/eidolon-dev/infra.yml`。用插件包单独安装时，启动命令为 `dsh web --patch /path/to/infra.yml`。已有设置请合并。

向管理员索取 **Infra 的 HTTPS API 地址**，替换下方示例域名。控制台网址、模型推理地址和 DSH 网页地址各有用途，都不能填在 `serverUrl` 里。

```yaml
- id: eidolon-infra
  config:
    serverUrl: https://api.example.com
```

<a id="source"></a>
## 从源码启动

以下命令适用于 macOS 或 Linux 的终端。请使用团队提供、包含 `eidolon/dev/web.sh` 的仓库。在根目录准备 Node.js（`^24.22.3 || >=26.13.1`）、pnpm 11.28.5、uv 和 Python 3.11 至 3.15。首次安装需要访问依赖仓库。

```sh
pnpm install
pnpm run build
pnpm -C eidolon install
```

首次启动时运行下方命令。脚本会构建、安装并启用插件，然后打开 DSH Web。进入后可收藏 `http://127.0.0.1:3104/`。

```sh
pnpm -C eidolon dev:web
```

接下来[登录并验证](#login)。以后停服再启动可用 `pnpm -C eidolon start:web`。不要同时启动两个占用 3104 端口的实例。

<a id="package"></a>
## 已有 DSH Web，安装团队提供的插件包

适用于已有 `dsh` 命令且能管理 Web 配置的用户。插件 `@eidolon-apps/dsh-infra` 0.1.0 声明兼容 DSH `>=0.4.0-alpha.1 <0.5.0`。请先核对版本，并确保主机可访问 Python 包索引，且可使用 Python 3.11 至 3.15 和 pip。已通过源码脚本安装的用户跳过此节。

把第一行路径换成可信插件包的绝对路径。第一次执行两行。以后启动只执行第二行，沿用原来的 `DSH_HOME`。请保留原位置的安装包。

```sh
dsh plugin --profile web add /path/to/eidolon-apps-dsh-infra-0.1.0.tgz
dsh web
```

打开 DSH 后[登录并验证](#login)。这条启动命令使用 Web 配置自己的地址和端口。

## 连不上时先检查什么

| 现象 | 处理方法 |
| --- | --- |
| 提示「还没有设置地址」 | 确认已安装团队新版插件，检查自定义配置是否清空了 `serverUrl` |
| 连接程序安装失败 | 检查 Python、venv、pip 和 Python 包索引访问。可在 `config` 下添加 `python`，填写解释器绝对路径，再重启 |
| 显示「暂时连不上」 | 检查站点 API、网络和证书是否正常，再点**重试**。先保留原登录 |
| 登录过期或工作空间选错 | 在插件页重新登录并选择正确的工作空间。退出登录会撤销当前令牌，已提交的后台任务会继续运行 |

**分发给同事时**，每个人用自己的账号授权。不要复制他人的 `DSH_HOME`、`credentials-*.toml`、私钥或登录链接。
