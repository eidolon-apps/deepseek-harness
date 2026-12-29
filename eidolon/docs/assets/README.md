# Reuse across sessions

English | [中文](README.zh.md)

[Playground](../playground/README.md) · [Storage](../architecture/persistence/README.md)

## One session, one Playground

Start from the result you want. Each main conversation keeps its own plans, tasks, experiments, reports and card positions. Open the original conversation to continue a run or compare versions. A new conversation has a separate Playground.

## Bring a result into a new conversation

1. Start a new chat in the same workspace and choose **Use from another chat**. After the first message, use **+** in the composer. **Include models and evaluations from older chats** also checks eligible records in earlier conversations.
2. Search for a chat or task and filter by type. Check the source, version and run. Choose **Add to chat** for one item or **Add and keep choosing** for several, then **Back to chat**. Existing text and attachments stay in place.
3. Add your question and send. For example, ask whether a new evaluation uses the same scoring rules as the old one. If access has changed, remove the reference or select it again.
4. With an empty message, select an eligible model and choose **Add and prepare a trial**. Supply up to ten lines of 512 characters each. Sending saves the inputs in Chat. A separate approval shares them with the training site. Check predictions and resource release. For a published model, open its existing trial page and submit there. Neither route counts as evaluation.
5. After sending, open the evidence from the message. Each verified result has one card with a separate return link for each question. **Open source chat** rechecks access and the version before switching to the original conversation. If access or content changes, the interface reports an unverified source. Previously sent text remains in the receiving session. A historical receipt cannot establish current model availability.

| Type | Included in the reference | Before using it |
| --- | --- | --- |
| Dataset | Relative file name, columns, digest and split information, or a cleaned volume path and digest | Check file availability and digest in the receiving session. Review teacher labels separately |
| Model | Run, volume, path and available weight digest | Approve a one-off trial separately. Open the existing service for published versions. Manage or stop it in the original chat. Earlier records support discussion only |
| Evaluation | Published aggregate counts, scores or verdicts | Check the population, split and scoring rules before comparing |

Adding places the reviewed content in the message box. It does not send, transfer files, samples or sealed answers, or carry over jobs or approvals. A session outside a workspace can keep its own training records.
