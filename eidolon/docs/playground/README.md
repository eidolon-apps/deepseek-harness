# Eidolon Playground in DSH

English | [中文](README.zh.md)

[Back to the charter](../README.md)

## Summary

This page describes the intended effects of user actions. The [offline walkthrough](../prototype/index.html) demonstrates drafts, branches and simulated approval. The [Web observations](../roadmap/session-a/README.md#baseline) identify gaps.

## Contents

- [A task from start to reuse](#journey)
- [From a request to an informed decision](#collaboration)
- [Locate an artifact from chat](#views)
- [Revisit one step or rethink the plan](#iteration)
- [Reuse across sessions](#reuse)
- [Explore by scenario or training method](#entry)
- [From conversation to an editable plan](#start)
- [One request can lead to several tasks](#scope)
- [Card layout and live progress](#workspace)
- [Compare, correct and deliver](#compare)
- [Visual and interaction checks](#quality)

-----

<a id="journey"></a>
## A task from start to reuse

Start in the main chat. When the Playground is empty, suggest a next action based on selected materials, attachments, the draft or the conversation so far. Show the first published proposal, observation or result as a node beside that chat. A useful answer can end the task.

- **Evaluate existing models only.** Select the models and describe the evaluation inputs and criteria. Stop at a proposal or request an evaluation. Edit or cancel the draft in chat. The proposal remains available after refusal. Approving one evaluation grants no permission to train or deploy.
- **Try another method with existing code.** Branch from the original proposal. State which code to keep and what to change in the draft. Cancelling adds no branch. After publishing the alternative, return to the original proposal or the shared code separately. Earlier results remain available.

<a id="collaboration"></a>
## From a request to an informed decision

When “change the data” has two plausible meanings, offer “Use a separate input” and “Correct these examples” in a native DSH question. Explain what each preserves and recommend an option only when supported. Allow free text. If unanswered, defer this change. Do not ask again about settled facts. Site execution still requires its own authorization.

| Action | What the user can verify |
| --- | --- |
| Browse, locate or return | Only the view changes. No work is added and no viewed content goes to the model |
| Branch, redo, compare or request a run | Review the sources in an editable draft. Keep existing text and attachments. Cancel before sending |
| Save findings, a proposal or a program | Keep the content and its sources. Earlier records remain accessible. Discussing or selecting data triggers no split. Saving code submits no job |
| Specify data uses and split the data | Protect reserved evaluation rows before showing authorized samples. Changing methods preserves existing restrictions |
| Send a run request | Create an approval card only after checks pass. If the table includes evaluation rows excluded from this experiment, show the reason and permitted scope without creating a card or counting a run attempt |
| Review approval | Only a live approval card in chat awaits a decision. While it is open, Playground does not add another experiment request. Refusal leaves the work unsubmitted. Recheck and request fresh approval after changes to materials, uses, work, resources or destination |
| Submit and check the outcome | Submit only after approval and revalidation. Site receipts distinguish acceptance from completion. If acceptance is uncertain, check the original request without resubmitting |

<a id="views"></a>
## Locate an artifact from chat

Follow an exact message link to inspect the result. Return to that occurrence. Selecting and zooming are local. To continue, redo or compare, bring readable text and pinned references back to the main composer. Keep existing drafts and attachments. Only the user sends.

**Start with a question.** Describe the desired improvement and any limits in chat. Without data or code, discuss how to test the idea and what is missing. An explanation can end in chat. For results already described in the conversation, use “Review earlier results” to preview a request. The default keeps discussion in chat. Even when requesting a Playground record, review the draft and send it yourself. This request covers the conversation alone and grants no permission to read files or run experiments.

**Revisit research.** Switch between “Relationships” and “Study review” in the progress panel. A local check alone shows its scope and results. Use the numbered controls to switch between saved judgments, including those for earlier goals. Only an unambiguous latest judgment for the current goal gets a latest label. Expand a record for its question, gaps, recommendation and evidence. Open a version or attempt to continue from it.

**Check the evidence.** Distinguish the user message before a save, the message cited for a field and a related tool message. A user report establishes what was said. Check measurements against the corresponding receipt. A supported hypothesis can still violate a constraint. A recommendation to stop does not establish that a change was reverted.

A selected experiment shows its scope and state. Reopening a blocked request shows the affected file and what to review. Chat reports refusal next to the request. If an approved operation fails without evidence of whether it was submitted, check the original record before requesting another run.

**Continue or correct.** Distinguish equal titles by source, conditions and outcome. Ask in chat when the choice matters and accept cancellation or a free reply. A correction preserves the original judgment and its evidence. Compare attempts of the same work by their own status and missing outputs. A reference prepares a draft. Execution needs separate approval even after scope confirmation.

<a id="iteration"></a>
## Revisit one step or rethink the plan

“Keep checking this sample” and “try another sampling method from here” can use identical material. Show the named starting point and distinguish continuing from exploring an alternative. When the intent is unknown, show only established relationships. A shared input alone cannot answer that question. A link to a user-supplied figure leads to the original statement, even when the user requested saving it later.

| Request | Visible change after publication |
| --- | --- |
| Try another method with the same data | Two branches share the input. Cite the original proposal as the branch point. List it as a dependency only if its output is required |
| Use B instead of A | Keep A. Place B beside it under the retained sources |
| Correct A | Add a child of A. Existing results still point to A |
| Compare two results | One new decision points back to both results |
| Retry an unchanged execution | Keep attempts together, with separate receipts |
| Explain an earlier result | Inspect that source. Discussion alone adds nothing |

<a id="reuse"></a>
## Reuse across sessions

Explicitly select a permitted source in the receiving chat. Recheck access before sending. No inherited approval.

<a id="entry"></a>
## Explore by scenario or training method

Start from a conversation, file, model or open question. Unlisted methods are welcome. **Ideas** on Home and **Explore examples and methods** in an empty Playground share the composer’s [guidance](guidance/README.md). In a new chat, open a question directly, change a condition and review its effect before adapting the wording. Selecting an example creates no research record.

<a id="start"></a>
## From conversation to an editable plan

Keep the main composer as the only instruction surface. Point to named inputs. If multiple records match, ask which one to use. Changing the input invalidates a pending authorization.

<a id="scope"></a>
## One request can lead to several tasks

Several decisions can proceed independently or join later. A failed branch only blocks work that requires it.

<a id="workspace"></a>
## Card layout and live progress

Use [existing nodes and automatic layout](../architecture/artifacts/README.md#canvas). Choose work by name from chat or **Find a node**. Inspect the evidence, missing inputs and individual attempts. **View receipts** lists individual records. Use **Find node** to return. Progress follows actual receipts. Unconfirmed states stay visible.

<a id="compare"></a>
## Compare, correct and deliver

Check that inputs and evaluation criteria agree before ranking results. Expose differences and missing evidence. Preserve original findings and access restrictions.

<a id="quality"></a>
## Visual and interaction checks

Check named nodes, branching and joins by keyboard, in narrow panes and both themes. Keep data and model versions visible for verification without requiring a global revision selector, a second prompt field or manual wiring. Reopen a cited failure after a successful retry. Verify cancellation, stale references and unsent drafts.
