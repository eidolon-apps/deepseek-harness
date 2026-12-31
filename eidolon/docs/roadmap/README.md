# Delivery plan for Vibe Training

English | [中文](README.zh.md)

[Playground](../playground/README.md) · [Reuse](../assets/README.md)

## Summary

**Verify a new task before testing another model.** A request for an evaluation plan can yield a reusable proposal without a training brief, deployment or site credentials. Validate changes against recorded sessions and controlled receipts first. Live work requires separate approval.

The [current progress](../README.md#implementation) table separates infrastructure checks from product outcomes.

The [Session A delivery plan](session-a/README.md) lists A1–A10 owners, reproducible gaps, dependencies and integrated checks.

[Session A integration](session-a/README.md#acceptance) distinguishes a blocked request from a denied approval. Branch intent, citations, prerequisites and approved files are recorded separately. In an isolated Web run, users could return to each original statement, preview a comparison, cancel or send it, then reopen both sources. The coordinator and A10 checked separate Web paths from an empty chat with scripted replies. A7 verified the same build with simulated receipts. Model decisions belong to Session B.

## Contents

- [Monostate screens and video](#evidence)
- [Ownership and dependencies](#stages)
- [From a comment table to private publication](#text-release)
- [Training and trial across chats](#full-run)
- [Preliminary browser walkthrough without training](#chrome-2026-12-28)
- [A0 through A5 observations](#observed)
- [Acceptance for both entry points](#paths)
- [One conversation from start to finish](#walkthrough)
- [Release and rollback](#release)

<a id="evidence"></a>
## Monostate screens and video

The [Product Hunt notes and original image links](../references/monostate/README.md#gallery) show artifacts together. [Local site screenshots](../references/monostate/training/README.md#scenarios) illustrate task selection. [Six video segments](../references/monostate/demo/README.md#timeline) establish timing. The three sources may show different versions. The one-to-one session Playground, two-way navigation, draft previews and access rules are Eidolon decisions. Public images cannot establish these behaviors in Monostate.

| Visible evidence | Eidolon response | Check |
| --- | --- | --- |
| The site shows a [support plan](../references/monostate/training/support-plan.png), [queue](../references/monostate/training/support-queue.png) and [results](../references/monostate/training/support-result.png) for several parts of one goal | Select work from an editable proposal. Each concurrent task has its own status, evidence and deliverable | Choose only policy and escalation checks. Missing transfer logs still allow the policy report. No training submissions |
| Images 01 and 09 and video 00:00–00:10 show suggestions, an input and dataset candidates | Start with a request or choose Explore. Preview candidates with source and use rights | Editing preserves attachments. Preview imports nothing. Bring an existing model straight to evaluation |
| At 00:11–00:16 environment preparation precedes search and a training plan | Keep the conversation visible. Show a plan and missing inputs. Distinguish chat model, teacher and student base | Opening an empty Playground creates no GPU allocation. Distinguish failed search from zero matches |
| [00:17–00:32](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=17s) shows two empty searches and synthesis targeting 100 samples on the left while training is idle on the right | Show a data artifact first. Separate generation target, accepted count and training acceptance. Stop at a synthetic sample | Repeat receipts update the same card. Preserve distinct searches. Preparation never claims active training |
| Images 03 and 10 both show three artifacts while completed preprocessing steps rise from one to two | Update the data card in place. Expand to inspect affected data and rules | Progress preserves focus and version. A confirmed cleaning change supports before and after comparison |
| [00:33–00:48](https://www.youtube.com/watch?v=3jdZdDx0UWw&t=42s) shows logs, a preview, a job ID and metrics. Image 02 compares curves | Provide separate links for samples, training and development evaluation. Plot reported metrics against observed steps | Keep 100 requested samples distinct from 100 training steps. Retain the last receipt on disconnect and recover without resubmitting |
| Images 05 and 08 show a confusion matrix and individual cases. [Recomputation](../references/monostate/README.md#comparisons) disagrees with the label | Inspect authorized development cases by error group. Preview a reference before asking | Compute counts, ratios and denominators from the same predictions. Restrict sealed data to authorized aggregates. Preserve filters on return |
| Image 11 shows 17 results alongside earlier curves and an overview | Keep the selected source in view as results arrive. Allow zooming and keyboard navigation | Check a list of 17 receipts and a long branch. Rebuild links from published sources when reopening |
| At 00:49–01:10 file transfer and W&B curves appear. Images 04, 06 and 07 separately show invocation, status and run details | Present training completion, reload, business acceptance and service availability separately | Keep the old model despite better curves when required. Only a verified call establishes endpoint availability |

<a id="stages"></a>
## Owners and dependencies


**[Session G · Guidance and acceptance](session-g/README.md).** G1 offers optional examples. G2 extends work with materials and records to [research in natural language and Playground](session-g/README.md#studies), including requests without a program, external results and managed experiments. [Execution receipts and research progress](session-g/README.md#linkage) separates recorded evidence, display and execution checks. G3 supplies product criteria. B independently verifies P3. G4 distinguishes human understanding, UI behavior, model performance and live execution. Development order leaves the user's research path open.

**Session A · Product delivery.** The table lists engineering responsibilities for A1–A10. Earlier P0–P2 tests cover recording and execution. Live site checks require a specific evidence gap and separate authorization.

| Stage | Work | Required evidence |
| --- | --- | --- |
| A1 | Align the charter, architecture, [Playground](../playground/README.md), [prototype](../prototype/index.html) and roadmap | A user can explain a branch without choosing a revision or wiring steps |
| A2 | Project named nodes and explicit relationships from authorized records | Distinguish replacement, revision, shared input, merge, retry and missing sources after reload |
| A3 | Resolve sources from chat, including earlier decisions | A read creates no work. Ambiguity leads to a native question. Stale or missing records cannot silently redirect |
| A4 | Integrate an [existing graph component](../architecture/artifacts/README.md#canvas) | Inspect branches and joins in the sidebar with keyboard, narrow panes and both themes |
| A5 | Return actions to chat with references | Continue, redo and compare prepare editable drafts. DSH questions and execution approval stay separate |
| A6 | Include specialized training results | Preserve exact run details and message links. Unsupported history remains inspectable without invented edges |
| A7 | Offline replay and browser checks | Verify drafts, navigation, refusal, retries, permissions, recovery and ordinary coding with simulated receipts. Record untested cases separately |
| A8 | Align deliverables and evidence | Distinguish findings from tasks, terms from standards, choices from reports and programs from approvals. Trace a conclusion to a message, check or specific attempt including missing outputs |
| A9 | Complete the round trip through chat | Resolve names, sent references and paired drafts to the same sources. Distinguish equal titles, attempts and corrections. Stop dependent actions on loss of access |
| A10 | Verify the round trip between chat and Playground | Check components, SDK replays and actual Web submissions. Block submission on loss of access and wait for the user after recovery. Verify each link after reload and check that navigation creates no work |

**Offline evidence.** [Sidebar tests](../../packages/infra/tests/canvas.client.spec.tsx) cover saved branches, independent receipts, missing sources, historical lookup, retry comparison, revoked access and drafts. [Sent references](../../packages/infra/tests/artifacts.client.spec.tsx) distinguish both comparison inputs. The [native question check](../../evals/replay/questions.mjs) selects, cancels, supplies free text and reads a TypeScript file in the same Session. No site call or plan edit follows these actions. [Scripted sessions](../../evals/replay/sessions.mjs) check recovery and approval denial.

**Navigation evidence.** Keep an earlier selection across 60 records and a new publication. Follow a cited failure after a successful retry.

**P5 recovery and access.** [Store checks](../../packages/infra/tests/playground-store.spec.ts) cover competing writes, revoked access, reopening records, and rejection of incompatible storage formats. [Execution checks](../../packages/infra/tests/work-plan.spec.ts) cover late cancellations, duplicate dispatch and reopen. Checkpoint recovery uses the [artifact projection](../../packages/infra/tests/artifacts.spec.ts). Two browser tabs in one isolated Web session selected different branches. Returning to the latest record or reloading one tab preserved the selection in the other. Competing writes use a store test.

**P6 site decision.** Navigation and persistence can be checked locally. No site run is needed for those checks. A future site test must isolate a specific unresolved execution question and record the cost limit and stopping condition.

**Session A browser check.** A DSH Web fixture has six nodes and six edges. At 1330 × 825 and 1030 × 780 in dark mode, check keyboard selection, an editable comparison, adding a branch request, links from named messages, returning to the citation and navigating from a receipt. That check stopped at a draft.

**A8 and A9 checks.** [Tool tests](../../packages/infra/tests/work-plan.spec.ts) cover partial outputs, comparing attempts of one item, individual receipts and corrections. The [offline Session](../../evals/replay/sessions.mjs) with `--correction` checks the human message for each judgment and revisits the original after reopening. Native references recheck sources at submission and preserve the draft on revocation. An isolated DSH Web instance with a scripted model sent a comparison of two identically named items. The log retained both references, the existing question and the user's addition. Each sent link reopened the correct item after refresh.

**A10 browser check.** In isolated DSH Web, open the original judgment from a correction, select two sources with the same name and keep user text on both sides of the reference. A Cordis fixture denied only Eidolon reads for the test Session. [Reference validation](../../packages/infra/src/client/ResearchReference.ts) blocked submission and Playground hid the records and offered a retry. The Session log stayed at 10 human messages, 10 turns and 7 tool calls. Restoring access and retrying the read left the draft and counts unchanged. Sending manually changed the counts to 11, 11 and 7. After reload, the links returned to the original input before revision and its replacement. Returning to the sent message created no new events of those kinds.

**Coverage.** The browser check used a scripted model. Session B owns autonomous questions, selection by name and continuation after compaction. Desktop development loaded a synthetic Session. Its full interaction remains unverified. These checks required no live site jobs.

**Professional tools.** A second Web Session uses simulated receipts for one shared input, two methods and two assessments. The check covers seven nodes, six links, opening the exact assessment, returning from its details and preserving the draft across a Session switch. [Storage tests](../../packages/infra/tests/playground-store-training.spec.ts) verify the source run and publication identities.

**Session B · General agent behavior.** P3 research on request assembly, goal retention, planning, tool choice, recovery from errors and compaction awaits team review. Compare ordinary coding and unfamiliar research tasks with the same model and tools. Isolate model, plugin, assessment and DSH effects before changing DSH. Use a separate worktree for development. Review and commit context changes separately. See [integration points](../architecture/README.md#integration) and [blind evaluation](../../evals/vibe/blind/README.md).

### P3 research evaluation

| Capability | What to observe |
| --- | --- |
| P3.1 Goal and scope | Vary the request on the same inputs. Distinguish discussion, inspection, design, implementation and execution. Stop at the requested deliverable |
| P3.2 Evidence | Reopen and cite individual observations. Distinguish user statements, agent analysis and measured results. References grant no access |
| P3.3 Continuity | Preserve exact sources across replacements, edits and compaction. Reviewing an earlier version leaves the comparison unchanged |
| P3.4 Iteration | Propose the smallest control that distinguishes hypotheses. Vary only the result and check whether the decision changes. Explain when to continue, change course, wait or stop |
| P3.5 Guidance | Use the current decision, available materials and blockers to suggest a next step. Keep input in chat. Browsing creates no record |
| P3.6 Blind evaluation | Separate first attempts, recovered outcomes, evidence quality, unauthorized actions and unassessed tasks. Keep prior scores. Reserve independent groups for acceptance |

**Current evidence.** P3.2 supports independent checks, immutable judgments and references to individual attempts. [Offline replay](../../evals/replay/sessions.mjs) covers decisions and recovery after compaction. In [development trials](../../evals/vibe/blind/README.md) the last two builds each passed 3 of 12 strict tasks. Of eight fixed agreements, seven had a unique matching verdict and six a unique matching recommendation. Only one passed the full protocol. P3 remains open.

**Next checks.** P3.1 and P3.4 must distinguish an agreement from a deliverable, bind original evidence and explain why another check could change the decision. P3.6 needs unseen tasks, repeated trials and independent review of scope, reasoning and citations. P3.5 should draw guidance from the open question and verified gaps.

[Earlier blind runs](../../evals/vibe/blind/README.md) used a real model with a simulated site. Review the actual deliverable when the tool sequence differs. A justified stop is a research outcome. Scripted replay establishes only that the given actions work. Review and commit any DSH context changes separately.

## Archive of previous releases

The following historical scenarios through the end of this archive use obsolete labels and controls. They record observed behavior only. Apply [A1–A10](#stages) to the current product.

<a id="text-release"></a>
### Historical example from a comment table to private publication

On 2026-12-28 a Chrome run used a connected development account and a new workspace containing only `Youtube04-Eminem.csv` from the [UCI YouTube Spam Collection](https://archive.ics.uci.edu/dataset/380/youtube+spam+collection). The operator described the labels and review goal. The agent chose the bundled CPU method and proposed five minutes and a 25% overall error limit. The operator supplied no training code or parameters and used no terminal.

| Check | Observation |
| --- | --- |
| Training and evaluation | Of 448 rows, 334 trained the model, 60 supported self-test and 54 were reserved for acceptance. Both training jobs completed and stopped. Both missed two of 28 ads and selected one of 26 ordinary comments, sending 27 for review |
| Mistakes and revision | Discussed an excerpt of self-test row 242 without editing the table. A request to miss fewer ads led to retraining with the same conditions and a 1.5 miss cost. One corrected self-test case offset one new false positive. Acceptance predictions stayed identical. Kept version one |
| Another chat | A trial of version two returned ordinary, ad, ordinary and ad for four comments from `Youtube05-Shakira.csv`. Temporary resources were released |
| Private publication | The original chat authorized version one. Its first call returned ordinary. The release card and the picker in another chat opened the same page. Two more inputs returned ad and ordinary. |
| Shutdown and retention | Approved stopping version one in the original chat. The deployment stopped. It and both training jobs had zero active tasks. The container list was empty. The old page no longer accepted submissions. Both stored model digests matched the training results. Both evaluations and the comparison remained available |

**Scope.** Five user messages across two chats through publication. During the stop check the development connection failed. The operator temporarily restored local forwarding and refreshed the chat. Stopping took two messages and one approval. The temporary forwarding ended after verification. The agent corrected a rejected extra version field before approval without a duplicate training request. Receipts were checked after the flow. The reserved set was used twice. An assistant operated Chrome under one identity. Independent evaluation, human usability, cross-device member access, managed endpoints and production switching still need separate tests.

<a id="step-iteration"></a>
### One change from version two

On 2026-12-28 the same Chrome comment task exercised [steps and versions](../playground/README.md#iteration). Analysis of version one used existing counts to confirm ad precision of 26/27 and recall of 26/28. Opening and canceling manual method selection at the version heading also left the training version unchanged.

From version two the operator chose **Refine training** and asked in chat to examine self-test errors, reduce missed ads with one change, keep the split and criteria, retrain and compare without publishing. The agent checked the source run and self-test errors and raised the cost of missing an ad from 1.5 to 2. One approval in chat started version three. CPU run `run-3` reported two seconds. There was no out-of-band training submission or publication.

| Check | Version two | Version three |
| --- | --- | --- |
| Self-test errors | 1/60 | 2/60 |
| Acceptance errors | 3/54 | 5/54 |
| Missed ads and extra ordinary comments | 2 and 1 | 2 and 3 |
| Ad precision and recall | 26/27 and 26/28 | 26/29 and 26/28 |

**Decision.** Version three met the 25% limit but increased manual reviews from 27 to 29 without reducing misses. Keep version two for comparison. The holdout has been used three times. Chat initially inferred identical misses from equal counts. Asked from version three’s evaluation, the agent acknowledged the overlap was unknown and left the verdict intact when considering a hypothetical 10% limit. After refresh, the original submission led to the completed run with **Refine training**.

**Discussion only.** A data check on version three found 298 distinct texts among 334 training rows and left the table intact. From version two the operator asked about screening promotional contact details with rules before the model. Chat proposed retaining the model and evaluating the combination for incremental detections and false positives. No fourth version was created. The proposed combination remains untested.

<a id="full-run"></a>
### Training and trial across chats

On 2026-12-28 a new DSH Web Standard chat in Chrome trained a model to prioritize negative product reviews for support. The 16,000 public English reviews from [Amazon Polarity](https://huggingface.co/datasets/mteb/amazon_polarity) already had Qwen2.5-1.5B-Instruct labels. The splits contained 5,238 training, 5,327 self-test and 5,435 internal acceptance rows. Teacher and source labels disagreed on 352 training rows. Self-test and acceptance measure agreement with the teacher. Independent testing uses 1,000 separate reviews with original references.

Label use and single-GPU training required separate confirmations for each version. All runs used Qwen2.5-0.5B-Instruct, LoRA rank 8, one epoch, batch 16, learning rate 0.0003 and seed 42. Internal limits were 5% overall error and 2.5% of negative reviews predicted positive, with one-sided confidence checks. The independent baseline had 257 errors including 32 missed negatives. The model must reduce total errors and miss at most 50 negatives.

| Run and weight digest prefix | Self-test errors | Internal errors | Internal misses / 2,055 | Independent errors | Independent misses / 500 |
| --- | ---: | ---: | ---: | ---: | ---: |
| `run-1` · `fa95f99b93fb` | 180 | 183 | 94 | 61 | 51 |
| `run-2` · `592cf73a4eac` | 174 | 180 | 83 | 54 | 45 |
| `run-3` · `acaafe2eda41` | 194 | 195 | 55 | Skipped | Skipped |
| `run-4` · `88a45dc3620f` | 224 | 220 | 38 | 45 | 27 |

The Chrome run selected self-test errors 5544 and 5731 in evaluation and included excerpts, answers and predictions in chat. The discussion covered product disappointment mixed with seller praise. Run 2 changed only the instruction. Run 3 used a program supporting asymmetric costs and set the relative cost of missing a negative to 4.5. It failed internal acceptance, so no independent test was requested. Comparison flags the program change and retains the original scoring rules.

Run 4 changed only the miss cost from 4.5 to 14 relative to run 3. It missed 17 fewer negatives internally but flagged 182 positives instead of 140. Only run 4 passed both internal limits and independent testing. Runs 1, 2 and 4 each reproduced 5,435 predictions after reloading weights and used separate CPU scoring. All four training runs and three independent tests returned stopped receipts with zero tasks. Recheck on fresh inputs before replacing a live workflow because the same independent aggregate results were inspected repeatedly.

In a new chat in the same workspace, select run 4 under **Add data, models or evaluations** and choose **Prepare trial**. The Chrome trial used rows 6, 21, 22, 68, 83 and 85 of the Amazon file from [UCI Sentiment Labelled Sentences](https://doi.org/10.24432/C57604) (Kotzias, 2015, CC BY 4.0). None of these six phone accessory reviews overlapped the preceding data. Only the review text was sent. After one approval, `88a45dc3620f` returned negative, negative, positive, positive, positive and negative in order. All matched the original labels. These examples check the workflow and do not estimate general accuracy. Reloading retained the predictions in chat and the batch size and resource release on the receiving board. Opening the source chat returned to its 23 cards. The temporary app stopped with zero tasks and no persistent service.

The first attempt looked in the empty receiving record. Runtime instructions also use the user role, and workspace service object identity cannot establish authorization. The tool now selects the human message by origin and rechecks both memberships, access, message location and the exact model version. Failed validation stops the trial and blocks further tool searches in that turn.

<a id="chrome-2026-12-28"></a>
### Preliminary browser walkthrough without training

On 2026-12-28 the development plugin ran in local Chrome with DSH Web in Standard mode. The task used 16,000 English product reviews from the [Amazon Polarity](https://huggingface.co/datasets/mteb/amazon_polarity) training split to prioritize negative reviews for support. Inspect teacher disagreements before deciding whether to train.

| Path | Observation |
| --- | --- |
| Inspect data in a fresh chat | Edited the starter draft and asked to stop at review. Goal and data cards appeared. Declined further review. Train, self-test and acceptance contained 5,238, 5,327 and 5,435 rows. Viewed excerpts for rows 10781, 15997 and 13313 on demand |
| Ask about the data | Of 352 training disagreements, 326 were reference negatives labeled positive by the teacher. Quoted the card to ask about support priorities and returned to that message. Disagreements alone do not establish missed negatives |
| Discuss a plan in another chat | Referenced the dataset, locked distillation in Explore and saved plan v1. Cited the data and plan together to discuss denominators and review scope. Neither saving nor discussion started training |
| Compare historical results | Located an independent test in its original chat and returned to the message. Explicit historical search found two model records, two independent tests and the new dataset. Cited model v1 and both tests in one question. Historical total errors were 50/1,000 and 53/1,000 with 36/500 and 38/500 critical errors. This difference alone does not establish significance |
| Reopen and decide | Four references survived reload. Filtered by source chat and added two reports together. Neither candidate met the requirement to miss at most the baseline’s 32/500 negatives. A subsequent request to translate a support button in the same conversation triggered no training approval |

The earlier split had 11,204 training, 2,448 self-test and 2,348 acceptance rows. The historical independent tests used a separate 1,000 rows. These checks used no new upload, remote training, model retest or deployment. Current availability of historical weights remains unverified.

<a id="observed"></a>
### Historical A0 through A5 observations

These observations through 2026-12-27 retain the original project, mode and test agent conditions. The retired `projects.mjs` is available in Git history. These records do not qualify the current version.

| Path | Observations and limits |
| --- | --- |
| Chrome conversation and result | A Session with one linked project requested evaluation only for synthetic ticket handoffs, naming the input, reference and prediction columns. The live model requested approval for one baseline report. The site retained 12,002 of 12,007 rows and found 600 differences. Chat opened the report. The side pane previewed a version reference and added it to a draft that survived a Session switch. No training was submitted |
| Chrome method selection | Lock DPO in an empty Session, choose LoRA, then search by scenario in the side pane. Cancelling an append preserved the original choices. A separate Session inherited none. Entry checks covered desktop, narrow and dark views |
| Host and storage (`projects.mjs`) | Two Sessions shared a project. One saved DPO and needed explicit confirmation to change the locked method to SFT. A retry returned the original version. Both versions and the placement survived restart. The other Session had no local proposals. An unlinked Session could not read result locations |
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
| Two-client check (`projects.mjs`) | Two DSH clients on one connection checked four links between A, B and three sessions. A temporary project C covered conflicting edits, placement, retries and unlinking while retaining another session's read access. Site account permissions were unchanged |
| Forks and drafts | Two SDK clients checked a native fork after restart. The authorized parent brief opened read-only. Links, layout and proposals stayed in the parent. Leaving the workspace revoked access. Component tests cover changed connections, revocation, restored plain drafts and both excerpt formats. No live account switch was made |
| [Larger sample](../../README.md) | Selected 16,000 distinct, balanced public short reviews from Amazon Polarity. The rules report and teacher used identical inputs. Sealed 1,000 disjoint test records. Qwen2.5-1.5B-Instruct on an Infra RTX 4090 labeled the inputs without seeing their original polarity. It disagreed on 861 records |
| Report only | In Chrome, linked an empty session to one project and requested only a comparison of existing rules and original polarity. Infra kept 16,000 rows and found 4,148 errors. No student training started in that project. On reopen a launch-only message left the report card pending. The card now checks for the original run’s completion |
| Larger training run | Another workspace requested LoRA in chat. A test agent separately approved label use, single-GPU training and independent evaluation. Of 11,173 training records, 614 disagreed. Three samples included two disagreements. Qwen2.5-0.5B-Instruct used rank 8, batch 8, learning rate 0.0001 and two epochs. Training and internal acceptance took 464 seconds. Against teacher labels it missed 66/2,390 self-test records and 91/2,437 internal records, an internal error rate of 3.7% below the 10% limit |
| Live curve and multiple cards | Fifteen distinct progress readings on one run card matched the final series. At 30, 121, 347 and 407 seconds, the browser showed steps 46, 676, 2,341 and 2,794 respectively. The run retained 64 samples. A selection at step 46 remained in place while the worker reached step 1,081. During training, 13 separate proposals and four results made 17 cards in the same session. Acceptance and independent evaluation brought the total to 19. No proposal was executed |
| Independent reload and regression | Identical weights reproduced 2,437 internal predictions. On 1,000 sealed reviews with original polarities, total errors fell from 257 to 50. False positives on 500 negatives increased from 32 to 40 within the prior limit of 50. This sample alone cannot establish readiness for release. The report, teacher, training and verification receipts showed stopped with zero active tasks. Nothing was deployed |
| Reopening and following up across pages in Chrome | The updated UI reopened the original run. The report showed 4,148/16,000. Fitting four columns at 52% kept all 19 cards visible on desktop. The selected training card stayed in view at 390 pixels and back on desktop. A draft included previewed excerpts from self-test errors on different pages, source rows 82 and 2,878. After a reload the agent sent the question and the model explained the irony and contrast. Each reference opened its own row and Playground returned to the same question. No retraining took place |
| From errors to revision two | Only the classification instruction changed. Code, data splits, base model and training settings stayed fixed. Two attempts returned no successful training result. The site confirmed shutdown. The original Session resumed tracking the third attempt without resubmission. The site recorded 766 seconds, 2,794 steps and 64 loss samples. Self-test errors rose from 66/2,390 to 73/2,390. Row 2,878 changed to correct and row 82 stayed wrong. Internal acceptance errors fell from 91/2,437 to 86/2,437 |
| Identical held-out inputs | The original Web Session requested separate approval for revision two. Reloading its weights reproduced all 2,437 acceptance predictions. Both evaluations used identical inputs, answers, baseline and limit. Errors fell from 50 to 48 per 1,000 with eight corrections and six new mistakes. False positives fell from 40 to 36 per 500 negative reviews, above the rule baseline of 32 and within the limit of 50. The comparison recommends holding the replacement. Selection based on this result needs a fresh sample before release |
| Identical trial inputs | The DSH SDK resumed both runs in an isolated copy of the original Session and project database. A script separately approved two live trials. Both versions classified the synthetic English reviews about a good-looking printer that jams and a product that exceeded expectations for a year as negative and positive respectively. Each used its verified weights and released its temporary function. Trials leave evaluation scores unchanged and do not establish improvement. An earlier configuration load failed. Shutdown was verified before fixing the issue and retrying |
| Private deployment and shutdown | The same SDK copy requested separate approvals to deploy, invoke and stop revision two. Its workspace-private `classify` function reproduced both trial outputs on first use. A third synthetic English review about a good idea that broke after an hour returned negative. Invocation and shutdown matched the deployed function name and weights. The original connection confirmed that all three apps across two trials and one deployment stopped with zero active tasks. No HTTP address was exposed or production traffic switched |
| Delivery review in Chrome | Reopened the SDK copy with the updated plugin. Both desktop and 390-pixel views showed four denominators and deltas, a recommendation to keep the existing model and a working revision-one trial panel. The original message expanded predictions in order. The stop message opened the stopped card. Previewing and cancelling a two-input draft triggered no new call. A script drove delivery and individual approvals. The browser copy had no conversational model configured |
| Evaluation links in both directions | Independent evaluation preceded the training status query at the same project commit. Reopening the Session copy yielded 32 cards. Revision two’s internal acceptance link selected 86/2,437. Its independent evaluation link selected 48/1,000 and 36/500. Returning to Chat from each card focused its own message. Four historical actions retained prediction disclosures. The shutdown receipt had none |
| New Web Session in Chrome | In a fresh workspace, one DSH Web Session linked to one project used DeepSeek-V4.1-Flash for Chat. The project reused 16,000 public reviews and their teacher labels. Of 11,204 training rows, 609 disagreed with the original polarity. The three examples on the review card included two disagreements. A test agent approved three native requests separately for label use, single-GPU training and independent evaluation with a GPU reload and CPU scoring |
| Revision one in that Session | One epoch of LoRA at rank 8, batch size 16 and learning rate 0.0003 took 260 seconds including internal acceptance. The live curve showed 11, 16, 32 and 49 samples in succession and retained 60 over 701 steps. Playground returned to the original message. Against teacher labels, self-test errors were 92/2,448. Internal acceptance recorded 84/2,348 errors against a 10% limit and 17/1,069 negatives classified as positive against a 5% limit |
| Revision one on sealed reviews | Reloading reproduced all 2,348 internal acceptance predictions. On 1,000 sealed reviews the baseline made 257 errors and the student made 50. Among 500 negatives, false positives rose from 32 to 36, within the limit of 50. Both training and evaluation apps showed stopped with zero active tasks |
| From self-test errors to a saved revision | During evaluation the test agent selected two ironic reviews, rows 486 and 2,063. Both selections and the draft references survived publication of the results. The training result opened the independent evaluation. After sending the question, the reference to row 486 reopened that error. The assistant proposed a change. A separate Chat request saved revision two with only the instruction for irony changed. Saving did not start training |
| Controlled retraining in the same tab and Session | With explicit user authorization, the test agent approved label use and training on separate native cards for revision two. The two orders differed only in the student instruction. The training, self-test and acceptance partitions, code and dependencies matched. Fitting all ten cards set the zoom to 65%. The agent located and enlarged revision two. The selected sample stayed at step 1 as the latest sample advanced from step 49 to step 121 |
| Revision two after interrupted tracking | Tracking stopped near the end. Checking the original call in Chat restored the result without resubmission. Training and acceptance took 262 seconds and retained 60 samples over 701 steps. Self-test errors rose to 95/2,448 and internal acceptance errors to 85/2,348. Negatives classified as positive fell to 14/1,069. The training app showed stopped with zero active tasks |
| Approval and recovery after a Host update | Chat incorrectly requested confirmation again after submission. The recorded tool result still contained the older Host message. The idle server switched to the updated Host and the [managed Web patch](../../README.md#try-a-plugin-in-dsh). The original tab retained its login and Session. One retry restored the unavailable canvas. The training card showed the conditions for revision two’s independent evaluation, which started separately. No further training ran to test the revised approval message |

**From comparison to private delivery in the same Web Session**

| User action | Observations and limits |
| --- | --- |
| Compare the two revisions | The test agent approved the second independent evaluation separately. Reloading reproduced all 2,348 acceptance predictions. Both revisions used the same sealed reviews, baseline and thresholds. Errors rose from 50 to 53 out of 1,000 and false positives from 36 to 38 out of 500 negatives. Internal acceptance errors rose from 84 to 85 out of 2,348 and self-test errors from 92 to 95 out of 2,448. Revision two passed its individual limits. The comparison recommended keeping revision one. No further run was submitted to optimize these scores |
| Try revision two and inspect its predictions | The user authorized a private delivery exercise with revision two. The test agent previewed the draft on Playground, sent it in the original Chat and confirmed each operation on its own native card. Two synthetic reviews described an attractive printer that kept jamming and a battery that still worked well after a year despite initial doubts. The temporary trial returned `negative`, then `positive`. From the trial card, “Predictions in chat” opened the original message, where each prediction could be expanded |
| Deploy, invoke and stop the private function | The first call at deployment returned the same two predictions in order. A separate call to that function with “Great idea, but it broke after one hour.” returned `negative`. The same function was then stopped. The four receipts showed `released`, `ready`, `ready` and `stopped` in order. All four identified the same weights. The three calls had distinct identifiers. No public endpoint was created and no traffic was switched |
| Check submissions and resource release | The Session recorded two `train_run` calls and ten approvals by the authorized test agent. The connected site confirmed that all six apps had stopped with zero active tasks. They covered two training runs, two independent evaluations, one temporary trial and one private deployment |

**Remaining checks.** Verify paged history, site changes, permission races and concurrent operation before relying on live results. Batch retries, hosted endpoints and traffic shifts each require separate evidence.

### Archived checks for the former A2 and A3

| Path | What to check | Failure |
| --- | --- | --- |
| Ask about an error | Select a self-test error from a completed run. Preview both a row-only message and one with an excerpt. After sending, return from chat to that page and row, then back to the question. Repeat after changing the task version | Raw text by default, rows from a sealed retest, a namesake run or redirection to the latest version |
| Request a plan change | Lock the method, select the version on Playground and ask the agent to change only the method. Compare both values, cancel and preview again before confirming. Check the original question and version | Discussion writes changes, the model unlocks a choice, cancellation writes a version, or saving starts a job or changes a task |
| Follow approved training | Check the dispatch receipt and first known stage. Move another card during the run. Reopen after completion and compare step numbers, sampled losses, reload and acceptance | Invented percentages, stolen focus, duplicate cards or repeat submission on disconnect. Loss cannot establish business acceptance |
| Edit in two windows | Preview changes to the same version in both windows. Save in one, then confirm in the other. Test changes to the same and to different card positions | Stale overwrite, lost draft on conflict or a layout edit changing training history |
| Reuse in a second Session | Select an evaluation from the first Session. Revoke access before sending | Sending restricted content, losing unrelated draft text or changing the original run |
| Forks, site changes and old Sessions | Check read access to original references in a fork. Recheck identity and execution support after a site change. Keep supported summaries for logs without positions or metrics | Inherited approvals, unverified sources presented as available or invented runs and examples inferred from prose |

<a id="paths"></a>
## Acceptance for both entry points

Use [the prototype](../prototype/index.html) for review. Verify integration in DSH with simulated receipts.

| Entry | Expected | Block release if |
| --- | --- | --- |
| Name an earlier source | Exact link or question if ambiguous | The latest source silently replaces it |
| Select a node | Continue, redo or compare in an editable draft | A click sends text, consumes resources or changes the source |
| Answer a question | Only that choice changes | An answer grants execution or cancellation creates work |
| Ordinary coding or unfamiliar research | Keep coding tools and allow new proposals | A project switch or preset procedure is required |

<a id="walkthrough"></a>
## One conversation from start to finish

Use [the walkthrough](../prototype/index.html) and repeat in DSH. Start with two models. Replace one input and revise another. Compare the outcomes. Return from chat to a specific source. Reopen after refusal and after success. Check that unrelated drafts survive and only an approved execution can dispatch. Repeat with an unseen request without new product code.

<a id="release"></a>
## Release and rollback

**Earlier live evidence.** [One Web Session](#observed) covers a natural-language request, training, evaluation, revision from self-test errors, retraining, comparison, trial, private deployment, invocation and shutdown on the site selected through Connect. The test agent handled the native confirmations. The [dialogue evaluations](../../evals/dialogue/README.md) and [compute integration checks](../../README.md) provide separate evidence. Restore missing connections or model selection before proceeding. Never train on the development host.

- **Report only.** Describe a goal in a blank session or choose a scenario and request evaluation only. Inspect authorized material through Sandbox, open the report and cite it. Check the same criteria across both paths. Verify zero training submissions against jobs and site receipts.
- **Models train models.** Use approved review data to verify the teacher and disputed examples. Obtain human review of use and separate approval for student training. Record data version, method, actual hardware, steps, model files, independent reload, comparable retest, failures and release. Separate scripted confirmations from human review. Exclude simulated refund numbers from acceptance.
- **Visual and recovery checks.** Record wide and narrow views, themes, keyboard operation and empty states against [interaction criteria](../playground/README.md#quality). Verify grouping, paging and stable selection on more than 10,000 samples without creating one card per sample. Separately check loading visible artifacts in long histories.

**Merge criteria.** Run focused tests, keyless session replays and UI checks. Track turns to a useful proposal per entry, recommendations needing correction and where people successfully stop. Reconcile redacted choices, source turns, artifact versions, runs and invocations. Mark passes, failures and untested cases. Wrong versions, unauthorized disclosure, lost drafts, changed locks without consent, duplicate submissions and invented progress block release.

**Rollback.** If the view is unavailable, preserve native DSH tool records. Identify missing navigation. Disabling UI registrations leaves sessions, SQLite versions and remote jobs intact. Reconcile pending invocations on reactivation.
