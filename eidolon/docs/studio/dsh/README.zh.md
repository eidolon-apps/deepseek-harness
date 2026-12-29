# Eidolon Studio 的 DSH 需求与改造分析

[English](README.md) | 中文

[架构总览](../README.zh.md) · [Infra 需求与改造分析](../infra/README.zh.md) · [现有训练架构](../../architecture/README.zh.md)

## 概要

用户换实例或浏览器后应能找回所有已保存内容，知道哪项工作已完成、已中断或仍在远端运行。**DSH 负责判定工作何时保存成功，以及重启后能安全继续什么。** [Studio Service](../README.zh.md#service) 负责实例管理、浏览器访问和委托调用。Infra 负责资源策略。以下改造仅针对托管模式，本地 DSH 保留自己的启动和登录方式。

| 可以直接复用 | DSH 需要补充 |
| --- | --- |
| Web profile、Cordis 插件和现有训练场 | 自有镜像、托管配置、启动检查和应用级停止 |
| 会话事件、附件、收件箱、训练场数据库和执行单 | 草稿跨域恢复、持久保存回执、写入失败处理和异常退出恢复 |
| Connection 认证扩展和 Infra 插件 | 可信身份验证、受管调用、明确目标环境、授权变化处理 |
| 训练提交标识、回执、状态与续查 | 跨 Host 核对原任务，区分停机、取消和释放 |

## 目录

- [镜像、启动和升级](#image)
- [持久目录与文件系统](#storage)
- [保存确认与浏览器状态](#save)
- [应用就绪、活动与停止](#lifecycle)
- [任务状态与恢复](#tasks)
- [浏览器身份与 Web 入口](#browser)
- [代表用户调用 Infra](#delegate)
- [恢复与访问核验](#checks)

-----

<a id="image"></a>
## 镜像、启动和升级

**复用。** 从本仓库的 [CLI profile](../../../../apps/cli/README.zh.md#profiles) 启动 Web，沿用 [Eidolon 插件配置](../../../packages/infra/cordis.patch.yml)和[训练场](../../../packages/infra/README.zh.md)。优先通过独立 profile 配置、插件和已有服务接入托管功能。只有已有扩展点无法表达的通用行为才改 DSH 公共接口，例如持久保存确认。保持与上游合并时的改动范围可控。

**构建。** CI 从 `eidolon_dev` 的固定提交构建 [Studio 镜像](../README.zh.md#image)。发布清单绑定源码、DSH、插件、Node.js、Python、Git、原生模块、CLI wheel、依赖锁文件、镜像摘要和可读写的数据格式。测试使用同一产物。镜像排除用户目录、SDK 凭据、OAuth 私钥和站点秘密。

[CLI 安装器](../../../packages/infra/src/cli.ts)当前在插件 home 下创建 `cli` 虚拟环境，并按 wheel 和依赖摘要重建。托管模式把固定工具和基础配置模板放到 `/opt/eidolon`，让插件直接使用对应环境。挂载空卷不遮蔽内置工具，旧卷也不能把旧版依赖带回新镜像。个人扩展、安装清单和用户设置留在卷上。

**初始化和迁移。** Studio Service 只对已核实的新卷下发首次初始化指令。DSH 建立卷内容标识，后续按绑定核对，空目录或缺失标识进入恢复流程。重启按版本合并平台配置并保留用户 patch，托管认证、地址和隔离策略由部署方控制。升级前停止写入，核对 [Session 格式](../../../../docs/session-format-status.zh.md)、SQLite 版本与插件兼容性，保留[一致恢复点](../infra/README.zh.md#backup)。迁移副本通过完整性和就绪检查后，Studio Service 才切换绑定。失败时隔离副本，恢复匹配的镜像和数据版本，禁止旧程序直接打开不兼容的数据。

<a id="storage"></a>
## 持久目录与文件系统

Infra 只把 `studio-data` 挂到 `/data`。DSH 固定 [home 路径](../../../../packages/util/home-paths/src/index.ts)、工作目录、UID/GID 和权限，使旧绝对路径、隐藏文件和相对引用在换节点后保持有效。所有可保留的用户数据默认写入该卷或明确指定的长期目标。

| 路径约定 | 保存与恢复要求 |
| --- | --- |
| `HOME=/data/home`，`DSH_AGENTS_HOME=/data/home/.agents` | 保留个人工具、Skills、用户设置、扩展清单和依赖锁。不能用可写容器层保存唯一副本 |
| `DSH_HOME=/data/home/.dsh` | 整体保留用户状态，含 `sessions/`、`storages/`、`attachments/`、`profiles/`、用户历史、工作区分组和引用。只有确认可重建的缓存才可丢弃 |
| `$DSH_HOME/data/eidolon/playgrounds.sqlite` | 按[业务存储分工](../../architecture/persistence/README.zh.md)按会话保存任务、实验、方案版本、布局和运行关联。备份时涵盖恢复所需的数据库日志 |
| `$DSH_HOME/eidolon-train/`、`$DSH_HOME/eidolon-infra/` | 保存执行单、划分、输入版本、提交标识、回执、结果及非秘密的连接配置。托管授权只保存引用 |
| `/data/projects` | 默认工作目录。保留仓库、未提交文件、上传、笔记、代码、数据集和生成输出。标出临时目录，允许按目录导出 |

**必须在站点存储上验证的假设**

- [JSONL 会话后端](../../../../packages/session/session-persistence-jsonl/README.zh.md)使用会话锁、首次发布的硬链接和追加同步。验证 JuiceFS 挂载在真实 Sandbox 内的 `flock`、硬链接、原子改名、`fsync`、尾部修复、异常退出和跨节点重读。
- [SQLite 后端](../../../../packages/storage/storage-sqlite/src/index.ts)默认使用 WAL。[训练场插件](../../../packages/infra/src/train/playgrounds/index.ts)允许配置日志模式。建议先评估 `journalMode: delete`，验证文件锁、事务提交、断电恢复及反复重挂。仅切换日志模式无法证明存储可靠。
- 训练场数据库还使用 [PID 文件锁](../../../../packages/util/atomic-write/src/index.ts)。它只能判断本机同一 PID 命名空间中的进程。崩溃残留和 PID 复用既可能阻塞恢复，也可能让另一个容器误判旧写入者已退出。必须先取得 [Infra 唯一写入权](../infra/README.zh.md#writer)，再由 DSH 核实残锁归属。无法确认时停止写入并报告，禁止启动脚本批量删锁。

若已确认写入无法在其他节点恢复，应更换受影响的持久后端或存储类型，再开放对应写入能力。定时复制本地 SQLite 文件会遗漏最近提交，也可能得到不一致副本。

<a id="save"></a>
## 保存确认与浏览器状态

**现有差距。** [消息入口](../../../../packages/api/session-controller/src/commands.ts)按 `requestId` 检查重复，调用 `steer` 或 `followup` 后可以返回 `accepted`。[收件箱](../../../../packages/core/agent-loop/src/inbox.ts)已有事件记录，但 [JSONL 写入](../../../../packages/session/session-persistence-jsonl/src/storage.ts)会先缓冲实时事件。[客户端](../../../../packages/client/ui-conversation/src/client/service.ts)也可能在最终响应之前按消息回显清空输入。仅等待 RPC 返回无法证明该消息已跨节点保存。

| 用户操作 | 托管模式的保存条件 | 失败或重连 |
| --- | --- | --- |
| 编辑草稿、批注和需跨设备保留的偏好 | 将内容与版本写回 Host。[草稿存储](../../../../packages/client/ui-conversation/src/client/stores.ts)当前使用 `localStorage`，换实例域名或换设备无法依赖它 | 保留待同步状态，冲突时保留双方内容。离线未送达字节不显示已保存 |
| 粘贴、上传附件和生成文件 | 复用[持久附件](../../../../docs/subsystems/attachment.zh.md)。先存原件并校验，再存引用。为[浏览器持有的草稿附件](../../../../packages/client/ui-conversation/src/client/input/hub.ts)补充持久暂存与恢复，区分临时凭证和文件 ID | 只发布完整文件。传输中断允许重试，凭证过期可重新申请。草稿仍引用的文件不能随上传凭证清理 |
| 发送、插话、排队或修改队列 | 会话事件包含稳定请求标识并完成 `session/flush`，关联附件和必要索引可恢复，且底层满足持久写入条件，才确认已保存 | 回显可更新界面，保留可重试副本直至持久确认。超时按原 ID 查询，重复请求也必须核实持久性 |
| 创建任务、审批或执行有副作用的操作 | 保存任务 ID、输入版本、目标、授权范围、决定和阶段后才交给执行器。跨数据库和文件的操作保留核对所需标识 | 配额不足、只读、写入或同步失败时阻止依赖操作，明确未完成项并允许重试。禁止静默写临时盘 |

增量输出按已保存的位置恢复。区分输入已接收、已持久保存、远端已接单和执行完成。业务写入与存储同步的分工见 [Infra 同步语义](../infra/README.zh.md#sync)。

<a id="lifecycle"></a>
## 应用就绪、活动与停止

DSH 通过受保护的应用通道向 [Studio Service](../README.zh.md#service) 报告就绪、活动和保存结果。双方核对 Studio ID、Sandbox ID、启动代次和调用身份，拒绝迟到或重复生效的操作。这是应用内部的协作方式。Infra 只处理[通用探针、同步、终止和回收](../infra/README.zh.md#runtime)，无需理解 DSH 数据域或执行退出回调。

| 信号 | DSH 必须确认的事实 |
| --- | --- |
| 就绪 | 原卷和版本匹配，写入权有效，数据可读写，认证已启用，会话和训练场数据库正常，必要插件可用。[训练场服务](../../../packages/infra/src/train/playgrounds/index.ts)遇到 `FileLockError` 时可以只告警并让其他服务启动，因此要实际检查训练记录域，明确报告损坏或缺失 |
| 活动 | 区分用户操作、本地模型调用、工具和子进程、未同步内容、待审批、仅远端执行。持久化后等待人工决定或远端任务本身无需保持本地实例运行 |
| 停止中 | 停止接单并提示本地中断，保存队列与检查点，停止本地执行和远端跟踪，排空会话、附件和文件写入，关闭数据库。成功后保持停写，等待 Infra 同步和释放 |
| 保存失败或强制退出 | 正常停止失败时指出未完成项，允许重试。硬超时、崩溃或失去写入权时不能依赖退出回调。下次检查最后确认点和未决副作用 |

<a id="tasks"></a>
## 任务状态与恢复

| 停止时的工作 | 重启后的处理 |
| --- | --- |
| 已持久化的排队消息、待审批或尚未提交的任务 | 从会话和训练记录恢复顺序、输入版本及决定，保留取消记录。重新核对权限和时效。原批准范围外的操作需再次确认 |
| 本地 Shell、工具调用、模型生成 | 保存已写入的阶段、产物和回执，标记中断。只有具备可验证检查点的任务可以续跑。外部写入结果未知时先查原操作 |
| [定时指令](../../../../packages/schedule/schedule/README.zh.md) | 保留定义和目标。Host 停机时无法准点投递，重启后重复任务按原语义只补最近一次。需离线准点执行的作业必须事先独立委托给 Infra，不增加 Studio 调度器 |
| 已部署的训练、报告或服务 | 停机只结束本地跟踪。按各自的 Infra 生命周期运行。重开续查，取消和释放须单独发起并取得确认，不能因失联就报告已停止 |

**训练提交后断线的处理**

1. [启动器](../../../packages/infra/train/launch.py)已有执行单、`.submitting` 中的随机 `nonce`、`.app`、`.call` 和本地结果记录。托管模式须在 `deploy` 或 `spawn` 前确保持久记录可恢复，保留站点、主体、工作空间、环境、运行 ID、输入版本和目标卷 ID。
2. [远端函数](../../../packages/infra/train/job.py)在处理前将 `receipt.json` 写入具名卷并提交，持续记录 `state.json`，最后保存 `result.json`。将应保留的模型、报告、预测和日志也写到受保护目标，校验版本、路径与摘要。运行时返回值和临时日志会过期。
3. [运行跟踪](../../../packages/infra/src/train/runs.ts)区分 Host 退出和主动取消，`resume` 只续查。已知调用 ID 时查询原调用，丢失响应时用匹配的 `nonce` 和回执找回调用 ID。临时结果过期时核对长期卷。无回执、身份不符或释放未确认时标为待核对，不重提、不推断成功。
4. 验证从原会话[恢复运行](../../../packages/infra/tests/run-recovery.spec.ts)。托管模式还要核对无人打开原会话时[报告](../../../packages/infra/src/train/reports.ts)和训练的恢复，避免多个标签重复接管。

<a id="browser"></a>
## 浏览器身份与 Web 入口

**入口地址。** 用户访问 Studio Service 提供的独立域名。每个 Studio 隔离浏览器来源，重建实例只更换后端地址。[Web 监听器](../../../../packages/bundle/web-app/README.zh.md#public-deployments)绑定具体 IP 和端口，显式设置 `--public-url` 和 `--trusted-host`。镜像可让 DSH 只监听本机回环地址，由镜像内的入口进程接收 Connect 流量。外部访问地址在启动前已知，Connect 地址待 Sandbox 存活后再由 Studio Service 获取。

**代理与来源校验。** [Infra 路由](../infra/README.zh.md#browser)转发的是 Connect 域名，DSH 的 [Host 与 Origin 校验](../../../../packages/client/connection/src/api-request-trust.ts)要求二者匹配。Studio Service 校验浏览器来源、会话、实例归属与当前授权，删除外部伪造的身份头，保管端口令牌。镜像入口只在验证了服务签发的短时证明后，按本代已配置的公开域名恢复 Host 并保留对原始 Origin 的检查。域名不符、直连或只有端口令牌时拒绝访问。禁止关闭来源检查或盲信转发头。

**托管认证插件。** [认证接口](../../../../packages/client/connection/src/rpc.ts)同步返回已有 `PeerScope`。异步会话复核由 Studio Service 处理。DSH 使用受信任公钥在本地验证签发方、受众、主体、工作空间、Studio、实例代次、来源和时效，映射到预先建立的授权 Peer。`user_metadata` 不作身份证明。登录态失效、运行授权撤销或实例替换时关闭相关 Peer 和长连接，重连重新核验。HTTP、WebSocket、文件上传和下载都需覆盖。

[认证注册表](../../../../packages/client/connection/src/authentication.ts)按顺序采用首个通过的提供方。仅增加新插件会留下其他登录入口。托管 [Web 配置](../../../../packages/bundle/web-app/cordis.patch.yml)须关闭默认启动令牌、凭据 URL 输出、自动开浏览器和[二维码配对](../../../../packages/client/remote-connection/README.zh.md)等替代入口，包含对应的服务端处理。前端隐藏按钮不足以限制访问。

<a id="delegate"></a>
## 代表用户调用 Infra

**现有差距。** [CLI 登录](../../../packages/infra/python/eidolon_cli/auth.py)使用独立的 SDK 令牌流程和站点凭据文件。[站点初始化](../../../packages/infra/python/eidolon_cli/site.py)过滤大多数 `MODAL_*` 变量，重新指定配置和 profile。[身份核对](../../../packages/infra/train/identity.py)使用站点、名称和可能为空的默认环境。仅注入环境变量无法安全复用网页 Connect。

- 托管模式从 Studio Service 查询[授权状态和可用范围](../infra/README.zh.md#oauth)。审批、执行单和续查使用稳定主体、工作空间及目标环境 ID。每次操作显式指定目标。变更站点、主体、接收方或用途时重新确认。
- DSH 保留执行单、状态和结果逻辑，向 Studio Service 提交有明确用途的模型调用、查卷、交付输入、部署、查询及取消请求。服务端核对身份、代次、目标和操作后选择 SDK、模型网关或[适用的客户 REST](../infra/README.zh.md#api)。只有 Studio Service 可以使用 Runtime 授权管理实例。DSH 工具和用户代码无权取得或借用该授权。
- 只传获准的文件或分片，保留输入摘要和接收范围。任意脚本无法使用该路径时明确提示限制，禁止退回共享密钥、本地账号或通用签名代理。用户 Python 仅在获准的隔离环境运行。浏览器、Shell、镜像、日志和个人卷均不保存平台长期凭据。
- 分开展示模型和计算授权。撤权或过期时停止相应新调用，保留历史、订单和产物引用。重新授权后核对原目标与状态。不得把“无法访问”显示为“无任务”。

<a id="checks"></a>
## 恢复与访问核验

以下是方案成立的条件，现有单元测试不能代替真实部署验证。

| 场景 | 必须观察到的结果 |
| --- | --- |
| 写入后立即强杀，在另一节点、域名和浏览器重启 | 已保存的分支、排队消息、草稿附件、训练记录版本、审批和用户文件可读。未确认项不会误报成功，数据库和会话日志一致 |
| 卷满、失锁、残锁、迁移中断或数据库局部损坏 | 不自动初始化、不继续有副作用的工作、不误报就绪。可以从兼容恢复点打开原件 |
| 提交回包丢失、临时结果过期、撤权后重连 | 只续查一次原任务。恢复结果或明确待核对，停止本地跟踪不会取消独立作业 |
| Studio 域名不变但 Connect 地址已更换，或尝试伪造身份、重用旧入口、默认令牌和二维码 | 新实例的正常请求通过。旧代次、错误 Origin、未经 Studio Service 验证的 API、上传和 WebSocket 都被拒绝。工作目录、工具输出、模型上下文和日志中无平台长期秘密 |
| 在 gVisor 内运行[受限命令](../../../../packages/sandbox/sandbox-local/README.zh.md) | 验证原生模块、`bwrap` 和 Landlock 的实际支持与强制级别。无法达到所需隔离时报告不可用，禁止自动放宽策略 |
