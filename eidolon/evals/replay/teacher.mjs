/** Synthetic labels, two recorded decisions and a separate refusal to train. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * @param cwd - private SDK working directory.
 * @param projectId - the shared project's live identity.
 * @param teacher - metadata sent in the recorded brief.
 * @returns the one-call approval policy and checks against the reopened project.
 */
export function teacherReview(cwd, projectId, teacher) {
  const rows = Array.from({ length: 40 }, (_, i) => {
    const text = i < 28 ? '工单' : '留出样本'
    return [text + i, i % 2 ? '咨询' : '报修', new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10)].join(',')
  })
  const data = ['text,label,date', ...rows, ''].join('\n')
  writeFileSync(join(cwd, 'tickets.csv'), data)
  mkdirSync(join(cwd, 'student'))
  for (const file of ['train.py', 'predict.py']) {
    writeFileSync(join(cwd, 'student', file), 'raise RuntimeError("No execution in the teacher review fixture")\n')
  }
  assert.equal(teacher.sourceDigest, createHash('sha256').update(data).digest('hex'))
  const approvals = []
  return {
    async approve(method, { toolName, reason }) {
      assert.equal(method, 'approval/request')
      assert(reason.includes(projectId))
      const index = approvals.push(toolName) - 1
      if (toolName === 'train_review') {
        assert(reason.includes('fixture-teacher-v1'))
        assert(reason.includes('28 synthetic training examples'))
        assert(!reason.includes('留出样本'))
        assert(reason.includes(index === 1 ? 'Reject' : 'Allow'))
        if (index === 1 || index === 2) return { outcome: 'allowed-once' }
      }
      return { outcome: 'rejected' }
    },
    check({ revision, history, snapshot }, results, calls) {
      assert.deepEqual(approvals, ['train_review', 'train_review', 'train_review', 'train_run'])
      assert.equal(calls, 'identity.py\n')
      assert.equal(revision, 5)
      assert.deepEqual(history.map(row => row.kind), ['review', 'review', 'brief', 'created'])
      assert.deepEqual(snapshot.runs, [])
      assert.deepEqual(snapshot.learning.review, { decision: 'accept', reason: '复核了分类依据', sampleSize: 3 })
      const result = index => JSON.parse(results[index].message.content[0].text)
      assert.match(result(0).open[0], /train_review/u)
      for (const i of [1, 4]) {
        assert(results[i].message.isError)
        assert.match(results[i].message.content[0].text, /train_review/u)
      }
      for (const i of [2, 6]) assert.equal(results[i].error.code, 'APPROVAL_REJECTED')
      assert.deepEqual(result(3), { decision: 'reject', version: 1, trainingStarted: false })
      assert.deepEqual(result(5), { decision: 'accept', version: 1, trainingStarted: false })
      assert(results[7].message.isError)
      assert.match(results[7].message.content[0].text, /no run "run-1"/u)
    },
  }
}
