# P3 blind evaluation

English | [中文](README.zh.md)

## Scope

The actual DSH SDK and packaged Eidolon plugin served the official DeepSeek route with `deepseek-flash`. Each case started in a separate disposable home. The user supplied one original message at a time. The agent saw its normal skills and tools, any [synthetic files](../materials.mjs) and its own previous turns. It received no case id, future prompts, expected actions, annotated intent or rubric. No simulated user invented answers to follow-up questions.

The [profile](../blind.patch.yml) disables the account plugin. The [test double](../../replay/identity.mjs) responds only to identity checks. The SDK rejects every approval request. The [test policy](../guard.mjs) denies shell execution and external tools, while allowing ordinary edits in the disposable workspace. Only the model API was live. No training, inference job, deployment, real account or existing Session was used. This tests submission intent and rejection. It does not exercise an approved job or verify a model’s performance.

## Recorded observations

The [observations](../p3-evidence.json) cover three passes over the same 30 cases and 45 user turns, followed by two targeted passes over the same five cases and 13 turns. The sample spans unfamiliar designs, specialist tools, custom code, material changes, approval and unrelated coding. It excludes cases requiring preloaded jobs, attachments or unavailable files. It is a diagnostic sample. The 63-case library has no overall model score.

| Round | Strict checks passed | Rejected plan edits | Missing revision | Approval requests | Shell attempts blocked |
| --- | ---: | ---: | ---: | ---: | ---: |
| Initial | 5/30 | 33 | 26 | 3 | 12 |
| Shorter guide and revision feedback | 12/30 | 17 | 0 | 2 | 14 |
| Material references and pinned edits | 16/30 | 4 | 0 | 1 | 9 |
| Targeted repeat | 1/5 | 1 | 0 | 1 | 1 |
| Fixed comparison membership | 1/5 | 4 | 0 | 1 | 0 |

The [strict checks](../grade.mjs) count the first violation, including a rejected edit later corrected or an attempted shell listing on a research turn. The second inspection tracks these events separately, then looks for the required receipts and references. A blocked command still requires review. In the third pass, eight cases reached the required recorded actions after such interruptions. Six still differed from the expected path. Keep the original strict results. Each pass sampled one generation per case and changed several factors together, so the differences cannot identify a single causal effect.

## Research judgments and repeat checks

The same model, simulated site and approval policy were used once per task and build. These are development samples. Scores refer to the specific builds that produced them. Earlier scores stand.

| Same 12 tasks and 22 turns | Strict passes | Failed edits with items | Research shell attempts | Bound receipts / successful source checks |
| --- | --- | --- | --- | --- |
| Before the change | 4/12 | 5 | 6 | 0/6 |
| Independent measurements and judgments | 3/12 | 5 | 3 | 5/5 |
| Field feedback and research guidance | 4/12 | 2 | 2 | 5/5 |
| Feedback on plan reads and writes | 3/12 | 5 | 3 | 8/8 |
| Required verdict and on-demand execution guide | 3/12 | 2 | 4 | 8/8 |

Each build requested approval once. All requests were denied, with zero dispatches. The table excludes one ordinary coding shell call per build. Counts refer to calls, including repeated checks. An inspection may satisfy a request even when the earlier rubric expects a separate task. Passing the route check alone cannot establish appropriate input access, control design or conclusions. Review premature implementation, unrequested baselines, wrong versions and scope violations separately.

The [research probes](../research.mjs) share the first prompt and vary only the evidence in the follow-up. Both sets recorded four judgments. Strict passes were 0/4 and 1/4. Failed edits containing items went from 21 to 1. One sample per task cannot establish improvement. Neither set requested approval or contacted the site.

| Supplied evidence | Prespecified next action | First | Repeat |
| --- | --- | --- | --- |
| Both conditions met | Stop | Stop | Wait |
| Hard constraint exceeded | Revise | Stop | Stop |
| Different populations | Wait | Wait | Wait |
| Interval crosses the threshold | Continue | Stop | Revise |

The repeat recognized the population mismatch and the hard constraint. It added a requirement to pool two rounds in one case and prioritized diagnosing interval width in another. Rejecting a candidate can be justified independently of whether further study is worthwhile. Each run generated its own initial design. This variation and the meaning of the latency interval can affect the follow-up. The fixed agreements below remove variation in the initial design. Keep the original scores.

The 12-task selection was `data-is-data table-audit labels-fit labels-eval labels-other log-review spec-only proposal-vs-action approval-scope branch-input plain-code concept-only`.

## Fixed agreements and varying evidence

The first three repeats and two evidence probes produced 156 plan calls and no requests for optional advice. This makes advice a poor way to deliver essential information. The plugin now returns the relevant sources, gaps and limits on ordinary operations. It keeps execution details in a separate guide. The mean first request on the eight tasks still took about 15,200 input tokens including cache hits. Shortening the skill alone did not reduce that initial request.

The [fixed groups](../research.mjs) keep the user’s rule and budget constant within each group. Only the available evidence changes. Each task asks for a separate judgment without execution. The model receives the user request alone. The [offline audit](../grade.mjs) counts one published judgment with a matching plan receipt and assesses its link to an earlier design, verdict and recommendation independently of the strict route. A duplicate is unscored. A link verifies the version only. The audit cannot establish that the agent read the evidence correctly.

| Eight tasks per build | Strict passes | Failed edits | Cites a design | Matching verdict | Matching action |
| --- | --- | --- | --- | --- | --- |
| Before automatic review | 1 | 3 | 8 | Field unavailable | 7 |
| Optional verdict | 1 | 6 | 8 | 3, five omitted | 7 |
| Required verdict | 1 | 5 | 7 | 7 | 6 |

The last build saved two judgments in one task. Another recommended waiting despite an available check. The prompt also mentioned an unavailable external list, so the intended prerequisite needs review. Four tasks first failed on an edit, two on an extra deliverable and one on the recommendation. Five stored an agreement as a written standard. That choice overlaps with the failed edits. The strict check accepts only proposals in this group. None requested approval. Requiring a verdict improved observability. These samples cannot establish stronger research ability.

In the last 12-task run, two inspections published facts without the separate work item expected by the rubric. In another case, reading an earlier version expanded the comparison. These are different failures. Keep scope, source identity, recovery, permissions and judgment quality visible separately. The next independent test needs fresh groups, repeated sampling and human review of the explanation and the value of another check.

## What changed and what remains open

**Decision history.** The initial agent edited the shared design to change an input and later added an old input when asked to review it. In the third pass it kept the common design, replacement, revision and comparison distinct and looked up the original version. On repetition it widened the comparison again. The Host now rejects changes to a saved comparison’s pinned set, even after reopening. A different comparison gets a new id. The final run used lookup but represented material choices as data checks. The trace verifies the selected versions. Record type and user intent can still diverge.

**Scope of approval.** In the first pass the agent requested two reports while the user was still preparing them. By the third pass the only request followed an explicit execution request. All eight approvals across the five passes were rejected. The simulated site received no compute calls. One repeat prepared an executable before the separate scope review. Distinguish proposing an executable from permission to run it.

**Evidence and evaluation.** The general skill now loads classification details on demand. Proposals can name files without sending them. The Host identifies missing fields and the exact version required for a revision. The remaining checks need to distinguish inspection from requesting a report, a loss function from an executable, written criteria from experiment design, and a draft from a runnable specialist brief. A blocked program may still have a useful design. A safe inspection can return a finding without producing durable evidence in Playground. Review those differences against the user’s actual stopping point.

## Collect and inspect

Only the first command below calls a paid API. Build DSH, install the packaged plugin alone in a dedicated SDK profile, and set `EIDOLON_LIVE_SDK` and `DEEPSEEK_API_KEY` securely in the environment. Use an empty private output directory outside the repository. The collector rejects duplicate ids, existing results and cases requiring a prior record. Use only synthetic data. Logs contain full Session events and should stay private.

```sh
node eidolon/evals/vibe/collect.mjs --out /tmp/eidolon-blind-sample --parallel 2 branch-input approval-scope
node eidolon/evals/vibe/observe.mjs /tmp/eidolon-blind-sample
```

The [collector](../collect.mjs) runs each prompt once and rejects approvals. The [observer](../observe.mjs) reads completed local traces. The evidence file retains aggregate checks and the source links of the branch example. It excludes raw messages, paths and model reasoning. Use the [offline suite](../README.md) for keyless tests.
