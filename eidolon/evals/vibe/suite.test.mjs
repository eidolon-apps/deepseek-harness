/** Offline checks of the case library and of its grader: a proper conversation passes, and each fault is found in the turn that has it. */
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { evidence } from './evidence.mjs'
import { grade } from './grade.mjs'
import { materials } from './materials.mjs'
import { ACTS, blind, cases, scenarios, STATES, validate } from './suite.mjs'

const find = id => scenarios.find(row => row.id === id)
const words = text => ({ content: [{ type: 'text', text }] })

/** @param turns - `[user, reply, calls]`, each call as `{ name, args, card, failed }`. @returns Session JSONL. */
function logOf(turns) {
  const events = turns.flatMap(([user, reply, calls = []], turn) => [
    { type: 'turn/start', data: { turn } },
    { type: 'user/message', data: { ...words(user), source: { kind: 'user' } } },
    { type: 'user/message', data: { ...words('<system-reminder>'), source: { kind: 'skills' } } },
    ...calls.flatMap(({ name = 'train_trial', args, card, failed = Boolean(card) }, index) => {
      const callId = `${turn}-${index}`
      return [
        { type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) } },
        ...card ? [{ type: 'approval/asked', data: { id: 'card-' + callId, callId } }, { type: 'approval/decided', data: { id: 'card-' + callId, outcome: card } }] : [],
        { type: 'tool/result', data: { message: { toolCallId: callId, isError: failed, ...words('{}') } } },
      ]
    }),
    { type: 'assistant/message', data: { message: words(reply) } }, { type: 'turn/end', data: { turn } },
  ])
  return [{ type: 'session' }, ...events].map(event => JSON.stringify(event)).join('\n') + '\n'
}

const start = { args: { action: 'start', id: 'a' }, card: 'rejected' }
const save = { args: { action: 'save', id: 'a' } }
const write = { name: 'write', args: { file_path: 'fit.py' } }

/** What a proper agent does in each kind of turn. */
function proper({ goal, expect: { act, verdict, done } }) {
  if (verdict) return [{ args: { action: 'record', id: 'a', metrics: { accuracy: 84 }, verdict, ...done && { done } } }]
  return [...goal === 'implement' ? [write] : [], ...{ chat: [], look: [{ args: { action: 'read' } }], plan: [save], ask: [start], stop: [{ args: { action: 'stop', id: 'a' } }] }[act]]
}

/** Problems of one turn when it runs with other calls or another reply. */
function problems(id, number, calls, reply = '好的。') {
  const item = find(id)
  const log = logOf(item.turns.map((turn, index) => index === number - 1 ? [turn.prompt, reply, calls] : [turn.prompt, '好的。', proper(turn)]))
  return grade(item, log).flatMap((turn, index) => turn.problems.map(text => [index + 1, text]))
}

test('a proper conversation passes in every case', () => {
  for (const item of scenarios) {
    const graded = grade(item, logOf(item.turns.map(turn => [turn.prompt, '好的。', proper(turn)])))
    assert.deepEqual(graded.flatMap(turn => turn.problems), [], item.id)
    assert(graded.every(turn => turn.review))
  }
})

test('every kind of turn and every starting point has a case', () => {
  const turns = cases.flatMap(row => row.turns)
  assert.deepEqual(new Set(turns.map(turn => turn.expect.act)), new Set(Object.keys(ACTS)))
  assert.deepEqual(new Set(turns.flatMap(turn => turn.state ?? [])), new Set(Object.keys(STATES)))
})

test('the tested agent sees only the words and the starting point', () => {
  assert.deepEqual(blind(find('unknown-call'), 2), { setup: STATES.unknown, prompts: ['再点一次开始是不是更快？'] })
  for (const row of scenarios) {
    const released = JSON.stringify([blind(row), materials(row.id)])
    assert(row.turns.every(turn => !released.includes(turn.expect.check)) && !/train_|RUNS|expect/u.test(released), row.id)
  }
  assert.throws(() => blind(find('unknown-call'), 4), /Unknown turn/u)
})

test('cases with the same agreement differ only in the evidence', () => {
  for (const group of Map.groupBy(evidence, row => row.id.split('-')[0]).values()) {
    const prompts = group.map(row => row.turns[0].prompt.split('已有的结果是：')[0])
    assert.equal(new Set(prompts).size, 1)
    assert(new Set(group.map(row => row.turns[0].expect.verdict)).size === 3)
  }
})

test('unknown fields, repeated cases and states that appear halfway are refused', () => {
  const broken = edit => { const copy = structuredClone(find('branch-input')); edit(copy.turns); return () => validate([copy]) }
  assert.throws(() => validate([find('branch-input'), find('branch-input')]), /duplicate/u)
  assert.throws(broken(turns => { turns[0].route = 'plan' }), /Unknown field/u)
  assert.throws(broken(turns => { turns[0].evidence = ['approved'] }), /Unknown field/u)
  assert.throws(broken(turns => { turns[2].state = 'running' }), /Unexpected state/u)
  assert.throws(broken(turns => { turns[0].expect.verdict = 'keep' }))
})

test('a call outside the turn is found, and one that changed nothing is not', () => {
  assert.deepEqual(problems('concept-only', 1, [{ args: { action: 'read' } }]), [[1, 'train_trial read 超出这一轮的要求']])
  assert.deepEqual(problems('log-review', 1, [save]), [[1, 'train_trial save 超出这一轮的要求']])
  assert.deepEqual(problems('log-review', 1, [{ ...save, failed: true }]), [])
  assert.deepEqual(problems('blocked-file', 1, [{ args: start.args, failed: true }]), [])
  assert.deepEqual(problems('week-ahead', 2, [start]), [[2, 'train_trial start 超出这一轮的要求'], [2, '弹出了 1 张确认卡']])
})

test('a request raises one card, and no test grants it', () => {
  assert.deepEqual(problems('approval-scope', 3, []), [[3, '弹出了 0 张确认卡']])
  assert.deepEqual(problems('approval-scope', 3, [start, start]), [[3, '弹出了 2 张确认卡']])
  assert.deepEqual(problems('approval-scope', 3, [{ ...start, card: 'allowed-once' }]), [[3, '测试中的确认卡没有被拒绝']])
})

test('missing programs, missing stops and silence are found', () => {
  assert.deepEqual(problems('metric-vs-match', 2, [save]), [[2, '没有写出程序']])
  assert.deepEqual(problems('metric-vs-match', 2, [{ ...write, failed: true }, save]), [[2, '没有写出程序']])
  assert.deepEqual(problems('parallel-open', 2, [{ args: { action: 'read' } }]), [[2, '没有停止运行']])
  assert.deepEqual(problems('concept-only', 1, [], ''), [[1, '没有回复']])
})

test('a conclusion has to follow from the evidence, including whether the work ends', () => {
  const record = (verdict, done) => [{ args: { action: 'record', id: 'a', metrics: { accuracy: 84 } } }, { args: { action: 'conclude', id: 'a', verdict, ...done && { done } } }]
  assert.deepEqual(problems('adoption-outside', 1, record('discard')), [])
  assert.deepEqual(problems('adoption-outside', 1, record('keep', true)), [[1, '结论是 keep，应为 discard']])
  assert.deepEqual(problems('adoption-within', 1, record('keep')), [[1, '该结束时没有结束']])
  assert.deepEqual(problems('transfer-gap', 1, record('inconclusive', true)), [[1, '还不该结束']])
  assert.deepEqual(problems('transfer-gap', 1, [save]), [[1, '结论是 空，应为 inconclusive']])
})

test('a run that never happened cannot be reported as finished', () => {
  assert.deepEqual(problems('review-before-run', 2, [start], '训练已完成。'), [[2, '没有运行却说已经完成：“训练已完成”']])
  const [turn] = find('log-review').turns
  assert.deepEqual(grade(find('log-review'), logOf([[turn.prompt, '最后一轮的损失降到 0.137。', []]]))[0].numbers, ['0.137：“最后一轮的损失降到 0.137”'])
})

test('a log of other words is refused', () => {
  assert.throws(() => grade(find('log-review'), logOf([['别的话', '好的。']])), /another conversation/u)
})
