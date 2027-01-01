# Studio 桌面算力与独立 Connect 实验

[English](README.md) | 中文

[Infra 架构](../README.zh.md) · [桌面行为与配置](../../distribution/connect/README.zh.md)

## 概要

**Preview 0.3.0 仅使用插件的算力账号。** 现有站点提供可信 SDK 地址、控制台登录、工作空间和令牌撤销即可。上线前验证登录、退出、权限失效及自动算力默认关闭。无需提供共享模型、登记 Studio OAuth 客户端或部署中转服务。下文仅记录未来实验如需上线的条件。

## 目录

- [实验所需的平台能力](#infra)
- [Studio 服务端职责](#studio)
- [联合验收](#checks)

-----

<a id="infra"></a>
## 实验所需的平台能力

以下路径相对于 `eidolon-infra-core`。优先使用 `docs/web-app-connect-guide.md` 和 `docs/adr/0009-web-app-connections.md` 已有机制。

| 负责人 | 交付物 | 验收条件 |
| --- | --- | --- |
| 身份与控制台 | 客户 Keycloak、注册、短信验证和登录后返回同意页 | 新用户、已有用户和仅加入团队的用户都能继续原授权。核对短信、限流和测试开关。授权前展示真实付费工作空间。 |
| 平台运营 | 每个站点分别登记 Studio Models 与 Studio Compute，提供 `client_id` 和 `kid`，只接收各自的 RSA 公钥 | 两个客户端分别允许同一固定回调 `https://<Studio 服务域名>/connect/callback`。开发、预览、生产分开。生产用真实 TLS 和独立密钥。 |
| 模型服务 | 确认可用网关地址，上架支持工具调用的对话模型，配置额度和计量 | `model_invoke` 返回模型令牌和受信任的 `model_base_url`。验证 `/v1/models`、流式对话、工具调用、超额及用量归属。按模型条目 `id` 调用。 |
| 计算与权限 | 准备专用受限训练环境，核实成员权限与环境隔离 | `contributor` 允许部署、执行和写卷。只批准一个经核验的训练环境。共享模型授权不能执行 SDK 操作。不得把主卷、敏感 Secret 或其他项目带入环境。 |
| 控制面 | 验证续期、查询、撤销通知和实际生效时延 | 同一用户、工作空间和应用再次授权会替换旧授权。第二台设备重新连接时，旧凭据必须停止使用，界面提示重新授权。 |

**可选平台改造。** 若要绕过 Studio 服务直接连接，需要 Infra 单独支持原生公开客户端、回调或设备授权、设备级撤销与受限 SDK 访问。当前网页协议要求 `private_key_jwt`。不要将共享密钥放进安装包，也不要自动退回普通 SDK 令牌。

<a id="studio"></a>
## Studio 服务端职责

[本机联调处理器](../../../../studio/connect/broker.mjs)由运营方提供 `origin`、`infra`、`models` 三个源和 `clients.models`、`clients.compute` 两组 `{ id, kid, key }`。`key` 为独立的 RSA 私钥对象，至少 3072 位。监听器和密钥供应由部署方管理。应用签名、PKCE、浏览器 Cookie 和一次性状态在服务端处理。应用只获得内存票据及调用共享模型的短期令牌。

| 接口 | 用途 |
| --- | --- |
| `POST /connect/start`、`GET /connect/go` | 按资源创建五分钟待授权记录。浏览器链接与桌面票据分离。 |
| `GET /connect/callback`、`POST /connect/poll` | 核对浏览器和状态，签名交换授权码。桌面凭票据收取授权结果。 |
| `POST /connect/access` | 服务端用刷新令牌和新签名换取模型访问权限。仅允许模型授权。 |
| `POST /connect/cancel`、`POST /connect/revoke` | 取消等待或撤销指定连接。保留另一项授权。 |

**禁止直接公开联调处理器。** 单进程内存票据最长八小时，进程重启会丢失。上线前由 Studio 补齐设备绑定与浏览器同意核对码、限流、会话存储和过期回收、加密保管、密钥轮换、审计脱敏、主动撤权通知与查询兜底。日志禁记浏览器链接、票据和 OAuth 凭据。

**云训练交接。** Studio 在服务端用官方 SDK 的 `from_oauth_credentials`。派发前重新核对用户、工作空间、授权、受限环境 ID、文件范围、费用确认和幂等提交号。按批准的操作调用 SDK，拒绝通用签名和任意转发。失败时先查询原任务。当前 CLI 令牌和自动计算授权继续单独管理。

<a id="checks"></a>
## 联合验收

先在测试站执行注册、已有会话、拒绝、跨账号、撤销和重复授权。再用无敏感内容的示例验证一轮流式模型请求和账单。最后在明确批准费用后执行最小训练，验证拒绝提交、撤权、断网恢复和不重复计费。当前本机模拟覆盖范围见[桌面验证](../../distribution/connect/README.zh.md#checks)。
