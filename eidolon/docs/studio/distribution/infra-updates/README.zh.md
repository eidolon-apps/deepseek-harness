# Eidolon Infra 插件独立更新

[English](README.md) | 中文

[本机预览版](../implementation/README.zh.md) · [品牌与发行](../README.zh.md)

## 概要

**每个 Studio 安装包保留一个可运行的 Infra。** 新构建可以固定一个插件更新地址和一把 Ed25519 公钥。未配置时只使用内置版，不访问更新服务。原有 0.1.0 DMG 不含此机制，首次启用需要换装带配置的 Studio。应用本身仍手动升级。

## 目录

- [本机复验](#lab)
- [版本选择与恢复](#activation)
- [配置发布渠道](#channel)
- [生成更新文件](#release)
- [排查故障](#diagnostics)

-----

<a id="lab"></a>
## 本机复验

在仓库根目录运行第一行做离线单元测试。第二行需要 [Mac 构建依赖](../implementation/README.zh.md#build)和可用的图形会话。使用本机已缓存的 Python 依赖时可加 `UV_OFFLINE=1`。

```sh
pnpm -C eidolon run test:distribution
pnpm -C eidolon run test:studio:upgrade
```

[模拟服务](../../../../distribution/updates/lab.mjs)只监听本机回环地址。测试使用临时密钥、独立用户目录和实际 Electron 应用。它核对宿主加载记录、页面插件版本、与运行代码同目录的技能、激活确认及训练场入口。每次运行在 `.artifacts/studio/upgrade.*/` 保存 `results.json` 和截图。测试模式禁止发行签名，不连接真实计算站点，不提交训练。

| 启动 | 输入 | 预期结果 |
| --- | --- | --- |
| 1 | 正常 0.1.1 | 内置 0.1.0 继续运行，暂存新版。 |
| 2 | 要求 Studio 99 的 0.1.2 | 宿主、页面确认 0.1.1。拒绝下载不兼容版本。 |
| 3–4 | 改过签名内容的清单、损坏包 | 分别在下载前、解包前拒绝，保留 0.1.1。 |
| 5–6 | 签名正确、启动抛错的 0.1.5 | 先暂存，重启试用失败后在同一进程中重新启动 0.1.1，打开训练场。 |
| 7–9 | 修复版 0.1.6、断网、破坏本地缓存 | 暂存后断网激活 0.1.6。下次启动识别损坏，离线恢复 0.1.1。 |

<a id="activation"></a>
## 版本选择与恢复

[控制器](../../../../distribution/updates/manager.mjs)由持有应用实例锁的主进程驱动。启动后异步检查一次清单，超时 12 秒，禁止重定向。清单上限 16 KiB。签名覆盖版本、序号、有效期、渠道、兼容要求、文件大小与摘要。新版本和序号都必须递增。采用与清单同目录的 `<sha256>.json`，最大 16 MiB。`serverUrl` 只选择计算站点。

[校验器](../../../../distribution/updates/release.mjs)检查 Studio 和 DSH 版本范围，以及系统、架构、Node、Python 和随包依赖摘要。仅允许 Host、Client、语言文件、训练脚本、技能文档和客户端许可声明。技能会写明同版本插件的工具，因此每次发布必须同时包含两者。CLI、原生库、依赖图、加载配置与品牌随 Studio 发布。依赖清单或协议变更需要新的宿主构建。

校验全部文件后，先写入不可变包，再用原子重命名切换待试版本。下次启动重新验签，在[独立目录](../../../../distribution/updates/layout.mjs)生成一次性的安装视图。保留应用内置的 DSH 入口，品牌和共享依赖指回签名资源。已运行的任务不热切换。

宿主启动有 45 秒试用时限。启动报错时先停止失败的宿主，再以旧版重试一次。页面完成插件注册后返回版本，45 秒内未确认、应用提前退出或试用中断时，下次启动回到上次可用版。已确认版在清单过期后仍可离线使用，每次启动仍检查签名、兼容性和包摘要。缓存损坏时先找前一健康版，最后回到随包版。回滚不回写用户数据，也不重提任务。

<a id="channel"></a>
## 配置发布渠道

在构建机上准备 JSON 文件，包含 `schema` 数字 1、`channel`、`manifestUrl` 和 `publicKey`。通道与产品一致，示例清单地址为 `https://updates.example.invalid/studio/infra/preview/manifest.json`。公钥用 SPKI PEM。不同渠道隔离签名密钥和发布目录。生产构建只接受 HTTPS。将 `STUDIO_INFRA_POLICY_FILE` 指向该文件后运行打包命令。构建只嵌入公开配置。替换信任根需要新应用。

```sh
STUDIO_INFRA_POLICY_FILE="$POLICY" pnpm -C eidolon run package:studio:mac
```

<a id="release"></a>
## 生成更新文件

先在独立目录编译 Infra，提升插件的三段式版本。`APP` 指向目标渠道的 Studio 应用，`INFRA` 指向编译过的插件目录。`KEY` 指向仓库和发布目录外受保护的 Ed25519 私钥文件，`FEED` 指向本机输出目录。按渠道设置递增的 `SEQUENCE` 和带时区的过期时间 `EXPIRES`。

```sh
node eidolon/distribution/updates/publish.mjs \
  --resources "$APP/Contents/Resources" --package "$INFRA" \
  --key "$KEY" --out "$FEED" --sequence "$SEQUENCE" --expires "$EXPIRES"
```

[生成工具](../../../../distribution/updates/publish.mjs)只在本地写文件。如果插件需要的 CLI、依赖或加载配置与目标应用不同，或技能目录含有 Markdown 以外的文件，工具会停止。默认精确匹配目标 Studio 和 DSH。跨版本验证通过后可设 `--studio` 和 `--engine` 版本范围。先部署按摘要命名的文件，再发布 `manifest.json`。撤回已接受的内容时，以更高版本和序号重新发布已验证的代码。

<a id="diagnostics"></a>
## 排查故障

预览版在 `~/Library/Application Support/live.eidolon.studio.preview/infra-updates/` 下保存状态。`status.json` 记录当前版本、最近结果及失败原因。`state.json` 记录已接受的最高序号、版本下限、待试、试用、当前和上一版。状态不可读时只启动随包版并停止检查，保留原文件供排查。测试版使用临时目录。
