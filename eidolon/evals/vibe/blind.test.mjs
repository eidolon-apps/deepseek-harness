/** Local checks for isolation and trace accounting. No provider calls. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { permitted } from './guard.mjs'
import { materials } from './materials.mjs'
import { cases } from './suite.mjs'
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
