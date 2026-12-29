---
kind: upgrade-guide
description: "DSH 命令行中的脚本如果绕过了作业确认，内置 Eidolon 客户端会拒绝提交。"
---

# 在 DSH 命令行里直接提交 Eidolon 作业

[English](guide.md) | 中文

## 变更

启用 Eidolon Infra 插件时，智能体以前可以通过脚本调用 `eidolon run`，主对话里可能看不到确认请求。现在，如果智能体的命令行没有把提交操作交给 DSH 审批，内置客户端会在加载作业前退出，退出码为 2。普通终端的使用方式不变。

## 迁移

1. 保留原来的 Python 入口。在给智能体的说明中，把 `./run.sh` 这类脚本命令换成内置 `eidolon` 的完整路径，后接 `run --detach job.py`。
2. 检查主对话中的确认请求。核对作业和算力上限后再允许执行。如果拒绝，作业应保持未启动状态。
