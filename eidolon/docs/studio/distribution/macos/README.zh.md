# Eidolon Studio 的 macOS 打包与签名

[English](README.md) | 中文

[品牌与发行](../README.zh.md) · [更新、数据与插件](../architecture/README.zh.md) · [上游打包说明](../../../../../apps/desktop/packaging/README.zh.md)

## 概要

建议首发 **Apple Silicon，站外分发，Developer ID 签名并公证的 DMG**。本机已有可用的签名身份和公证历史。按同一团队与现有权限推断，通常可以复用。Studio 仍需独立应用标识、打包配置、签名验证和实机验收。此处记录预检与实施计划，尚未制作或提交 Studio 包。

## 目录

- [需要向 Apple 申请什么](#apple)
- [本机预检](#preflight)
- [复用 eidolon_ops](#ops)
- [接入 DSH 打包](#packaging)
- [从签名到用户安装](#release)

-----

<a id="apple"></a>
## 需要向 Apple 申请什么

| 条件 | 本期处理 |
| --- | --- |
| 同一 Apple Developer 团队，现有证书可用，站外 DMG | 预计可复用 Developer ID Application 及公证凭据。无需为新产品单独购买会员、另建 App Store 商品或申请 Developer ID Installer。后者用于签署安装器包。依据 [Apple 证书说明](https://developer.apple.com/help/account/certificates/create-developer-id-certificates)。 |
| 新应用标识 | 预留 `live.eidolon.studio` 和 `live.eidolon.studio.preview`，发布前核对团队已有标识、安装冲突与域名归属。现有 Eidolon 使用 `live.eidolon.desktop`。这些建议值尚未在开发者后台查重或注册。 |
| 维持[当前权限](../../../../../apps/desktop/scripts/macos-entitlements.plist) | 按站外普通权限推断，暂未发现要求独立 provisioning profile 的能力。审核 JIT、可执行内存、库验证例外及音频输入，按实际组件最小授权。若加入推送、iCloud、共享钥匙串或商店发行，重新核对显式 App ID、能力授权与描述文件。参见 [Apple TN3125](https://developer.apple.com/documentation/technotes/tn3125-inside-code-signing-provisioning-profiles)。 |
| 触发补办的条件 | 有效私钥不能签、证书失效、改用另一团队，先查同团队授权备份与可用身份，再决定是否申请新证书。公证凭据失效先重新配置。每个发行包都要公证。参见 [Apple 公证指南](https://developer.apple.com/documentation/security/notarizing-macos-software-before-distribution)。 |

<a id="preflight"></a>
## 本机预检

下表是本次评审快照。发布前重跑。没有导出私钥、写钥匙串、变更开发者账号或上传构建。

| 检查 | 结果和限制 |
| --- | --- |
| 机器与工具 | arm64，macOS 27.2.1，Xcode 27.3，已找到 `notarytool`、`stapler`。pnpm 11.28.5。Node 24.22.2 低于[根清单](../../../../../package.json)要求的 `^24.22.3` 或 `>=26.13.1`。正式构建前切换符合要求的版本。 |
| 签名与公证 | 钥匙串有 1 个有效 Developer ID Application 身份，团队号与本机已安装的 Eidolon.app 签名团队一致。`notarytool history` 使用 `eidolon` 配置认证成功，历史中有 Accepted 的 Eidolon 提交。尚未通过 Studio 实签确认私钥授权、签名团队与公证团队匹配。 |
| 上游预检 | `pnpm run package:desktop:mac:arm64:unsigned --check` 通过，目标为 DSH 0.4.0-alpha.1。只验证本地配置和工具。未验证签名、公证、完整构建和安装。 |
| 发布配置 | 未发现 `apps/desktop/.env.macos`，本次环境未选择 `DSH_PACKAGING_PRESET`。未检查任何 p12 内容或密码，不能假设上游签名命令可直接执行。 |

<a id="ops"></a>
## 复用 eidolon_ops

参考相邻仓库 `~/ai/eidolon/eidolon_ops/`。复用机器上的凭据和验证步骤，Studio 构建不依赖该目录存在。

| 参考文件 | 可复用的内容 |
| --- | --- |
| `gui/electron-builder.config.cjs`、`src/eidolon_ops/mac_release.py` | 按版本记录构建材料、arm64 DMG、离线 Python 依赖准备。保留 Studio 自己的 Electron 运行时、标识、数据、发布源和插件。无需携带 Ops 的硬件服务。 |
| `gui/src/main/packaging.cjs`、`src/eidolon_ops/release_signing.py` | 配置只保存名字和路径。用证书指纹选择身份，读取团队，签署嵌套 Mach-O，验证时间戳与 Hardened Runtime。 |
| `gui/src/services/release_packer.py`、`gui/README.md` | 公证与打包分步，等待 Accepted，失败取公证日志。装订后做 Gatekeeper 检查、重算摘要，保存脱敏结果。每个产物只指定一个公证执行方，避免与 builder 重复提交。 |

<a id="packaging"></a>
## 接入 DSH 打包

**优先选本机钥匙串。** Studio 打包入口从允许的钥匙串选择唯一有效身份，校验指纹、团队及可签权限，交给 builder 与签名验证器。只把所需配置传入签名子进程。缺少或存在多个匹配项即停止。此路径需要新增适配，避免为本机签名导出私钥。

保留原版打包流程时，[环境检查](../../../../../apps/desktop/scripts/desktop-package-environment.mjs)强制要求 `CSC_LINK` 是可读的 p12 文件，并显式设置 `CSC_KEY_PASSWORD`。[临时钥匙串](../../../../../apps/desktop/scripts/macos-signing-keychain.mjs)会导入后清理。若团队已有受管 p12，可在专用构建机走这条路径。`APPLE_KEYCHAIN_PROFILE` 只解决公证。原版从平台文件或 preset 读取并过滤外部环境，直接 export 不足以切换产品。

| [发布参数](../../../../../apps/desktop/scripts/desktop-release-environment.mjs) | Studio 映射 |
| --- | --- |
| `DSH_DESKTOP_APP_ID` | 来自渠道清单。无签名预检默认 `com.deepseek.harness`，Studio 测试包也要显式覆盖。 |
| `DSH_DESKTOP_MACOS_SIGNING_IDENTITY` | 精确证书名称，去掉 `Developer ID Application: ` 前缀，保留括号及团队号。不能直接传 Ops 保存的 SHA-1。 |
| `DSH_DESKTOP_MACOS_TEAM_ID` | 从同一身份提取的十位团队号，签后同时核对 [Authority 和 TeamIdentifier](../../../../../apps/desktop/scripts/verify-macos-signature.mjs)。 |
| `APPLE_KEYCHAIN_PROFILE` | 建议复用 `eidolon`，与 API Key 三元组或 Apple ID 凭据互斥。凭据留在钥匙串或构建机密钥管理中。 |

首包建议排除电脑操作助手。[原生标识](../../../../../packages/computer-use/cua-macos/native/Info.plist)仍是 `com.deepseek.harness.computer-use`。[准备阶段](../../../../../apps/desktop/scripts/prepare-dsh.ts)检查助手应用。选择不带助手时，同步调整产品依赖、profile、解包清单和必需文件检查，并断言包中不存在该助手。若保留，另定子应用 ID、名称和图标，内层先签并实测辅助功能与屏幕录制授权。开发期本地签名证书仅供源码调试。

<a id="release"></a>
## 从签名到用户安装

1. 固定 Studio 版本、DSH 提交、构建工具、arm64 包、品牌与插件清单。清洁构建，验证[三项机制](../architecture/README.zh.md#updates)。检查 [builder](../../../../../apps/desktop/scripts/electron-builder-config.mjs)、[输出目录](../../../../../apps/desktop/scripts/desktop-build-paths.mjs)与[Mac 归档](../../../../../apps/desktop/scripts/package-macos.ts)同用 `Eidolon Studio.app` 和版本化文件名，避免继承 `DeepSeek Harness.app`。
2. 从内到外签署原生模块、Python、辅助进程、Framework 和主应用。检查 arm64、时间戳、权限、团队及 bundle ID。用 `codesign --verify --deep --strict` 递归验证。在只读安装目录运行命令冒烟。
3. 手动渠道创建并签署 DMG，用 `xcrun notarytool submit` 搭配已验证的 profile 和 `--wait`。仅 Accepted 可继续。失败保留提交 ID 和脱敏日志，状态未知先查询。对 DMG 运行 `xcrun stapler staple` 和 `xcrun stapler validate`。若另发 ZIP，先公证并装订其中的应用，再制作最终 ZIP。ZIP 本身不能装订。[Apple 自定义公证流程](https://developer.apple.com/documentation/security/customizing-the-notarization-workflow/)
4. 用 `spctl` 分别检查磁盘映像的打开与应用的执行，确认 Notarized Developer ID。装订后重新计算 SHA-256、大小。自动更新另验 ZIP、blockmap 和更新摘要。保存版本、提交、签名团队、票据状态和校验结果，经人工放行再发布。
5. 用有隔离标记的实际下载件在干净账户安装，离线启动、重启、覆盖升级。检查 Finder、Dock、欢迎、麦克风弹窗、模型登录与 Infra 授权、断网本地脚本、任务续查、卸载及并装。只有这一步通过才宣称可分发。
