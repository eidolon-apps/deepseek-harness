# Studio 品牌覆盖与桌面运行机制

[English](README.md) | 中文

[品牌与发行](../README.zh.md) · [Mac 发行](../macos/README.zh.md) · [复核清单](../inventory/README.zh.md)

## 概要

建议用同一份产品定义生成 Web、托管和 Mac 的输入。运行时用 Cordis 插槽，静态资源和原词典在编译前覆盖，发行身份由独立打包器控制。**首包必须验证更新归属、数据隔离、插件与 Python 交付。** 以下是设计与验证计划。

## 目录

- [三层覆盖](#overlay)
- [九个桌面适配点](#budget)
- [一、谁能更新应用](#updates)
- [二、数据归谁](#data)
- [三、如何保证插件可用](#plugins)
- [同步上游与验收](#acceptance)

-----

<a id="overlay"></a>
## 三层覆盖

**改名只换展示字段。** 建议将显示名、短名、图形源和按键文案放在 `eidolon/brand/`。`eidolon/distribution/` 持有稳定产品键、渠道、应用 ID、数据目录键、版本、更新策略、接收端、依赖和补丁清单。构建按产品、渠道、目标平台顺序合成，校验清单版本，拒绝未知字段、标识冲突、越界路径或渠道混用。签名凭据由发布机提供。用户的主题、语言和模型选择独立保存。

**第一层用现有 profile。** [品牌插件](../../../../brand/cordis.patch.yml)停用[上游品牌](../../../../../packages/client/ui-brand-official/src/client/index.ts)，通过 Cordis 提供独立展示。登录状态不影响品牌。下例展示注册方式。

```yaml
- id: ui-brand-official
  disabled: true
- insert:
    - id: eidolon-brand
      name: '@eidolon-apps/dsh-brand'
```

用[补丁引擎](../../../../../vendor/include/src/patch.ts)静态合成 Web、Infra 和[开发](../../../../dev/web.overlay.yml)、托管（已安装时）或[桌面](../../../../../apps/desktop-host/cordis.patch.yml)三种组合，以上片段均无警告。原 ID 直接换 `name` 会触发不匹配并跳过。`config` 整段覆盖，需保留其他字段。检查未执行 JS 标签、解析新包或启动 UI。若 `dsh.bundle` 自带补丁，只装一次。

用 `sidebar.brand.mark`、`sidebar.brand.name`、`conversation.hero.brand.mark` 注册图文。Infra 在 `conversation.hero.options` 提供训练场入口，工作区展示沿用上游。用 `ctx.effect()` 管理注销，重载后每处只显示一份。

**第二层在编译前覆盖。** 从固定提交构造隔离目录。资源记录路径、原摘要、目标尺寸和输出摘要。文案按包、文件、语言、键、预期值和插值参数匹配，只允许命中一次。[词典服务](../../../../../packages/client/locale/src/client/index.ts)拒绝相同命名空间和语言的重复注册。新增文案用品牌词典，原文案做结构化替换。缺项、重复、变量丢失、图片比例错误均停止。附带语言逐项复核，翻译不全时限制发行语种。

**第三层独立组装。** 普通 Web 不选命名 profile，设置 `DSH_CLIENT_TITLE=Eidolon Studio`。[构建环境](../../../../../scripts/client-build-environment.ts)中 official 固定旧名，local 丢弃标题覆盖，未定义的 eidolon 会被拒绝。桌面[本地打包](../../../../../apps/desktop/scripts/pack-local-packages.ts)及[官方发布](../../../../../scripts/release/families.ts)另有环境校验。Studio 编译、打 tar、读取记录和验证须使用同一环境。记录提交、版本、锁文件、插件、资源和包摘要，先校验再签名。禁止伪造 official 记录、放松上游门禁或事后编辑 dist、ASAR、签名包。

<a id="budget"></a>
## 九个桌面适配点

以下是三项运行职责和六项发行职责。实际文件按[适配清单](../compatibility/README.zh.md)统计。

| 编号与核对入口 | Studio 处理方式 |
| --- | --- |
| 1 · [main.ts](../../../../../apps/desktop/src/main.ts) | 首次读 `userData` 前设置身份和目录，参数化关于、协议和更新启动。核查 ESM 导入副作用。 |
| 2 · [project-manager.ts](../../../../../apps/desktop/src/project-manager.ts) | 初始化、已有 profile 补齐与恢复共用一份内置 bundle 列表。 |
| 3 · [desktop-host](../../../../../apps/desktop-host/src/index.ts) | 在 `runProfile` 前校验必需层的路径、版本、跳过项和有效补丁。 |
| 4 · [package-target.ts](../../../../../apps/desktop/scripts/package-target.ts) | Studio 独立编排，拆开客户端身份和签名选择。 |
| 5 · [prepare-package-set.ts](../../../../../apps/desktop/scripts/prepare-package-set.ts) | 在 dsh 和 desktop-host 闭包外包含两个产品包及传递依赖。 |
| 6 · [prepare-dsh.ts](../../../../../apps/desktop/scripts/prepare-dsh.ts) | 验证只读安装、真实文件、助手选择和签名前冒烟。 |
| 7 · [打包环境](../../../../../apps/desktop/scripts/desktop-package-environment.mjs) | 单独解析钥匙串或 p12，以及手动或自动更新策略。 |
| 8 · [builder 配置](../../../../../apps/desktop/scripts/electron-builder-config.mjs) | 生成名称、协议、资源、权限和更新元数据。 |
| 9 · [package-macos.ts](../../../../../apps/desktop/scripts/package-macos.ts) | 独立产物路径、签名、公证，隔离上游发布器和版本发现。 |

另计图稿、HTML、词典及小型视图覆盖，如鲸尾和回退图形。避免复制整个主进程或打包器。同一补丁如连续两次同步要重写，评估提取默认行为不变的通用接口。核心循环、Session 格式、SDK、包作用域和 vendor 保持不变。

<a id="updates"></a>
## 一、谁能更新应用

**默认手动安装，自动更新另行启用。** [生产源](../../../../../apps/desktop-publisher/src/desktop-auto-update-environment.mjs)指向 `download.deepseek.com`。[策略选择](../../../../../apps/desktop/scripts/desktop-policy-environment.mjs)、签名预检、builder 和 Mac 归档均假设存在更新配置。缺少变量会失败。Studio 应明确区分签名与更新，保留 DSH 的原始检查。

1. `manual` 只发签名并公证的 DMG。构建不生成 feed，运行时不创建检查定时器、策略登录、强制更新窗口或后台下载。设置显示版本及手动安装说明。断网启动、点击检查、重启均无上游请求。未知模式拒绝出包。
2. `managed` 必须同时配置自有 HTTPS 下载源、更新和最低版本策略。按产品、渠道、架构隔离。Studio 版本单调递增，独立记录 DSH 兼容版本，保留[核心包版本校验](../../../../../apps/desktop/src/core-package-set.ts)。让应用版本、文件名、ZIP、摘要、元数据和策略指向同一发行。禁止从上游推算 Studio 版本。
3. 先上传不可变文件，回读校验尺寸、摘要、签名身份、应用 ID 和版本，再原子切换渠道元数据，最后才允许提高最低版本。客户端下载并复核，拒绝跨渠道、降级、非预期签名和来源。源不可用时显示状态并退避，保留当前可用版本及有效策略，禁止回退至 DSH。
4. 安装前持久化草稿和已提交任务 ID，检查本地写入与活动任务，用户确认后才重启。启动后按 ID 续查远程任务。失败暂停推送，保留诊断，发布更高修复版。数据格式已升级时禁止自动回退旧程序。

在品牌补丁后停用 `desktop-product-telemetry` 与 `product-analytics`，仅在 Desktop 另停用 `remote-config`。三种组合静态检查均确认这些行已禁用，实际出站行为仍需抓取验证。更新之外还需审查 [remote-config](../../../../../packages/boot/remote-config/src/config.ts)、[产品统计](../../../../../packages/host/product-telemetry-otel/src/index.ts)、反馈、帮助及日志上传。无自有端点时显式禁用并检查网络记录。模型商请求与用户授权的 Infra 请求分别验收，避免误伤用户主动选择的服务。

<a id="data"></a>
## 二、数据归谁

**首次读写前选定唯一的数据根。** [主进程](../../../../../apps/desktop/src/main.ts)在模块加载期就读语言缓存，[桌面路径](../../../../../apps/desktop/src/paths.ts)默认使用[共享根](../../../../../packages/util/home-paths/src/index.ts)。建议由 Electron 启动模块先解析只读产品清单、设置目录并验证权限，再导入主进程。目录不可用时明确报错，禁止退回默认目录。

| 范围 | 正式版建议值与规则 |
| --- | --- |
| 设备与应用 | `live.eidolon.studio`，`~/Library/Application Support/live.eidolon.studio`。同时隔离 `userData`、`sessionData`、日志、崩溃报告、更新缓存、钥匙串服务名和单实例锁。预览版使用独立 `.preview` 标识和目录。 |
| Host 和插件 | `DSH_HOME=~/.eidolon-studio`，`DSH_AGENTS_HOME` 放在其下，`EIDOLON_HOME` 明确指向其下的 `eidolon-infra`。传递展开后的绝对路径。预览版用 `~/.eidolon-studio-preview`。检查登录 shell、分层环境文件及子进程未覆盖它们。 |
| 外部入口 | 首版不注册 `dsh://`，同时去掉 builder 声明、运行时注册与接收分支。若需回调，申请产品专用 scheme 并验证来源、状态、有效期和单次消费。保留内部 `dsh-app`。不写系统 `dsh` 或 Infra 的 `eidolon` 命令。 |

托管卷沿用[托管架构](../../README.zh.md#data)的 `/data`。不自动关联桌面、开发目录、旧 Eidolon 或 `~/.dsh`。卸载默认保留数据。显式清理只处理当前产品、当前渠道拥有的目录，拒绝符号链接越界。另行支持导入时，需用户选择、停写加锁、创建一致快照、在副本迁移并校验、原子启用。失败保留原件，凭据重新授权。禁止直接复制写入中的 SQLite。

<a id="plugins"></a>
## 三、如何保证插件可用

**将必需包随应用签名，把用户配置单独保存。** [profile 解析](../../../../../packages/boot/app-boot/src/profile.ts)先查安装目录，再查用户目录，无法加载的包可进入 `skippedBundles`。仅在 YAML 插入名称无法保证包已交付。

1. 固定 DSH、品牌、Infra、Python、架构与锁文件版本。构造只读闭包，记录真实路径与摘要。Desktop 保留 Web 基础与 desktop-host，增加品牌、Infra，最后加载允许的用户层。继续走 `dsh` profile。校验必需包均从签名目录加载且各一次，拒绝同名替代和冲突补丁。
2. 对新建、升级、修复使用同一清单。在 profile 锁内按版本幂等补齐，保留用户补丁并备份原文件。恢复模式先停用第三方扩展。产品层缺损时提供本地诊断和修复，禁止回落官方鲸鱼或下载未知包。在[托管运行时](../../README.zh.md#image)扩展就绪检查。
3. [Infra CLI](../../../../packages/infra/src/cli.ts)直接读取签名目录下的命令，检查 wheel 和锁文件摘要。缺失或损坏时提示重装。独立安装的插件沿用原有虚拟环境流程。
4. 独立升级只分发允许的插件文件，复用只读的 CLI 和依赖。兼容性和失败回退见[更新机制](../infra-updates/README.zh.md)。

<a id="acceptance"></a>
## 同步上游与验收

**分别统计检出目录和构建副本。** [逐项审查](../compatibility/README.zh.md)记录了 19 个历史源码文件的处理和 35 个构建覆盖文件。构建前检查上游基线，编译前核对覆盖的实际输入。

[桌面入口](../../../../distribution/studio.mjs)用模块实例管理升级与首次启动。欢迎页复用设置引导，模型使用通用配置，算力复用插件账号。共享模型仅保留独立实验。

| 场景 | 必须保留的证据 |
| --- | --- |
| 每次同步 | 同一提交分别构建原 DSH 和 Studio。保存覆盖前后差异、命中数、包摘要与例外清单。将缺键、重复注册、占位符变化、错误渠道和包缺失作为应当失败的用例。 |
| UI | 用无密钥会话回放和组件测试验证登录前后、空白与恢复会话、折叠、窄屏、明暗、读屏、审批、模型选择及训练场复用。查首帧和错误页。排除真实服务名、许可、技术诊断与用户内容。 |
| 双版本与并装 | 原 DSH、既有 Eidolon、Studio 正式版与预览版各建会话。升级、重启、恢复和移除其中一个，核对其余目录、登录、协议和锁不变。模拟断网、错误签名、旧版本和非本渠道 feed。 |
| 无开发环境 | Mac 从 Finder 断网启动，无全局 Python、Node 或 pnpm 依赖。执行 CLI、本地脚本和故障恢复，联网后在测试站点确认一次授权任务、重启续查与一次计费。记录已脱敏日志和网络接收端。 |
