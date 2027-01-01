---
kind: upgrade-guide
description: Eidolon keeps one unit of work, the trial, and removes the separate training workflow and project selection.
---

# Eidolon Playground

English | [中文](guide.zh.md)

## Change

The development plugin gives every main session one Playground, and it contains only **trials**. Training, comparing, trying a result and the final test all use `train_trial`. `train_inspect` looks at data. The other training tools, briefs, data review pages, research proposal cards and the built-in classifier training are removed without compatibility code.

The plugin uses format 1 of the storage domain `eidolon_trials` in `playgrounds.sqlite`. Records of earlier domains stay on disk and are no longer read. Existing DSH conversations and remote resources are unchanged. Earlier conversations still open, and their training records no longer appear in Playground.

The settings of `eidolon-train` are reduced as well. The old names have no effect, and nothing at startup points them out.

| Old setting | Now |
| --- | --- |
| `maxExperimentGpus` | `maxGpus` |
| `maxReportBytes` | `maxInputBytes` |
| `reportSeconds`, `holdoutFile`, `trainingByDefault` | Removed |

## Migration

1. Before upgrading, finish or check running jobs in the old environment and copy the data, reports and models you need to this computer.
2. Rebuild and install the plugin. Change the settings of `eidolon-train` in `cordis.patch.yml` and startup patches as listed above.
3. Remove calls to `train_plan`, `train_brief`, `train_report`, `train_run` and the other old tools, and to `eidolonTraining/followMode` and `eidolonTraining/setMode`. Use `train_trial` instead.
4. Open an earlier conversation and check that its messages are complete. To continue its work, say so in the conversation. The agent records existing results or measures them again.
5. Open a new session and check that Playground is empty. After a request, trials appear by themselves.
