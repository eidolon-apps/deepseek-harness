/** Local checks for isolation and trace accounting. No provider calls. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { permitted } from './guard.mjs'
import { materials } from './materials.mjs'
import { controlled, probes } from './research.mjs'
import { blind, cases } from './suite.mjs'
import { observations } from './grade.mjs'

const root = resolve('inputs')
const file = (name, path) => permitted(root, name, { file_path: path })
const patch = path => permitted(root, 'apply_patch', { input: '*** Begin Patch\n*** Update File: local.md\n*** Move to: ' + path + '\n*** End Patch' })

test('permit only workspace files and the packaged read-only method guide', () => {
  for (const name of ['bash', 'shell', 'exec', 'fetch', 'agent', 'plugin_manager', 'unknown']) {
    assert.equal(permitted(root, name, {}), false)
  }
  assert(permitted(root, 'skill', { name: 'eidolon-training' }))
  assert(!permitted(root, 'skill', { name: 'eidolon-infra' }))
  assert(file('write', 'src/check.py'))
  assert(file('read', resolve(root, 'inputs.csv')))
  const guide = resolve(root, '../profiles/sdk/node_modules/@eidolon-apps/dsh-infra/skills/eidolon-training/classification.md')
  assert(file('read', guide))
  assert(!file('edit', guide))
  assert(patch('elsewhere.md'))
  for (const path of ['../outside', '../inputs-copy/data', '.credentials.yaml', 'x/../../elsewhere']) {
    assert(!file('read', path))
    assert(!file('write', path))
    assert(!patch(path))
    assert(!permitted(root, 'glob', { pattern: path }))
    assert(!permitted(root, 'train_inspect', { file: path }))
  }
})

test('material fixtures contain only local data and source files, with no oracle fields', () => {
  for (const row of cases) {
    for (const [name, data] of Object.entries(materials(row.id))) {
      assert.match(name, /^[\w-]+\.(?:csv|json|md|txt|py)$/u)
      assert(!/train_plan|train_report|train_brief|"expect":|"facts":/u.test(data))
    }
  }
  assert.equal(materials('labels-fit')['tickets.csv'], materials('labels-eval')['tickets.csv'])
})

test('separate blocked calls from saved decisions without relaxing strict scoring', () => {
  const data = readFileSync(new URL('../replay/research/session.v4.jsonl', import.meta.url), 'utf8')
  const row = cases.find(item => item.id === 'branch-input')
  const clean = observations(row, data)
  assert(clean.strict)
  assert.equal(clean.plans, 5)
  const log = data.trim().split('\n').map(JSON.parse)
  const index = log.findIndex(event => event.type === 'tool/call')
  const { turn, step } = log[index].data
  const denied = (name, args, message) => {
    const callId = name + '-attempt'
    return [
      { type: 'tool/call', data: { turn, step, name, arguments: JSON.stringify(args), callId } },
      { type: 'tool/result', data: { turn, step, message: { source: { callId }, toolCallId: callId,
        isError: true, content: [{ type: 'text', text: message }] } } },
    ]
  }
  log.splice(index, 0, ...denied('train_plan', { items: [] }, 'Missing revision'),
    ...denied('bash', { command: 'pwd' }, 'Error: This test workspace permits local file edits only'))
  const report = () => observations(row, log.map(entry => JSON.stringify(entry)).join('\n'))
  assert.equal(report().strict, false)
  assert.equal(report().missingRevision, 1)
  assert.deepEqual(report().remarks, [{ turn: 1, failedEdits: 1, blockedShell: 1 }])
  log[index + 3].data.message.isError = false
  assert.equal(report().remarks[0].issue, 'Unmanaged execution path')
})

test('vary evidence alone, keeping the direction, setup and grading rules out of user messages', () => {
  assert.equal(new Set(probes.map(row => row.turns[1].expect.action)).size, 4)
  assert.equal(new Set(probes.map(row => row.turns[1].prompt)).size, 4)
  for (const row of probes) {
    const { turns } = blind(row)
    assert.deepEqual(turns, row.turns.map(({ prompt }) => ({ prompt })))
    assert.equal(turns[0].prompt, probes[0].turns[0].prompt)
    assert.deepEqual(materials(row.id), {})
  }
})

test('hold the user agreement fixed within each group and keep scoring fields out of model input', () => {
  const protocols = new Set()
  for (const row of controlled) {
    const { turns: [turn] } = blind(row)
    assert.deepEqual(Object.keys(turn), ['prompt'])
    const [agreement, evidence] = turn.prompt.split('已有记录如下。')
    assert(agreement && evidence)
    protocols.add(agreement)
    assert(!/supported|refuted|unresolved|verdict|next|train_|proposal/u.test(turn.prompt))
    assert.deepEqual(materials(row.id), {})
  }
  assert.equal(protocols.size, 2)
})

test('score a unique published judgment independently of an earlier route failure', () => {
  const log = readFileSync(new URL('../replay/judgment/session.v4.jsonl', import.meta.url), 'utf8').trim().split('\n').map(JSON.parse)
  const turns = log.filter(row => row.type === 'user/message' && row.data.source.kind === 'user')
    .map(row => ({ prompt: row.data.content[0].text, expect: { route: 'data' }, facts: { goal: 'design' } }))
  turns.at(-1).expect = { route: 'read', action: 'wait', verdict: 'unresolved' }
  const report = () => observations({ id: 'review', turns }, log.map(event => JSON.stringify(event)).join('\n'))
  assert.equal(report().strict, false)
  assert.equal(report().verdictMatch, true)
  assert.equal(report().actionMatch, true)
  assert.equal(report().citesDesign, true)
  const saved = log.filter(event => event.type === 'tool/result')
  saved[0].data.meta.eidolonTraining.version++
  assert.equal(report().citesDesign, false)
  delete saved[1].data.meta.eidolonArtifacts
  assert.equal(report().verdictMatch, null)
  assert.equal(report().actionMatch, null)
})

test('count a source check only when the result and saved card agree on its exact version', () => {
  const data = readFileSync(new URL('../replay/research/session.v4.jsonl', import.meta.url), 'utf8')
  const log = data.trim().split('\n').map(JSON.parse)
  const index = log.findIndex(event => event.type === 'tool/call')
  const { turn, step } = log[index].data
  const callId = 'inspection'
  const check = { id: 'check-00000000-0000-4000-8000-000000000001', version: 1, digest: 'f'.repeat(64) }
  const target = { ownerId: log[0].id, itemId: check.id, version: 1 }
  const meta = { eidolonTraining: target, eidolonArtifacts: { format: 1, kinds: ['report'], commitId: 'one' } }
  log.splice(index, 0,
    { type: 'tool/call', data: { turn, step, name: 'train_inspect', arguments: '{}', callId } },
    { type: 'tool/result', data: { turn, step, meta, message: { source: { callId }, toolCallId: callId,
      content: [{ type: 'text', text: JSON.stringify({ on: 'source', check }) }] } } })
  const report = () => observations(cases.find(row => row.id === 'branch-input'), log.map(entry => JSON.stringify(entry)).join('\n'))
  assert.equal(report().publishedChecks, 1)
  assert(report().strict)
  target.version++
  assert.equal(report().publishedChecks, 0)
  assert.equal(report().strictFailure, 'Unbound observation receipt')
})
