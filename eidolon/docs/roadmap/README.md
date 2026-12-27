# Development plan for Chat and the canvas

English | [中文](README.zh.md)

[Charter](../README.md) · [Chinese prototype](../prototype/index.html) · [Artifact lifetime](../project/README.md#artifacts) · [Engineering design](../architecture/artifacts/README.md)

## Summary

**The first delivery helps people decide what to do next.** Newcomers can turn a request into a proposal they can check. Practitioners can choose a method first, see missing inputs and edit that same proposal. A report may be the end. To continue, start from an artifact, try another method and request training and evaluation.

In [current progress](../README.md#implementation), P0 through P3 cover foundations and C1 through C4 measure deliverables. A0 through A5 organize discovery, plans and integration. Users can save a plan in the Session, open a result on the canvas and return to its message. [Observations](#observed) distinguish browser, Host and site checks.

## Contents

- [Monostate screens and video](#evidence)
- [Ownership and dependencies](#stages)
- [A0 through A3 observations](#observed)
- [Acceptance for both entry points](#paths)
- [One conversation from start to finish](#walkthrough)
- [Release and rollback](#release)

<a id="evidence"></a>
## Monostate screens and video

The [Product Hunt notes and original image links](../references/monostate/README.md#gallery) show artifacts together. [Local site screenshots](../references/monostate/training/README.md#scenarios) illustrate task selection. [Six video segments](../references/monostate/demo/README.md#timeline) establish timing. The three sources may show different versions. The one-to-one session canvas, two-way navigation, draft previews and access rules are Eidolon decisions. Public images cannot establish these behaviors in Monostate.

| Visible evidence | Eidolon response | Check |
| --- | --- | --- |
| The site shows a [support plan](../references/monostate/training/support-plan.png), [queue](../references/monostate/training/support-queue.png) and [results](../references/monostate/training/support-result.png) for several parts of one goal | Select work from an editable proposal. Each concurrent task has its own status, evidence and deliverable | Choose only policy and escalation checks. Missing transfer logs still allow the policy report. No training submissions |
| Images 01 and 09 and video 00:00–00:10 show suggestions, an input and dataset candidates | Suggestions enter the native draft. Preview candidates with source and use rights | Editing preserves attachments. Preview imports nothing. Bring an existing model straight to evaluation |
| At 00:11–00:16 environment preparation precedes search and a training plan | Keep the conversation visible. Show a plan and missing inputs. Distinguish chat model, teacher and student base | Opening an empty canvas creates no project or GPU allocation. Distinguish failed search from zero matches |
| [00:17–00:32](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=17s) shows two empty searches and synthesis targeting 100 samples on the left while training is idle on the right | Show a data artifact first. Separate generation target, accepted count and training acceptance. Stop at a synthetic sample | Repeat receipts update the same card. Preserve distinct searches. Preparation never claims active training |
| Images 03 and 10 both show three artifacts while completed preprocessing steps rise from one to two | Update the data card in place. Expand to inspect affected data and rules | Progress preserves focus and version. A confirmed cleaning change supports before and after comparison |
| [00:33–00:48](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=42s) shows logs, a preview, a job ID and metrics. Image 02 compares curves | Provide separate links for samples, training and development evaluation. Plot reported metrics against observed steps | Keep 100 requested samples distinct from 100 training steps. Retain the last receipt on disconnect and recover without resubmitting |
| Images 05 and 08 show a confusion matrix and individual cases. [Recomputation](../references/monostate/README.md#comparisons) disagrees with the label | Inspect authorized development cases by error group. Preview a reference before asking | Compute counts, ratios and denominators from the same predictions. Restrict sealed data to authorized aggregates. Preserve filters on return |
| Image 11 shows 17 artifacts, early curves, zoom, arrangement and overview at delivery | Retain session history. Arrange cards side by side, focus and return to overview | Test 17 mixed cards. Read early results during updates. Reopen with manual placement intact. Dragging never runs work |
| At 00:49–01:10 file transfer and W&B curves appear. Images 04, 06 and 07 separately show invocation, status and run details | Present training completion, reload, business acceptance and service availability separately | Keep the old model despite better curves when required. Only a verified call establishes endpoint availability |

<a id="stages"></a>
## Owners and dependencies

Work on `eidolon_dev`, primarily in `eidolon/`. The coordinator owns [product selection rules](../capabilities/README.md#discovery), [version and access decisions](../project/README.md#proposal), shared cases and acceptance records. Assign separate owners by code area, review shared fields and cases first and archive sessions after integration. The development sequence leaves users free to start anywhere.

| Stage and owner | Scope and prerequisites | Evidence to proceed |
| --- | --- | --- |
| A0 · Reuse and risks | Probe both paths with native suggestions, preferences, composer, questions and sidebar. Identify [unsupported tool fields](../architecture/README.md#exploration). In parallel test [inline cards](../architecture/artifacts/README.md#chat), [exact return](../architecture/artifacts/README.md#navigation) and [zoom](../architecture/artifacts/README.md#canvas) on traceable results | Prepare replayable scenario-first and method-first cases. Reach original cards after folding and history prepend. A nearby turn or trajectory fails. Isolate missing generic navigation with consumer tests while independent proposal work proceeds |
| A1 · Proposals and artifacts | After A0 agrees on fields, the host owns discovery, choices, locks, differences and feasibility. Storage owns session proposals, business versions and [layout](../architecture/persistence/README.md#layout). Session integration owns real [event positions and recovery](../architecture/artifacts/README.md#projection) | The same inputs in either order show the same gaps. Reopen a manual save with a version and no invented message. Cold and incremental recovery agree on sent citations. Cancellation and conflicts produce no new commit |
| A2 · Both entries and a shared proposal | Use A1 reads and previews. Run the streams below in parallel. Integrate one path from a blank session to a reopenable proposal before adding the existing six cards and evidence references | Pass [discovery checks](#paths) and the [case review](#walkthrough). Edit scenario, method and parameter updates independently. Start by chatting without a form, or skip guidance. Browsing, saving and citing start no training |
| A3 · Ownership, permissions and compatibility | Integrate A2. Test [two projects and three sessions](../project/README.md#links) with empty sessions, defaults, multiple choices, forks, unlinking, revocation, concurrent windows, site changes and old versions | Deriving a proposal from v4 preserves the experiment. Previewing B keeps target A. Site changes invalidate old capability evidence. Cross-session references carry authorized versions only. Reconnection preserves drafts. Original preference text retains its meaning |
| A4 · Live C1 and C2 acceptance | After A3 use real chat and Connect identity. Deliver a report first, then compare student methods on the verified review classification task. Check extraction, DPO and other combinations independently | Reconcile [live records](#release) for model input, task version, approval, GPU call and reload. With missing pairs, verify zero DPO submissions. Reconnect to the original job. A declined approval leaves existing artifacts available |
| A5 · C3 and further coverage | Run comparable trials and new scenario adaptation in parallel. Check sample units and scores for extraction, retrieval or temporal tasks. Stage [additional methods](../capabilities/README.md#methods), batch and service delivery | Keep inputs, counterexamples, reload and regression evidence for each combination. Verify batch retry. With separate authorization check private endpoint invocation, rollback and release. Extend C4 coverage per scenario |

<a id="observed"></a>
### A0 through A3 observations

| Path | Observations and limits |
| --- | --- |
| Chrome conversation and result | A Session with one linked project requested evaluation only for synthetic ticket handoffs, naming the input, reference and prediction columns. The live model requested approval for one baseline report. The site retained 12,002 of 12,007 rows and found 600 differences. Chat opened the report. The side pane previewed a version reference and added it to a draft that survived a Session switch. No training was submitted |
| Chrome method selection | Lock DPO in an empty Session, choose LoRA, then search by scenario in the side pane. Cancelling an append preserved the original choices. A separate Session inherited none. Entry checks covered desktop, narrow and dark views |
| [Host and storage](../../evals/live/projects.mjs) | Two Sessions shared a project. One saved DPO and needed explicit confirmation to change the locked method to SFT. A retry returned the original version. Both versions and the placement survived restart. The other Session had no local proposals. An unlinked Session could not read result locations |
| [Connected site](../../README.md) | SDK scripts separately checked two reports and a single GPU run. Both report digests matched the earlier build. After independent reload on synthetic refunds, whole-record errors fell from 21 to 12 across 36 examples. False claims of payment rose from 3 to 6 across 24 cases without confirmed payment. The candidate failed acceptance. Scripted approval leaves human review untested |
| Chrome conversation and GPU training | A natural language request for English product review classification used public UCI data and existing teacher labels on the committed build. Ten of 355 training rows disagreed. The test agent confirmed label use and training separately. The connected site ran Qwen2.5-0.5B-Instruct LoRA on one GPU for 78 seconds. A follow-up in the same Session prompted separate approval for reload and retest. No deployment |
| Retest | Reload reproduced all 83 internal acceptance predictions, with two errors. Only 35 negative reviews were available for a limit defined on 50. On another 100 sealed reviews, the baseline and student made 29 and two errors respectively. False positives among 50 negative reviews increased from one to two. The cards show both changes and an inconclusive combined verdict. The test agent handled approvals. Human acceptance remains open |
| Reopening after upgrade | Chrome displayed seven cards for plan, objective, distribution, label review, training, internal acceptance and independent retest. The run appeared once. Acceptance and retest returned to distinct messages. Internal details offered self-test errors. Retest details omitted that control. Placement survived a refresh and could be reset. A 390-pixel viewport used a list |
| Trying another method from a retest | Saved locked DPO as version 1. The plan requested preference pairs for the same input. Quoted it in a draft, then confirmed changing the lock and saved SFT as version 2. The earlier reference still opened version 1. An early follow-up led the model to read the local plan database. With a previewed summary of requirements, the same question produced an explanation with zero tool calls. Discussion mode does not isolate general model tools |
| Recovering two reports | A reconnect timed out on 12,007 synthetic tickets. The [recovery script](../../README.md) checked both original receipts without new approvals or jobs. Policy retained 12,001 rows with 1,001 errors. Handoff retained 12,002 with 600 errors. Both jobs stopped with zero active tasks. Report versions stayed independent and project B did not change |
| New public review comparison | Two conversations in one project requested training in natural language. Existing Qwen2.5-1.5B-Instruct labels were reused for Qwen2.5-0.5B-Instruct. Code and the 352 training, 89 self-test and 71 internal acceptance records matched across orders. Eight training labels differed from the reference. Three examples were sampled, including two disagreements. The first response confused the counts. The second distinguished them after adding the sample size. A test agent separately approved label use and GPU training in Chrome. Nothing was deployed |
| Two single-GPU runs | LoRA rank 8 at 0.0003 took 69 seconds. Tuning the last decoder block at 0.00001 took 72 seconds. Both returned 44 loss samples. The comparison showed submission, queue, training, acceptance and completion. The full curve first appeared during acceptance. Multiple incremental updates on longer jobs remain unverified. Refreshing after a blank page during a rebuild recovered the original job. Both receipts reported stopped with zero active tasks |
| Internal acceptance and sealed evaluation | Against teacher labels the baseline, LoRA and last block missed 3, 5 and 6 out of 71. Both verdicts were inconclusive. Only LoRA was reloaded independently. It reproduced 71 predictions. Errors on 100 separate sealed reviews fell from 29 to 3. False positives among 50 negatives rose from 1 to 3. Internal evidence remains insufficient to recommend release |
| Questions and navigation | Selected source record 177 from six LoRA self-test errors. Previewed identifiers alone and explicitly included excerpts. The discussion turn called no tools. After v2 trained, the link still opened the original v1 row and returned to its question. Both the launch message and the latest run opened self-test results. Independent evaluation exposed only aggregates. At 390 pixels, checked return to chat, opening the original row and leaving full screen on draft insertion. Desktop checks included Chinese, English and dark mode |
| Agent suggestion and conflicting edits | Saved a locked DPO plan and asked to change to SFT. One suggestion call produced a preview. Cancel saved nothing. Confirming the locked change produced v2. With two editors, the first saved v3 and the other kept its input with a conflict notice. The sent link still opened v2 and returned to the original request. Proposal versions and brief versions are independent |
| [Two-client check](../../evals/live/projects.mjs) | Two DSH clients on one connection checked four links between A, B and three sessions. A temporary project C covered conflicting edits, placement, retries and unlinking while retaining another session's read access. Site account permissions were unchanged |

**Next.** Check 17 cards, collapsed and paginated history, forks, site changes, draft excerpts during revocation and incremental curves on a longer job. Continue verifying the materials and site capabilities required by each plan.

### A2 interactions and A3 integration checks

| Path | What to check | Failure |
| --- | --- | --- |
| Ask about an error | Select a self-test error from a completed run. Preview both a row-only message and one with an excerpt. After sending, return from chat to that page and row, then back to the question. Repeat after changing the task version | Raw text by default, rows from a sealed retest, a namesake run or redirection to the latest version |
| Request a plan change | Lock the method, select the version on the canvas and ask the agent to change only the method. Compare both values, cancel and preview again before confirming. Check the original question and version | Discussion writes changes, the model unlocks a choice, cancellation writes a version, or saving starts a job or changes a project |
| Follow approved training | Check the dispatch receipt and first known stage. Move another card during the run. Reopen after completion and compare step numbers, sampled losses, reload and acceptance | Invented percentages, stolen focus, duplicate cards or repeat submission on disconnect. Loss cannot establish business acceptance |
| Edit in two windows | Preview changes to the same version in both windows. Save in one, then confirm in the other. Test changes to the same and to different card positions | Stale overwrite, lost draft on conflict or a layout edit changing project history |
| Two projects and three Sessions | S1 links A, S2 links A and B, S3 links B. In S2, target A, browse B, draft a reference to a sample in A, then unlink A from S2. S1 retains access | S2 sends revoked material, loses ordinary text or writes to B. S3 can read project A or the plans in S2 |
| Forks, site changes and old Sessions | Check read access to original references in a fork. Recheck identity and execution support after a site change. Keep supported summaries for logs without positions or metrics | Inherited approvals, unverified sources presented as available or invented runs and examples inferred from prose |

<a id="paths"></a>
## Acceptance for both entry points

Review interactions and copy in the [offline prototype](../prototype/index.html), then repeat in DSH. Conversation, data, saves and site state are simulated. These release criteria include checks that require a real environment.

| Path | Expected result | Release blocker |
| --- | --- | --- |
| Newcomer asks to list only the promises agents made | Distinguish a promise from payment with an example. Stop after checking the requested list | Requiring an algorithm, project or training resources before discussion |
| Explore by scenario → refund promise extraction | Inspect input, output, critical errors and evidence. Compare baselines and learning approaches if a reusable model is wanted | Turning an industry or dataset size into a fixed training recipe |
| Explore by training method → DPO → refund promise extraction | Identify missing preference pairs for T1 with one demonstration per input. Reverse the selection order and reach the same conclusion. Keep DPO and prepare pairs, or explicitly choose SFT | Silently switching algorithms, training on D7 development data, treating LoRA as a learning objective or assuming a menu item is executable |
| Existing canvas → candidate v4 → try another method | Preview included versions. Change a choice, lock it, cancel and reopen. Save a new proposal and bring it into the draft. Publish to a selected project only with confirmation | Replacing v4, automatic sends, duplicate project creation or inheriting training approval |
| Specify an unlisted method or bring code | Preserve the request and locks. List inputs, evaluation and site support to verify. Stop at feasibility if desired | Discarding an unknown request or executing code without approval |

<a id="walkthrough"></a>
## One conversation from start to finish

The [clickable prototype](../prototype/index.html) illustrates the main interactions in steps 1 through 3 with simulated refund data. Steps 4 and 5 require DSH. At every step check whether the user can identify the version, conclusion and next action.

1. **Start in Chat.** Open development comparison version 1 in the refund review session. This is a [report cited in this session](../project/README.md#journey). Open the training curve and report independently and inspect them side by side. Across four fields in 250 conversations, correct fields rise from 920 to 960. Ask why v3 stays in use.
2. **Inspect the error group.** Among 200 unconfirmed refunds, false confirmations rose from one to four against a limit of one. Select case 47. A promise to refund 86 yuan through the original payment method lacks evidence of payment. Inspect the other three cases and return with the filter intact.
3. **Distinguish navigation from a follow-up.** Return to the message to check the source. Preview the version and sample, add a draft reference and undo. Preserve the request to investigate without retraining, attachments and target project. Check for zero automatic sends, training or releases.
4. **Send a follow-up.** Have the user confirm the reference, send it and ask for a testable explanation. Reopen the same case and version from the new message. Publish version 2 and reopen the version 1 reference. Return to the citing message in S2 or preview the authorized source in S1. Leave S2 only on an explicit switch.
5. **Interrupt the flow.** Switch sessions while navigating. Late results must leave the new session in place. Revoke access and retry. Block the invalid reference and retain ordinary draft text. Sealed evaluation offers aggregates only, with no case 47 detail.

<a id="release"></a>
## Release and rollback

**Live evidence.** [Dialogue evaluations](../../evals/dialogue/README.md) and [compute integration](../../README.md) each cover part of the work. A4 requires a single Web flow with user input, a real model, native confirmation and the site selected through Connect. Restore missing connections or model selection before proceeding. Never train on the development host.

- **Report only.** Describe a goal in a blank session or choose a scenario and request evaluation only. Inspect authorized material through Sandbox, open the report and cite it. Check the same criteria across both paths. Verify zero training submissions against jobs and site receipts.
- **Models train models.** Use approved review data to verify the teacher and disputed examples. Obtain human review of use and separate approval for student training. Record data version, method, actual hardware, steps, model files, independent reload, comparable retest, failures and release. Separate scripted confirmations from human review. Exclude simulated refund numbers from acceptance.
- **Visual and recovery checks.** Record wide and narrow views, themes, keyboard operation and empty states against [interaction criteria](../playground/README.md#quality). Verify grouping, paging and stable selection on more than 10,000 samples without creating one card per sample. Separately check loading visible artifacts in long histories.

**Merge criteria.** Run focused tests, keyless session replays and UI checks. Track turns to a useful proposal per entry, recommendations needing correction and where people successfully stop. Reconcile redacted choices, source turns, artifact versions, runs and invocations. Mark passes, failures and untested cases. Wrong versions, unauthorized disclosure, lost drafts, changed locks without consent, duplicate submissions and invented progress block release.

**Rollback.** If the view is unavailable, preserve native DSH tool records and verified legacy links. Identify missing navigation. Disabling UI registrations leaves sessions, SQLite versions and remote jobs intact. Reconcile pending invocations on reactivation.
