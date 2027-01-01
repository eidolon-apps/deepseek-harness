# Playground

English | [中文](README.zh.md)

[Product description](../README.md) · [Architecture](../architecture/README.md)

## Summary

Playground shows every trial of one conversation: the goal, the best result so far, what each trial changed and what was concluded. It only displays. Nothing runs or changes here. Every button puts a message into the main composer, and the user edits and sends it.

## Contents

- [How to open it](#entry)
- [What the page shows](#workspace)
- [Comparing two trials](#compare)
- [Checking a result yourself](#check)
- [Between Playground and the conversation](#journey)
- [Design rules](#rules)

-----

<a id="entry"></a>
## How to open it

- The icon button on the home page and at the top right of a conversation, labelled **Open Playground**.
- The **＋** menu of the right sidebar, under **Playground**.
- The button below each trial result in the conversation, which leads to that trial.

Playground opens by itself once, when a conversation gets its first training record, such as a look at a data file. After that it never opens or switches views on its own.

Above the composer of a new conversation, and in a Playground with no content yet, there are two ways to begin. Playground shows them in full. Above the composer they are smaller, and a small window keeps only the names. While Playground is showing them, the ones above the composer are hidden. They return when Playground is closed or another tab is in front.

| Start from | Choices |
| --- | --- |
| A problem | Support and chat, sorting and triage, review and extraction, forecasts and plans, images and equipment, on-device control. Each names a common difficulty |
| A training method | Supervised fine-tuning, distillation, preference optimization, reinforcement learning, continued pretraining, tree and time-series models, controlled experiment. Each first says what it needs, such as example answers or good and bad answers |

One choice is enough. After a choice on one side, what is often used with it is highlighted on the other. The rest fades but can still be selected. With a choice on both sides, the request names the problem and the method. Selecting a choice again takes it back.

A selection only writes a request into the composer and sends nothing. The request states the difficulty, the wanted result, what to compare with and what must not get worse. It invents no figure, policy or data, and ends with “What I have:” for the user to go on. Another selection replaces only a request that stands unchanged and keeps everything the user wrote around it. When the request was edited, or the composer holds a file reference, the new one is added at the end.

-----

<a id="workspace"></a>
## What the page shows

**The top** names the goal, the best result so far, the start and the target, and the limits that must hold. Of equal results it names the one with which the agent ended the work, otherwise the first. The line below says whose turn it is: what the AI is doing, what waits for approval, or which next step is suggested.

**The chart** draws the result of each trial in order. A result that crosses a limit is marked and never counts as the best.

**The list of trials** starts with the newest. An opened trial shows:

| Content | Note |
| --- | --- |
| Conclusion | Kept, discarded or unclear, with the reason. Earlier conclusions stay after a correction |
| Question and change | Which trial it builds on and which earlier results it reads |
| Answers side by side | Each model answers the same question once, in text, pictures, sound or video |
| Training progress | Curves that the program reports and the current progress |
| All measures | Beside those of the trial it builds on, with the limits |
| Program output and files | After a failure the output is open, with the cause and how to fix it |

Test runs, tries and final checks are in the list too, each with its purpose, and are not ranked. Results supplied by the user are marked as not checked, and runs on this computer are named as such.

**The map** shows which trial builds on which, and whose results it reads. The switch appears only when there are such relations. Selecting a node returns to that trial in the list.

**Data already read** lists the files the agent looked at, with rows, empty cells and conflicting answers.

-----

<a id="compare"></a>
## Comparing two trials

The measures of each trial stand beside those of the trial it builds on. To compare two others, ask in the conversation. The agent reads both records before it answers.

Results from different places may have been measured under different conditions. The page points this out, and so does the agent in its conclusion.

-----

<a id="check"></a>
## Checking a result yourself

A trial that answered single questions or saved a model offers **Check it myself**, also when it missed the target. It puts a request into the composer. The user adds examples or real outcomes and sends it.

The agent answers them with what the trial made, beside the current solution. **Give feedback** next to an answer quotes it in the composer. The user says what is wrong and what would be right, and the next change starts there. A few examples give no score and are not ranked.

-----

<a id="journey"></a>
## Between Playground and the conversation

| From | Action | Result |
| --- | --- | --- |
| A trial result in the conversation | Select its button | Playground shows that trial |
| The details of a trial | Build on it, ask why, ask for the cause of a failure, or stop it | The composer holds a link to the trial and an editable message |
| A sent message | Select the link in it | Back to the trial it names |

When the composer holds an unsent message, the new words are added at the end, and nothing is overwritten. Running and spending remain subject to approval in the main conversation.

-----

<a id="rules"></a>
## Design rules

1. The user types only in the main conversation. Playground has no forms, no projects and no modes.
2. Show only what the record holds. Without a measurement it says so and guesses nothing.
3. A reminder never stands in the way. When a target is missed, samples are few or data may be mixed, the page says so, and trying and copying stay available.
4. Internal ids and version numbers stay out of the interface. It only speaks of the number of a trial.
5. On a narrow screen the parts follow one below the other, and no action disappears. Charts work with the keyboard, and no state depends on color alone.
