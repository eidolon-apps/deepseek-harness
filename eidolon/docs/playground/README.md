# Eidolon Playground in DSH

English | [中文](README.zh.md)

[Back to the charter](../README.md)

## Summary

The [walkthrough](../prototype/index.html) demonstrates the interaction. The [roadmap](../roadmap/README.md#stages) lists acceptance gates.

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

Start with any request in the main chat. Show the first meaningful proposal, observation or result as soon as it is published. Continue only as needed. A useful answer can end the task without training.

<a id="collaboration"></a>
## From a request to an informed decision

When “change the data” has two plausible meanings, offer “Use a separate input” and “Correct these examples” in a native DSH question. Explain what each preserves and recommend an option only when supported. Allow free text. If unanswered, defer this change. Do not ask again about settled facts. Site execution still requires its own authorization.

<a id="views"></a>
## Locate an artifact from chat

Follow an exact message link to inspect the result. Return to that occurrence. Selecting and zooming are local. To continue, redo or compare, bring readable text and pinned references back to the main composer. Keep existing drafts and attachments. Only the user sends.

<a id="iteration"></a>
## Revisit one step or rethink the plan

| Request | Visible change after publication |
| --- | --- |
| Try another method with the same data | Two branches share the input |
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

Start from the conversation, a file, a model or an open question. Offer relevant actions based on available evidence. Leave room for unlisted methods.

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

Check named nodes, branching and joins by keyboard, in narrow panes and both themes. No revision selector, second prompt field or manual wiring. Reopen a cited failure after a successful retry. Verify cancellation, stale references and unsent drafts.
