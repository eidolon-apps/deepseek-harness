# Studio 欢迎页、模型和算力

[English](README.md) | 中文

[本机打包](../implementation/README.zh.md) · [适配清单](../compatibility/README.zh.md) · [Infra 协作](../../infra/desktop/README.zh.md)

## 概要

**Preview 0.3.0 允许先在本机使用。** 对话模型由用户配置。需要远端算力时，在 Infra 插件中登录。没有 Studio 账号要求，登录 Infra 不会添加模型或开启自动使用算力。

## 目录

- [从预览版升级](#upgrade)
- [入口和授权](#access)
- [站点配置](#site)
- [隔离验证](#checks)

-----

<a id="upgrade"></a>
## 从预览版升级

[品牌插件](../../../../brand/client.js)在 `settings.onboarding` 中显示一次欢迎页。选择后记住结果。已有凭据时可跳过，凭据重置后优先展示恢复提醒。项目、会话和模型配置仍在原 Preview 目录。

原先仅通过 DeepSeek 账号或专用路由使用模型的用户，请在“设置 → 模型 → 添加模型提供商”选择 `deepseek` 或其他提供商，检查密钥来源和计费方。旧登录不会转换为密钥。原实验的共享模型入口和 `studio-connect.json` 不再生效。若曾授权实验站点，请在该站点核对并按需撤销授权。

**训练场记录。** 打包时所选的 Infra 插件版本决定训练场读取哪些记录。升级前请核对[插件迁移说明](../../../../../docs/upgrade-guide/v0.4.0-alpha.1/eidolon-playground/guide.zh.md)，在原版本检查进行中的作业，取回需要的报告、数据和模型。

<a id="access"></a>
## 入口和授权

| 欢迎页操作 | 结果 |
| --- | --- |
| 先在本机使用 | 进入工作台，可查看项目和训练场。发送对话前先配置模型。 |
| 配置自己的模型 | 打开原生模型设置。DeepSeek、Anthropic 和 OpenAI 共用提供商表单。请求发往所选服务，由对应提供商计费。 |
| 连接 Eidolon Infra | 打开插件账号页。登录和自动使用算力都需要用户操作，已有任务不会因关闭页面而停止。 |

[产品配置](../../../../brand/cordis.patch.yml)关闭 DeepSeek 专用账号、通知、推理和搜索插件。保留普通提供商和 HTTP 抓取。应用不再维护单独的连接页、模型列表或凭据解析器。

**会话数据。** 通用设置不再显示 DeepSeek 会话导入和日志上传开关。Studio 默认配置停用导入接口、向 DeepSeek 请求附加会话日志和子代理标头的插件，以及反馈日志导出插件。旧版保存的上传偏好不会启用这些插件。已有本地会话仍可使用。若选择 DeepSeek 作为模型提供商，推理所需的消息和上下文仍会发给它。自行添加插件或修改配置时需另行核对数据流向。

<a id="site"></a>
## 站点配置

在“插件 → Eidolon Infra”核对 SDK 站点，再按[插件说明](../../../../packages/infra/README.zh.md)登录。工作空间授权、自动使用、退出和切换站点由插件管理。SDK 站点与插件更新地址相互独立。

<a id="checks"></a>
## 隔离验证

按[本机验证](../implementation/README.zh.md#checks)检查三个入口。独立运行 `pnpm -C eidolon run test:studio-connect`，在回环地址检查浏览器授权、PKCE、拒绝、撤销和账号隔离。[实验会话](../../../../studio/connect/session.mjs)和[服务原型](../../../../studio/connect/broker.mjs)均不随桌面端交付。
