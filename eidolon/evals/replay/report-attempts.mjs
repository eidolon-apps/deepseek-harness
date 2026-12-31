/** SDK replay of a table-free evaluation with a lost response, partial results and one approved retry. */
import assert from 'node:assert/strict'
import { mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { profileFor } from './profile.mjs'
import { reportTurns } from './report-turn.mjs'

using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-report-attempts-'))
const home = realpathSync(sandbox.path)
const { options, step, calls, cwd } = profileFor(home, join(home, 'unused'), true)
options.patches.push(join(import.meta.dirname, 'report-receipts.yml'))
const sessionId = 'eidolon-report-attempts'
const target = { id: 'measure', version: 1 }
const entry = join(cwd, 'study.py')
const code = 'raise RuntimeError("Replay inputs must never run")\n'
writeFileSync(entry, code)
const cards = []
const log = () => readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse)
const commands = () => log().filter(row => row.action !== 'identity')

async function open(harness, resume) {
  harness.client.start()
  harness.client.onRequest(async (method, { sessionId: owner, toolName, callId, reason }) => {
    cards.push(callId)
    assert.equal(method, 'approval/request')
    assert.equal(owner, sessionId)
    assert.equal(toolName, 'train_report')
    assert.equal(callId, ['initial', 'retry'][cards.length - 1])
    assert.equal(log().at(-1).action, 'identity')
    for (const token of ['example.invalid', 'study.py', 'metrics.json', 'detail.txt', 'Cost unknown']) assert(reason.includes(token))
    if (callId === 'retry') assert(reason.includes(commands()[0].run))
    return { outcome: 'allowed-once' }
  })
  const session = resume ? await harness.resumeSession(sessionId) : harness.session(sessionId)
  const send = reportTurns(session, step)
  async function track(id, args, status) {
    const settled = harness.client.subscribe(({ method, params }) => method === 'session.event'
      && params.sessionId === sessionId && params.event.type === 'job/settled' && params.event.data.toolCall?.callId === id)
    const deadline = setTimeout(() => settled.close(), 15_000)
    try {
      const { job } = await send(id, 'train_report', { ...target, ...args })
      const { data } = (await settled.next()).params.event
      assert.deepEqual([data.jobId, data.status, data.cause], [job, status, 'producer'])
    } finally {
      clearTimeout(deadline)
      settled.close()
    }
  }
  return { send, track }
}

let first
let last
{
  await using harness = new DeepSeekHarness(options)
  const { send, track } = await open(harness, false)
  await send('design', 'train_plan', {
    revision: 0, goal: '只评测现有程序', selectedIds: [target.id], items: [{
      id: target.id, title: '复核', question: '程序输出是否齐全？', deliverable: 'experiment', files: ['study.py'],
      experiment: { entry: 'study.py', seconds: 30, gpus: 0, outputs: ['metrics.json', 'detail.txt'] },
    }],
  })
  await track('initial', { action: 'start' }, 'failed')
  const { item } = await send('unknown', 'train_report', { ...target, action: 'read' })
  assert.equal(item.status, 'pending')
  assert.equal(item.stage, 'deployed')
  assert.equal(item.result, undefined)
  first = item.run
  assert.deepEqual(commands(), [{ action: 'start', run: first }])
}
{
  await using harness = new DeepSeekHarness(options)
  const { send, track } = await open(harness, true)
  const reopened = await send('check-order', 'train_report', { ...target, action: 'read' })
  assert.deepEqual([reopened.item.run, reopened.item.status, reopened.item.stage], [first, 'pending', 'deployed'])
  assert.match(reopened.evidence, /no new evidence.*Do not resubmit/u)
  assert(!JSON.stringify(reopened).includes('ap-' + first))
  const retry = { ...target, action: 'retry', retryOf: first }
  const advice = await send('ask', 'train_plan', { advise: { ...target, goal: 'retry', run: first, execute: true } })
  assert.equal(advice.route, 'follow')
  await send('duplicate', 'train_report', { ...target, action: 'start' }, /open call/u)
  await send('premature', 'train_report', retry, /failed or stopped/u)
  assert.deepEqual(cards, ['initial'])
  assert.deepEqual(commands(), [{ action: 'start', run: first }])
  await track('recover', { action: 'follow', run: first }, 'failed')
  const { item } = await send('partial', 'train_report', { ...target, action: 'read' })
  assert.equal(item.run, first)
  assert.equal(item.status, 'failed')
  assert.deepEqual(item.result.missing, ['detail.txt'])
  writeFileSync(entry, code + '# changed\n')
  await send('changed', 'train_report', retry, /no longer matches/u)
  assert.deepEqual(cards, ['initial'])
  writeFileSync(entry, code)
  await track('retry', retry, 'completed')
  const latest = await send('latest', 'train_report', { ...target, action: 'read' })
  last = latest.item.run
  assert.notEqual(last, first)
  assert.equal(latest.item.status, 'done')
  assert.deepEqual(latest.item.result.missing, [])
  assert.deepEqual(latest.item.attempts.map(row => [row.run, row.status]), [[first, 'failed']])
}
const completed = log()
const receipts = []
{
  await using harness = new DeepSeekHarness(options)
  const { send } = await open(harness, true)
  const original = await send('original', 'train_plan', { lookup: { ...target, run: first } })
  assert.equal(original.item.run, first)
  assert.equal(original.item.status, 'failed')
  assert.equal(original.item.result.run, first)
  assert.deepEqual(original.item.result.missing, ['detail.txt'])
  assert(!JSON.stringify(original).includes(last))
  const retry = await send('success', 'train_plan', { lookup: { ...target, run: last } })
  assert.equal(retry.item.run, last)
  assert.equal(retry.item.status, 'done')
  assert.equal(retry.item.result.run, last)
  assert.deepEqual(retry.item.result.files.map(file => file.path), ['metrics.json', 'detail.txt'])
  for (const { item } of [original, retry]) receipts.push({ status: item.status, missing: item.result.missing })
}
assert.deepEqual(log(), completed)
assert.deepEqual(cards, ['initial', 'retry'])
assert.deepEqual(commands(), [
  { action: 'start', run: first }, { action: 'follow', run: first }, { action: 'start', run: last, retryOf: first },
])
console.log(JSON.stringify({
  executionCards: cards.length, identityChecks: completed.length - commands().length,
  simulatedSubmissions: commands().filter(row => row.action === 'start').length,
  follows: commands().filter(row => row.action === 'follow').length, receipts,
}))
