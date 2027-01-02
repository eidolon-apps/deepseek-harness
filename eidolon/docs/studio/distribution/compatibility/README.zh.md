# Studio 和上游 DSH 的差异

[English](README.md) | 中文

[品牌与发行](../README.zh.md) · [本机打包](../implementation/README.zh.md) · [首次使用](../connect/README.zh.md)

## 概要

**Preview 0.3.0 使用上游 DSH 0.4.0-alpha.1 的源码。** [构建检查](../../../../distribution/compatibility.mjs)把 `apps`、`packages`、`scripts`、`vendor`、`native` 和 `python` 的受跟踪文件与[固定基线](../../../../distribution/upstream.json)比较。构建副本仍需 34 个上游文件的适配。

## 目录

- [原来的 19 个文件](#files)
- [桌面端的三个选择](#desktop)
- [合并上游](#sync)

-----

<a id="files"></a>
## 原来的 19 个文件

下表的路径相对于 `packages/client/ui-chat/src/client` 或 `packages/client/ui-conversation/src/client`。两个包都恢复上游代码，相应的测试、说明、生成器和插槽目录一起恢复。

| 包 | 文件 | 处理方式 |
| --- | --- | --- |
| ui-chat | `apply.ts`、`index.ts`、`contract/navigation.ts`、`contract/slots.ts` | 移除分支新增的 `chatNavigation` 服务及导出。插件用对话节点连接训练记录。 |
| ui-chat | `chat/ChatView.tsx`、`chat/MessageItem.tsx`、`chat/searchable-hidden.ts` | 移除定位标记和消息上下文。插件通过[用户文本注册](../../../../packages/infra/src/client/index.ts)识别引用。 |
| ui-chat | `chat/use-chat-navigation.ts`、`chat/use-chat-scroll.ts`、`chat/use-chat-viewport.ts` | 滚动、分页和虚拟列表继续由 DSH 管理。插件从对话结果打开相应的训练记录。 |
| ui-conversation | `conversation/assembly.ts`、`conversation/message-context.ts`、`index.ts`、`input/hub.ts` | 去掉分支专用的消息上下文传递，复用公开事件和用户文本注册。 |
| ui-conversation | `contract/input.ts`、`input/facade.ts` | 移除 `hasQuotes`。插件只能依赖[公开输入状态](../../../../../packages/client/ui-conversation/src/client/contract/input.ts)，不能从草稿文本推断是否已有引用。 |
| ui-conversation | `skeleton/ConversationContent.tsx`、`skeleton/EmptyHero.tsx`、`skeleton/HeroShell.module.css` | 保留工作区选择，移除隐藏样式和首页包裹组件。通过 `conversation.hero.options` 添加训练场入口。 |

**能力差异。** 对话可打开训练记录。当前没有从训练记录精确滚回虚拟列表中任意历史事件的公开能力。若需要恢复反向跳转，应先在上游定义分页、取消与定位结果，不依赖页面元素或滚动距离。依赖旧分支接口的插件须与 Studio 一起升级。

<a id="desktop"></a>
## 桌面端的三个选择

1. [首次使用](../../../../brand/client.js)注册 `settings.onboarding`。桌面只负责首次启动决策、重置提示和持久记录。欢迎页与工作台共用一个窗口。
2. [模型配置](../../../../brand/cordis.patch.yml)使用原有模型设置和通用提供商，关闭专用账号与路由。Studio 不提供共享模型。
3. 内置插件通过 `plugins.item`、`connector.account` 和 `plugins.detail.section` 复用[算力设置](../../../../packages/infra/src/client/Settings.tsx)。原有独立安装方式仍使用 `plugins.bundle.settings`。两者共享权限、状态和登录。

**品牌和版本。** [品牌插件](../../../../brand/client.js)在侧栏和首页注册标志。LiveShare 查看页保留分享者名称和链接，只替换图标。版本行复用通用设置的 `current-version` 和原有词典，优先级为 `-1`。插件卸载后恢复原有条目，此时可能出现上游默认图标。引擎版本仍用于协议与兼容性检查。

**桌面启动。** [Studio 入口](../../../../distribution/studio.mjs)在登录 Shell 读取前确定算力目录。创建 Host 时先合并 Shell 环境，再写入固定的 `EIDOLON_HOME` 和本次插件目录。DSH 管理准备、进程清理和取消。只有试用新插件的 Host 启动失败且应用未退出时，Studio 才会回退并重试一次。客户端确认留在 Host 启动之后。

**固定条目。** 打包时从随包配置读取[同一份清单](../../../../distribution/product.mjs)：品牌插件关闭的条目和两个插件新增的条目，Desktop 另加 `remote-config`。插件管理器拒绝切换这些条目和两个组合包。如果 profile 切换或替换了其中一项，启动检查会拒绝加载。为已停用条目保存的设置不生效，也不影响启动。

<a id="sync"></a>
## 合并上游

按路径去重，源码覆盖从 60 降到 34，其中 8 个图标、3 个 Web 或 profile 文件、15 个词典、2 个展示组件、4 个 Desktop 或 Host 运行文件、2 个插件管理文件。运行目录的依赖清单和电脑操作开关另计。`packages/llm` 覆盖为零。随包 CLI 由插件直接识别，构建时不改插件源码。

| 保留的源码覆盖 | 现有插件无法接管的部分 |
| --- | --- |
| `boot-page.ts`、`RunningWhaleTail.tsx` | 启动标识早于插件加载。运行状态直接引用图形。 |
| `main.ts`、`preload-app.ts` | 原生窗口、菜单、协议、启动时序和可信页面的通信接口。 |
| `project-manager.ts`、`desktop-host/src/index.ts` | 初始化与恢复所需的组件清单、加载前的来源检查和启动后的服务确认。 |
| `plugin-manager/src/index.ts`、`plugin-manager/src/tools.ts` | 拒绝切换由 Studio 固定状态的条目，插件页和 Agent 的请求同样适用。 |

合并后运行 `pnpm -C eidolon run check:studio-upstream`。检查新版本、基线和输入差异，再逐项更新清单。脚本不自动接受新摘要。编译前再次核对实际写入的路径与首次输入摘要。保留 `compatibility.json` 和 `overlay.json`，按[验证清单](../implementation/README.zh.md#checks)复测。
