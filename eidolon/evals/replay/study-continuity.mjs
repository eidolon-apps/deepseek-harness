/** Scripted assistant writes two simulations. The SDK runs the tools, and only the synthetic site supplies receipts. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempDisposableSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { profileFor } from './profile.mjs'
import { reportTurns } from './report-turn.mjs'
import { localTurn } from './study-continuity-turn.mjs'

using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-study-'))
const home = realpathSync(sandbox.path)
const { options, step, calls, cwd } = profileFor(home, join(home, 'unused'), true)
options.patches.push(join(import.meta.dirname, 'report-receipts.yml'))
const sessionId = 'eidolon-study'
const entry = 'study.py'
const cards = []
const goal = '模拟等待时间缩短一分钟的影响'
const question = '等候超过五分钟的比例能下降多少？'
const spec = { entry, outputs: ['metrics.json', 'detail.txt'], seconds: 30, gpus: 0 }
const commands = () => readFileSync(calls, 'utf8').trim().split('\n').map(JSON.parse).filter(row => row.action !== 'identity')

async function prepare(id, prompt, waits, prior) {
  const content = `import json
from pathlib import Path
waits = ${JSON.stringify(waits)}
gain = sum(t > 5 and t - 1 <= 5 for t in waits) / len(waits)
Path("outputs/metrics.json").write_text(json.dumps({"gain": gain}))
Path("outputs/detail.txt").write_text(str(waits))
`
  const item = { id, title: goal, question, deliverable: 'experiment', files: [entry], experiment: spec }
  const steps = []
  if (prior) {
    item.branch = { intent: 'continue', from: prior }
    item.sources = [{ ...prior, relation: 'use', role: '首组模拟的部分输出' }]
    steps.push({ id: 'inspect-code', name: 'read', args: { file_path: entry } })
  }
  const update = { revision: prior ? 1 : 0, goal, items: [item], selectedIds: [id] }
  steps.push({ id: id + '-code', name: 'write', args: { file_path: entry, content } }, { id: id + '-plan', name: 'train_plan', args: update })
  const results = await localTurn(options, sessionId, { resume: !!prior, prompt, steps })
  assert.equal(readFileSync(join(cwd, entry), 'utf8'), content)
  const saved = JSON.parse(results.at(-1)).items.find(row => row.id === id)
  assert.equal(saved.status, 'ready')
  assert.equal(saved.run, undefined)
  assert.equal(saved.approvedInputs, undefined)
  assert.deepEqual(saved.sources, item.sources)
  assert.deepEqual(saved.branch, item.branch)
  assert.deepEqual(saved.dependsOn, [])
  return { id, version: saved.version, digest: createHash('sha256').update(content).digest('hex') }
}

async function measure({ id, version, digest }, request) {
  await using harness = new DeepSeekHarness(options)
  harness.client.start()
  harness.client.onRequest(async (method, { sessionId: owner, toolName, callId, reason }) => {
    assert.deepEqual([method, owner, toolName, callId], ['approval/request', sessionId, 'train_report', id + '-start'])
    assert(reason.includes(entry) && reason.includes('example.invalid'))
    cards.push(id)
    return { outcome: 'allowed-once' }
  })
  const session = await harness.resumeSession(sessionId)
  const send = reportTurns(session, step)
  const target = { id, version }
  let run
  for (const action of ['start', 'follow']) {
    const call = id + '-' + action
    const settled = harness.client.subscribe(({ method, params }) => method === 'session.event'
      && params.sessionId === sessionId && params.event.type === 'job/settled' && params.event.data.toolCall?.callId === call)
    const deadline = setTimeout(() => settled.close(), 15_000)
    try {
      const prompt = action === 'start' ? request : '只续查刚才的原调用，不要重新提交或重试。'
      writeFileSync(step, JSON.stringify({ id: call, prompt, tool: 'train_report', args: { ...target, action, run } }))
      const { events, finalResponse } = await session.run(prompt)
      assert.equal(finalResponse, 'OK')
      const results = events.filter(row => row.type === 'tool/result').map(row => row.data.message)
      assert.deepEqual(results.map(row => [row.source.callId, row.isError]), [[call, false]])
      const { job } = JSON.parse(results[0].content[0].text)
      assert.equal((await settled.next()).params.event.data.jobId, job)
    } finally {
      clearTimeout(deadline)
      settled.close()
    }
    const { item, evidence } = await send(call + '-read', 'train_report', { ...target, action: 'read' })
    assert.deepEqual(item.approvedInputs, [digest])
    if (action === 'start') {
      assert.equal(item.status, 'pending')
      assert.equal(item.result, undefined)
      run = item.run
      await send(id + '-premature', 'train_plan', { lookup: { ...target, run } }, /No final receipt/u)
    } else {
      assert.equal(item.run, run)
      assert.equal(item.status, 'failed')
      assert.deepEqual(item.result.missing, ['detail.txt'])
      assert.deepEqual(item.result.metrics, [{ name: 'gain', value: 0.2 }])
      assert.match(evidence, /not independent validation/u)
    }
  }
  return { ...target, run }
}

assert.deepEqual(readdirSync(cwd), [])
const first = await prepare('initial', '没有现成数据或程序。等候缩短一分钟，超过五分钟的比例会降多少？请用模拟数据准备实验，先不运行。', [2, 3, 5, 6, 8])
assert(!existsSync(calls))
const origin = await measure(first, '现在请把准备好的首组实验交给模拟站点运行一次，不要自动重试。')
const before = commands()
const second = await prepare('variant', '沿用首组模拟的判据，换一组等待时间。保留原来的结果，先不运行。', [1, 4, 6, 8, 12], origin)
assert.deepEqual(commands(), before)
assert.notEqual(first.digest, second.digest)
const next = await measure(second, '现在请把改过等待时间的第二组实验交给模拟站点运行一次，不要重跑首组。')
assert.notEqual(origin.run, next.run)
{
  await using harness = new DeepSeekHarness(options)
  harness.client.start()
  harness.client.onRequest(async () => assert.fail('Read requested approval'))
  const send = reportTurns(await harness.resumeSession(sessionId), step)
  const old = await send('original', 'train_plan', { lookup: origin })
  const current = await send('current', 'train_plan', { lookup: next })
  assert.deepEqual(old.item.approvedInputs, [first.digest])
  assert.deepEqual(current.item.approvedInputs, [second.digest])
  assert.deepEqual(current.item.branch.from, origin)
  assert.equal(old.item.result.digest, current.item.result.digest)
  assert.deepEqual([old.item.result.run, current.item.result.run], [origin.run, next.run])
}
assert.deepEqual(cards, ['initial', 'variant'])
assert.deepEqual(commands(), [origin, next].flatMap(({ run }) => [{ action: 'start', run }, { action: 'follow', run }]))
console.log(JSON.stringify({ assistantWrites: 2, simulatedSubmissions: cards.length, follows: 2, partialReceipts: 2 }))
