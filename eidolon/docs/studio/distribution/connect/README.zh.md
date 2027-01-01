# Studio 桌面端欢迎页与 Infra Connect

[English](README.md) | 中文

[本机打包](../implementation/README.zh.md) · [Infra 配合事项](../../infra/desktop/README.zh.md)

## 概要

**Preview 0.2.0 沿用 Infra 的注册和登录。** 桌面端首次打开保留欢迎页。Studio 不收集手机号、密码或短信验证码。使用本机项目和自己的模型无需注册。

## 目录

- [从预览版升级](#upgrade)
- [连接和费用](#access)
- [站点配置](#site)
- [隔离验证](#checks)

-----

<a id="upgrade"></a>
## 从预览版升级

[欢迎页](../../../../distribution/connect/WelcomePage.tsx.in)提供“连接 Eidolon Infra”“先在本机使用”“配置自己的模型”。分别打开设置的连接页、工作台、设置的模型页。选过一次或已有模型配置后直接打开工作台。凭据恢复时保留重置提示。

**从 0.1.0 升级。** 项目、模型密钥和会话留在原 Preview 目录。只用过 DeepSeek 账号的用户需要在“设置 → 模型 → 添加模型提供商”选择 `deepseek` 或其他提供商并配置凭据。旧登录不会转换成密钥或绑定 Infra。原生 API Key 路由兼容已有密钥。选择新路由前核对模型与付费方。

[构建覆盖](../../../../distribution/workbench.mjs)移除桌面端供应商专属的账号菜单、通知、凭据引导、固定排序和推理账号路由。桌面组合停用两条内置 DeepSeek 搜索路径及其专属设置，保留 HTTP 抓取。此版本没有替代搜索服务。

<a id="access"></a>
## 连接和费用

| 入口 | 授权与使用 |
| --- | --- |
| 设置 → 模型 | 自带密钥由对应提供商计费。使用共享模型时，先核对工作空间，再在浏览器批准 `model_invoke`。已授权且支持工具的模型进入选择器。 |
| 设置 → 连接 | 单独授权共享模型或云训练。云训练申请单个专用环境的 `contributor`，包括部署、执行代码和卷写入。操作仅建立委托，当前尚未通过该委托派发任务。 |
| 插件 → Eidolon Infra | 现有 CLI 训练路径独立签发工作空间 SDK 凭据。只在用户主动选择时使用。连接失败不会触发此登录，Connect 也不会打开自动计算。 |

主动连接资源时，浏览器打开配置的 Studio 服务和 Infra 授权页。Studio 收到已授权的账号、工作空间、环境和授权编号。选用共享模型发起请求时，Studio 将模型输入连同所附上下文和工具结果发往配置的模型网关。断开共享模型可移除该调用入口，已发送的请求无法撤回。

连接仅在当前 Host 运行期可用。更换账号前先断开两项连接。退出应用不等同于撤销 Infra 授权。断开不会取消运行中的任务。断开时无法确认远端状态，请在 Infra 控制台的“已连接的应用”核对或撤销。

<a id="site"></a>
## 站点配置

包内不预设公网服务。站点管理员在 `~/.eidolon-studio-preview/eidolon-infra/studio-connect.json` 写入两个可信 HTTPS 源，再点“重新检查”。只填协议、主机和可选端口。下例使用保留域名。`service` 对应 [Studio 服务](../../../../studio/connect/broker.mjs)，`models` 对应 Infra 模型网关。两者均非 SDK 站点或更新源。

```json
{
  "schema": 1,
  "service": "https://studio.example.org",
  "models": "https://models.example.org"
}
```

[桌面 Host](../../../../brand/connect.js)保留内存会话，校验资源、账号和模型地址。渲染层只收到显示状态及单次浏览器链接。未配置时仍可使用自有密钥。服务端原型只适合隔离联调，上线要求见[协作清单](../../infra/desktop/README.zh.md)。

<a id="checks"></a>
## 隔离验证

在仓库根目录运行 `node --test eidolon/distribution/connect.test.mjs`。测试在回环地址使用临时 RSA 密钥，检查浏览器回调、PKCE、拒绝、撤销、混用账号、空目录和错误权限。打包后按[本机验证](../implementation/README.zh.md#checks)操作。探针模拟浏览器授权，真实客户端选择测试模型并接收本机流式响应。未连接生产站点、申请 GPU 或触发计费。
