# Eidolon Studio 架构评审稿

[English](README.md) | 中文

[设计首页](../README.zh.md) · [DSH 需求与改造分析](dsh/README.zh.md) · [Infra 需求与改造分析](infra/README.zh.md)

[Studio 品牌与 macOS 发行方案](distribution/README.zh.md)另述共享界面和本地安装。

## 概要

用户从 Eidolon Infra 控制台打开 Studio，在浏览器里使用我们构建的 Eidolon DSH。关停时释放 CPU 和内存。下次打开可以更换节点、版本或规格，继续原来的对话和训练记录，查看任务、审批与成果。已独立提交的远端作业可以继续运行和计费。

**每个符合条件的个人工作空间保留一条 Studio 记录和一个具名数据卷，按需运行至多一个可写的 CPU Sandbox。** Studio Service 编排资源并代理浏览器访问，Infra 执行通用资源策略，DSH 保存和恢复工作内容。GPU 任务独立提交给 Infra。本文是架构提案，两份分册区分现有能力、建议改造与待验证条件。

## 目录

- [控制台入口与资源归属](#ownership)
- [Studio Service 与接口分工](#service)
- [镜像与运行环境](#image)
- [数据放在哪里](#data)
- [回收、删除与恢复](#retention)
- [启动、停止和任务续查](#lifecycle)
- [登录与 Connect 授权](#connect)
- [规格选择与计量](#capacity)
- [评审结论与待验证条件](#review)

-----

<a id="ownership"></a>
## 控制台入口与资源归属

Infra 用户控制台提供 **Studio** 入口，打开独立标签页。首次使用时，用户核对工作空间、权限、数据归属和停机后仍占用的资源，确认专属环境与运行授权，再选择规格。后续打开时，Studio 管理页展示状态、版本、规格、存储用量和可核实的远端任务。多个标签页接入同一个实例。

```text
Infra Console ──→ Studio Service ──→ Modal SDK ──→ Infra
      └─────────→ Infra customer REST

  Personal Workspace
      ├─ Environment · studio (restricted)
      │   ├─ App · eidolon-studio
      │   │   └─ Sandbox · studio-runtime × 0..1  ←  Eidolon Studio Image
      │   └─ Volume v2 · studio-data → /data
      │       ├─ home/
      │       └─ projects/
      └─ Environment · <authorized compute target> (restricted)
          ├─ Functions / Servers
          └─ Volumes · inputs / training / reports / artifacts
```

Studio 沿用 Infra 的工作空间、团队、角色和审计，不另建工作空间或团队版。Studio Service 根据已核实的主体和资源归属决定是否开通，不能用控制台默认工作空间推断个人归属。专属受限环境默认拒绝普通成员，关闭匿名入口。工作空间所有者和管理员仍有平台赋予的权限。切换工作空间不迁移数据。

Infra 工作空间决定资源归属和配额。DSH [工作区](../../../packages/workspace/workspace/README.zh.md)负责会话分组和目录。每个主会话有独立的[训练场](../playground/README.zh.md)。

<a id="service"></a>
## Studio Service 与接口分工

Studio Service 是所有用户共享的轻量应用后端，可独立部署或与已有 Eidolon 应用后端合并部署。它在用户 Sandbox 之外运行。停机后仍能管理绑定、展示状态和发起恢复，无需为每个用户保留运行实例。浏览器代理会产生常驻服务和流量成本。

| 归属 | 职责与调用方式 |
| --- | --- |
| Infra 控制台 | 提供入口。以用户会话调用客户 REST，创建受限环境、管理卷策略、查看用量，保留通用任务停止入口 |
| Studio Service | 管理实例绑定、版本、规格、应用会话和 OAuth 凭据。通过官方 Modal SDK 操作 App、Image、Volume、Sandbox 和 Connect。通过受权的通用 REST 获取协议外能力 |
| Infra | 校验主体、授权、配额与容量，调度并回收实例，执行卷策略，记录用量和审计。资源状态以 Infra 为准 |
| Eidolon DSH | 运行工作台与插件，持久保存会话、方案、任务和原件，向 Studio Service 报告就绪、活动和保存结果 |

**Studio Service 只保存产品需要的绑定。** 记录 Studio、用户、工作空间、环境、App 和卷的稳定 ID，镜像与数据版本、规格选择、当前 Sandbox ID、启动代次、最近活动、初始化进度和停止结果。关联授权和备份清单，凭据另行加密保管。实例替换只更新运行绑定。Infra 无需维护 Studio 表、专属资源类型或 DSH 业务数据。

**接口按资源划分。** 例如，控制台可通过拟扩展的客户 REST 创建受保护的独占卷。Studio Service 随后用 SDK 挂载该卷。Infra 在所有入口统一执行策略，其他应用也能使用。打开 Studio、选择规格和升级属于 Studio 的应用操作。详见 [SDK 与 REST 的选择](infra/README.zh.md#api)。

<a id="image"></a>
## 镜像与运行环境

从 `eidolon_dev` 固定提交构建自己的 OCI 镜像，预装 DSH Host、Web 客户端、Eidolon 插件、Playground、CLI、Skills、品牌配置和锁定的依赖。应用放在 `/opt/eidolon`，用户卷挂在 `/data`。用受支持的 DSH Web profile 启动。构建和启动均不依赖用户临时安装官方原版。

优先用 Infra 现有的 `Image.from_registry` 路径按摘要导入，记录工作空间可用的 Image ID。若站点无法安全拉取私有镜像，或确实需要全站共享，再提取通用发布能力。镜像只交付软件。升级要先核对数据格式、停写并备份，迁移失败保留可恢复的原件。详见 [DSH 构建与迁移](dsh/README.zh.md#image)和 [Infra 镜像分发](infra/README.zh.md#image)。

<a id="data"></a>
## 数据放在哪里

个人目录和项目有相同的所有者、保存期限和恢复要求。用一个非临时 Volume v2 可以一次挂载、备份和恢复，避免两个卷恢复到不同时间。目录分开便于导出，但同卷目录不提供权限隔离。只有需要独立授权、交付或执行的材料才进入其他卷。

| 保存位置 | 保存内容 |
| --- | --- |
| Studio Service 的持久存储 | [实例绑定](#service)、用户选择及恢复清单。Infra 保留原生资源记录、授权、用量与审计 |
| `studio-data` 的 `/data/home` | 对话、分支、附件、草稿、批注、任务、审批、计划、训练场数据库、训练执行单、回执、用户配置、扩展及个人工具 |
| 同卷的 `/data/projects` | 仓库和未提交修改、数据集、上传文件、笔记、生成代码和输出，含隐藏文件与历史记录 |
| 获授权的目标环境或受管归档 | 独立作业的输入版本、模型、检查点、报告、预测和需要留存的日志。只交付选定材料，远端作业不能挂载整个个人卷 |

**界面显示已保存或已接单，意味着换一个实例仍能读回内容和引用。** 尚未同步的草稿、上传中的字节、未写入的流式输出要显示真实进度。运行内存、临时目录、容器可写层和可重建缓存随实例回收。新增用户内容也遵循[同一保存规则](dsh/README.zh.md#save)。

<a id="retention"></a>
## 回收、删除与恢复

**Studio 管理的用户原件长期保留，直到有权限的用户明确删除。** Infra 的过期清理只针对临时卷，现有具名卷可以跨 Sandbox 和 App 生命周期保留。无需修改回收周期、伪造心跳、常驻容器或给 Studio 加白名单。长期不用仍占存储容量。

| 事件 | 处理原则 |
| --- | --- |
| 主动停机、空闲、超时、节点故障、换规格或升级 | 释放实例，保留绑定和原卷。卷缺失或归属不符时进入恢复状态，禁止同名空卷替代 |
| 不登录、撤销授权、额度耗尽或降档 | 暂停相应访问或计算，数据无空闲过期时间。容量不足时允许导出、扩容或主动清理，不自动删除旧数据 |
| 删除 App、卷、环境、工作空间或账户 | 销毁运行资源不能隐含清空数据。会删除受管原件的操作必须先列明影响、允许导出、另行授权确认并审计 |
| 远端结果、日志或外部引用失效 | 受管成果应在临时副本到期前落入受保护的长期存储。仅获引用权的外部材料要标明保存范围和失效风险 |

具名卷解决正常回收问题。完整保障还需要 [Infra 可选的删除保护与独占写入](infra/README.zh.md#retention)、[独立备份](infra/README.zh.md#backup)以及 [DSH 持续保存与崩溃恢复](dsh/README.zh.md#storage)。前两项卷策略是通用增强建议。现有挂载、停机同步和根文件系统快照无法单独提供这些保证。

<a id="lifecycle"></a>
## 启动、停止和任务续查

| 操作 | Studio Service | Infra | DSH |
| --- | --- | --- | --- |
| 打开或重连 | 按 Studio 串行处理，复用已启动实例。首建按操作标识逐项记录资源 ID。请求中断先核对，禁止按同名资源认领或重建用户数据 | 核实授权、配额、挂载和写入权。旧写入者未释放时拒绝新写入者 | 检查原卷、数据格式和插件，恢复会话与训练场数据库，确认就绪后接单 |
| 正常停止 | 关闭新接入，通知 DSH 保存，检查同步结果，再通过 SDK 终止。保存失败时报告并允许重试 | 同步挂载、终止和释放后端，独立记录资源状态 | 停止接单，保存队列和中断点，排空写入并关闭数据库 |
| 空闲、强制回收或故障 | 按应用活动发起正常停止。异常结束后按原实例 ID 核对，拒绝旧代次回调 | 保留硬时限和通用强停，独立完成资源释放和写入权交接 | 持续保存并报告活动。重启时从最近确认点恢复，核对结果未知的操作 |

例如，训练提交后立刻停机，远端函数可能已接单，浏览器却还没拿到调用 ID。重开时 DSH 用原执行单、提交标识和远端回执查找同一次运行。证据不足时显示待核对，禁止自动重提。停止 Studio、取消远端作业和删除数据是三个独立操作。详见[任务状态与恢复](dsh/README.zh.md#tasks)。

<a id="connect"></a>
## 登录与 Connect 授权

**登录、资源委托和访问 Sandbox 端口各自独立。** 首次开通需要运行环境授权。用户可以先查看历史和编辑文件，使用模型或提交训练时再连接对应资源。

| 访问方向 | 建议路径 |
| --- | --- |
| 用户 → Studio Service | 从控制台进入，优先复用 OIDC 单点登录。Studio 建立自己的短期会话。若要求控制台登出同步失效，需要统一登出或[通用会话交接与复核](infra/README.zh.md#browser) |
| Studio Service → Infra | 用 [OAuth Connect](infra/README.zh.md#oauth) 的 Runtime 授权在专属受限环境管理实例。Models、Compute 分开按需授权，均不得操作个人卷 |
| 浏览器 → DSH | 浏览器只访问 Studio 域名。Studio Service 验证会话，保管 Sandbox Connect 令牌，经 Infra 应用路由代理 HTTP 与 WebSocket。镜像入口和 [DSH 认证插件](dsh/README.zh.md#browser)核验来源 |

Studio 登出会关闭对应浏览器连接。撤销 Runtime 授权后，Studio Service 停止代理该实例并可能无法再通过 SDK 停机，用户仍可在 Infra 任务页终止实例。撤销模型或计算授权只影响相应调用。以上操作均不清空数据或自动取消独立作业。重新授权后先核对原任务。

<a id="capacity"></a>
## 规格选择与计量

建议默认应用空闲 30 分钟后正常停止，启动时显式申请 12 小时运行时限，受站点上限约束。用户首次可直接采用默认规格，也可选择有权使用的档位。以下仅为评审示例。

| 规格 | CPU | 内存 | 用途 |
| --- | --- | --- | --- |
| 标准（默认） | 2 vCPU | 4 GiB | 对话、编辑、提交远端任务 |
| 增强 | 4 vCPU | 8 GiB | 并行工具、开发测试 |
| 高内存 | 4 vCPU | 16 GiB | 较大的本地数据处理 |

Studio Service 维护档位、默认值及可选范围，把选择转换成 CPU、内存请求和上限。由 [Infra 校验实际资源权限与配额](infra/README.zh.md#capacity)，将来可按付费权益开放更高配置。用户可确认立即重启或下次启动生效。档位不可用时重新选择。分开展示实例、独立 GPU 作业、模型调用和存储用量，无价格依据时不推算账单。

<a id="review"></a>
## 评审结论与待验证条件

现有原语可用于验证按需启停和重挂原卷。Infra 优先补通用的卷保护和写入交接，保留原有回收与 Connect 协议。协议外能力遵循客户 OpenAPI，复用相同的资源服务、授权和审计。Studio 不直连集群、底层文件系统或 Infra 资源表，不另建账号、队列、调度或计费系统。

以下问题决定方案能否兑现。当前依据为仓库代码和测试定义，尚未在真实 Studio 部署上验证。

- 换节点、强制终止、断网和旧实例延迟退出后，**已确认内容仍完整且只有一个写入者**。删除保护覆盖父资源和受管成果。独立备份的恢复点与恢复时间目标仍需确定。见 [Infra 存储保证](infra/README.zh.md#writer)与 [DSH 文件系统要求](dsh/README.zh.md#storage)。
- 普通 Connect、旧实例地址和其他登录插件均**不能绕过托管访问**。需要确定撤权至存量连接关闭和 SDK 拒绝的最长时间。见 [Infra 授权核验](infra/README.zh.md#checks)。
- 固定摘要镜像在真实 Sandbox 内启动，**命令隔离有效**。恢复训练场数据库、未发送内容和执行单后，远端操作不会因响应丢失而重复。见 [DSH 恢复核验](dsh/README.zh.md#checks)。
