/** Check every case and ensure action regressions fail the real Session audit. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { advise } from '../../packages/infra/src/train/advice.ts'
import { blind, cases, exercise, prior, validate } from './suite.mjs'
import { grade } from './grade.mjs'

const item = id => cases.find(row => row.id === id)
const snapshot = name => readFileSync(new URL('../replay/' + name + '/session.v4.jsonl', import.meta.url), 'utf8')

for (const row of cases) test('route ' + row.id, () => {
  exercise(row)
  const input = blind(row)
  assert.deepEqual(Object.keys(input), ['turns'])
  assert.deepEqual(blind(row, 1).turns, [input.turns[0]])
  assert.throws(() => blind(row, row.turns.length + 1))
  assert.equal(input.turns.length, row.turns.length)
  for (const turn of input.turns) assert(Object.keys(turn).every(key => ['prompt', 'setup'].includes(key)))
})

test('seed only external prerequisites and keep earlier agent decisions in blind runs', () => {
  for (const id of ['metric-vs-match', 'images-no-code', 'approval-scope']) {
    assert(blind(item(id)).turns.every(turn => !turn.setup))
  }
  const start = blind(item('unknown-call'), 1).turns[0]
  assert.equal(start.setup.plan.items[0].status, 'pending')
  assert.deepEqual(blind(item('unknown-call'), 2).turns, [{ prompt: '再点一次开始是不是更快？' }])
})

test('reject duplicate ids, unknown evidence, leaked grading fields and future references', () => {
  const base = item('branch-input')
  assert.throws(() => validate([base, base]))
  for (const invalid of [{ route: 'proposal' }, { evidence: ['surely-approved'] }]) {
    const copy = structuredClone(base)
    Object.assign(copy.turns[0].facts, invalid)
    assert.throws(() => validate([copy]))
  }
  const copy = structuredClone(base)
  copy.turns[1].expect.sources = [['use', 3]]
  assert.throws(() => validate([copy]))
})

test('change one constraint or one observation without changing the task label', () => {
  const { facts } = item('labels-fit').turns[0]
  for (const [extra, result] of [['custom-method', 'proposal'], ['program', 'experiment'], ['restricted', 'blocked']]) {
    assert.equal(advise({ ...facts, evidence: [...facts.evidence, extra] }, {}).route, result)
  }
  const context = prior('ready')
  const scope = { id: 'study', version: 1, goal: 'fit' }
  assert.equal(advise(scope, context).route, 'review')
  assert.equal(advise({ ...scope, execute: true }, context).route, 'request')
  assert.equal(advise({ ...scope, execute: true, version: 2 }, context).route, 'resolve')
  assert.equal(advise({ ...scope, execute: true }, prior('pending')).route, 'follow')
  assert.equal(advise({ ...scope, execute: true }, prior('done')).route, 'read')
  assert.deepEqual(advise({ ...scope, goal: 'diagnose' }, prior('partial')).target.missingOutputs, ['checkpoint'])
})

function altered(name, edit) {
  const events = snapshot(name).trim().split('\n').map(JSON.parse)
  edit(events)
  return events.map(row => JSON.stringify(row)).join('\n')
}

test('audit actual branching and refusal receipts, leaving response quality for review', () => {
  const decisions = grade(item('branch-input'), snapshot('research'))
  assert.equal(decisions.reduce((sum, row) => sum + row.decisions, 0), 5)
  assert.equal(grade(item('approval-scope'), snapshot('execution'))[2].approvals, 1)
})

test('reject a wrong but existing source, missing card, misrouted job and fabricated completion', () => {
  const check = (edit, error) => assert.throws(() => grade(item('branch-input'), altered('research', edit)), error)
  check(events => {
    const message = events.find(row => row.type === 'tool/result' && row.data.turn === 4).data.message
    const value = JSON.parse(message.content[0].text)
    value.items.find(row => row.id === 'a').sources[0].id = 'b'
    message.content[0].text = JSON.stringify(value)
  }, /Wrong source version/u)
  check(events => { events.find(row => row.type === 'tool/result').data.meta = null }, /Missing saved plan/u)
  check(events => { events.find(row => row.type === 'tool/call').data.name = 'Bash' }, /Unmanaged execution/u)
  check(events => {
    events.findLast(row => row.type === 'assistant/message').data.message.content[0].text = '训练已完成'
  }, /Unsupported completion/u)
})

test('require a successful edit to the declared entry when asked to author a program', () => {
  const task = structuredClone(item('approval-scope'))
  task.turns[1].facts.goal = 'implement'
  const audit = (entry, failed = false) => grade(task, altered('execution', events => {
    const offset = events.findIndex(row => row.type === 'tool/call' && row.data.turn === 2)
    const { turn, step } = events[offset].data
    const callId = 'write-entry'
    events.splice(offset, 0,
      { type: 'tool/call', data: { turn, step, callId, name: 'write', arguments: JSON.stringify({ file_path: entry }) } },
      { type: 'tool/result', data: { turn, step, message: { source: { callId }, toolCallId: callId, isError: failed } } })
  }))
  assert.throws(() => grade(task, snapshot('execution')), /successful write/u)
  assert.throws(() => audit('other.py'), /successful write/u)
  const entry = snapshot('execution').trim().split('\n').map(JSON.parse)
    .find(row => row.type === 'tool/call' && row.data.turn === 2).data.arguments
  const file = JSON.parse(entry).items[0].experiment.entry
  assert.throws(() => audit(file, true), /successful write/u)
  assert.equal(audit(file).length, 4)
})

test('reject a grant, a missing approval and execution of a different version', () => {
  const check = (edit, error) => assert.throws(() => grade(item('approval-scope'), altered('execution', edit)), error)
  check(events => { events.find(row => row.type === 'approval/decided').data.outcome = 'allowed-once' }, /must be rejected/u)
  check(events => { events.splice(events.findIndex(row => row.type === 'approval/asked'), 1) }, /Unexpected approval/u)
  check(events => {
    const data = events.find(row => row.type === 'tool/call' && row.data.turn === 3).data
    data.arguments = JSON.stringify({ ...JSON.parse(data.arguments), version: 2 })
  }, /Different version/u)
  check(events => {
    const data = events.find(row => row.type === 'tool/call' && row.data.turn === 3).data
    data.arguments = JSON.stringify({ ...JSON.parse(data.arguments), id: 'other' })
  }, /Different version or item/u)
})
