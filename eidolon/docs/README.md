# Eidolon product description · AI for AI

English | [中文](README.zh.md)

## Summary

**Vibe Training.** A user says what they want to solve. The agent turns it into a reliable model, or explains why no training is needed. The work can start from a model, code, data or one sentence, and can end with a design, a report, data or a model.

**One main conversation, one Playground.** Everyday programming and research share the DSH main conversation. The user describes goals, changes requests and confirms execution there. Playground (训练场) lists every trial by itself: what it should find out, what changed, what came out and whether to adopt it. There is no project or training mode to switch.

**Flexibility comes first.** The product prescribes no workflow and limits no algorithm. The system only insists that spending, sending data out, starting a service and deleting need agreement first, that records are truthful, that results can be taken away and that failures can be recovered. Everything else is a reminder.

This document states the goals and the criteria. The [architecture](architecture/README.md) explains how it is built, the [roadmap](roadmap/README.md) what works today, and the [plugin description](../packages/infra/README.md) how to use it.

## Contents

- [Who it is for](#users)
- [Product decisions](#decisions)
- [How models work together](#loop)
- [What counts as finished](#outcomes)
- [Other documents](#documents)

-----

<a id="users"></a>
## Who it is for

| User | What they bring | How the product responds |
| --- | --- | --- |
| Knows the business, not training | A problem, a table, a few wrong answers | Asks which mistake costs more, makes the technical choices, and explains them by results and examples |
| Builds an application | An interface, response time, cost and where it will run | Delivers files, how to call them and what they need to run |
| Works on algorithms or research | A chosen method, split, metric or paper | Follows it, reports settings, seeds and spread, and never swaps the method silently |

-----

<a id="decisions"></a>
## Product decisions

1. **Cards grow from the conversation.** The user types only in the main conversation. Work worth keeping enters Playground by itself, without creating a project, naming a version or drawing connections. Changing data or methods branches from that trial and leaves its result unchanged.
2. **Playground and the conversation link to each other.** A result message opens its trial. A trial puts “improve this” or “explain this” into the composer. The user decides whether to send it.
3. **Look at the data before deciding to train.** Outdated material, unclear criteria or a poor prompt cost less to fix than a training run. Find the cause, then choose the method.
4. **Replace only what is beaten.** Old and new are compared on the same new questions. When a limit is crossed, the current solution stays, whatever the score.
5. **People trust what they have checked.** Any finished trial can be tried on the user's own examples, also one that missed the target. The user says which answer is wrong, and the next change starts there.
6. **Ask only when the answer changes the choice.** When two readings would change the source, the cost or the measure, use the [native DSH question](../../packages/interaction/tool-ask-user/README.md) with short options and their consequences. Permission to execute is confirmed separately.
7. **Deliver something that opens on this computer by default:** a program, a file or a page, with what it needs installed. When a lasting service is needed, first say who it is for, who can reach it, whether it keeps costing money and how to stop it. Then the user decides.
8. **All work runs on Eidolon Infra.** When the user asks to run something on this computer, the agent does so and records it in Playground too.

-----

<a id="loop"></a>
## How models work together

Different models, programs or people can take a role. An explanation by a model is a hypothesis to test.

| Role | What it may do | Evidence to keep |
| --- | --- | --- |
| Agent | Infers the task from the goal and the material, and proposes the cheapest trial that tells causes apart | Why a result was kept or dropped, what is uncertain, when to stop. A suggestion is no approval |
| Teacher model | Labels, writes counterexamples or demonstrations within its permission, disagreements and rare cases first | Versions of the model and the instruction, and spot checks. Machine answers are marked as such, and test answers come from people |
| Trained model and comparison | Learns the requested behavior. The comparison can be the current system, rules, a prompt, retrieval or an earlier model | The same inputs and conditions, and files that load again |
| Checking programs, judges and people | Programs check what they can decide. Subjective quality is judged blind in random order and calibrated by people | Ties, disagreements and undecidable cases listed apart |

**Stopping is a decision too.** When the current solution is good enough, the user wanted only an intermediate result, key evidence is missing, attempts bring no progress or the agreed number is used up, stop and hand over what is known and what is open.

-----

<a id="outcomes"></a>
## What counts as finished

A finished run, a usable result, a met business goal and a live service each need their own evidence.

| Statement | Required evidence | What to say without it |
| --- | --- | --- |
| The run succeeded | Final state on the site, normal program end, every declared file present | Failed or to be checked. What is complete can be viewed |
| The result is usable | It loads and answers in a fresh environment, or was opened on the user's computer | Name the missing dependency |
| The business goal is met | The same measure for old and new, independently collected questions, every limit kept | Separate “did not achieve it” from “not enough evidence”, and keep the current solution |
| The service is live | An approved deployment and one real call | Name the version still in use |

For example, a model may fill more fields correctly and still mark several pending refunds as paid. The current version should stay. The user can leave with the report or go on improving.

-----

<a id="documents"></a>
## Other documents

| Document | Content |
| --- | --- |
| [Playground](playground/README.md) | What each action in the interface means |
| [Scenarios and methods](capabilities/README.md) | Which tasks are possible, how to choose a method and what it needs to run |
| [Running on Eidolon Infra](infra/README.md) | What the site offers and how it is used. [Connect an account](infra/connect/README.md) |
| [Research](research/README.md) | How similar products work and what was adopted. [Monostate screenshots](references/monostate/README.md) |
| [Studio](studio/README.md) | Architecture proposal for the hosted form, and the [brand and macOS distribution plan](studio/distribution/README.md) |
