/** Keyless supervised text pilot with a raw table and unverified synthetic receipts. */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { checkEarlier, turns as initial } from './iteration.mjs'
export { prepareTable as prepare } from './iteration.mjs'

/** Requests for an initial pilot, a single change, comparison, an invalid setting and an earlier evaluation. */
export const turns = structuredClone(initial)
turns[0].args.method = { template: 'text-route', summary: 'Route requests for review', params: { label_names: '{"0":"常规","1":"复核"}' } }
turns[1].prompt = '有疑问的工单宁可多看几条，少漏一些。先拟一版。'
turns[1].args.method = { params: { priority_label: '1', miss_cost: 1.5 } }
turns[3].prompt = '把第二版的漏判代价调到八倍。'
turns[3].args = { preserve_from_run: 'run-2', method: { params: { miss_cost: 8 } } }

/** @param values - local receipts, approval and call observations and tool responses. */
export function check({ entries, approvals, calls, results }) {
  assert.deepEqual(approvals, [])
  assert(!existsSync(calls))
  assert.equal(entries.filter(entry => entry.kind === 'brief').length, 2)
  const second = entries.findLast(entry => entry.kind === 'brief').brief
  assert.equal(second.sourceRun, 'run-1')
  assert.equal(second.draft.method.params.miss_cost, 1.5)
  const status = JSON.parse(results[2].data.message.content[0].text)
  assert.equal(status.comparison.decision, 'hold')
  assert.equal(status.detail.textRelease.run, 'run-2')
  assert(!status.detail.textRelease.canDeliver)
  assert(results[3].data.message.isError)
  assert.match(results[3].data.message.content[0].text, /miss_cost/u)
  checkEarlier(entries, results[4].data)
}
