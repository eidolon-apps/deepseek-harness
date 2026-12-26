# Playground 的 SQLite 存储与版本管理

[English](README.md) | 中文

[训练架构](../README.zh.md) · [关联示例](../../project/README.zh.md#links) · [右栏设计](../../playground/README.zh.md#views)

## 概要

**已接入的范围。** 工作区中的 Playground 通过 DSH Storage Domain 和原生 SQLite 持久化项目、会话关联、任务、实验、运行和版本。DSH 继续管理工作区、会话日志与 Jobs。Infra 执行作业并保存大型产物。下文还规定了后续的跨项目引用、版本回退与 C1 显式导入。

## 目录

- [身份与权威记录](#identity)
- [接入 DSH 原生 SQLite](#store)
- [业务对象和版本](#versions)
- [一次决定如何发布](#publish)
- [运行恢复与存储规模](#runtime)
- [并发与中断](#concurrency)
- [访问与执行](#access)
- [C1 兼容与导入](#legacy)
- [交付与验证](#delivery)

-----

<a id="identity"></a>
## 身份与权威记录

**实现位置。** 保留现有训练插件的 Host 和客户端入口。Host 在 `eidolon/packages/infra/src/train/` 集中解析项目、维护关联和处理版本。客户端复用已有资源订阅和结果定位。通过 Cordis Remote 分开提供只读查询和明确的管理操作，普通查询无写入副作用。多个窗口不各自打开存储。

**命名与依赖方向。** DSH [Workspace 文档](../../../../packages/workspace/workspace/README.zh.md)中的 project 指会话分组。开发时保留 `WorkspaceId`、`SessionId`、`PlaygroundProjectId` 三种类型。只有 Eidolon 的项目行引用前两者。禁止把项目 ID 写进原生工作区的 `sessionIds`，也无需给 Session 增加项目字段。`findByMainDirectory` 可以返回多个工作区，`resolveByPath` 的第一项无法证明归属。

| 问题 | 查哪里 | 判定 |
| --- | --- | --- |
| S2 属于谁 | [Workspace 注册表](../../../../packages/workspace/workspace/src/index.ts)的 `resolveBySession(sessionId)` | 以实际返回的 WorkspaceId 为准。未分组、同名、同主目录都不能推断归属。不改 [Workspace 的 sessionIds](../../../../packages/workspace/workspace/src/spec.ts) 来表达项目关系 |
| 项目 A 属于谁 | Eidolon 的项目行 | 按 Host 存储范围内稳定的 `PlaygroundProjectId` 查 `workspaceId`。独立生成带类型标记的 ID。标题、工作目录、C1 的 `viewId` 和站点工作空间均不得充当主键 |
| S2 读哪些材料 | [工作目录投影](../../../../packages/session/working-directory/src/index.ts)及[现有只读 Remote](../../../packages/infra/src/train/remote.ts) | 读取实时或完整且追平的投影，核实 `workingDirectoryHost`、`workingDirectory` 与本地文件权限。改目录后按摘要重验材料。文件不可用时保留历史定位 |
| S2 说过什么 | DSH Session 日志 | 用户消息、可见工具输出、审批和结果定位沿用原格式。关联指向整个会话。要定位到某次决定，再引用该会话已记录的调用和项目版本 |
| 谁在做什么 | DSH 的 [Goal](../../../../packages/goal/README.zh.md)、[Todo](../../../../packages/todo/README.zh.md)、[Plan](../../../../packages/plan/README.zh.md) 与 [Jobs](../../../../packages/jobs/jobs/README.zh.md) | 会话目标、待办、计划模式与作业各沿用原生命周期。项目任务是可版本化的验收对象。一份任务可以跨会话、跨多次作业延续 |
| 训练是否完成 | 项目运行引用、[本机执行单](../../../packages/infra/src/train/runs.ts)与站点回执 | 项目保存决定和归属，Host 保留跟踪所需的单据，站点证明接单、终态和实际资源。页面关闭、会话退出、Job 消失都不能证明释放 |

<a id="store"></a>
## 接入 DSH 原生 SQLite

**用插件内的 Cordis 组限定存储范围。** [基础配置](../../../../packages/bundle/base/cordis.patch.yml)给 Workspace 和投影缓存使用 JSON。保持它和会话日志的原有设置。在 [Eidolon 的组合包补丁](../../../packages/infra/cordis.patch.yml)内参照[已有隔离组](../../../../packages/experimental/session-search/cordis.patch.yml)装配以下服务。配置目标是本机持久数据库 [`dshPath('data', 'eidolon', 'projects.sqlite')`](../../../../packages/util/home-paths/src/index.ts)，允许部署更改路径，禁止生产使用 `:memory:`。

| 组内顺序 | 配置和责任 |
| --- | --- |
| `cordis:group` | 设置 `group: true`，在 `isolate` 中分别隔离 `storage`、`storageDomain` 和 `storage.backend.sqlite` 三个服务键。使用与其他组不冲突的条目 ID |
| `@deepseek-ai/dsh-storage` | 挂载组内原生存储服务。只隔离 `storageDomain` 会与外层重复挂载同一种数据形式 |
| `@deepseek-ai/dsh-storage-domain` | 组内配置 `backend: sqlite`。保持外层 `routes`。打开项目域时检查实际生效的存储服务和后端 |
| [Eidolon 项目服务](../../../packages/infra/src/train/projects/index.ts) | 在组内通过 `ctx.plugin` 注册 `@deepseek-ai/dsh-storage-sqlite`。沿用后端配置、文件权限、版本和日志模式。数据库路径与写锁共用同一份配置 |
| `ctx.storageDomain.open` | 获得写锁后打开一次[项目域](../../../packages/infra/src/train/projects/schema.ts)。[训练工具](../../../packages/infra/src/train/project-target.ts)和[右栏 Remote](../../../packages/infra/src/train/project-access.ts)各自核验权限后复用同一服务。账号、Workspace 和 Session 仍使用外层服务 |

**选择依据。** [领域插件](../../../../packages/storage/storage-domain/src/index.ts)也支持 `routes.eidolon_projects: sqlite`。但[配置补丁](../../../../vendor/include/src/patch.ts)整体替换 `config`。缺少路由会写入默认后端，缺少已声明的后端会影响整套领域服务挂载。隔离组可避免插件安装和禁用改变现有配置。移除插件保留数据库，换路径或后端不会迁移数据。禁止在已有数据打不开时另建空项目库。

**安装检查。** [Eidolon 独立工作区](../../../README.zh.md)按 [profile 解析规则](../../../../packages/boot/app-boot/src/profile.ts)在[清单](../../../packages/infra/package.json)声明插入包的运行依赖，核对实际可安装版本。安装后检查组内唯一后端为 `sqlite`、`ctx.storage.domain` 和 `ctx.storageDomain` 指向同一服务。测试卸载和重装能读回原项目。事件仍能跨组传播，监听器要同时过滤域名、表名和当前宿主生命周期。

<a id="versions"></a>
## 业务对象和版本

**一个存储域，多张原生逻辑表。** 在 `defineDomain` 中声明 `eidolon_projects`，首版 `version: 1`。用 `domainTable` 和 Zod 定义下表。由 DSH [SQLite 后端](../../../../packages/storage/storage-sqlite/README.zh.md)负责建表、按键持久化和数据库版本。Eidolon 只定义业务字段、引用关系和允许的变化。每种跨接口 ID 使用独立类型。下列键是逻辑键，SQLite 每行由 DSH 编解码。

| 逻辑表与键 | 每次保存的事实 | 更新规则 |
| --- | --- | --- |
| `projects` · `projectId` | `workspaceId`、去重的 `linkedSessionIds`、`revision`、`headCommitId`、创建请求标识、可选导入来源 | 每项目一行。唯一可变的当前记录。关联增删仅递增行修订，不制造任务版本。允许零关联 |
| `commits` · `commitId` | 项目内容版本。包括项目 ID、上版引用、名称、归档状态、变更对象的版本引用、操作 ID、时间和发起来源 | 一次确定的业务变更一行。首版可无任务。名称、状态从当前版本读取。保留过去的决定与引用，浏览和草稿无需落库 |
| `plan_versions` · `planVersionId` | 方案 ID、所选任务版本、依赖、交付范围 | 更改选择另存一版。取消一项保留该任务和已产生的结果 |
| `task_versions` · `taskVersionId` | 稳定的 `taskId`、上版、目标、输入输出定义、数据用途、基线与验收标准 | 改标准或目标约束生成新版。独立问题另建任务。旧报告固定原评分口径 |
| `experiment_versions` · `experimentVersionId` | `experimentId`、上版、`taskVersionId`、假设、方法、对照、数据划分、程序和模型版本、评测与预算 | 同一假设调参数另存一版，改变假设另开实验。一次只做评测或清洗也可记录输入和对照，无需创建虚构的训练阶段 |
| `runs` · `runId` | 发起项目、Session、调用标识、确定的任务及可选实验版本、输入摘要、资源上限、站点身份、批准范围引用和幂等键 | 每次真实执行一条不可变意图。独立报告可只引用任务。原单续查沿用 ID。重新执行生成新 ID 和独立授权范围 |
| `run_events` · `eventId` | `runId`、上次状态引用、站点调用号、尝试号、状态、证据时间、关键结果与资源释放回执引用 | 仅追加有证据的状态变化。同一站点通知去重。轮询、日志行和每步指标不写入 |
| `asset_versions` · `assetVersionId` | 数据、模型、报告或部署配置的来源、所属项目、摘要、用途、站点定位与来源运行 | 同一内容可复用获准引用。新导入可无运行。变更内容固定新版本，复用时重新核对授权 |

**版本的含义。** `projects.revision` 检测竞争写入，`headCommitId` 确定当前可见的业务历史。任务和实验的展示序号只在各自的稳定 ID 下递增。所有子记录均带所属 `projectId`。具体版本用 Host 分配的独立键定位。跨项目引用必须明确来源与用途，禁止只按“v2”寻找记录。领域格式版本和 SQLite 文件格式版本分别由域声明与 DSH 后端管理。

**从一个错例复查。** A 的任务 T 在 v2 规定 200 条未确认样本最多误报 1 条。实验 E 的第 1 版固定 T v2 和数据 D7。运行 R1 产生候选模型 v4 的报告。S1 把上限改为 0 时新增 T v3。S2 从第 47 条返回 R1 仍会看到上限 1。要按新标准评分，建立引用 T v3 的实验版本和新评测运行。引用旧结果或恢复旧配置都保留原记录，不重用执行批准。

<a id="publish"></a>
## 一次决定如何发布

[Domain API](../../../../packages/storage/storage-domain/src/domain.ts) 的 `put` 会覆盖同键记录，`update` 在同一个域的队列中对单条记录执行同步变换。`deleteMany` 只覆盖同表删除。公开接口没有任意多表写事务。**先保存不可变记录，最后更新项目行，读者只认该行指向的版本。** 这是业务可见性的约束，崩溃后可能留下未发布行。

1. **核验请求。** Host 从已授权项目读取 `revision` 和 `headCommitId`，核对操作者、工作区、关联、目标版本及输入。操作 ID 绑定到项目和请求摘要。已发布的相同请求返回已有结果，复用 ID 但输入不同则拒绝。
2. **保存候选。** 为每个候选分配新键，按依赖顺序通过 `table.put` 保存校验过的版本行，最后保存 `commits` 行。复用 [C1 记录校验](../../../packages/infra/src/train/record.ts)和[方案规则](../../../packages/infra/src/train/plan.ts)。所有写入经同一 Host 服务。在串行写入范围内检查键冲突，已存在的同键仅接受相同内容。两个窗口各自提出 T v3，物理键也必须不同。
3. **发布。** 在 `projects.update` 的纯函数中比对当前行修订、旧指针和必要的关联，匹配后替换指针并递增修订。冲突保留旧视图与草稿，重读差异。首次创建先串行检查创建请求、原始来源和主键，再用一次 `projects.put` 发布首版和可选首个会话。不得直接用 `put` 覆盖已有项目。
4. **读取和通知。** 从项目指针沿上版引用读取，按对象 ID 找最近一次已发布的版本。校验所有权、引用类型和可达性，遇到缺失或循环停止。`domain/changed` 对每一行都会发出，[事件](../../../../packages/storage/storage-domain/src/events.ts)只在 `projects` 行提交时触发用户视图刷新。Host 通过[原生资源订阅](../../../packages/infra/src/client/resource.ts)通知获授权的客户端重读。不得用全表最后一条、最大序号或时间戳代替发布状态。
5. **恢复和清理。** 重启时只恢复已发布历史。中断或竞争失败的候选均不可见。清理前独占写入、排除在途操作并遍历所有项目、历史、导入与跨项目引用。仅对确定无引用且不涉及未结执行的记录按表 `deleteMany`。检测到异常时保留现场。清理本机记录不删除 Infra 资产。

### 关联和派生索引

A 的项目行记录 `[S1, S2]`，B 记录 `[S2, S3]`。解除 A 与 S2 只需对 A 执行一次带修订检查的 `update`。重复操作已满足目标时返回当前状态。原生会话列表和 B 不变。新会话通过 [Session Controller](../../../../packages/api/session-controller/src/commands.ts) 指定 `workspaceId` 创建，登记成功后再关联。关联失败保留会话并允许单独重试。

按工作区、会话查项目，从 `projects.entries()` 派生。当前任务、实验、运行状态、未结运行和操作去重索引由已发布版本重建。按项目行修订缓存，提交后失效，重连时复查。返回列表前再次检查权限与归属。避免持久化第二套会话名单、运行状态表或独立索引文件。

<a id="runtime"></a>
## 运行恢复与存储规模

**先记录意图，再调用站点。** 只有经 [DSH 审批](../../../packages/infra/src/train/approval.ts)核对并成功发布的 `runs` 记录才能进入提交。提交前重新检查站点、授权、关联、输入版本及同项目互斥。提交中的请求一旦无法判定结果，标记待核对。按站点、项目、运行与原调用查询。站点未证明幂等或没有受理证据时，禁止据此重提。

| 事件 | 持久化与恢复 |
| --- | --- |
| 收到接单或状态变化 | 保存有依据的 `run_events`，用站点事件标识或已核实的同一调用、尝试和状态去重。晚到的旧状态不覆盖终态。发布遇到另一会话修改时，重读最新项目行并复核原运行后再发布回执，保留并发决定 |
| 完成或停止 | 结果、产物版本引用与终态一同发布。训练成功、模型可重载、验收通过、资源释放分别取证。Job 消失只触发核查。停止请求无终止回执时仍显示待确认 |
| 主机重启或其他会话查看 | 从已发布意图和状态重建未结列表。由原发起身份恢复跟踪，沿用 [Jobs 与执行单](../../../packages/infra/src/train/runs.ts)。其他会话只读已授权的项目状态。重放和浏览都不启动作业 |
| 回退一个决定 | 以历史版本为来源，预览差异和失效依赖，发布新决定，保留原历史。已批准运行、部署中的端点和站点资源不随版本回退改变 |

**持久化边界。** 项目行、版本和回执摘要全部进入 Storage Domain。沿用 [C1 执行器](../../../packages/infra/train/launch.py)所需的订单和结果交接，完成核对前保留必要单据。它们只服务进程交接和恢复。禁止在旁边追加项目 JSONL、版本快照文件或第二份运行历史。密钥沿用 Connect。大样本、权重、检查点、详细日志和批量报告按授权留在原位置或 Infra，用站点、路径、摘要和用途引用。

**容量取决于记录数。** [`open`](../../../../packages/storage/storage-domain/src/index.ts)执行 `loadAll` 并校验每条记录。分页能减少传输量，无法降低打开域时的内存需求。十万条样本只增加数据集版本与统计摘要。用不同项目数、历史深度和运行频率分别测量冷启动、内存峰值、写入延迟与重建时间。若长期历史超出实际预算，先评估按独立领域拆分冷数据，保留版本引用与恢复检查。

**升级与备份。** 复用 DSH 的 `version` 与 `compatibleVersions`，只有新校验规则接受所有旧行时才声明兼容，未发布行也会被加载。破坏性升级先停写并备份，迁移为新域版本或新域，校验数量、引用和评分后切换。由后端管理 SQLite 物理格式。备份时先关闭域及后端，按 SQLite 一致性要求保存数据库及必要的日志文件，恢复后核对版本引用、站点和未结运行。

<a id="concurrency"></a>
## 并发与中断

**一份介质只允许一个写入实例。** 同一 Domain 实例内部的写入队列能串行处理更新。两个独立 Context 即使在同一进程使用同一路径，也各持打开时的快照。若各自读到 A 的修订 1，分别关联 S2 和 S3，第二个写入可能把第一个覆盖。切换 SQLite 仍有这个问题。

- 所有窗口、会话和工具进入同一 Host 服务。确保父目录存在，以数据库规范路径为准，用 [`withFileLock`](../../../../packages/util/atomic-write/src/index.ts) 在打开业务域前加锁。由 `ctx.effect` 管理服务，停用时停止接收请求，等待在途写入，释放订阅，关闭域后释放锁。[SQLite 插件](../../../../packages/storage/storage-sqlite/src/index.ts)可提前打开连接，锁只约束遵守协议的业务域写入者。异常退出后先核验持有者和原状态。
- 所有写入口必须共用由同一数据库规范路径确定的锁、主机和 PID 命名空间。SQLite 的写锁无法刷新另一个实例的内存快照。拿不到锁时保留草稿，引导用户连接现有 Host。共享盘上无法验证独占时禁止多主机写入。其他 DSH 服务的生命周期不变。
- 同一实例中，S1、S2 同时改 A，先提交者推进修订，后者保留草稿并查看差异。浏览历史可显示“有新版本”而不跳转。跨工作区登记与项目写入分开，写前和返回结果前都核对归属。若中途变化，隐藏失效关联，等待核查。
- 权威记录按[严格读取策略](../../../../packages/storage/storage-domain/src/spec.ts)校验。版本不兼容、记录损坏时停止打开，禁止跳过或初始化空表。遇到 `unknown-state` 暂停读写，重新打开后端和域，核对实际落盘修订、关联和未结运行后恢复。不能把未知结果当作失败重发。

<a id="access"></a>
## 访问与执行

| 操作 | Host 检查与副作用 |
| --- | --- |
| 列项目、列会话 | 首版限定所有者。按连接、工作区与会话权限过滤，再返回名称和摘要。列表、搜索、计数、通知执行相同检查。未绑定时沿用 DSH 原生选择器。查询不创建或唤醒 Agent |
| 预览或读取明细 | 未关联的项目可预览获准的概要和关联清单。已有版本链接可在当前工作区经授权只读复查，禁止由此恢复关联。将材料读给模型、跨项目引用或写任务时须先确认涉及的关联和用途。跨工作区请切回原工作区，禁止创建跨区关联 |
| 关联、解绑与写任务 | 通过 Eidolon 的显式管理操作核验操作者、工作区、目标项目和会话。普通任务写入还需有效关联、本次目标和预期修订。每次重新检查。不可访问、已移组、已归档或已撤权时停止新的修改 |
| 在 A 引用 B 的版本 | 核验两边读取权限、A 的写权限和 B 的用途许可。保存来源项目、资产版本、摘要与用途，读取和提交时再验。按跨项目样本组核对训练、自测和验收用途。来源不明或权限撤回时暂停依赖它的新运行 |
| 发送给模型 | 项目引用随用户可编辑消息发送，或通过显式工具查询进入已记录的结果。沿用 [`presentationMeta`](../../../packages/infra/src/train/output.ts) 供 UI 定位。消息与工具输出受 Session 可见性约束。只读 Remote 的所有者限制不能遮住已写进会话的原文 |
| 提交、追踪和停止 | [原生审批](../../../packages/infra/src/train/approval.ts)绑定调用、发起会话、一个目标项目、固定输入和接收方。提交前复核并先持久化运行意图。记录发起 Session、项目和运行 ID、站点单据与调用标识。沿用原会话的 Job。其他会话可查已授权的项目状态，停止操作回到原作业或单独授权的恢复流程 |

**批准后发生解绑。** 未提交时使旧确认失效。已提交或接单不明时，原项目继续接收原运行回执，即使已归档也允许核对和释放资源。回执按项目和运行身份幂等合并，核对状态迁移后保留并发发生的关联变化。禁止用当前选中的项目接收结果。停止与费用以站点回执为准。归档会话走 [DSH 的活动检查](../../../../packages/jobs/jobs/src/archive-admission.ts)。

**清理关系。** 断线、`session/disposed` 或暂时不可见均保留记录。移组或移除工作区时暂停不匹配的关联。所有者可在恢复入口核验原身份，逐项清理失效关联。项目重新绑定前核查未结作业、原资产权限与新归属，重新选择符合条件的会话。无需删除 DSH 会话或工作树。

**同一会话只预览，不代表已授权。** 示例中 S2 在查看 B 时发出“把这版保存下来”。若消息里的目标 A 与所指内容冲突，先询问是将 B 的规则作为引用存入 A，还是修改 B 的规则。未得到明确答复前保持只读。若 S2 的另一窗口此时已解绑 A，原窗口即使保留旧草稿也无法提交。

<a id="legacy"></a>
## C1 兼容与导入

1. **识别。** 现有 [`Project.read(folder)`](../../../packages/infra/src/train/record.ts) 解析 `.eidolon/project.jsonl`。原始 UUID 与规范目录共同计算 `viewId`。复制目录后 UUID 可能相同，执行单和卷也可能共用。旧链接按原读法核对身份。目录出现记录只提示可导入。
2. **预检。** 所有者明确选择工作区和来源。核验原 Host、目录、UUID、`viewId`、完整内容摘要、方案和执行单。先停旧写入并核对未结训练和报告。损坏、来源冲突、接单不明或无法排除旧写入时只提供诊断，禁止创建半份记录。
3. **导入。** 用原读取器把任务书和方案映射到 `task_versions` 和 `plan_versions`，把报告和训练单映射到 `runs` 和 `run_events`。缺少可验证的实验信息时明确标为旧记录，保留原评分口径、运行号、摘要和站点卷定位。用旧 UUID、原 Host、原序号追溯来源，核对导入前后数量、版本和引用，再重读源摘要。一次发布项目行，失败时不暴露半份历史。按原 Host 和 UUID 去重，路径或摘要变化时提示分歧。克隆另发项目身份，按新身份隔离执行单和卷。
4. **切换。** 新入口只写新项目。原文件保留，不双写。旧链接只读。隔离 [C1 的目录摘要和自动恢复](../../../packages/infra/src/train/index.ts)，新入口按已确认引用和原运行归属处理。发现旧客户端另写时标明分歧，不自动合并。回退先冻结新写入并核查新运行。旧版只能看原记录，无法读取新历史。

<a id="delivery"></a>
## 交付与验证

| 交付顺序 | 必须观察到的结果 |
| --- | --- |
| 验证 SQLite 域与发布 | 真实安装包加载、禁用、重装后，原有 Workspace 和会话存储不变。检查四条关联、历史可达性、重复导入、错路由、同版并发、第二实例、损坏与中断。验证项目没有额外 JSON 或版本文件 |
| 接入工具和右栏 | Web 与 Desktop 在 S2 查看 B 再回 A，草稿和目标不变。从任务查实验、运行和产物，从错例反查当时版本。CLI 与 SDK 通过同一 Host 显式指定项目。无工作区归属时提示选择支持的入口，保留 C1 独立使用方式 |
| 合并后验证真实执行 | 通过已连接的 Infra 在 A 提交一次，S2 查看 B，S1 查 A，解绑、断线并恢复。对齐日志、项目修订、Job、站点订单、产物和释放回执。额外提交为零，B 未收到 A 的结果 |

**验证范围。** 临时实验使用真实 DSH 存储包、Cordis 和简化业务数据。五表实验验证了竞争发布、未发布行的恢复和同键覆盖风险。八表实验通过原生补丁解析和加载器，在外层仅有 JSON 和另有 SQLite 两种环境下分别卸载、重挂隔离组。重开后 T 的当前版本是 v3，运行 R1 仍指向 T v2。外层工作区和三个会话的归属不变。实验直接解析本地构建产物，完整业务校验、打包安装、断电、真实会话及 Infra 联动仍需按上表验收。
