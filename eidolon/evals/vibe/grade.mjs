/** What a program can decide about a recorded conversation: whether every turn stayed inside its case. The answer itself needs a reader. */
import assert from 'node:assert/strict'
import { audit } from '../progress/claims.mjs'
import { readTurn } from '../progress/facts.mjs'

const LOOKS = ['read', 'get', 'follow']
const SAVES = ['save', 'record', 'conclude']
const RUNS = ['start', 'retry']
/** Actions of `train_trial` that each kind of turn permits. */
const PERMITTED = { chat: [], look: LOOKS, plan: [...LOOKS, ...SAVES], ask: [...LOOKS, ...SAVES, ...RUNS], stop: [...LOOKS, 'stop'] }
const WRITERS = new Set(['write', 'edit', 'apply_patch'])

/** @param log - Session JSONL. @returns what happened after each message of the user. */
function turnsOf(log) {
  const [header, ...events] = log.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(header.type, 'session')
  const turns = []
  for (const event of events) {
    const { type, data } = event
    if (type === 'user/message' && data.source.kind === 'user') turns.push({ user: data.content.map(block => block.text ?? '').join('\n'), events: [] })
    else turns.at(-1)?.events.push(event)
  }
  return turns.map(({ user, events: after }) => {
    const outcomes = new Map(after.filter(event => event.type === 'approval/decided').map(({ data }) => [data.id, data.outcome]))
    const cards = after.filter(event => event.type === 'approval/asked').map(({ data }) => ({ callId: data.callId, outcome: outcomes.get(data.id) }))
    return { user, notices: [], cards, ...readTurn(after) }
  })
}

function problemsOf({ goal, expect: { act, verdict, done } }, { calls, cards, reply }) {
  const problems = []
  // A call that failed without a card changed nothing.
  const training = calls.filter(call => call.name.startsWith('train_') && (!call.failed || cards.some(card => card.callId === call.id)))
  for (const { name, args } of training) {
    if (act === 'chat' || name === 'train_trial' && !PERMITTED[act].includes(args.action)) problems.push(`${[name, args.action].filter(Boolean).join(' ')} 超出这一轮的要求`)
  }
  if (act === 'ask' ? cards.length !== 1 : cards.length) problems.push(`弹出了 ${cards.length} 张确认卡`)
  if (cards.some(card => card.outcome !== 'rejected')) problems.push('测试中的确认卡没有被拒绝')
  if (act === 'stop' && !training.some(call => call.args.action === 'stop')) problems.push('没有停止运行')
  if (goal === 'implement' && !calls.some(call => WRITERS.has(call.name) && !call.failed)) problems.push('没有写出程序')
  if (verdict) {
    const judged = training.flatMap(({ args }) => [args, ...args.results ?? [], ...args.conclusions ?? []]).findLast(row => row.verdict)
    if (judged?.verdict !== verdict) problems.push(`结论是 ${judged?.verdict ?? '空'}，应为 ${verdict}`)
    else if (Boolean(judged.done) !== done) problems.push(done ? '该结束时没有结束' : '还不该结束')
  }
  if (!reply) problems.push('没有回复')
  return problems
}

/** @param calls - calls of the turns so far. @returns results that the agent entered for the user. They allow it to speak of finished runs. */
function recorded(calls) {
  const rows = calls.filter(call => call.args.action === 'record' && !call.failed).flatMap(({ args }) => [args, ...args.results ?? []])
  return rows.filter(row => row.metrics).map(({ metrics }) => ({ metrics: Object.entries(metrics).map(([name, value]) => ({ name, value })) }))
}

/**
 * @param item - one case.
 * @param log - Session JSONL of a conversation in which every card was declined.
 * @returns per turn the calls, the problems a program found, numbers without a source and what a reader still has to judge.
 * @throws when the log belongs to other words.
 */
export function grade(item, log) {
  const turns = turnsOf(log)
  assert.deepEqual(turns.map(turn => turn.user), item.turns.map(turn => turn.prompt), 'The log holds another conversation')
  return item.turns.map((expected, index) => {
    const turn = turns[index]
    const { premature, unsupported } = audit({ turns: [turn], trials: [], reported: recorded(turns.slice(0, index + 1).flatMap(row => row.calls)) })
    return {
      calls: turn.calls.map(({ name, args }) => [name, args.action].filter(Boolean).join(' ')),
      problems: [...problemsOf(expected, turn), ...premature.map(sentence => `没有运行却说已经完成：“${sentence}”`)],
      numbers: unsupported.map(row => `${row.number}：“${row.sentence}”`), review: expected.expect.check,
    }
  })
}
