/** Reopen a blocked experiment, replace its input and decline the new request in an isolated SDK profile. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { prepareTable } from './iteration.mjs'
import { profileFor } from './profile.mjs'
import { reportTurns } from './report-turn.mjs'

using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-report-recovery-'))
const home = realpathSync(sandbox.path)
const { options, step, calls, cwd } = profileFor(home, join(home, 'unused'), true)
const history = join(home, 'history.jsonl')
options.env.EIDOLON_OBSERVED = history
const read = path => readFileSync(path, 'utf8')
const entries = () => read(history).trim().split('\n').map(JSON.parse)
const sessionId = 'eidolon-report-recovery'
const original = 'cases.csv'
const replacement = 'independent.csv'
const columns = { input: ['text'], answer: 'label' }
const first = { id: 'measure', version: 1 }
const second = { id: first.id, version: 2 }
const blocked = { reason: 'reserved', fileIndex: 1 }
const cards = []
prepareTable(cwd)
writeFileSync(join(cwd, 'study.py'), 'raise RuntimeError("Replay inputs must never run")\n')
writeFileSync(join(cwd, replacement), 'text,label,date\nindependent-1,1,2025-01-01\n')

async function open(harness, resume) {
  harness.client.start()
  harness.client.onRequest(async (method, { sessionId: owner, toolName, callId, reason }) => {
    cards.push([method, owner, toolName, callId])
    if (toolName === 'train_brief') {
      assert.deepEqual(cards, [['approval/request', sessionId, 'train_brief', 'reserve']])
      assert(reason.includes(original))
      return { outcome: 'allowed-once' }
    }
    assert.equal(toolName, 'train_report')
    assert(reason.includes(replacement) && reason.includes('study.py') && !reason.includes(original))
    assert(reason.includes('Cost unknown'))
    return { outcome: 'rejected' }
  })
  const session = resume ? await harness.resumeSession(sessionId) : harness.session(sessionId)
  return reportTurns(session, step)
}

async function inspect(send, id, file) {
  const result = await send(id, 'train_inspect', { file, ...columns })
  assert.equal(result.on, 'source')
  return [{ id: result.check.id, version: result.check.version, relation: 'use', role: '输入检查' }]
}

let oldSources
let newSources
let afterRefusal
{
  await using harness = new DeepSeekHarness(options)
  const send = await open(harness, false)
  oldSources = await inspect(send, 'inspect-first', original)
  await send('reserve', 'train_brief', {
    goal: '核对误差', data: original, ...columns, split_by_time: 'date',
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 25, chosen_by: 'user' }],
  })
  await send('save', 'train_plan', {
    revision: 0, goal: '比较结果', selectedIds: [first.id], items: [{
      id: first.id, title: '复核', question: '能否复现？', deliverable: 'experiment',
      files: ['study.py', original], sources: oldSources,
      experiment: { entry: 'study.py', seconds: 30, gpus: 0, outputs: ['metrics.json'] },
    }],
  })
  assert(!existsSync(calls))
  await send('blocked', 'train_report', { ...first, action: 'start' }, /No approval was requested.*files\[1\]/u)
  assert.deepEqual(cards, [['approval/request', sessionId, 'train_brief', 'reserve']])
  assert.deepEqual(entries().map(row => row.kind), ['observation', 'brief', 'plan', 'report-check'])
}
{
  await using harness = new DeepSeekHarness(options)
  const send = await open(harness, true)
  const { item } = await send('read-block', 'train_report', { ...first, action: 'read' })
  assert.equal(item.status, 'blocked')
  assert.deepEqual(item.inputBlock, blocked)
  assert.deepEqual(item.sources, oldSources)
  newSources = await inspect(send, 'inspect-replacement', replacement)
  assert.notDeepEqual(newSources, oldSources)
  const saved = await send('replace', 'train_plan', {
    revision: 1, items: [{ id: first.id, files: ['study.py', replacement], sources: newSources }],
  })
  assert.equal(saved.items[0].version, second.version)
  assert.equal(saved.items[0].inputBlock, undefined)
  assert.equal(saved.items[0].status, 'ready')
  await send('stale-edit', 'train_plan', { revision: 1, goal: '过期修改' }, /No change saved/u)
  await send('superseded', 'train_report', { ...first, action: 'start' }, /current version/u)
  assert.equal(cards.length, 1)
  await send('decline', 'train_report', { ...second, action: 'start' }, 'APPROVAL_REJECTED')
  afterRefusal = read(calls)
  const savedHistory = read(history)
  const status = await send('status', 'train_report', { ...second, action: 'read' })
  assert.equal(status.item.status, 'ready')
  assert.equal(status.item.run, undefined)
  assert.deepEqual(status.item.sources, newSources)
  await send('follow', 'train_report', { ...second, action: 'follow' }, /no open report/u)
  assert.equal(read(history), savedHistory)
}
{
  await using harness = new DeepSeekHarness(options)
  const send = await open(harness, true)
  const { item } = await send('reopen', 'train_plan', { lookup: second })
  assert.deepEqual(item.files, ['study.py', replacement])
  assert.deepEqual(item.sources, newSources)
  assert.equal(item.status, 'ready')
  assert.equal(item.inputBlock, undefined)
  assert.equal(item.run, undefined)
  const originalItem = await send('history', 'train_plan', { lookup: first })
  assert.deepEqual(originalItem.item.sources, oldSources)
  assert.deepEqual(originalItem.item.files, ['study.py', original])
  assert.deepEqual(originalItem.item.inputBlock, blocked)
}
assert.deepEqual(cards, [
  ['approval/request', sessionId, 'train_brief', 'reserve'], ['approval/request', sessionId, 'train_report', 'decline'],
])
assert.equal(read(calls), afterRefusal)
const programs = afterRefusal.trim().split('\n')
assert(programs.every(name => name === 'identity.py'))
const records = entries()
assert.deepEqual(records.map(row => row.kind), ['observation', 'brief', 'plan', 'report-check', 'observation', 'plan'])
console.log(JSON.stringify({
  materialCards: cards.filter(card => card[2] === 'train_brief').length,
  executionCards: cards.filter(card => card[2] === 'train_report').length,
  identityChecks: programs.length, submissions: programs.filter(name => name === 'launch.py').length,
  attempts: records.filter(row => row.kind === 'report').length, results: records.filter(row => row.kind === 'report-end').length,
}))
