# Eidolon Studio 的本机预览版

[English](README.md) | 中文

[品牌方案](../README.zh.md) · [适配清单](../compatibility/README.zh.md) · [签名准备](../macos/README.zh.md) · [欢迎页与算力](../connect/README.zh.md)

## 概要

**0.3.0 Preview 面向 Apple Silicon。** 应用手动升级，随包提供 Infra 基础版本。客户端首次打开训练场无需联网安装 Python 包。远程登录、推理和提交训练仍需相应服务与授权。

## 目录

- [本机打包](#build)
- [三项机制](#runtime)
- [Infra 如何独立升级](#updates)
- [覆盖与验证范围](#checks)

-----

<a id="build"></a>
## 本机打包

在 arm64 Mac 上准备 Xcode 命令行工具、项目要求的 Node 及其头文件、pnpm、uv、同一 APFS 卷的临时空间，以及登录钥匙串中含私钥的 Developer ID Application 身份。多个身份时，用 `STUDIO_CERTIFICATE` 指定证书指纹。签名请求 Apple 时间戳。脚本不提交公证或发布。

从仓库根目录执行。首次准备或更新 DSH 后运行前四行，确保 [Desktop 缓存](../../../../../apps/desktop/scripts/prepare-runtime.ts)与当前引擎匹配。后续直接运行最后一行。依赖已缓存时可设置 `UV_OFFLINE=1`。

```sh
pnpm install --frozen-lockfile
pnpm -C eidolon install --frozen-lockfile
pnpm run build:artifacts
pnpm -C apps/desktop run prepare:runtime
pnpm -C eidolon run package:studio:mac
```

[打包入口](../../../../distribution/mac.sh)打印临时目录，生成 `.artifacts/studio/` 下的 DMG、`SHA256SUMS`、`overlay.json`、`signed.json` 和 `studio-components.json`。同名构建放入新子目录。打开 DMG，把应用拖入“应用程序”。本地签名包未公证，其他 Mac 可能拦截。保留上一版以便手动恢复，替换应用前先退出。

<a id="runtime"></a>
## 三项机制

| 机制 | 预览版行为 |
| --- | --- |
| 升级 | [产品定义](../../../../brand/product.json)只接受手动升级。[启动入口](../../../../distribution/bootstrap.mjs)拒绝自动更新配置，构建移除更新菜单、定时检查、官方远程配置和产品遥测，不注册 `dsh://` 或全局 `dsh` 命令。 |
| 隔离 | 在加载主进程前设置 `live.eidolon.studio.preview`、独立的 Application Support、日志和浏览器目录。会话与配置写入 `~/.eidolon-studio-preview`，Agent 和 Infra 分别使用其 `agents`、`eidolon-infra` 子目录。正式版使用 `live.eidolon.studio` 和 `~/.eidolon-studio`。改展示名不迁移数据。 |
| 随包依赖 | [依赖装配](../../../../distribution/tree.mjs)提供品牌和 Infra 基础版本。Desktop 补齐 profile，拒绝重复、冒名和覆盖保留项的补丁。启动时核对[组件版本与入口摘要](../../../../distribution/receipt.mjs)。[CLI](../../../../distribution/infra.mjs)直接用随包解释器和按锁文件哈希安装的只读依赖，移动应用后仍可用。缺损时重装。 |

<a id="updates"></a>
## Infra 如何独立升级

新版打包器可嵌入[独立更新策略](../infra-updates/README.zh.md)，使用固定清单地址和签名公钥。未配置时保持随包模式。计算服务地址不参与代码加载。用 `pnpm -C eidolon run test:studio:upgrade` 在本机验证升级、兼容性和回滚。

<a id="checks"></a>
## 覆盖与验证范围

[隔离构建](../../../../distribution/stage.sh)读取当前工作树中的受跟踪 DSH 文件、指定的 Eidolon 输入和本机已安装依赖。记录的提交号标识基础版本，发布前需从干净检出复现。[覆盖脚本](../../../../distribution/overlay.mjs)替换素材、词典和桌面适配代码。[品牌插件](../../../../brand/cordis.patch.yml)通过插槽提供标志和字标。保留真实模型服务商、登录、技术标识与开源声明。

[适配清单](../compatibility/README.zh.md)区分原工作树和构建副本。`compatibility.json` 记录上游版本、原始差异、覆盖文件与模型适配器数量。`overlay.json` 包含每次写入前后的摘要，部分词典有多次写入。`studio-components.json` 记录实际交付的插件入口摘要。

运行 `pnpm -C eidolon run test:distribution` 检查渠道、补丁合成、上游匹配、层冲突和损坏组件。打包时自动运行编译检查、签名校验、DMG 校验和[只读挂载测试](../../../../distribution/smoke.mjs)。后者使用空白目录检查 arm64 Node 和 Python、CLI、Modal 导入、本地计算与未授权拦截。

将 `STUDIO_WORK` 设为打包打印的临时目录。安装工作区匹配的 Playwright Chromium 后，运行 `node eidolon/distribution/replay.mjs "$STUDIO_WORK"`，用[录制会话](../../../../distribution/replay.mjs)核对英文标题、输入框和运行状态。命令临时替换隔离副本中的预期输出，保留原始会话。

运行 `node eidolon/distribution/probe.mjs "$STUDIO_WORK"`。可追加已挂载的应用路径。探针用隔离目录验证首次启动、手动更新、训练场、深浅色和窄窗口。`STUDIO_PROBE_ENTRY` 的值为 `connect-infra`（默认，检查账号和站点）、`configure-models`（检查三个提供商表单）或 `skip-key`（本机使用、折叠侧栏、核对深浅色版本行并重载）。不会登录、请求推理或提交任务。

本轮只交付 macOS arm64。保留原 Web 开发和托管构建入口。电脑操作助手未随包提供。对外发行前还需核对实际站点与授权任务、升级和回退、干净机器安装、多语言及公证。
