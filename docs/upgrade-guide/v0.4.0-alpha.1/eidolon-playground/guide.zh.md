---
kind: upgrade-guide
description: Eidolon 只保留一种工作单位“试验”，移除训练专用流程和项目选择。
---

# Eidolon 训练场

[English](guide.md) | 中文

## 变更

开发版插件为每个主会话提供一个训练场，其中只有**试验**。训练、比较、试用和最终检验都用 `train_trial` 完成，看数据用 `train_inspect`。其他训练工具、任务书、数据审核页、研究方案卡和内置分类训练已经移除，没有兼容代码。

插件在 `playgrounds.sqlite` 中使用存储域 `eidolon_trials` 格式 1。旧域的记录留在磁盘上，插件不再读取。原有 DSH 对话和远端资源保持原状，旧对话仍能打开，其中的训练记录不再显示在训练场。

`eidolon-train` 的设置同时精简。旧名字不再起作用，启动时也不会提示。

| 旧设置 | 现在 |
| --- | --- |
| `maxExperimentGpus` | `maxGpus` |
| `maxReportBytes` | `maxInputBytes` |
| `reportSeconds`、`holdoutFile`、`trainingByDefault` | 已移除 |

## 迁移

1. 升级前在原环境完成或核查运行中的作业，把需要的数据、报告和模型取回本机。
2. 重新构建并安装插件。按上表修改 `cordis.patch.yml` 和启动补丁中 `eidolon-train` 的设置。
3. 移除对 `train_plan`、`train_brief`、`train_report`、`train_run` 等旧工具以及 `eidolonTraining/followMode`、`eidolonTraining/setMode` 的调用，改用 `train_trial`。
4. 打开一个旧对话，确认消息完整。需要继续其中的工作时，直接在对话里说明，智能体会从已有结果登记或重新测量。
5. 新建会话，确认训练场为空，发送一个请求后试验自动出现。
