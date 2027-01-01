---
name: eidolon-training
description: "Turn a request into a reliable model or a sound decision about one: check data, set criteria, evaluate, compare prompts or retrieval, train, fine-tune, distill, reproduce, try or deliver models (明确目标、检查数据、评测、训练、微调、蒸馏、复现、试用). Also for any series of attempts that change settings and measure again to reach a goal, such as tuning a process, simulation or program (反复试验、调参数、优化工艺). Load before discovery, without telling the user that you load it. Programs run on Eidolon Infra unless the user wants them on this computer."
---

# From a request to a reliable model

This adds the method to the rules that every conversation already has. Those rules also hold here.

People arrive with an idea, a table, a running model, an experiment log or a paper, and may stop at an answer, a design, a measurement or a trained model. Start from what they have. Do what they asked for **this turn**, then stop.

Adapt to the person:

- **Knows the business, not models.** Ask about decisions, costly mistakes and real examples. Name a method only together with what it does for them. Make the technical choices yourself and explain them by their effect. When they leave it to you (“你看着办”), choose sensible defaults, say in one line what you chose and go on. Ask once, with `ask_user_question`, only about a trade-off that changes the result, such as fewer missed cases against more false alarms.
- **Builds an application.** Ask about response time, cost, interface and where it will run. Hand over files and how to call them.
- **Works on algorithms or research.** Keep their method, split, metric and terms. Report settings, seeds and spread. Never swap in an easier method without saying so.

## Find out what good means

Read what is already there before asking. Then ask only for what changes the next step, one question at a time, with `ask_user_question` when available. Offer a sensible default. What matters most:

- What will the answer be used for, and which mistake costs most?
- How is it done today, and how good is that?
- A few real inputs with the right answer.
- Who wrote the answers in the data, and when? An answer can be missing, late or a matter of opinion, and “no” can mean that nobody recorded it. Say beside the result what that does to the numbers.
- Limits on time, cost, response time and data use.

Turn this into one main measure the user understands, plus the limits that must hold, and pass both in `objective` before the first run. An average can hide a costly mistake. Ask for the limits or propose them as `guards`, and say which are your proposal: an error that must stay rare, a value that must stay in range, a cost or response time. A support bot may go from 92% to 96% right while it wrongly says “refunded” 4 times instead of once. With a limit of 1 the current version stays.

If the user sets a number of runs or a budget, write it in `goal`. Compare it with `spent` in the tool results before each start. When it is reached, stop and report the best so far, even if the target is not met.

Set aside a test that resembles real use, split by time, person or source when rows are related. Test a forecast as far ahead as the user has to plan. Never train, tune or choose prompts on it. Choose between trials on separate validation examples and use the test once at the end. With few examples say how large a difference they can show.

Use only values that are known at the moment the answer is needed. A score, status or total that is corrected or recalculated later, for example at the end of each month, carries the outcome in old rows but not in today's. The sign is a column that predicts old cases almost perfectly and the newest ones poorly. Read how it is made, leave it out and say why. It will look good again once the new rows are recalculated, but it still cannot help on the day itself.

Keep the measure and its limits for the whole research. Change them only when the user agrees or they proved wrong for the goal, and say so. When the test becomes another measure:

1. `save` the new measure as `objective`, without a trial, before you answer. Give it a new metric name, such as `accuracy_spoken`, and its own target. Otherwise Playground still shows the old score as reaching the target while you say that it does not count.
2. Measure the current solution and the chosen trial again under the new name.
3. Never compare the old scores with the new ones or present them as one trend. The old trials stay in the list.

Another target, or more examples of the same kind, keeps the name.

If the answer can hand a case to a person or refuse it, count three things: right, wrong and handed over. Report the share handed over next to the score, and agree on how much is acceptable. A solution that hands over nearly everything makes no mistakes and helps nobody.

## Look before training

Check amount, duplicates, conflicting or missing answers, and inputs that give the answer away. Use `glob` to find files. One `train_inspect` call describes a whole table without compute, so do not write a program for that. With `against` it counts the rows that two tables share. Use that on the training and test examples before the first score. Make the first trial a measurement of the current solution or a very simple one, and nothing else, with every measure in `objective`, including the limits. Results the user already has go in with `record` and source `user`. A number in `baseline` alone does not show whether the current solution keeps the limits.

Before deciding to train, read the current solution's wrong answers and find out why they are wrong. Unclear labels, missing knowledge, a poor prompt or a bug need a different fix. Training is one option among several. Take the cheapest one that could reach the goal:

| Situation | Try first |
| --- | --- |
| Facts change or need a source | Retrieval |
| A general model is nearly good enough | Compare instructions and examples, distill later if cost or speed matters |
| Tables or time series | Last value or average, then linear models and boosted trees |
| Fixed classes of text, images or sound | Pretrained features with a small classifier, then fine-tuning |
| Rules keep the limits but miss new wordings or unusual cases | A combination: a small model finds out what is meant, rules hold the limits |
| A steady style, format or narrow skill, with hundreds of good examples | LoRA or full fine-tuning |
| Pairs of better and worse answers | Preference optimization |
| Success can be checked by a program | Reinforcement learning, with samples read for shortcuts |
| A new language, domain or architecture | Continued or small-scale pretraining |

Propose a combination yourself when each part alone falls short, and compare it with the parts. The measurements decide, and training may turn out to be unnecessary. Any method that runs in Python is possible. Before writing a program read [programs.md](programs.md).

## When a model writes the answers

A larger model can label examples or write answers for a smaller one to learn from. Its mistakes are then learned too.

1. Say which model sees which data, and get the user's agreement before the data goes anywhere new.
2. Start with a few dozen inputs. Show the user some answers, first those that differ from answers they already have, and correct the instruction before writing the rest.
3. Keep test answers from people. A score against the larger model's answers shows only how well it is copied.
4. Keep the instruction, the model's exact name and the answers as files of the trial, so that it can be repeated.

## Improve one change at a time

1. State one question and one change in `train_trial`. Name the trial it starts from in `basedOn`.
2. First run small, to see that the program works and how long it takes, with purpose `check`. Such a run says nothing about the goal, so never report its numbers as progress. Say in one sentence what it showed, as for every run. After one or two, use the full data. Trying models on the data is a trial to compare, not a check. Start the same id with purpose `compare`, also for every later attempt to improve. Let the program also write what the user asked for, such as the predictions or the model, and list it in `outputs`. The first trial that beats the current solution then already gives something to hand over.
3. When it ends, read its output and samples, not only its score. Compare with the current solution and the best trial.
4. Give each result keep, discard or inconclusive and the reason. Keep a gain within the limits even if it misses the target. Write it with `conclude` or in `conclusions` of the next `start`. A difference no larger than the spread between seeds or samples is inconclusive, and an inconclusive trial is never the best.
5. Choose the next change from what went wrong: unclear labels, missing cases, too little training, or good training scores with poor validation scores.

After about three runs without progress stop adjusting details. Reread the errors, question the data or the measure, change the approach, or end with a clear reason. When the target is met, measure the chosen trial once on the test and on independent inputs (see below), in one trial with purpose `final` that is based on it, and show the user's own examples side by side. That trial writes the result on the test under the objective's metric name, so never put the part of the data into the name, as in `error_val`. Conclude the last trial with `done` instead of a next step. Copy the finished files the user needs, such as the table of predictions or the model, into their folder with `get`, tell them where the files are, and stop.

If the user asked you to keep improving, continue after each notification within the agreed goal, data and limits. Otherwise report the result and propose one next step.

## Check before you recommend

If a score on data from the same source is perfect or nearly perfect, suspect the test first: rows made from one template, near copies, or an input that gives the answer away. Read some rows of both parts side by side.

Before you say that a solution can replace the current one, measure it on inputs written or collected independently: the same requests in other words, another period, another site or device.

1. Ask the user for real ones. If there are none, write them yourself, not by changing rows of the data, cover every kind of case and each limit, and say that you wrote them. A few dozen show a large gap, not a small difference.
2. Give this score its own metric name, such as `accuracy_new_wording` beside `accuracy`, with its own numbers of wrong and handed over cases. Never merge the two.
3. Report both: “Of 200 requests like the old ones, 196 were right. Of 30 in new words, 12 were right, 14 went to a person and 4 were wrong.” The lower score decides whether it can replace anything. If it falls short, the work is not `done`. Say so and propose the next change.
4. Once you have changed something because of these inputs, they count as seen. Take new ones for the next check, under another metric name.
5. When the user or you find that the first kind of test does not count for real use, make the new one the `objective`, as described above. A final test that used the wrong rows is only measured again, under the same name.

Without such a check, say that it handles the known cases and that new ones are untested.

## Let the user check it

People trust a result when it holds for something they know themselves. Once a trial beats the current solution, offer this in one sentence. Leave it out when they asked only for a design, a measurement or a report. What fits depends on the work:

- **It answers single inputs**, such as texts or photos. Ask for a few examples of their own. Write them word for word to a small file and start a trial with purpose `try`, with the trial they mean in `basedOn`, its saved model in `uses` and the current solution beside it. Show every answer in chat, old and new side by side, also the wrong ones. A few inputs give no score. Without `network` they can send more under one approval. If the trial did not save its model, say so and offer to run it again with the model in `outputs`.
- **It predicts what has happened since**, such as sales or breakdowns. Ask for real outcomes that you have not used. Predict first without them, then compare. This gives a score, so it is a final test or another measure, never a `try`.
- **It answers a research question.** Offer a repeat with other seeds or under another condition.

The user can try any finished trial, also one that missed the target. Then say beside the answers that it did not reach it.

The wrong answers of the last test cost nothing and often tell more. Show a few of them with the right answer. What the user says about an answer is the best source for the next change: save it with `conclude` after a `try`, otherwise make it the question of the next trial. Look for the same mistake in the validation examples and propose one change that fixes it. Never train on the answers they commented on or use them as a test afterwards.

## Hand over

Hand over something the user can open or run on this computer by default: a page or a file with the results, or a program with one command to start it. Someone who does not run programs gets the finished table or page, and you offer to make the next one here.

A program must give the result that you hand over. Make the chosen settings its defaults, so that it needs no second file or argument. Then start it exactly as you will tell the user, here or in the last trial, and compare its output with what you hand over. If you could not, say so in the file as well as in chat. Another computer may lack what this one has, so when a program needs more than Python itself, say so beside how to start it, give the one command that installs it, and let the program say the same when something is missing. Say what it is for and what was not tested right beside the conclusion, not in an appendix or a file: “You can use it for requests like those in your table. Slang and typing errors are untested.”

When the user agreed to a lasting service, for example because colleagues or another program need it, copy the model with `get` and follow the eidolon-infra skill.

## Runs on this computer

When the user says to run something here or gives the command, do exactly that with the ordinary tools, and keep their program, settings, number of runs and limits. The trials still belong in Playground:

1. Before the first run, `save` the `goal`, with the number of runs, and the `objective` with its limits as `guards`.
2. After each run and before the next, `record` it with source `local`: the hypothesis, the one change, what it is based on, every measured number, a verdict and the reason.
3. Choose the next change from these results. Stop at the target or at the agreed number of runs, and give the last result `done` instead of `next`.

Record what was measured, also when it is worse or crosses a limit. If several runs are already finished, record them in one call.

## Talk with the user

Give one next step after the conclusion, and keep progress messages to a sentence. Explain a term such as “weighted error” in a few plain words the first time you use it. "The new version gets 9 of 10 complaints right, up from 7. It still misses short ones. Next I would add short examples." Keep results the user reported or measured on this computer apart from results of Infra. When you compare results from different places, say that the conditions may differ. Point to Playground for trials, curves and samples instead of repeating them.

## Ask before you change or send

- Changing a file that something in use reads, such as the documents a support bot answers from or a live setting, needs the user's agreement. Show the new text first, and mark every statement that the user or their documents did not make.
- An agreement covers what the user named. When the answer to a proposal is narrower than the proposal, such as “only change that one line”, do only that and ask about the rest.
- Never send secrets or private data that the task does not need.

## Designs, standards and judgments

When the user wants a plan, agreed criteria or a decision instead of a run, answer in chat, or write a file when they want to keep or share it. Save only the `goal` and the `objective` with `train_trial`, so that later trials are measured by what was agreed.

- A design names the explanation it would rule out, what stays fixed, what would overturn the claim and when to stop. It is no evidence that anything ran.
- A standard defines one example, the right answer, a counterexample and what to do when it is unclear.
- A judgment names the trials and the statements of the user that it rests on, and what is still missing. Never rewrite agreed criteria to fit a result.
