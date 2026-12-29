---
kind: upgrade-guide
description: "The bundled Eidolon client declines indirect run commands that skip job review in a DSH shell."
---

# Submit Eidolon jobs directly from the DSH shell

English | [中文](guide.zh.md)

## Change

In profiles using the optional Eidolon Infra plugin, the agent could launch a shell script that invoked `eidolon run` without showing the job for approval. The bundled client now exits with code 2 before loading the job if the agent shell did not pass the run through command review. Commands in an ordinary terminal are unchanged.

## Migration

1. Keep the Python entry point. In instructions for the agent, replace a wrapper such as `./run.sh` with the full path of the bundled `eidolon` command followed by `run --detach job.py`.
2. Check the confirmation in the main conversation. Verify the job and resource limits before approving. If you decline, no job should start.
