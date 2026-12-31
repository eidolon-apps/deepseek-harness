---
kind: upgrade-guide
description: "Eidolon Infra 要求填写 SDK 服务地址，使用本机回环地址时需要重新登录。"
---

# Eidolon Infra 的 SDK 地址和本机登录

[English](guide.md) | 中文

## 变更

可选的 Eidolon Infra 插件接受 SDK 服务地址，可包含端口和末尾的斜杠。旧配置可能包含路径、凭证、查询参数或片段，插件现在会拒绝这些地址。本机回环地址的 HTTP 和 HTTPS 登录也会分开保存。原有本机登录文件保留在磁盘上。

## 迁移

1. 如果在 `cordis.patch.yml` 或启动补丁中覆盖了 `eidolon-infra.config.serverUrl`，请改用 SDK 服务地址，例如 `https://api.example.org:52308`。只有回环地址可以使用 HTTP。
2. 在**插件 → Eidolon Infra** 核对服务器地址并选择**测试连接**。使用回环站点时请重新登录。在原站点控制台撤销不再使用的登录。
3. 核对账号卡显示的工作空间。自动使用算力默认关闭，需要手动开启。
