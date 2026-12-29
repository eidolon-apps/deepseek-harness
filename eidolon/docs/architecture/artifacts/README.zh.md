# 成果定位与会话恢复

[English](README.md) | 中文

[训练场](../../playground/README.zh.md) · [存储](../persistence/README.zh.md)

## 概要

用户在第 3 轮打开报告第 2 版，到第 8 轮又引用其中的两个错例。两条消息都能找到同一张报告。此时选“回到消息”回第 8 轮，选“最初生成”回第 3 轮。即使会话已发布第 3 版，用户仍能核对当时的两个错例。

[训练场总览](../../../packages/infra/src/client/SessionCanvas.tsx)展示本会话保存的方案和获准的会话成果。一个版本可有多处引用。返回消息时区分生成事件和引用事件。跨会话预览、全量筛选与进度跟随仍需按[开发计划](../../roadmap/README.zh.md#stages)验收。

## 目录

- [同一成果如何寻址](#identity)
- [在对话的正确位置展示](#chat)
- [如何恢复训练场](#projection)
- [训练场怎样复用 DSH 和训练页](#canvas)
- [双向定位与草稿](#navigation)
- [后台进度和中断](#progress)
- [验收条件](#checks)

-----

<a id="identity"></a>
## 同一成果如何寻址

主机通过 DSH 主会话标识定位训练场。[跨会话复用](../../assets/README.zh.md)需要用户主动选择。

| 要回答的问题 | 建议保留的最小定位 | 何时变化 |
| --- | --- | --- |
| 这是什么成果 | 带类型的稳定成果 ID、种类、来源会话及确有记录的生成轮次。手动保存的方案只标本地版本 | 同一份报告修订保留 ID。一次运行的曲线、评测和模型各有独立 ID。重复查询沿用原 ID |
| 指哪一版 | 会话、不可变提交、成果种类、版本和可选的运行标识 | 改动产生新版。读取、重复引用和重新排列都沿用原版 |
| 在哪次对话出现 | 当前会话、`turn/start` 序号、结果或消息的事件序号、根调用 ID 或消息 ID、该事件内的成果引用 | 真实生成消息与每次发出的引用各留一个位置。仅手动保存时位置为空。一个事件可含多个成果。同一成果版本在同一训练场最多放一次 |
| 打开哪部分 | 固定版本下的视图、分组及稳定样本标识 | 过滤、换页和排序保留样本身份。行号、名称、像素坐标和“当前最新”都不能定位证据 |

**身份生成。** 优先从已发布对象的稳定身份和成果种类派生。只有版本键时，沿已验证的上版关系找起点。无法表达同一成果的修订时，由 Host 在业务发布中分配并持久化稳定 ID。禁止用标题推断两版的关系。重新训练另起运行，比较时保留两边的确切版本。训练记录修订用于防止并发覆盖，单独记录，详见[业务版本](../persistence/README.zh.md#versions)。

<a id="chat"></a>
## 在对话的正确位置展示

每份可见结果都有自己的消息入口。重新打开时定位原版。

1. **扩展结果。** 在 `tool/result.data.meta` 为已确认的根工具结果增加带格式版本的可选成果引用列表。保留原 `eidolonTraining` 字段供旧读者使用。所有引用由 Host 根据实际结果生成，校验种类、版本、归属和数量。展示字段只含可公开给该会话的最小定位，受限样本按需读取。模型需要的事实必须在用户发送的消息或已记录的工具正文中。
2. **按结果落位。** 参照[原生问题回复](../../../../packages/client/ui-user-questions/src/client/question-reply.ts)与[注册方式](../../../../packages/client/ui-user-questions/src/client/index.ts)，在 Eidolon 客户端通过 `ctx.uiConversation.events.register` 注册非独占的 `target: 'chat'` 定义。将支持的根 `tool/call` 与追加且成功的 `tool/result` 按调用 ID 配对。由 `buildViewNode` 使用调用位置和结果的 `anchorSeq`，以 [`groupTree: 'turn'`](../../../../packages/client/ui-chat/src/client/contract/group-tree.ts) 放在本轮过程折叠区外。一个结果中的多份成果按原顺序展示，后续消息仍在原位。
3. **保留工具细节。** 扩展 `ChatNodeDataMap`，只给新种类注册 `conversation.chat.node`。保留 DSH 原生[工具树](../../../../packages/client/ui-tool/src/client/tool/ToolCallTree.tsx)、审批、失败详情与轨迹。`tool.call.toolview` 替换原工具视图，仍受过程折叠影响。无需接管它、改动 Agent Loop、插入假助手消息或复制消息列表。
只有来源和版本可核验时才提供入口。

<a id="projection"></a>
## 如何恢复训练场

[主机](../../../packages/infra/src/train/playgrounds/board-remote.ts)核验主会话后分页读取成果位置。

按确切版本合并[手动方案](../persistence/README.zh.md#proposals)与获准的业务记录。已保存工作记录，但完整查询后没有可显示的卡片或消息位置时，[右栏](../../../packages/infra/src/client/BoardPanel.tsx)直接展示工作记录。事件到达后，卡片恢复消息定位。其他卡片已存在时，仍需通过**查看当前任务**核对缺少消息位置的工作。缺少可访问来源的引用不授予实时读取权。

以改变的决定为主要展示起点，按需展开其他实际输入。一个对比可引用多份报告。未知展示类型保留安全摘要与已核实的文件操作。禁止加载模型提供的脚本或界面组件。

- **恢复事实。** 从已提交的工具事件和用户实际发送的结构化引用恢复位置。两个读者共用纯函数解码器。保存待匹配的调用与必要的定位字段，轮次结束清理未配对项。每次引用保留自己的返回位置。只有来源版本可核实的发送记录才能解析为成果，用户粘贴的标识本身不给予权限。
- **控制开销。** 无关事件返回原状态。按成果出现次数保存小型定位，另计在途调用，空间与二者之和成正比。按事件顺序一次回放，关联项只处理本次引用，避免每次追加复制全部历史。用分段存储测量追加与重放开销。定位按需分页，禁止保存样本、曲线点或消息副本。验证长会话冷启动、峰值内存和检查点大小。
- **生命周期。** 服务声明 `sessionProjections` 依赖，等待注册并由 DSH 准备历史，私有持有读取句柄。恢复函数同步、可重复，无网络、站点操作或消息写入。投影格式改变时核对 `stateVersion`、检查点和后缀回放。插件停用释放注册。恢复未完成时显示加载或明确的不可用状态，禁止客户端自行扫描整个历史。
- **读取证据。** 每次请求都[检查权限](../../../packages/infra/src/train/access.ts)。仅按需读取样本。

分叉会话有独立训练场。继承的历史不授予审批或操作原运行的权限。撤权后阻止新读取和待发送的引用。已发送的正文受 DSH 会话权限控制。

<a id="canvas"></a>
## 训练场怎样复用 DSH 和训练页

打开[训练场标签](../../../packages/infra/src/client/TrainingTab.tsx)查看任务，将结果引用到主对话。通过主对话框的**＋**菜单选择其他会话的成果。

**组件评估。** 保留原有标签与卡片详情。用相同的已发布记录比较 [React Flow](https://reactflow.dev/api-reference/react-flow) 和 [FlowGram 自由布局](https://flowgram.ai/examples/free-layout/free-feature-overview.html)。[Coze Studio](https://github.com/coze-dev/coze-studio/blob/main/frontend/packages/workflow/playground/package.json) 使用适配层，[Dify](https://github.com/langgenius/dify/blob/main/web/app/components/workflow/index.tsx) 自带工作流状态。直接评估底层组件并核对其许可。检查分支汇合、键盘焦点、窄栏、更新时固定位置、主题隔离和卸载。排列变化不能编辑依赖或提交工作。

**同次提交的两类评测。** 以评论训练为例，内部验收以教师标注为准，独立复测在重载权重后对封存数据评分。即使两个工具结果指向同一次训练记录提交，也要按原消息所指的评测类型分别定位、布局和返回。独立复测先发布、随后才在对话中查询训练结果时，也要能打开原来的内部验收。重复查看同一结果仍共用一张卡。

| 交互 | 现成机制 | Eidolon 负责的部分 |
| --- | --- | --- |
| 看全部、缩放、重排 | [公共组件](../../../../packages/client/ui-primitives/src/client/index.ts)已导出 [ZoomControls](../../../../packages/client/ui-primitives/src/client/ZoomControls.tsx)、菜单和按钮。右栏负责放大整个标签 | 训练场按可见卡片的内容范围适配缩放。卡片坐标以训练场为准。拖标题只移动该卡，空白处平移，卡内滚动、选字和按钮不触发拖动 |
| 看详情、改条件 | 复用[方案](../../../packages/infra/src/client/Plan.tsx)、[评测](../../../packages/infra/src/client/Scores.tsx)、[师生对照](../../../packages/infra/src/client/Learning.tsx)与[错例](../../../packages/infra/src/client/ErrorReview.tsx) | 同一份有类型的读结果提供卡片摘要和聚焦详情。详情按版本取，比较另核对两端。保留原生失败提示、审批和本地化。未知类型显示可核验的摘要与限制 |
| 阅读与操作 | 使用 [DSH 的响应式能力](../../../../packages/client/ui-responsive/README.zh.md)与原生焦点管理，按实际面板可用宽度切换排版 | 窄栏可直接使用单列列表，键盘能定位与重排。切换视图保留同一选择。视口之外的成果只取索引，保留聚焦项挂载，避免采样或曲线重绘导致焦点丢失 |
| 导出文件 | 现有[文件交付](../../../../packages/client/ui-deliverables/README.zh.md)处理明确交付的工作区文件 | 报告、曲线和服务可以没有本地文件。只有确实导出并获准交付的文件才走文件入口。模型正文、文件名和可选[操作卡](../../../../packages/client/ui-action-cards/README.zh.md)都不能证明执行事实 |

**A0 复用检查。** [原生缩放控件测试](../../../../packages/client/ui-primitives/tests/zoom-controls.client.spec.tsx)覆盖自定义适配比例、菜单、焦点与手势期间的即时显示。[文档视口测试](../../../../packages/client/ui-sidebar-documentpreview/tests/zoom-viewport.client.spec.tsx)覆盖滚轮增量、锚点与缩放时的尺寸变化。两者都没有处理多卡碰撞和键盘重排。保留公共 `ZoomControls`，由训练场决定适配范围。禁止跨包引用私有视口或复制[演示页](../../prototype/index.html)手势。

**视口选型。** 用插件的 esbuild 对 [DSH 单文档视口](../../../../packages/client/ui-sidebar-documentpreview/src/client/zoom/ZoomViewport.tsx)和[网站依赖](../../../../website/package.json) `@panzoom/panzoom` 4.6.2 的 `dist/panzoom.es.js` 分别按 ES2022、ESM、自动 JSX、压缩和移除许可证注释测量，不打包依赖。两者分别为 4,571 与 9,699 字节，`gzip -9cn` 后为 1,941 与 3,689 字节。数字只衡量单个模块。前者需要抽取手势并扩展双轴适配，后者需要隔离卡内操作并与 DSH 快捷键协调。先用可聚焦列表保证访问。在实际右栏完成触控板、卡内滚动、键盘与焦点验收后再决定是否引入视口依赖。

<a id="navigation"></a>
## 双向定位与草稿

**从消息到训练场。** 沿用[右栏入口](../../../packages/infra/src/client/index.ts)，核对当前挂载的主会话，向 `sidebarRight.openTab` 传一次性的会话、版本、局部目标和来处。等训练场与数据就绪，再依次定位成果、分组和样本。对隐藏项提供临时显示。样本缺失就停在可核实的报告并说明缺失。新请求、会话切换、重连或用户主动移动取消旧定位。跟随关闭时新结果只提示，不移动视口。

打开训练提交消息时，卡片和详情按同一会话、运行和版本查找唯一的完成记录。回到对话仍定位发起时的消息。没有匹配结果时不会借用其他实验的状态。

**从训练场回消息。** 有来处时优先返回该次引用，仅有真实来源事件才列“最初生成”。没有可达消息时，方向键只移动卡片焦点，保留输入框和当前阅读位置。跨会话先做有权摘要预览，明确切换才调用[工作区导航](../../../../packages/client/ui-workspace/src/client/navigation.ts)。无来源会话权限时保留当前训练场，隐藏原文与会话名称。

| 已有机制 | Chat 如何精确返回 |
| --- | --- |
| [会话焦点](../../../../packages/client/ui-conversation/src/client/contract/views.ts)支持一次性请求。[轨迹](../../../../packages/client/ui-trajectory/src/client/trajectory-snapshot-builder.ts)接受工具与请求定位 | 右栏调用 [`chatNavigation.reveal`](../../../../packages/client/ui-chat/src/client/contract/navigation.ts)，传入当前会话、轮次起点、事件序号、调用或消息 ID 和可选的控件标识。Chat 负责定位，插件负责区分同一事件的多份成果 |
| [Chat 导航](../../../../packages/client/ui-chat/src/client/chat/use-chat-navigation.ts)按轮次滚动，找不到时允许落到后续轮次 | 沿用 [`loadThrough`](../../../../packages/api/session-controller/src/client/contract/session.ts) 加载至轮次起点，等 [Chat 流](../../../../packages/client/ui-chat/src/client/chat/ChatFlow.tsx)挂载目标，通过原生视口展开必要层级、滚动并聚焦。验证命中目标才报告成功。禁止由插件查询 DOM、推算高度或回落邻轮 |

**精确返回。** [Eidolon](../../../packages/infra/src/client/artifact-navigation.ts)把来源记录转换为当前会话的轮次和事件序号，再附消息 ID 或调用 ID 与成果类型。切换绑定、断线或取消时中止请求。[原生 Chat](../../../../packages/client/ui-chat/src/client/chat/use-chat-navigation.ts)负责补页、展开与核对命中。常规导航可以调用 `scrollToTurnAtOrAfter`，精确导航不得回退到邻轮。未挂载 Chat 或客户端不支持时，保留可读的版本与草稿。

未提供精确定位的 DSH 版本仅提供明确标注的“查看轨迹”或轮次提示。历史截断时保留版本详情，未加载时可继续加载，失权时停止读取，超时可重试。用户正在输入时保留草稿与附件。

**从样本回草稿。** [自测错例引用](../../../packages/infra/src/client/ErrorReference.ts)记录会话、任务书版本、运行和源表记录号。只在已完成训练的自测页选择，独立复测不开放原文。默认仅带编号，明确勾选才带预览过的输入摘录、参考答案和预测。[原生草稿](../../../packages/infra/src/client/draft.ts)保留已有文字。添加前和发送前重核会话、读权、运行和记录。单击引用定位原行，回跳定位发出问题的消息。

发送前[核对草稿](../../../packages/infra/src/client/binding.ts)所属的会话、编辑器和连接。过期响应不能覆盖用户输入。

<a id="progress"></a>
## 后台进度和中断

[演示 00:17 到 00:47](../../references/monostate/demo/README.zh.md#timeline)出现样本准备、作业号和执行日志。工程上分别以数据版本、站点接单和运行进度为证。检索完成就能显示数据成果，监控未连接时仍展示最近一次可核实的状态。

1. **启动。** 在原生审批后[发布运行意图](../persistence/README.zh.md#runtime)。启动工具返回带运行引用的结果即可显示进度卡。尚未返回时保留工具的原生执行状态。站点接单单独核对。
2. **更新。** 作业和训练记录变更触发重读，同一运行合并到原卡。训练程序上报实际步数、总步数和批次交叉熵，[工作进程](../../../packages/infra/train/job.py)按 15 秒间隔保存中间进度，最多保留 64 个点。界面按已知阶段显示，缺失指标时不补线、不推算百分比。每步不发新消息。训练损失与业务验收分开。

   [任务报告](../../../packages/infra/src/client/BoardPanel.tsx)可从已会话的发布历史核对完成记录。只接受原任务、版本和同一次运行的唯一匹配，仍从启动消息返回。没有新工具消息时不补造对话。训练详情按优化步保留手选的损失采样点，用户可恢复跟随最新值。
3. **完成。** 结果写入发起会话。消息缺失时核对原始回执。
4. **断线。** 旧订阅和迟到响应按连接代次及会话丢弃。重连核对回执，无法确认接单或终止时显示待核对。重放、切换、关闭和恢复训练场均无提交、停止或部署副作用。

### 同条件比较与交付

[比较逻辑](../../../packages/infra/src/train/comparison.ts)按完成运行还原当时的任务书和对照。选择原运行改版时，保存和启动都检查数据与分区摘要、代码、任务条件、教师、基座和评价规则。聊天与训练场使用[同一判断](../../../packages/infra/src/shared/comparison.ts)。仅在会话、条件、指标与分母吻合时展示差值。缺一方独立复测时只比较内部结果。调用回执和本机登记分开，正在核查本身不能证明站点已经接单。

[交付工具](../../../packages/infra/src/train/delivery.ts)按原训练会话、训练记录修订、运行、站点、模型权重和本次输入校验单次审批。先将请求记入会话的资产版本，再提交操作。缺少可核对回执时，界面保留未知状态，禁止重发或替换，只允许尝试停用。确认未提交、已释放或已停用后，可以重新申请。独立复测、单次试用、部署、调用和停用分别留证。

[会话看板](../../../packages/infra/src/train/playgrounds/board-remote.ts)分别返回当前会话的可操作版本、用户消息中的引用和旧工具回执。后两类只读。[旧回执读取器](../../../packages/infra/src/shared/archive.ts)只接受能核对调用与结果、版本和元数据的记录，提取计数、模型位置和摘要。旧卡不获得新作业权限。首次打开空会话时订阅创建事件，主机会话就绪后重新读取，避免把初始化中的空列表当作最终结果。

[位置投影](../../../packages/infra/src/train/artifacts.ts)使用 `stateVersion: 7`，从原生工具结果重建交付卡和消息位置。重放不调用站点。卡片保留该次操作的事实，[模型页](../../../packages/infra/src/client/ModelDelivery.tsx)重新读取当前获准记录，分别显示历史回执和后续停用结果。会话只保存交付摘要，逐条输入和预测从原会话核对。

<a id="checks"></a>
## 验收条件

- 覆盖长会话、历史版本、重复事件与权限缺失。
- 在 Web 和 Desktop 从历史引用打开确切版本的样本，再回该条消息。覆盖消息尚未挂载、跨会话拒绝、样本失效、快速切换、用户主动滚动、附件草稿和键盘操作。两个窗口同时调整布局不改变业务修订。
- 用已连接的 Infra 核对同一次训练在多轮、两窗口和重连后仅有一份已授权意图。对照站点调用号、终态、产物和释放回执。模拟会话发布后中断、重复通知和撤权，确认无额外提交和越权展示。
