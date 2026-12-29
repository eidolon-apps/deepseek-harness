---
kind: upgrade-guide
description: Eidolon stores training records by Session and removes project selection.
---

# Eidolon Playground

English | [中文](guide.zh.md)

## Change

The development plugin opens one Playground per main Session. It uses `playgrounds.sqlite` and ignores `projects.sqlite` and `.eidolon/project.jsonl`. Existing DSH conversations and remote resources remain in place. Recognized tool receipts in earlier conversations appear as read-only history cards. The plugin does not import old plans, sample data or run controls.

Standard mode uses training skills when needed. Select **Choose a plan** or **Add data, models or evaluations** on the home screen or under **+** in an existing chat. Playground opens in the right sidebar. Each run and trial needs separate approval.

Open a node or use **View receipts** and **Find node**. The date picker, grouped timeline and manual positioning controls have been removed. Stored positions no longer affect visibility. Branching, redoing and comparing prepare drafts. Answer DSH questions separately from execution approval.

The plugin reads versions 1 through 4 of the `eidolon_playgrounds` domain. The first write upgrades it to version 5. A local source check can now be that first write. Version 5 keeps measured observations separate from plan revisions and records an agent’s conclusions with their sources. Proposals can name workspace materials without reading or sending them. Older plugins cannot open the upgraded domain. Keep a backup of the entire database and private order directory for rollback.

## Migration

1. Finish or reconcile any active jobs on the original installation. Retain any data, reports and model locations you need before upgrading. There is no automatic import.
2. Rebuild the Eidolon plugin and use its bundled `cordis.patch.yml`. In custom overlays replace `@eidolon-apps/dsh-infra/projects` with `@eidolon-apps/dsh-infra/playgrounds` and use a new database path. If you already use `playgrounds.sqlite`, keep its path. With the host stopped, back up the database and any SQLite side files before upgrading. Verify that an earlier plan and a new proposal both open after a restart.
3. Remove project management calls and the `projectId` and `projectRevision` tool arguments. Open a new Session and check that Playground opens without a selection and a second Session starts empty.
4. Remove `trainingByDefault` from `eidolon-train` and remove calls to `eidolonTraining/followMode` and `eidolonTraining/setMode`. Verify that Standard mode can prepare a plan and handle an unrelated request in the same conversation.
5. Check history cards in the source Playground. In a new chat in the same workspace, choose **Add data, models or evaluations** and **Find older models and evaluations**. Earlier records are read-only. Bundled single-GPU models with a passing independent test in the current store can be tried in the new chat with separate approval.
6. When editing a published proposal’s method, model or files through `train_plan`, pin the current item and version with `revise` in `sources`. Give alternatives distinct ids and link the shared design with `use`. List and approve the actual files separately for execution. A change to the set of compared versions also needs a new item id.
