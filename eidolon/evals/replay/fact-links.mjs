/** Scripted SDK turns with real Session message ids and a fresh Host after the correction. No model or site. */
import assert from 'node:assert/strict'
import { existsSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { profileFor } from './profile.mjs'

using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-fact-links-'))
const home = realpathSync(sandbox.path)
const { options, step, calls } = profileFor(home, join(home, 'session.v4.jsonl'), true)
const sessionId = 'eidolon-facts'
const approvals = []
function watch(harness) {
  harness.client.start()
  harness.client.onRequest(async method => {
    approvals.push(method)
    return { outcome: 'rejected' }
  })
}
async function send(session, id, prompt, args, invalid = false) {
  writeFileSync(step, JSON.stringify({ id, tool: 'train_plan', prompt, args }))
  const { events, finalResponse } = await session.run(prompt)
  assert.equal(finalResponse, 'OK')
  const results = events.filter(event => event.type === 'tool/result').map(event => event.data)
  assert.deepEqual(results.map(row => row.message.source.callId), [id])
  const { message } = results[0]
  assert.equal(message.isError, invalid, message.content[0].text)
  const text = message.content[0].text
  if (invalid) {
    assert.match(text, /No change saved/u)
    assert.deepEqual(results[0].error, { name: 'TrainingError', code: 'BRIEF_OUTDATED' })
    return
  }
  return JSON.parse(text)
}

const design = { id: 'design', title: '核对覆盖范围', question: '覆盖了多少条记录？', deliverable: 'proposal' }
const source = { id: design.id, version: 1, role: '共同问题', relation: 'use' }
const branch = intent => ({ intent, from: { id: design.id, version: 1 } })
const choice = (id, intent) => ({ ...design, id, branch: branch(intent), sources: [source] })
const observed = join(home, 'entries.jsonl')
const recorded = () => readFileSync(observed, 'utf8')
let before
let original
let correction
{
  options.env.EIDOLON_OBSERVED = observed
  await using harness = new DeepSeekHarness(options)
  watch(harness)
  const session = harness.session(sessionId)
  await send(session, 'design', '先核对覆盖范围。上次清点是 37 条，原始台账留在我这里。', {
    revision: 0, goal: design.title, items: [design],
  })
  const prior = recorded()
  const found = await send(session, 'find', '找到我最初报数的那句话。', { locate: '清点是 37 条' })
  assert.equal(found.messages.length, 1)
  original = found.messages[0]
  assert(!JSON.stringify(found).includes('台账'))
  await send(session, 'bad', '只核对这条引用的身份。', {
    revision: 1, items: [{ id: design.id, facts: [{ field: 'question', message: { ...original, turnSeq: original.turnSeq + 1 } }] }],
  }, true)
  assert.equal(recorded(), prior)
  await send(session, 'save', '记下这个口径，沿用原思路和另试一种方法都保留。', {
    revision: 1, items: [
      { id: design.id, criteria: '初次统计 37 条', facts: [{ field: 'criteria', message: original }] },
      choice('other', 'alternative'), choice('next', 'continue'),
    ],
  })
  const later = await send(session, 'change', '更正，上次清点是 39 条。', { locate: '清点是' })
  assert.equal(later.ambiguous, true)
  assert.equal(later.messages.length, 2)
  correction = later.messages.find(row => row.messageId !== original.messageId)
  assert(correction && correction.messageSeq > original.messageSeq)
  await send(session, 'correct', '保存我更正过的数字，保留早先的依据。', {
    revision: 2, items: [{ id: design.id, criteria: '修正统计 39 条', facts: [{ field: 'criteria', message: correction }] }],
  })
  before = recorded()
  assert(!before.includes('台账'))
}
{
  options.env.EIDOLON_REOPEN = sessionId
  options.env.EIDOLON_OBSERVED = join(home, 'reopened.jsonl')
  await using harness = new DeepSeekHarness(options)
  watch(harness)
  const session = await harness.resumeSession(sessionId)
  const view = await send(session, 'resume', '只查看两条路径。', {})
  assert.equal(view.revision, 3)
  for (const [key, intent] of [['other', 'alternative'], ['next', 'continue']]) {
    const item = view.items.find(row => row.id === key)
    assert.deepEqual(item.branch, branch(intent))
    assert.deepEqual(item.sources, [source])
    assert.deepEqual(item.dependsOn, [])
    assert.deepEqual(item.files, [])
  }
  for (const [version, message] of [[2, original], [3, correction]]) {
    const { item } = await send(session, 'lookup-' + version, '回看对应依据。', { lookup: { id: design.id, version } })
    assert.deepEqual(item.facts, [{ field: 'criteria', message }])
  }
  assert.equal(readFileSync(options.env.EIDOLON_OBSERVED, 'utf8'), before)
}
assert.deepEqual(approvals, [])
assert(!existsSync(calls))
console.log('Reopened both exact human citations and distinct branches. No disclosure of the source text, approvals or site calls.')
