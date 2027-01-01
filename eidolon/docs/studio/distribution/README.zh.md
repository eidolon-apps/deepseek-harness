# Eidolon Studio 品牌与 macOS 发行方案

[English](README.md) | 中文

[产品纲领](../../README.zh.md) · [托管架构](../README.zh.md) · [实现机制](architecture/README.zh.md) · [macOS 打包](macos/README.zh.md) · [复核清单](inventory/README.zh.md)

## 概要

**产品定名 Eidolon Studio，Vibe Training 表示使用方式。** [Mac 本机预览版](implementation/README.zh.md)通过 `eidolon/` 下的隔离构建实现了三项运行机制。以下方案涵盖浏览器、托管工作空间和 Mac 的共同品牌。估算基于 2027-01-01 的 DSH 0.4.0-alpha.1 与 Eidolon 工作树，只覆盖 Apple Silicon。

## 目录

- [名称和图形](#brand)
- [用户看到的文案](#copy)
- [各入口的改造范围](#surfaces)
- [DSH 源码改多少](#cost)
- [人日和交付顺序](#delivery)

-----

<a id="brand"></a>
## 名称和图形

![Eidolon Studio](assets/studio-mark.svg)

[透明底标志](assets/studio-mark.svg) · [1024 像素应用图标草案](assets/studio-tile.svg)

沿用 Eidolon 产品矩阵的三段几何结构。紫色 `#6746df` 的 V 对应 Vibe Training，右笔也像一次通过验证的勾。保留 Infra 原标志和界面成功、警告、失败色。16 像素核对分段是否清楚，24 像素用于侧栏，34 像素用于首页。深色用浅色单色稿。应用图标按 Dock 安全区另导出，检查系统遮罩和实际小尺寸。两份 SVG 是视觉基准，尚未生成发行资源。

| 位置 | 显示和约束 |
| --- | --- |
| 官网、首次启动、窗口、关于、辅助功能名称、Finder、DMG | Eidolon Studio。窄侧栏或主屏短名用 Studio，空间再小时保留图形及按钮原有操作语义。 |
| 官网和控制台 | 入口写“打开 Eidolon Studio”。Vibe Training 可作栏目、场景或副标题。协调相邻官网仓库中的 `src/pages/vibe-training.astro`、`docs/figures/product-family.svg`、产品卡和下载文案。保留已有路由及服务名。 |
| 主会话、右侧研究记录 | 新建会话、训练场 / Playground、选用材料、找灵感、打开训练场。统一[中文词典](../../../packages/infra/src/client/locales.ts)中残留的 Playground，保留工作空间和工作区的原意。 |
| 模型、账号与算力 | 桌面端在[模型和连接](connect/README.zh.md)中配置提供商和独立授权。保留真实的服务商名称与历史导入。 |
| 关于、开源组件与诊断 | “基于 DeepSeek Harness 构建”。随包保留[许可证](../../../../LICENSE)和第三方声明。插件包名、版本、技术报错、CLI 和环境变量保留真实值。 |

<a id="copy"></a>
## 用户看到的文案

| 位置与原文示例 | 中文 | English |
| --- | --- | --- |
| 主张 · 组装无限可能，共探智能上限 | **用对话训练模型，用结果验证改进。** | **Train through conversation. Measure what improves.** |
| 空白首页 · 探索未至之境 | 你想让模型学会什么？ | What should your model learn? |
| 已登录 · 开始深度求索吧 | 今天想验证什么？ | What would you like to test today? |
| 默认输入框 · 描述你想要构建的内容 | 比如，帮我看看模型为什么总漏掉退款申请。 | For example, why does my model miss refund requests? |
| 通用运行状态 · 深度求索中 | 正在处理 · `{duration}` | Working · `{duration}` |
| 桌面欢迎页 | 连接 Eidolon Infra · 先在本机使用 · 配置自己的模型 | Connect Eidolon Infra · Continue locally · Configure your own model |

首次引导可介绍评测、准备数据和改进模型。原有模式若切换工具权限，保留其真实说明。计划、排队和未选择工作区的输入提示优先。同步更新读屏文本。只有服务端任务状态确认后才写“训练中”。模型自称另行评审[系统提示](../../../../packages/core/system-prompt/src/index.ts)和 [chat 预设](../../../../packages/bundle/web-app/presets/chat.patch.yml)，本期保留标准模式、模型输入和历史记录。

<a id="surfaces"></a>
## 各入口的改造范围

| 入口 | 当前证据与改法 |
| --- | --- |
| 首页和侧栏 | 停用[官方品牌](../../../../packages/client/ui-brand-official/src/client/index.ts)并注入独立插件。覆盖展开与折叠、[回退图形](../../../../packages/client/ui-sidebar/src/client/SidebarRoot.tsx)、[首页标题和预览标](../../../../packages/client/ui-conversation/src/client/skeleton/EmptyHero.tsx)以及[账号问候](../../../../packages/client/ui-settings-account/src/client/HeroGreeting.tsx)。保留 [Infra 首页入口](../../../packages/infra/src/client/index.ts)。 |
| Web 与主屏 | 同时验证 [Vite](../../../../apps/web/vite.config.ts) 和 [AppFrame](../../../../packages/client/ui-layout/src/client/AppFrame.tsx) 的标题。保留 [HTML](../../../../apps/web/index.html) 标题占位符，替换 Apple 名称及 [public](../../../../apps/web/public/) 下两个 SVG、四个 PNG 和 manifest。检查系统明暗主题、可裁切图、安装后名称和旧缓存。 |
| 会话和设置 | [运行状态](../../../../packages/client/ui-chat/src/client/chat/RunningStatus.tsx)直接引用鲸尾，需替换动效并验证减少动态效果设置。复核[欢迎与充值的八张 WebP](../../../../packages/client/ui-settings-account/src/client/assets/)，重拍带旧品牌的图片。检查[模型公告](../../../../packages/client/ui-settings-models/src/client/WelcomeNotice.tsx)、插件安全提示、配对、Office 预览、语音和权限。 |
| 托管与开发 | [托管镜像](../README.zh.md#image)、[开发准备](../../../dev/prepare.mjs)和就绪检查需纳入品牌包、资源、版本和摘要。用干净检出验证镜像。 |
| Mac 原生界面 | 覆盖[欢迎图](../../../../apps/desktop/renderer/assets/welcome-brand.svg)、[词典](../../../../apps/desktop/src/locale.ts)、菜单、关于、错误、退出、重启、更新、麦克风说明和 [Dock 原稿](../../../../apps/desktop/resources/icon-macos.svg)。[欢迎后端](../../../../apps/desktop/src/welcome-backend.ts)仍接模型服务商。检查启动到会话恢复全程。 |

<a id="cost"></a>
## DSH 源码改多少

**预览版在原工作树中的 DSH 源码改动为 0。** Web 插件和标题已有入口。[首包覆盖记录](implementation/README.zh.md#checks)涉及隔离副本中的 46 个上游文件，其中六个 Desktop 和 desktop-host 文件负责启动、profile、手动更新和远程配置。其余 [Mac 适配点](architecture/README.zh.md#budget)由独立打包器处理。若决定向上游贡献接口，优先选启动、profile 和随包依赖三处。

[复核清单](inventory/README.zh.md)查到 26 个共享词典文件的 450 行、13 个其他包词典文件的 271 行，以及一个桌面词典的 98 行。多语言、提供商和兼容性说明都计入。另计 15 个桌面构建或运行文件及 46 个插件信息文件。这些是检索候选数。验收单独记录上游常驻修改、构建时逻辑补丁、文案键和二进制资源四项。

<a id="delivery"></a>
## 人日和交付顺序

按一名熟悉本仓库的工程师估算。先做一次空白账户的原型验证，确认[升级、数据、随包依赖](architecture/README.zh.md#updates)能独立工作，再扩大视觉覆盖。原型计入各阶段。

| 交付 | 新增人日 | 累计 | 放行条件 |
| --- | ---: | ---: | --- |
| Web 视觉首版 | 2–3 | 2–3 | 标志、标题、首页、侧栏、输入和主屏资源。 |
| Web 和托管主流程 | 3–5 | 5–8 | 中英文、状态和引导、镜像、窄屏与深浅色验证。 |
| Mac 本机原型 | 4–6 | 9–14 | 独立身份和目录、原生 UI、随包插件、并装、在线依赖下的训练验证。 |
| 签名、公证和手动安装 | 3–5 | 12–19 | 钥匙串、DMG、公证票据、手动覆盖升级、禁止上游更新。 |
| 离线依赖与恢复 | 3–5 | 15–24 | 无开发环境首次启动、断网、异常中断恢复、插件冲突及回归。 |
| 自有自动更新 | 3–5 | 18–29 | 已有存储与策略服务，验证两版升级、撤回和通道隔离。 |

建议首个对外候选包按 **15–24 人日**规划。上一轮 12–19 人日假设已有更新设施且不含离线依赖。这里单列两项，避免低估首装与升级验证。另估全新更新服务、统一登录、旧数据导入、电脑操作助手换名、其他语言人工审校和外部站点改造。首轮只做 macOS arm64，未评估 Intel、Linux 或 Windows 的本机构建条件。
