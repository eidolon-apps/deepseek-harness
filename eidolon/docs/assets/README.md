# Reuse across sessions

English | [中文](README.zh.md)

[Playground](../playground/README.md) · [Storage](../architecture/persistence/README.md)

## One session, one Playground

Start from the result you want. Each main conversation keeps its own plans, tasks, experiments, reports and card positions. Open the original conversation to continue a run or compare versions. A new conversation has a separate Playground.

## Bring a result into a new conversation

1. Start a new chat in the same workspace and choose **Materials**. After the first message, open **Use from another chat** under **+** in the composer. **Include models and evaluations from older chats** also checks eligible records in earlier conversations.
2. Search by chat or task and filter by type. Check the source, version and run. Choose **Add to chat** for one item or **Add and choose another** for several, then **Back to chat**. Each addition rechecks the selected version. If that check fails, the existing draft stays intact. Reopen the list after access returns.
3. Write a question or open **How can I use this?** above the composer. If you have one dataset and are unsure what to ask, choose **Compare uses** to preview a question about what investigating errors and preparing examples would each require. With a single dataset or evaluation and no attachments or quotes, you can also choose **Explore this record**. The plugin checks the selected version against authorized workspace publications on opening and again before insertion. Ask your own question if no matching summary is available. Cancelling preserves the draft. Sending checks every reference again. If one cannot be verified, the whole message stays in the composer. Send it manually after access returns or remove the reference. Reselect any version that differs from the preview.
4. With an empty message, select an eligible model and choose **Add and prepare a trial**. Supply up to ten lines of 512 characters each. Sending saves the inputs in Chat. A separate approval shares them with the training site. Check predictions and resource release. For a published model, open its existing trial page and submit there. Neither route counts as evaluation.
5. Open a reference in a sent message to see that message’s materials first. One card links back to each question that used the same result. **Open source chat** rechecks access and the version. If a reference becomes unavailable, choose **Refresh** after access returns. Sent text remains in the receiving chat. A historical receipt cannot establish current model availability.

| Type | Included in the reference | Before using it |
| --- | --- | --- |
| Dataset | Relative file name, columns, digest and split information, or a cleaned volume path and digest | Check file availability and digest in the receiving session. Review teacher labels separately |
| Model | Run, volume, path and available weight digest | Approve a one-off trial separately. Open the existing service for published versions. Manage or stop it in the original chat. Earlier records support discussion only |
| Evaluation | Published aggregate counts, scores or verdicts | Check the population, split and scoring rules before comparing |

Adding places the reviewed content in the message box. It does not send, transfer files, samples or sealed answers, or carry over jobs or approvals. A session outside a workspace can keep its own training records.
