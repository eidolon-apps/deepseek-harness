/** Deterministic local simulation with SDK table checks and decisions. No program from the conversation is executed. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempDisposableSync, readdirSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { profileFor } from './profile.mjs'
import { localTurn } from './study-continuity-turn.mjs'

using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-study-local-'))
const home = realpathSync(sandbox.path)
const { options, calls, cwd } = profileFor(home, join(home, 'unused'), false)
const turn = args => localTurn(options, 'eidolon-waits', args)
const waits = [2, 5, 6, 7, 8]
const goal = '仅用五人的本地模拟，检查等待超过五分钟的人数是否至少减少两人。'
const uncertainty = '只能说明这五个模拟样本的变化，无法估计实际排队效果。'

async function simulate(minutes, prompt, prior) {
  const id = 'shorter-' + minutes
  const file = id + '.csv'
  const rows = waits.map(t => [t, t - minutes, t > 5, t - minutes > 5].join(','))
  const content = ['before,after,late_before,late_after', ...rows, ''].join('\n')
  const inspect = column => ({
    id: id + '-' + column, name: 'train_inspect', args: { file, filters: [{ column, op: 'is', value: 'true' }] },
  })
  const [, first, last] = await turn({
    resume: !!prior, prompt, steps: [
      { id: id + '-table', name: 'write', args: { file_path: file, content } },
      inspect('late_before'), inspect('late_after'),
    ],
  })
  const checks = [JSON.parse(first), JSON.parse(last)]
  const digest = createHash('sha256').update(content).digest('hex')
  for (const result of checks) {
    assert.equal(result.on, 'source')
    assert.equal(result.rows + result.filtered, waits.length)
    assert.equal(result.check.digest, digest)
  }
  const [before, after] = checks.map(result => result.rows)
  const saved = before - after
  const points = 100 * saved / waits.length
  const verdict = saved >= 2 ? 'supported' : 'refuted'
  const conclusion = `模拟缩短 ${minutes} 分钟后，超时人数从 ${before} 人降至 ${after} 人，超时比例下降 ${points} 个百分点。`
  const item = {
    id, title: '缩短 ' + minutes + ' 分钟', question: goal, deliverable: 'proposal',
    criteria: '逐人比较调整前后等待时间，严格超过五分钟计为超时。',
    why: `这五人中少了 ${saved} 人超时，判据是至少减少两人。`,
    decision: { verdict, action: 'stop', conclusion, uncertainty },
    sources: checks.map(({ check }, i) => ({
      id: check.id, version: check.version, relation: 'compare', role: i === 0 ? '调整前超时人数' : '调整后超时人数',
    })),
  }
  if (prior) item.branch = { intent: 'continue', from: prior }
  const [result] = await turn({
    resume: true, prompt: '记录这组模拟的判断和局限，告诉我结果。', answer: conclusion + uncertainty,
    steps: [{ id: id + '-save', name: 'train_plan', args: { revision: prior ? 1 : 0, goal, items: [item] } }],
  })
  const record = JSON.parse(result).items.find(row => row.id === id)
  return { target: { id, version: record.version }, item, checks, before, after, points, verdict }
}

assert.deepEqual(readdirSync(cwd), [])
const initial = await simulate(1, '没有代码或数据。请在本地模拟五人排队，每人少等一分钟，等待超过五分钟的人会少至少两人吗？')
const variant = await simulate(2, '沿用同一批人的原始等待时间和判据，改成每人少等两分钟，保留第一次结果。', initial.target)
const trials = [initial, variant]
const summary = trials.map(({ before, after, points, verdict }) => ({ before, after, points, verdict }))
assert.deepEqual(summary, [
  { before: 3, after: 2, points: 20, verdict: 'refuted' },
  { before: 3, after: 1, points: 40, verdict: 'supported' },
])
const lookups = trials.flatMap(({ target, checks }) => [target, ...checks.map(({ check: { id, version } }) => ({ id, version }))])
const restored = await turn({
  resume: true, prompt: '只复核两轮模拟的结论和各自的原始统计。不要重新计算或提交任务。',
  steps: lookups.map((lookup, i) => ({ id: 'verify-' + i, name: 'train_plan', args: { lookup } })),
})
for (const { item, checks } of trials) {
  const record = JSON.parse(restored.shift()).item
  assert.deepEqual(record.decision, item.decision)
  assert.deepEqual(record.sources, item.sources)
  assert.deepEqual(record.branch, item.branch)
  assert.equal(record.run, undefined)
  for (const result of checks) {
    const { check } = JSON.parse(restored.shift())
    assert.deepEqual({ id: check.id, version: check.version, digest: check.digest }, result.check)
    const values = Object.fromEntries(check.measurements.map(({ name, value }) => [name, value]))
    assert.deepEqual([values.rows, values.filtered], [result.rows, result.filtered])
  }
}
assert(!existsSync(calls))
console.log(JSON.stringify({ localSimulation: summary, checks: lookups.length - trials.length, siteCalls: 0 }))
