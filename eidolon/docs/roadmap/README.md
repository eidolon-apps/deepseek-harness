# Vibe Training roadmap

English | [中文](README.zh.md)

[Product description](../README.md) · [Architecture](../architecture/README.md)

## Summary

The goal is that a user describes the model they want, the AI trains it, and the user can check why it is better. This page states what the product must do, how to tell that it does, and the current evidence and limits.

## Contents

- [What the product must do](#goals)
- [Two kinds of acceptance](#acceptance)
- [What works now](#state)
- [Known limits](#limits)

-----

<a id="goals"></a>
## What the product must do

| Goal | How a user can tell |
| --- | --- |
| Knowing the business is enough to start | One plain sentence about the problem leads to a conclusion that can be relied on. No method name is needed |
| Knowing training gives more control | The user can name the method, parameters, and comparison. The agent follows them and reports every deviation |
| Train only when it pays off | The agent first finds out whether the material is outdated, the standard is unclear, or the model falls short |
| Replace only when it is better | Old and new are compared on the same unseen questions. A higher score never outweighs a crossed limit |
| Check it before trusting it | The user judges with something they know: a few examples, real outcomes they hold, or the wrong answers. Saying what is wrong starts the next change. Some tasks do not need this |
| Every step is on record | The user sees what was tried, why, what happened, and which conclusions are still uncertain |
| Enter and leave at any point | Start from data, code, a model, earlier experiments, or one sentence. Leave at any stage with a result |

-----

<a id="acceptance"></a>
## Two kinds of acceptance

The two answer different questions. They are reported separately, and neither replaces the other.

| | Progress tests on cases | Real user scenarios |
| --- | --- | --- |
| Question | Can the agent improve a result by itself | Can a user understand the work and get a reliable result without effort |
| Method | A script plays the user in the [case set](../../evals/progress/README.md) and training runs on a real site | A person works in the browser in the words and at the pace of a user, from the request to the delivered result |
| Judgment | A program scores with questions that the agent cannot see and compares the records with site receipts | Withheld real outcomes check the result. Approvals, waiting, wording, and the interface are then reviewed one by one |
| What it does not show | Whether users find it easy | Whether other tasks can be completed in the same way |

-----

<a id="state"></a>
## What works now

The evidence comes from both kinds of acceptance. Each number is recorded with its case or conversation. This page states only the conclusions.

| Capability | Current state |
| --- | --- |
| One unit of work | Training, comparing, trying and the final test are all trials. The agent uses two tools, one to look at data and one for trials. There is no second training workflow |
| From one sentence to a usable result | Forecasts from tables, local engineering trials, and research with small models can each be finished in one conversation and delivered as a report, data files, or a reusable program |
| Trial records | Every trial states its question, change, result, and conclusion. A result that crosses a limit or was discarded is never the current best. A correction keeps the earlier value |
| Repair and rerun | When a program fails, the agent reads its real output and repairs it. A rerun with the same files, data, and limits does not ask again |
| Deciding whether to train | When a policy has changed or a standard is unclear, the agent says that training is unnecessary or asks the user to settle the standard first |
| Checking a result | Playground offers this for a result with answers to single cases, and each answer takes feedback. The agent settles with the user whether to use examples or real outcomes. Two cases with a scripted user passed on the real site: a distilled classifier and a fine-tuned language model each answered the user's own sentences. Nobody has walked through it in the browser with a real model yet |
| Playground | The first screen shows the goal, the current best, the limits, what needs attention, and the latest conclusion. The relation graph shows which trial each one came from |
| Different training approaches | The algorithm is not limited. A trial can name its Python version, system packages, public repositories, CPU cores, memory and code folders, and its results can be pictures, sound or video. See [the running conditions of each approach](../capabilities/README.md#methods). On the real site, Python 3.12, a system package, a code folder, 8 GiB of memory and returned video and sound passed. Installing from a public repository failed because the site's connection to GitHub is unstable |
| Disconnection and restart | A submitted run is followed again after the Host restarts. A run that was interrupted before submission counts as not executed and is never submitted twice |

-----

<a id="limits"></a>
## Known limits

- The site builds an image when an environment is used for the first time. An environment with PyTorch takes about twenty minutes and is reused afterwards.
- The number of reruns that one approval covers is kept in memory. After a Host restart the user is asked again.
- Each release is verified on a limited set of cases and scenarios. A kind of task outside that set must not be considered supported.
- One run sends at most 16 MiB of data from this computer by default, up to 256 MiB when configured, and every run sends it again.
- The login file belongs to the same system user as the agent. The plugin tells the agent not to read it, but the operating system does not prevent it.
- A program can download a base model from the internet only when the user agreed to network access on the approval card.
