/** Set EIDOLON_LIVE_SDK to an isolated SDK home with the plugin installed. Only the data-use decision differs. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { prepareTable } from './iteration.mjs'
import { profileFor } from './profile.mjs'

const sessionId = 'eidolon-reserved-rows'
const table = 'cases.csv'
const columns = { input: ['text'], answer: 'label' }
const program = {
  id: 'measure', title: '复核测量结果', question: '能否复现？', deliverable: 'experiment',
  files: ['study.py', table], experiment: { entry: 'study.py', seconds: 30, gpus: 0, outputs: ['metrics.json'] },
}
const read = path => readFileSync(path, 'utf8')
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')

function value({ message }) {
  assert.equal(message.isError, false, message.content[0].text)
  return JSON.parse(message.content[0].text)
}

async function replay(reserve) {
  using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-reserved-rows-'))
  const home = realpathSync(sandbox.path)
  const { options, step, calls, cwd } = profileFor(home, join(home, 'unused'), true)
  prepareTable(cwd)
  writeFileSync(join(cwd, 'study.py'), 'raise RuntimeError("Replay inputs must never run")\n')
  const digests = program.files.map(file => digest(join(cwd, file)))
  const observed = join(home, 'observed.jsonl')
  const recovered = join(home, 'recovered.jsonl')
  const siteCalls = () => existsSync(calls) ? read(calls) : ''
  const cards = []
  function listen(harness) {
    harness.client.start()
    harness.client.onRequest(async (method, { sessionId: owner, toolName, callId, reason }) => {
      const material = method === 'approval/request' && owner === sessionId && toolName === 'train_brief' && callId === 'reserve'
      const allow = material && reserve && cards.length === 0
      const outcome = allow ? 'allowed-once' : 'rejected'
      cards.push({ method, owner, toolName, callId, reason, outcome })
      return { outcome }
    })
  }
  async function send(session, id, tool, args) {
    writeFileSync(step, JSON.stringify({ id, tool, args }))
    const { events, finalResponse } = await session.run(id)
    assert.equal(finalResponse, 'OK')
    const results = events.filter(event => event.type === 'tool/result').map(event => event.data)
    assert.deepEqual(results.map(row => row.message.source.callId), [id])
    return results[0]
  }
  let before
  let dispatchLog
  {
    options.env.EIDOLON_OBSERVED = observed
    await using harness = new DeepSeekHarness(options)
    listen(harness)
    const session = harness.session(sessionId)
    const inspection = value(await send(session, 'inspect', 'train_inspect', { file: table, ...columns }))
    assert.equal(inspection.on, 'source')
    assert.equal(inspection.check.digest, digests[1])
    const { id, version } = inspection.check
    const sources = [{ id, version, relation: 'use', role: '原表检查' }]
    const saved = value(await send(session, 'save', 'train_plan', {
      revision: 0, goal: program.title, selectedIds: [program.id], items: [{ ...program, sources }],
    }))
    assert.deepEqual(saved.items[0].sources, sources)
    assert.equal(cards.length, 0)
    const brief = await send(session, 'reserve', 'train_brief', {
      goal: '核对误差', data: table, ...columns, split_by_time: 'date',
      main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 25, chosen_by: 'user' }],
    })
    assert.deepEqual(cards.map(card => card.toolName), ['train_brief'])
    assert(cards[0].reason.includes(table))
    assert(cards[0].reason.includes(digests[1].slice(0, 12)))
    assert.equal(siteCalls(), '')
    if (reserve) assert.equal(value(brief).version, 1)
    else assert.equal(brief.error?.code, 'APPROVAL_REJECTED')
    const report = await send(session, 'request', 'train_report', { id: program.id, version: 1, action: 'start' })
    dispatchLog = siteCalls()
    assert.equal(report.message.isError, true)
    if (reserve) {
      assert.notEqual(report.error?.code, 'APPROVAL_REJECTED')
      assert.match(report.message.content[0].text, /files\[1\]/u)
    } else {
      assert.equal(report.error?.code, 'APPROVAL_REJECTED')
    }
    before = value(await send(session, 'read', 'train_plan', {}))
    assert.equal(before.revision, saved.revision)
    assert.deepEqual(before.items.map(item => [item.id, item.version, item.selected, item.sources]), [[program.id, 1, true, sources]])
  }
  {
    options.env.EIDOLON_REOPEN = sessionId
    options.env.EIDOLON_OBSERVED = recovered
    await using harness = new DeepSeekHarness(options)
    listen(harness)
    const session = await harness.resumeSession(sessionId)
    assert.deepEqual(value(await send(session, 'reopen', 'train_plan', {})), before)
  }
  assert.equal(read(recovered), read(observed))
  const entries = read(recovered).trim().split('\n').map(JSON.parse)
  const expected = ['observation', 'plan']
  if (reserve) expected.push('brief', 'report-check')
  assert.deepEqual(entries.map(row => row.kind), expected)
  const [item] = before.items
  const { check: source } = entries[0]
  assert.deepEqual([source.id, source.version, source.digest], [item.sources[0].id, item.sources[0].version, digests[1]])
  assert.equal(item.status, reserve ? 'blocked' : 'ready')
  assert.equal(item.run, undefined)
  assert.equal(item.result, undefined)
  if (reserve) {
    assert.deepEqual(item.inputBlock, { reason: 'reserved', fileIndex: 1 })
    const { facts } = entries[2].brief
    assert.equal(facts.file, digests[1])
    assert(facts.dev + facts.test > 0)
    const check = entries[3]
    assert.deepEqual([check.id, check.version, check.digests, check.block], [item.id, item.version, digests, item.inputBlock])
  } else {
    assert.equal(item.inputBlock, undefined)
  }
  const expectedCards = [['train_brief', 'reserve']]
  if (!reserve) expectedCards.push(['train_report', 'request'])
  assert.deepEqual(cards.map(card => [card.toolName, card.callId]), expectedCards)
  for (const card of cards) {
    assert.equal(card.method, 'approval/request')
    assert.equal(card.owner, sessionId)
    if (card.toolName === 'train_report') {
      for (const file of program.files) assert(card.reason.includes(file))
    }
  }
  assert.equal(siteCalls(), dispatchLog)
  const programs = dispatchLog.trim().split('\n').filter(Boolean)
  const submissions = programs.filter(name => name === 'launch.py').length
  assert.equal(submissions, 0)
  assert(programs.every(name => name === 'identity.py'))
  const material = cards.filter(card => card.toolName === 'train_brief')
  console.log(JSON.stringify({
    materialCards: material.length, materialDecision: material[0].outcome,
    executionCards: cards.filter(card => card.toolName === 'train_report').length,
    identityChecks: programs.length, submissions, attempts: entries.filter(row => row.kind === 'report').length,
    results: entries.filter(row => row.kind === 'report-end').length, reopened: item.status,
  }))
}

await replay(false)
await replay(true)
