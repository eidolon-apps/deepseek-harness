/** Approve the initial split, review synthetic labels and decline training separately. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * @param cwd - private SDK working directory.
 * @param sessionId - the main Session.
 * @param teacher - metadata sent in the recorded brief.
 * @returns the one-call approval policy and checks against the reopened Session.
 */
export function teacherReview(cwd, sessionId, teacher) {
  const rows = Array.from({ length: 40 }, (_, i) => {
    const text = i < 28 ? '工单' : '留出样本'
    return [text + i, i % 2 ? '咨询' : '报修', '咨询', new Date(Date.UTC(2024, 0, i + 1)).toISOString().slice(0, 10)].join(',')
  })
  const data = ['text,label,current,date', ...rows, ''].join('\n')
  writeFileSync(join(cwd, 'tickets.csv'), data)
  mkdirSync(join(cwd, 'student'))
  for (const file of ['train.py', 'predict.py']) {
    writeFileSync(join(cwd, 'student', file), 'raise RuntimeError("No execution in the teacher review fixture")\n')
  }
  assert.equal(teacher.sourceDigest, createHash('sha256').update(data).digest('hex'))
  const expected = [
    ['train_brief', 'write'], ['train_review', 'dismiss'], ['train_review', 'reject'], ['train_review', 'accept'], ['train_run', 'cancel'],
  ]
  const approvals = []
  return {
    async approve(method, { sessionId: owner, toolName, callId, reason }) {
      approvals.push([toolName, callId])
      assert.deepEqual(approvals.at(-1), expected[approvals.length - 1])
      assert.equal(method, 'approval/request')
      assert.equal(owner, sessionId)
      assert(reason.includes(sessionId))
      if (toolName === 'train_brief') {
        assert(reason.includes(teacher.sourceDigest.slice(0, 12)))
        assert(reason.includes('28 training, 6 self-test, 6 acceptance'))
        assert(!/工单\d|留出样本|咨询|报修/u.test(reason))
        return { outcome: 'allowed-once' }
      }
      if (toolName === 'train_review') {
        assert(reason.includes('fixture-teacher-v1'))
        assert(reason.includes('14 disagreements on 28 paired rows'))
        assert(reason.includes('Check source rows 1, 27, 16'))
        assert(!/工单\d|留出样本|咨询|报修/u.test(reason))
        assert(reason.includes(callId === 'reject' ? 'Reject' : 'Allow'))
        if (callId === 'reject' || callId === 'accept') return { outcome: 'allowed-once' }
      }
      return { outcome: 'rejected' }
    },
    check({ revision, history, snapshot }, results, calls) {
      assert.deepEqual(approvals, expected)
      assert.equal(calls, 'identity.py\n')
      assert.equal(revision, 3)
      assert.deepEqual(history.map(row => row.kind), ['review', 'review', 'brief'])
      assert.deepEqual(snapshot.runs, [])
      assert.equal(snapshot.learning.inputSource, 'Fixture v2')
      const coverage = { compared: 28, disagreements: 14 }
      assert.deepEqual(snapshot.learning.comparison, coverage)
      assert.deepEqual(snapshot.learning.review, { decision: 'accept', reason: '复核了分类依据', sampleSize: 3, sampledDisagreements: 2 })
      const result = index => JSON.parse(results[index].message.content[0].text)
      assert.match(result(0).open[0], /train_review/u)
      for (const i of [1, 4]) {
        assert(results[i].message.isError)
        assert.match(results[i].message.content[0].text, /train_review/u)
      }
      for (const i of [2, 6]) assert.equal(results[i].error.code, 'APPROVAL_REJECTED')
      const batch = { version: 1, trainingStarted: false, coverage: { ...coverage, sampleSize: 3, sampledDisagreements: 2 } }
      const { next: reject, ...denied } = result(3)
      const { next: accept, ...allowed } = result(5)
      assert.deepEqual(denied, { ...batch, decision: 'reject' })
      assert.deepEqual(allowed, { ...batch, decision: 'accept' })
      assert.match(reject, /Do not request training/u)
      assert.match(accept, /plugin checks compute authorization/u)
      for (const text of [accept, reject]) {
        assert.match(text, /sampledDisagreements out of sampleSize/u)
        assert.match(text, /Never claim human review/u)
      }
      for (const index of [7, 8]) {
        assert(results[index].message.isError)
        assert.match(results[index].message.content[0].text, /no run "run-1"/u)
      }
    },
  }
}
