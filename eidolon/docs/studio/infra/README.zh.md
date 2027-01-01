# Eidolon Studio 的 Infra 需求与改造分析

[English](README.md) | 中文

[架构总览](../README.zh.md) · [DSH 需求与改造分析](../dsh/README.zh.md) · [执行与交付](../../infra/README.zh.md) · [桌面 Connect 协作清单](desktop/README.zh.md)

## 概要

**Infra 提供所有应用都能使用的资源和策略，Studio Service 负责产品编排。** 现有原语能支持按需启动、挂载和重连。建议优先在逻辑 Volume 上补齐删除保护与独占写入，验证同步和故障恢复。普通 Sandbox Connect、OAuth 授权模型及过期回收规则保持兼容。

本文依据 `eidolon-infra-core` 的 `v0.9.1` 实现。`internal/` 相对于该仓库的 `controlplane/`，控制台位于 `eidolon-infra-dashboard/apps/customer`。以下新增策略、字段和接口均为评审建议。

| 范围 | Infra 已有能力 | 建议归属与取舍 |
| --- | --- | --- |
| 控制台与运行 | 登录、团队、环境、App、Image、Sandbox、任务管理、调度与计量 | 控制台提供入口。Studio Service 保存绑定、协调启停、管理版本和规格。Infra 不保存 Studio 业务状态 |
| 持久化 | 具名 Volume v2、挂载、同步、用量、临时对象回收 | Infra 提供可选的通用卷策略，复用现有释放检查。DSH 保证工作内容持续保存 |
| 备份 | 文件访问、Sandbox 快照 | Infra 可扩展通用卷备份和新卷恢复。Studio 决定备份时机、关联清单和恢复校验 |
| 接入与授权 | OIDC、Sandbox Connect、网页应用 OAuth、SDK、模型网关 | Studio Service 负责应用会话、代理和凭据。只有多应用共同需要时才扩展统一会话交接、默认环境策略或可撤销端口访问 |

## 目录

- [控制台与资源绑定](#binding)
- [Modal SDK 与 Infra REST 的选择](#api)
- [镜像分发](#image)
- [回收与删除保护](#retention)
- [唯一写入者与代次交接](#writer)
- [同步与保存保证](#sync)
- [备份、恢复与导出](#backup)
- [实例启停和空闲判断](#runtime)
- [Sandbox Connect 与浏览器会话](#browser)
- [OAuth Connect 与资源委托](#oauth)
- [规格、权益与计量](#capacity)
- [需要联合验证的保证](#checks)

-----

<a id="binding"></a>
## 控制台与资源绑定

**控制台负责首次授权所需的用户操作。** 沿用 `internal/server/rest_environments.go` 的客户接口创建专属受限环境，普通成员默认 No Access，关闭匿名入口。`internal/authz/grant.go` 没有授予网页应用创建、管理或删除环境的权限。控制台可引导用户选择已有且归属已核实的环境，应用不得自动认领同名环境。

**Studio Service 持有[产品绑定](../README.zh.md#service)。** `default_workspace_id` 可能是用户加入的工作空间。根据已认证主体、工作空间角色和允许访问的环境核实归属，无法核实时不开通。按 `internal/authz/schema.zed`，所有者和管理员仍可管理受限环境。转让工作空间、变更成员权限或放宽环境访问后要重新核对，未确认前暂停接入。团队规则完全沿用 Infra。

<a id="api"></a>
## Modal SDK 与 Infra REST 的选择

`docs/adr/0001-modal-wire-protocol.md` 和 `docs/adr/0004-console-rest-api.md` 允许 Infra 在 Modal 线协议之外提供客户 REST。**SDK 已覆盖的资源操作优先用 SDK，协议外的通用管理能力直接由 Infra 提供。** 同一资源也可以有供控制台使用的 REST 入口。两种入口共用业务函数、权限和审计。

| 调用方与目的 | 首选入口 | 范围 |
| --- | --- | --- |
| 控制台用户管理资源 | 现有客户 REST `/api/v1` | 环境、卷、文件、任务、指标、停止和授权管理。用户通过浏览器会话操作，浏览器无需 SDK Key |
| Studio Service 编排实例 | OAuth Connect + 官方 SDK | 查找或创建 App、解析 Image、核对卷 ID、创建和终止 Sandbox、签发端口令牌。客户 REST 尚无完整的 Sandbox 创建及 Connect 签发流程，无需为 Studio 复制 |
| 用户管理协议外的存储能力 | 扩展客户 REST，方案待审 | 卷策略、备份、恢复到新卷。保留现有 SDK 默认行为，已选策略约束所有实际操作 |
| 应用服务端确需读取策略或发起备份 | 仅对获准操作增加应用认证，方案待审 | 限定客户端、主体、工作空间、环境、资源和动作。没有对应授权时由控制台用户完成，应用不得代用浏览器 Cookie |
| 打开 Studio、应用空闲判断、换规格、升级、DSH 就绪和保存 | Studio Service 自己的应用接口 | 调用上述资源操作。Infra 不添加 `/studio/*`、Studio 专用 Scope 或工作台调度器 |

### 以卷策略为例

沿用 `controlplane/api/openapi/customer.yaml` 中的集合路径 `/api/v1/workspaces/{workspace_id}/environments/{environment_id}/volumes`。下表是候选设计，现有创建、查询接口尚无这些策略字段。

| 操作 | 建议行为 |
| --- | --- |
| `POST` 集合 | 扩展 `createVolume`，可选 `deletion_protection` 和 `write_mode`。控制台用户首次创建主卷时原子设置 `true` 与 `exclusive`。未指定沿用普通具名卷和共享写入 |
| `GET …/{volume_id}` | 扩展 `getVolume` 返回生效策略。只有确有诊断需求才增加占用状态，查询结果不能代替挂载时的原子检查 |
| `PATCH …/{volume_id}/policy` | 新增通用策略管理操作，校验策略版本，拒绝并发覆盖和带冲突的模式切换。解除保护或放宽写入策略需要独立权限、确认和审计 |
| 备份与恢复 | 若提供原生能力，按卷发起异步备份、查询结果、恢复到新卷。备份对象保存在源卷级联删除范围之外 |

**不能把 SDK 凭据直接用于控制台 REST。** `internal/server/httpserver.go` 的 `authenticateREST` 对普通客户路径要求浏览器会话，`/api/v1/connection/` 现有入口使用模型访问令牌。模型令牌、Sandbox Connect 令牌和 OAuth 刷新令牌都不能充当通用 REST Bearer。

**最小的应用侧扩展。** 卷策略由有权用户在控制台配置。Studio Service 若需在启动前核验主卷，仅为 `getVolume` 增加服务端应用认证。沿用 `internal/server/rest_volumes.go` 的环境和卷归属检查，以及 `VolumeGetById` 的 `volume.read` 校验。Studio Service 使用 Runtime 授权查询绑定的卷 ID，核对生效策略。无法核实时暂停启动，禁止根据浏览器传参推断策略已生效。策略变更仍由有权用户确认。

即使暂时只开放给第一方应用，也在客户 OpenAPI 中逐项声明认证方式。复用 `internal/auth/grant.go` 的应用签名和授权校验逻辑，定义 REST 专用受众，按 `internal/authz/grant.go` 核对主体、当前权限和授权环境。未映射动作默认拒绝。自动备份和权益查询按实际需求单独授权。

**实现约束。** 在同一控制面维护客户 OpenAPI 和版本。REST 与 gRPC 使用同一主体解析、授权、资源服务、配额、计量和审计，错误沿用 `application/problem+json`、稳定的 `reason` 和请求关联号。收费或签发凭据的 POST 按 ADR 使用 `Idempotency-Key`。通过授权对照、并发重试和多副本测试核对两种入口。应用不得直接访问员工接口、控制面内部监听、数据库、集群或卷文件服务。

<a id="image"></a>
## 镜像分发

**首选现有路径。** 接收 [DSH 发布清单](../dsh/README.zh.md#image)，通过 `Image.from_registry` 从可访问的 OCI 仓库按不可变摘要导入，复用 Image 构建、缓存和解析。区分源摘要、Infra 生成的 Image ID 和最终运行摘要。`internal/server/imagenames.go` 中的普通镜像名称有工作空间范围。不能假设一个工作空间发布的名称全站可见。新工作空间可复用相同源版本，在本空间解析和缓存。

`tests/compat/test_image.py` 有从标签导入的用例，仍需实测站点的摘要引用、私库拉取权限、架构和镜像启动命令。Sandbox 可用镜像默认命令或显式入口启动受支持的 Web profile。引用仍有效时保留镜像或确保能从固定摘要重新取得。拉取失败不改用浮动标签或官方镜像。

**有条件的改造。** `internal/images/definition.go` 的 `Shareable` 对基础镜像依赖、构建上下文、Secret 和卷有限制。`internal/server/endpoint_recipes.go` 校验专用端点 Server 和依赖，`internal/store/endpoint_recipes.go` 可以让多个工作空间共享受审镜像的清单。只有普通导入无法满足站点发布要求时，才抽出通用的受控镜像发布逻辑，限制平台发布权限，排除用户挂载、秘密和快照。不得伪造端点配方或直接写镜像表。

<a id="retention"></a>
## 回收与删除保护

**正常回收可以原样保留。** `internal/reaper/reaper.go` 调用 `internal/store/objects.go` 的 `DeleteExpiredEphemeral`，同时匹配 `ephemeral` 和心跳过期。`internal/store/migrations/20261226061200_init.sql` 中 Volume 归属环境，`ephemeral` 默认为假。给 `studio-data` 创建具名、非临时的 Volume v2。App、Sandbox 到期和卷的存续分开处理。无需续卷心跳或修改全局 TTL。

**显式删除仍会丢数据。** `internal/server/volumes.go` 的 `VolumeDelete` 允许删除挂载中的卷。`internal/store/environments.go` 与 `internal/store/workspaces.go` 已在删除父资源前调用 `releasedObjects` 检查活跃或未释放的后端。全部停机后，删除父资源仍可级联删除卷，`volume_deleted` 等触发器会安排文件清理。

建议给逻辑卷增加可选的 `deletion_protection`，默认关闭。适用于模型权重、数据集、Notebook 和数据库等长期数据。Infra 只检查卷策略，无需查询产品绑定，也不增加永久卷类型。

- 保护开启时，直接删卷、删除父环境或工作空间都应在同一事务内检查并拒绝，覆盖 REST、SDK、运维和账户清理流程。停机、撤权、长期不活跃、降档、欠费或删除 App 都不改变保护状态。
- 解除保护由有权用户单独确认，普通 `contributor` 不自动具备该权限。展示影响、导出和备份处置选项，解除后仍按原流程授权、删除并审计。卷内文件仍可按权限修改和删除，防误删无法替代备份。
- Studio Service 在提交前核对训练、报告卷的保护或指定获准的持久归档。执行方在 Studio 离线时也要保存并校验原件。引用或临时链接不算长期副本。

<a id="writer"></a>
## 唯一写入者与代次交接

站点使用 JuiceFS。`internal/volumes/mount.go` 在环境级共享 `ReadWriteMany` 的持久卷声明，各卷按 ID 对应子目录。`internal/server/sandboxes.go` 的 `sandboxVolumes` 解析挂载并检查读写权限。建议在逻辑卷上增加可选 `write_mode`。默认 `shared` 允许共享写入，适合多机训练。`exclusive` 允许同时至多一个写入实例，适合 Studio、Notebook 和数据库。保留底层共享存储。

`sandboxes_live_name` 只对 `finished_at IS NULL` 的 `(app_id, name)` 唯一。Sandbox 已结束时，旧后端可能还在同步或删除。`internal/router/router.go` 和 `internal/store/sandboxes.go` 另行记录 `backend_released_at`，客户任务详情 `internal/server/rest_tasks.go` 也有该字段。`finished_at`、未找到同名实例和控制面租约到期均不足以交接写入权。

1. Infra 在授予实际写入权时按卷 ID 原子检查占用。覆盖不同 App、Sandbox、Function、镜像构建、文件上传、复制和删除。已有写入者时拒绝其他写入，返回可识别的占用原因。只读导出仍需校验权限和一致性。独占写入不决定谁有权访问空闲卷，访问资格仍由环境权限控制。
2. Infra 复用后端释放判断，按具体写入者确认旧挂载不能继续写入。`releasedObjects` 已区分启动前取消且从未占用后端的任务，这种情况不能无限等待释放时间戳。网络分区时无法确认旧写入者已隔离就拒绝新写入，租约过期本身无法关闭文件句柄。
3. Studio Service 按绑定串行启停并核对代次。收到占用结果时等待、有限重试或提示恢复，禁止新建空卷绕过。DSH 获得写入权后再核对[本地锁与数据一致性](../dsh/README.zh.md#storage)。应用无需复制 Infra 的后端释放判断。

<a id="sync"></a>
## 同步与保存保证

| 现有代码 | 能确认的语义 |
| --- | --- |
| `internal/containers/volumes.go`、`internal/router/volumes.go` | `CommitVolumes` 对挂载路径执行 `sync -f`。本站 `Sandbox.reload_volumes` 对有可写挂载的运行实例执行同步。共享文件系统没有可供选择的整卷历史快照 |
| `internal/server/function_volumes_commit.go` | `VolumeCommit` 面向当前函数任务等执行上下文的挂载，不能直接当作普通 Sandbox 中 DSH 的事务提交接口 |
| `internal/router/backend.go`、`internal/router/volumes.go` | 删除前仅对符合条件、仍在运行的后端尝试 `finalCommit`。失败记录警告后继续回收，节点丢失时可能没有最后一次同步 |

**正常保存。** [DSH 排空业务写入](../dsh/README.zh.md#save)并完成必要的文件同步，Infra 明确承诺并验证哪些成功返回足以保证其他节点读回。后台同步不能替代应用确认。实测若需要额外同步，优先封装已有操作并向调用者返回结果。若存储本身无法兑现，改用满足要求的持久后端。

**正常停机。** Studio Service 等待 DSH 排空写入并关闭数据库，在 Sandbox 存活时检查挂载同步结果，再通过 SDK 终止。失败时报告未完成并允许重试。保存与释放分别记录。Infra 保留原有硬时限和 `finalCommit` 行为，无需引入 DSH 专属的保存协议。

<a id="backup"></a>
## 备份、恢复与导出

`docs/workstreams/w6-sandbox.md` 说明 `snapshot_filesystem` 不包含挂载卷，也不会保存内存。`snapshot_directory` 逐文件复制，活跃写入时无法保证全树一致。临时快照不能承担用户原件长期保留。

- 建议由 Infra 提供可复用的 Volume 备份、保留策略、导出与恢复到新卷的能力。Studio Service 决定升级前等备份时机并关联主卷、绑定和受管产物清单。DSH 负责停写、数据库一致性和恢复后的业务检查。独立作业记录已发布的不可变产物版本及未完成项。保留数据格式、镜像版本、摘要和最后成功时间。
- 备份版本独立于源卷及父资源的删除范围，按权限保护。备份轮转只影响备份版本。恢复到新卷，核对会话、附件、训练记录、调用和产物引用后显式切换，旧卷继续隔离。主卷缺失时不能用空卷覆盖故障。
- 停机时仍允许有权限的用户查看用量、导出个人数据和已获准的成果。明确最近备份时间、灾难恢复可能丢失的时间范围和恢复耗时目标。单节点故障后的已保存内容恢复与全站灾难后的备份恢复分开验收。

<a id="runtime"></a>
## 实例启停和空闲判断

`internal/server/apps.go` 的 `AppGetOrCreate`、`internal/server/sandboxes.go` 的 `submitSandbox` 和 `internal/server/sandbox_connect.go` 的端口签发逻辑可通过既有 SDK 路径使用。`internal/server/oauth_sdk_test.go` 的 `TestOAuthSandboxCommands` 覆盖委托创建 Sandbox、执行命令、变更授权环境和撤销。命令路由检查授权的行为不能推及已经签发的端口令牌。

| 情况 | Studio Service | Infra |
| --- | --- | --- |
| 并发打开、重连和升级 | 复用同一次操作。校验原资源 ID、版本和代次。超时保留原卷及诊断 | 按资源校验权限、配额和写入占用。返回真实探针与任务状态 |
| 就绪、空闲和正常停止 | 依据 [DSH 应用信号](../dsh/README.zh.md#lifecycle)判断就绪与空闲，提前提示截止时间，协调保存 | 执行资源时限、卷同步与终止。无需解析训练场数据库、会话或审批状态 |
| 通用任务页强停、节点故障、授权失效 | 核对原任务并记录保存是否确认。无法查询时显示未知，不推断释放 | 用户仍可凭现有控制台权限停止任务。按原规则回收，写入权独立交接 |

`controlplane/cmd/eidolon-controlplane/main.go` 的 Sandbox 默认时限是 5 分钟，默认上限是 24 小时。Studio Service 显式申请[建议时限](../README.zh.md#capacity)。WebSocket 和 SDK 命令会影响 `idle_timeout`，浏览器断开时本地子进程仍可能运行。避免另设更短的连接空闲时限或伪造活动。`SandboxWaitV2` 返回执行结果，后续挂载以平台实际准入为准。

<a id="browser"></a>
## Sandbox Connect 与浏览器会话

**普通 Connect 的能力。** `internal/server/sandbox_connect.go` 的 `SandboxCreateConnectTokenV2` 要求 `sandbox.exec`，针对存活实例的一个端口签发地址和令牌。每次签发产生独立地址。需要配置应用域名、签名和路由，完全禁止网络访问的 Sandbox 无法使用此机制。应按站点能力限制出站并关闭匿名隧道。

`internal/routeraccess/connect.go` 和 `internal/approuter/connect.go` 支持签名校验、HTTP、WebSocket 及持续复核。普通令牌是持有者凭据，默认 24 小时，支持 Bearer、`_modal_connect_token` 参数或 Cookie。参数方式会设置同一令牌的 HttpOnly Cookie，转发前剥离令牌。复核主要检查地址、时效和实例存活。`user_metadata` 由调用者填写，不能证明用户身份。令牌不支持单独提前撤销，签发人失权也不会使已发令牌自动失效。

**推荐路径由 Studio Service 代理浏览器流量。** 浏览器只持有 Studio 自己的短期会话，服务端保管端口令牌。这样能保留普通 Connect 的语义，同时让 Studio 控制用户会话、访问域名和长连接。代价是应用后端需要承载文件传输和 WebSocket 流量。

```text
Browser → Studio Service → Infra Application Router → Sandbox ingress → DSH Web
          Studio session   Sandbox Connect            signed request
```

1. 优先将 Studio 登记为现有身份提供方的独立 OIDC 客户端。核对签发方、主体与 Infra 用户 ID 的可信映射，再校验用户选择的工作空间、运行授权和实例绑定。不能仅凭名称、邮箱或跳转参数确定归属。应用会话与控制台 Cookie 隔离。
2. Studio Service 在创建 Sandbox 前确定浏览器域名，实例存活后通过 SDK 取得 Connect 地址和令牌。替换实例时只变更后端映射。每次入口解析核对用户和实例代次。令牌不得进入浏览器、日志、重定向地址或个人卷。
3. 在 HTTP 请求、WebSocket 握手和存量流期间复核授权。`internal/approuter/router.go` 的 `proxyHTTP` 向后端发送 Connect 的 Host。由 [Studio 代理和镜像入口](../dsh/README.zh.md#browser)验证浏览器来源、处理域名映射并验证短时身份证明。旧代次、普通端口令牌直连和匿名隧道均不能绕过此验证。
4. Studio 登出、运行授权失效或实例替换时，停止转发并关闭相应长连接。控制台本地登出不会自然终止独立 OIDC 会话。若要求联动，必须验证统一登出或单独复核上游会话，明确最长失效延迟。无法核验时拒绝续期。

**可选的通用会话交接。** 多个第一方应用需要携带当前工作空间或同步登出时，可在客户接口提供一次性交接。用户会话签发短时授权码，绑定已登记应用、受众、回调地址、主体、工作空间和原会话。应用服务端核销一次并建立自己的安全 Cookie，后续通过会话复核或退出通知失效。只交接身份上下文，资源操作仍需单独授权。无需在票据中写入 Studio ID、DSH 或 Sandbox 端口。若其他产品也需要可撤销的端口会话，再评估把它独立增加为应用路由的可选能力。

<a id="oauth"></a>
## OAuth Connect 与资源委托

**沿用现有授权。** `docs/adr/0009-web-app-connections.md` 定义网页应用授权码流程。用户选择工作空间和环境，Studio Service 核对 `state`，使用 PKCE 和应用签名完成交换。`internal/auth/grant.go` 对 SDK 请求检查客户端 ID、刷新令牌和每次请求的应用签名。`internal/authz/grant.go` 再按用户当前权限、授权范围和目标过滤。运行授权是首次开通的前提，模型和远端计算按需另行连接。

| OAuth 客户端 | 现有范围 | 资源和限制 |
| --- | --- | --- |
| Studio Runtime | `contributor` | 仅授权给专属受限环境，供 Studio Service 管理 App、镜像、主卷、Sandbox 和端口访问。禁止向 DSH 工具、用户脚本或训练任务转交凭据 |
| Studio Models | `model_invoke` | 指定获准的模型使用环境，换取短期共享 Model APIs 令牌。无 SDK 操作、私有 Server 或专用端点访问权 |
| Studio Compute | 按需申请 `viewer`、`function_invoke` 或 `contributor` | 仅限独立受限计算环境。查看资源和读卷用 `viewer`，调用既有函数及取结果用 `function_invoke`，部署、写卷或取消才申请 `contributor` |

**分开登记的原因。** `internal/store/oauth.go` 按 `(user_id, workspace_id, client_id)` 保留一条授权。再次同意会替换范围、环境和刷新令牌。同一授权的 SDK 范围合并后作用于选中的所有环境。分开客户端才能独立撤销，避免远端计算权限覆盖个人卷。`contributor` 还可执行 Sandbox 命令、删除卷和部署能使用目标 Secret 的代码，因此应核对完整授权集合，拒绝越界选择。应用操作白名单不能替代 Infra 的环境权限与卷保护。

**目标隔离。** OAuth 默认环境按名称查找或用 `EnvironmentAccess{}` 创建后加入授权，无法保证受限。优先[由控制台创建受限环境](#binding)并按 ID 绑定。若多个应用需要自动创建，才考虑让 OAuth 登记声明默认访问策略并由用户确认。`internal/authz/spicedb.go` 的任务身份可访问本环境，跨环境访问要求同一工作空间且双方开放。保持环境受限，按授权交付选定文件，远端作业不得挂载个人卷。

**凭据归 Studio Service。** 在 Sandbox 外加密保管应用侧刷新令牌与签名私钥。Infra 授权记录只保存令牌摘要。对 [DSH 托管调用](../dsh/README.zh.md#delegate)复核可信实例身份、代次、主体、操作和目标，按客户端选择凭据，审计实际用户与应用。不得转发任意 SDK 请求、提供通用签名或在凭据进程中执行用户脚本。

相邻仓库 `eidolon-infra-ml-agent/eidolon/server/connect/` 的 `browser.server.ts`、`provider.server.ts` 和 `service.server.ts` 提供回调绑定、凭据保护、身份核对、并发刷新与撤销的示例。现有实现侧重模型授权。多个应用需要时可提取应用侧 Connect 客户端库，Infra 保留服务端协议和授权判断。

**撤销。** 应用收到通知后立即停止受影响的新调用。`internal/server/oauth.go` 的 `Introspect` 能核对令牌是否有效，目标环境要另查当前授权并在资源调用时重新校验。SDK 认证有短期缓存，需测量撤权延迟。Runtime 授权失效后仍可通过控制台任务页强停，模型与计算授权单独处理。已有远端任务按自身生命周期运行，重新获权后核对原调用。

<a id="capacity"></a>
## 规格、权益与计量

[Studio Service 管理产品规格](../README.zh.md#capacity)，按规格 ID 解析 CPU、内存请求与限制，启动和改配时重新核对用户选择，记录实际分配。Infra 只校验通用权益、资源上限、配额与容量，并负责计量。若 SDK 缺少应用需要的权益查询，可按[客户 REST](#api)公开受权的资源限制，返回通用限制和拒绝原因，避免在 Infra 固化 Studio 档位或价格。付费升级改变可用配置，降档不影响数据保留。

运行时长和实际资源状态、远端训练或常驻服务、共享模型调用、存储用量分别来自 Infra。卷用量可沿用 `internal/server/rest_volumes.go` 的后台统计，显示测量时间。停止 Studio 不代表其他费用归零。没有价格依据时不推算账单，降档不删除用户数据。

<a id="checks"></a>
## 需要联合验证的保证

这些条件需与 [DSH 恢复核验](../dsh/README.zh.md#checks)一起在真实站点验证。

| 场景 | 预期结果 |
| --- | --- |
| 控制台创建受保护卷，经 SDK 挂载或删卷，再从父级删除 | 通用策略跨入口生效，授权和审计一致。无权修改策略的应用不能解除保护。未启用策略的普通资源行为不变 |
| 初始化断线、同名资源、并发打开、服务重启 | Studio Service 恢复原绑定，未重复创建或错误认领。多标签页只使用一个 Host |
| 旧实例已结束但未释放、网络分区、外部写卷 | 旧写入者仍可能工作时，新写入者和旁路写入均受阻。释放确认后在另一节点读回已保存内容 |
| 长期停机、强停、撤权、降档、父级删除、备份恢复 | 计算可正常回收。受管原件仍在，意外级联被阻止。独立恢复点能恢复绑定和全部已保存引用 |
| 控制台 Cookie、模型令牌或端口令牌误用于应用 REST，或请求其他环境 | 拒绝错误凭据和越权调用。应用身份只可执行明确授权的资源操作 |
| 旧地址直连、Studio 登出后仍有 WebSocket、控制台单独退出 | 代理拒绝绕过并关闭失效连接。单独核验统一登出的传播时间。启用交接时拒绝授权码重放 |
| 重新同意、缩减环境、撤销 Runtime 或 Compute、任务在途 | 限制新调用，关闭失效的实例访问，控制台可独立强停。分开的授权互不覆盖，原作业可重新核对 |
| 私库访问失败、升级失败、改配、额度不足 | 不加载错误镜像、不覆盖原卷、不静默换档。用户可以重新选择或导出，保留可恢复版本 |
