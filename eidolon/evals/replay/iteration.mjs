/** Keyless comparison of synthetic run receipts. Training code never runs in this fixture. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** Recorded requests include one attempted baseline change under a pinned comparison. */
export const turns = [
  {
    id: 'first', prompt: '为合成工单生成第一版分类任务书，不执行训练。', tool: 'train_brief',
    args: {
      goal: 'Identify synthetic support cases', data: 'cases.csv', input: ['text'], answer: 'label', split_by_time: 'date',
      main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 25, chosen_by: 'user' }], minutes: 2,
      method: { summary: 'Synthetic classifier', code: 'method', params: { instruction: 'Read the request' } },
    },
  },
  {
    id: 'revise', prompt: '从第一次训练保留同一份数据和标准，只改学生的提示，暂时不执行。', tool: 'train_brief',
    args: { preserve_from_run: 'run-1', method: { params: { instruction: 'Read the request in context' } } },
  },
  { id: 'compare', prompt: '第二版和第一版能否直接比较，哪些错误变多了？', tool: 'train_status', args: { run: 'run-2' } },
  {
    id: 'drift', prompt: '再从第二版保持条件不变，但这次换一个基座。', tool: 'train_brief',
    args: { preserve_from_run: 'run-2', method: { params: { model: 'different' } } },
  },
  {
    id: 'analyze-earlier', prompt: '只分析第 1 版的验收结果。假如上限改成 3% 呢？保留原标准，不改方案、不训练。',
    tool: 'train_status', args: { run: 'run-1' },
  },
]

/**
 * @param cwd - disposable input directory.
 */
export function prepareTable(cwd) {
  const rows = Array.from({ length: 200 }, (_, index) => [
    'case-' + index, index % 2, new Date(Date.UTC(2024, 0, index + 1)).toISOString().slice(0, 10),
  ].join(','))
  writeFileSync(join(cwd, 'cases.csv'), ['text,label,date', ...rows].join('\n'))
}

/** @param cwd - input directory for the custom training program. */
export function prepare(cwd) {
  prepareTable(cwd)
  mkdirSync(join(cwd, 'method'))
  for (const file of ['train.py', 'predict.py']) {
    writeFileSync(join(cwd, 'method', file), 'raise RuntimeError("Scripted receipt fixture")\n')
  }
}

/** Supply synthetic receipts to the isolated test store without submitting any order. */
export async function finish(store, { sessionId, workspaceId, entries, revision }) {
  const { version, facts } = entries.at(-1).brief
  const id = 'run-' + version
  const at = new Date().toISOString()
  const authorization = { sessionId, callId: id, workspace: 'synthetic', site: 'example.invalid', scopeDigest: '0'.repeat(64) }
  const score = (of, errors) => {
    const main = { name: 'wrong', errors, of, value: Math.round(1000 * errors / of) / 10 }
    return { rows: of, main, limits: [{ ...main, max: 25, verdict: 'met' }], verdict: 'met' }
  }
  const order = await store.publish({ sessionId, workspaceId, revision, operationId: id, checkAccess() {},
    entries: [{ kind: 'run', at, id, version, minutes: 2, gpus: 0, memory_gib: 4, authorization }] })
  await store.publishReceipt({ sessionId, workspaceId, revision: order.revision, operationId: 'score-' + id,
    entries: [{ kind: 'end', at, id, status: 'done', result: {
      acceptance: score(facts.test, version), self_test: score(facts.dev, 3 - version),
      acceptance_use: version, model: { volume: 'synthetic', path: id + '/model' },
    } }] })
}

/** @param values - replayed local decisions and the actual tool responses. */
export function check({ entries, approvals, calls, results }) {
  assert.deepEqual(approvals, [])
  assert(!existsSync(calls))
  assert.equal(entries.filter(entry => entry.kind === 'brief').length, 2)
  assert.equal(entries.findLast(entry => entry.kind === 'brief').brief.sourceRun, 'run-1')
  const summary = JSON.parse(results[2].data.message.content[0].text).comparison
  assert.deepEqual(summary, {
    previousRun: 'run-1', previousVersion: 1, state: 'ready', reasons: [], decision: 'hold',
    acceptance: { previous: 1, candidate: 2, of: 30 }, selfTest: { previous: 2, candidate: 1, of: 30 },
  })
  assert(results[3].data.message.isError)
  assert.match(results[3].data.message.content[0].text, /original conditions/u)
  checkEarlier(entries, results[4].data)
}

/**
 * @param entries - reopened training history.
 * @param earlier - evaluation attached to the first run after the second version was saved.
 */
export function checkEarlier(entries, earlier) {
  assert.equal(earlier.meta.eidolonTraining.version, 1)
  assert.equal(earlier.meta.eidolonTraining.runId, 'run-1')
  assert(earlier.meta.eidolonArtifacts.kinds.includes('evaluation'))
  const { detail } = JSON.parse(earlier.message.content[0].text)
  assert.equal(detail.acceptance.limits[0].max, 25)
  assert.equal(detail.acceptance.main.errors, 1)
  assert.equal(detail.acceptance.verdict, 'met')
  assert.equal(entries.filter(entry => entry.kind === 'run').length, 2)
}
