# Eidolon training architecture

English | [中文](README.zh.md)

[Product description](../README.md) · [Playground](../playground/README.md) · [Roadmap](../roadmap/README.md)

## Summary

Eidolon is a set of DSH plugins. DSH provides the conversation, tools, approvals, background jobs and the application shell. Eidolon adds one concept: the **trial**. Training, a comparison, trying a result and a final test are each one trial. The user and the agent decide in the conversation which data and algorithm to use and what to do first.

## Contents

- [What the system enforces](#rules)
- [What belongs to DSH and what to Eidolon](#boundary)
- [Code layers](#layers)
- [The life of a trial](#trial)
- [Where data is kept](#data)
- [Approval and trust](#trust)
- [Failure and recovery](#recovery)
- [How to extend it](#extend)

-----

<a id="rules"></a>
## What the system enforces

**The system enforces only four things.** Programs check them, and the agent cannot get around them.

1. Using compute, sending data off this computer, starting or stopping a service and deleting cloud resources need the user's agreement first.
2. Every run is recorded as it happened: what ran, what it used and what came out. A correction is stored beside the original value.
3. Results can be copied to this computer and are checked against their digests.
4. After a lost connection, a restart or a failure the run can be followed again. It is never submitted twice.

**Everything else is a reminder and never a barrier.** Examples are test questions that may be in the training data, too few samples, or a target that is not reached. The agent puts the reminder beside the conclusion and the user decides. A result below the target can still be tried.

This division keeps methods open. The agent writes a new task or algorithm as a program, and the plugin does not need to know it.

-----

<a id="boundary"></a>
## What belongs to DSH and what to Eidolon

**The test.** Would the capability still make sense for a plugin that has nothing to do with training? If so, it is an extension point of the framework, belongs in `packages/`, is submitted separately and mentions no training concept. Otherwise it stays in `eidolon/`.

| Capability | Provided by | How |
| --- | --- | --- |
| Main conversation, model calls, context compaction | DSH | Used unchanged |
| Tool calls, approval cards, questions | DSH | Registers tools, requests approval before a tool executes, and clarifies trade-offs with the native question |
| Background jobs and completion notices | DSH Jobs | One job for each remote run |
| Sessions, Workspaces, permissions | DSH | A record belongs to a main Session and access is checked before each read |
| Local storage | DSH storage domains | The plugin declares only its own domain |
| Right sidebar, composer, message cards | DSH slots | The plugin renders content and leaves the layout alone |
| Trials, measures, limits, conclusions | Eidolon | Owned by the plugin |
| Submission, images, volumes, checkpoints | Eidolon | Owned by the plugin through the client that the site supports |
| Lasting services | `eidolon` command | The agent writes a deployment program and submits it with the general command, each time with its own approval |

The agent loop, compaction and context policy are not changed for training.

-----

<a id="layers"></a>
## Code layers

An upper layer depends only on the published types of the lower ones. The model sees two tools: `train_inspect` looks at data and `train_trial` runs trials.

| Layer | Responsibility | Code |
| --- | --- | --- |
| Guidance | Tells the agent how to decide whether to train, how to compare and when to stop. It describes methods and prescribes no steps | [Skill](../../packages/infra/skills/eidolon-training/SKILL.md), [standing rules](../../packages/infra/src/train/index.ts) |
| Tools | Understand a request and return what the agent needs | [Trials](../../packages/infra/src/train/trial-tools.ts), [looking at data](../../packages/infra/src/train/inspect-tool.ts) |
| Record | Rules for the measure, limits, trials and conclusions, and what one commit writes | [History](../../packages/infra/src/train/history.ts), [record](../../packages/infra/src/train/record.ts), [store](../../packages/infra/src/train/playgrounds/store.ts) |
| Execution | Builds the order, words the approval card, submits, follows, stops and recovers | [Order](../../packages/infra/src/train/order.ts), [runs](../../packages/infra/src/train/runs.ts), [recovery](../../packages/infra/src/train/recovery.ts) |
| Results | Reads program output and samples, and copies saved files to this computer | [Results](../../packages/infra/src/train/results.ts) |
| Site | Deploys one run, isolates the user's program and checks the files it leaves | [Launcher](../../packages/infra/train/launch.py), [worker](../../packages/infra/train/worker.py) |
| Connection | Sign-in, site address, permission for automatic compute, and the controlled `eidolon` command | [Connection](../../packages/infra/src/connection.ts), [command](../../packages/infra/python/eidolon_cli/main.py) |
| Presentation | Playground, result cards in the conversation and examples on the home page. It only reads, and every action returns to the main composer | [Client](../../packages/infra/src/client/index.ts) |

Layers share types in three places only: [trials](../../packages/infra/src/shared/trials.ts), the [Playground snapshot](../../packages/infra/src/shared/training.ts) and [links](../../packages/infra/src/shared/links.ts).

-----

<a id="trial"></a>
## The life of a trial

The user says: “The support model keeps promising refunds it cannot make. Fix that.”

1. **Find out what good means.** The agent reads the material and agrees on the main measure and the limits, for example “as many correct answers as possible, and at most one false claim that a refund was made”.
2. **Measure the current solution first** on the same questions. That may show that only the source material needs an update, and the work can end there.
3. **Propose a trial.** One `train_trial` call states the question, the change, the trial it starts from, the files and the compute.
4. **The user approves.** The card says what will be done, for how long at most, on which compute, which files are sent and whether the program has internet access.
5. **Run on the site.** The program runs in an isolated container. Curves and progress return to Playground.
6. **Collect and check.** The site reads the results back and checks their digests. The Host confirms that the resources are released and then writes the result.
7. **Conclude.** Keep, discard or inconclusive, with a reason. A trial that crosses a limit is never the best, whatever its score.
8. **The user checks.** Any finished trial can be tried on the user's own examples, whether or not it reached the target.
9. **Continue, hand over or stop.** The agent chooses the next trial from the result, copies the outcome to this computer, or says why it is time to stop.

A user can enter at any step and leave with a result at any step. Existing experiment results can be recorded directly and are marked as supplied by the user and unchecked.

-----

<a id="data"></a>
## Where data is kept

| Data | Place | Note |
| --- | --- | --- |
| Conversation and tool results | DSH Session log | Everything the model saw can be reconstructed from the log |
| Goal, trials, measures, conclusions, counts from looking at data | `eidolon_trials` domain of a local SQLite file, owned by the main Session | No sample rows and no program output |
| Submitted orders, the end of program output, samples, pictures and sound to show | Private local folder, readable by the current user only | Read on request and shown only after ownership is checked |
| Training data, checkpoints, models | A volume on the site for each Session | Checked by digest and read-only for later trials |
| Sign-in | Plugin folder on this computer | Never in conversations, records or submissions |

**Publishing once.** A change first writes immutable entries and then moves the Session's pointer to the newest revision in one update. Access and the revision that was read are checked before the write. After another write the change is read again and repeated. Run receipts are published independently, so a simultaneous edit cannot lose them. The Host locks the database, so there is one writer at a time. A database of another version is refused and left unchanged.

-----

<a id="trust"></a>
## Approval and trust

- **The model cannot authorize itself.** The Host requests approval before the tool executes and binds it to the exact file digests, resources, site and account. Any change asks again. The user can turn on automatic compute on the plugin page and withdraw it at any time.
- **The card says what one approval covers.** After a failure or a missing measure, a repaired rerun with the same data and limits does not ask again. The same holds for trying a result with other inputs. The number is limited, and a program with internet access always asks.
- **The user's program is not trusted.** It runs in a container of its own, without network by default, without credentials and without access to its receipt. Only checked numbers enter the record. Program output is treated as data, and text in it is no instruction.
- **Permission to train does not include a service.** Deploying, stopping and deleting are approved separately through the `eidolon` command.

-----

<a id="recovery"></a>
## Failure and recovery

A submission ends in one of three ways: a result, a definite failure or an unknown outcome.

- **A definite failure** records its reason: program error, time limit, memory, installation, missing results, expired results or a platform fault. The last lines of the output go to the agent, which corrects the program, and can be read in Playground.
- **An unknown outcome** is never submitted again. Only the original call is checked. Another attempt needs confirmation that the resources are released.
- **A retry** uses the same inputs, checks the approval again and continues from the last checkpoint.
- **After a Host restart** trials that still run are followed again. After a plugin upgrade, a submitted run is still collected under its original order, and a new run asks again.

-----

<a id="extend"></a>
## How to extend it

**A new task or method** usually needs no code change. The agent writes a program that follows the [program conventions](../../packages/infra/skills/eidolon-training/programs.md) and gets curves, side-by-side samples, checkpoints and a recorded result.

**A new presentation** starts with a field in `src/shared`. The record fills it and Playground shows it. The interface never parses program output.

**A new tool** first needs a reason why the two existing ones cannot do it. Every further tool is one more chance for the agent to choose wrongly.

**A new framework capability** is assigned with the test above. What belongs to DSH is submitted separately with an upgrade guide.
