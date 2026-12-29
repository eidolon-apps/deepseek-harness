---
kind: upgrade-guide
description: Eidolon 按会话保存训练记录，取消项目选择。
---

# Eidolon 训练场

[English](guide.md) | 中文

## 变更

开发版插件为每个主会话提供一个训练场。插件使用 `playgrounds.sqlite`，不再读取 `projects.sqlite` 和 `.eidolon/project.jsonl`。原有 DSH 对话和远端资源保持原状。旧对话中可核对的工具回执会显示为只读历史卡。缺少可识别回执的计划、样本和运行控制不会导入。

标准模式下，智能体按需使用训练技能。在首页或已有对话的**＋**中选择**选训练方案**或**添加数据、模型或评测**。训练场在右侧栏。每次训练和模型试用都要单独确认。

插件能读取第 1 到第 3 版 `eidolon_playgrounds` 数据域。首次写入时升级到第 4 版。研究方案可列出工作区材料名称，保存时不会读取或发送文件。升级后旧插件无法打开该域。回退需要保留升级前完整的数据库和私有执行单目录。

## 迁移

1. 升级前在原环境完成或核查运行中的作业，保留需要的数据、报告和模型位置。插件不会自动导入旧记录。
2. 重新构建 Eidolon 插件，使用随附的 `cordis.patch.yml`。自定义配置中的 `@eidolon-apps/dsh-infra/projects` 改为 `@eidolon-apps/dsh-infra/playgrounds`，并指定新数据库路径。已使用 `playgrounds.sqlite` 的用户保留原路径，升级前在主机停止后备份数据库和同目录的 SQLite 辅助文件。重开后核对早期计划和新增的研究方案。
3. 移除项目管理调用和工具参数 `projectId`、`projectRevision`。打开新会话，确认无需选择就能进入训练场，再开一个会话确认训练场为空。
4. 删除 `eidolon-train` 中的 `trainingByDefault` 配置以及对 `eidolonTraining/followMode` 和 `eidolonTraining/setMode` 的调用。在标准模式下确认同一对话可以制定训练方案，也可以处理普通请求。
5. 在原对话打开训练场核对历史卡。在同一工作区的新会话点**添加数据、模型或评测**，勾选**查找更早的模型和评测**。早期记录只读。当前版本通过独立复测的内置单卡模型可在新对话单独申请试用。
6. 直接调用 `train_plan` 修改已发布方案的方法、模型或文件时，在 `sources` 中用 `revise` 指明当前条目和版本。给新的候选项独立标识，用 `use` 关联共用方案。执行前另列实际文件并审批。改变比较对象或其版本时也要使用新的条目标识。
