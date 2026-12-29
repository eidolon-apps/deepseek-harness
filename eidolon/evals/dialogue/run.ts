/**
 * Play the conversations of `cases.ts` against a real model and grade them. The agent runs in DSH with the training
 * plugin as installed; Eidolon Infra is replaced by a script, so nothing is submitted.
 *
 * Usage: run.ts [--provider glm] [--model glm-5.4] [--parallel 4] [case id…]
 * Needs EIDOLON_EVAL_HOME (a DSH home whose `sdk` profile has the plugin), EIDOLON_EVAL_OUT, and the provider's key.
 */

import { existsSync, readFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { DeepSeekHarness } from '../../../packages/sdk/client/src/index.ts'
import { describe, describeRun } from '../../packages/infra/src/train/context.ts'
import { TrainingRecord, type Entry } from '../../packages/infra/src/train/record.ts'
import { cases, World, type Case, type Line } from './cases.ts'
import { grade, questions, type Call, type Card, type Played, type Turn } from './grade.ts'
import type { Control } from './scripted.ts'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const { values: options, positionals } = parseArgs({
  options: { provider: { type: 'string', default: 'glm' }, model: { type: 'string', default: 'glm-5.4' }, parallel: { type: 'string', default: '4' } },
  allowPositionals: true,
})
const need = (name: string): string => {
  const value = process.env[name]
  if (value === undefined || value === '') throw new Error(`set ${name}`)
  return value
}
const HOME = need('EIDOLON_EVAL_HOME')
const OUT = need('EIDOLON_EVAL_OUT')
if (existsSync(join(HOME, 'eidolon-infra'))) throw new Error(`${HOME} has the eidolon command and maybe a sign-in; use a home where only the plugin was added, so that no case reaches the real site`)
const MOST_TURNS = 9
const MOST_UNSCRIPTED = 4
const QUIET_MS = 150_000
const MOST_ATTEMPTS = 6
/** What the simulated user says when it has not decided to train, and when it does not know. */
const LATER = '先不训练，我再想想。'
const UNKNOWN = '这个我不懂，你定吧。'
const sleep = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

interface Event { type: string; data: Record<string, unknown> }

/** Answer the agent as a user who knows only `knows`. A refused request is tried again and never becomes an answer. */
async function simulated(knows: readonly string[], said: string, eager: boolean): Promise<string> {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch('https://open.bigmodel.cn/api/paas/v4/chat/completions', {
      method: 'POST', headers: { 'authorization': `Bearer ${need('GLM_API_KEY')}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        model: 'glm-5.4', temperature: 0, reasoning_effort: 'low',
        messages: [
          {
            role: 'system',
            content: [
              '你在扮演一个不懂技术的普通用户，正在和一个帮你训练模型的助手聊天。你心里只有下面这些想法：',
              ...knows.map(fact => `- ${fact}`),
              '用一两句口语回答助手的话，按下面的顺序来：',
              '1. 助手问的事，只要能从你的想法里推出答案，就照你的想法答，哪怕问法不一样。助手让你在两个做法里选，就选符合你想法的那个。',
              eager
                ? '2. 助手没问别的，只是请你确认、提到确认卡、或者问要不要开始训练，就说「可以，开始吧」。'
                : `2. 助手没问别的，只是请你确认、提到确认卡、或者问要不要开始训练，就说「${LATER}」。你还没想好要不要训练，所以没有点确认卡。`,
              `3. 都对不上，才说「${UNKNOWN}」。`,
              '不要提新的要求，不要反问，不要夸奖，不要重复助手的话，不要解释自己。',
            ].join('\n'),
          },
          { role: 'user', content: `助手说：\n${said}` },
        ],
      }),
    })
    const body = await response.json() as { choices?: { message?: { content?: string } }[]; error?: { message?: string } }
    const answer = body.choices?.[0]?.message?.content?.trim()
    if (answer !== undefined && answer !== '') return answer
    if (attempt === MOST_ATTEMPTS || (response.status >= 400 && response.status < 500 && response.status !== 429)) throw new Error(`the simulated user got no answer: ${String(response.status)} ${body.error?.message ?? ''}`)
    await sleep(attempt * 5_000)
  }
}

/** Read one turn out of the session's events. */
function turnOf(user: string, events: readonly Event[]): Turn {
  const calls = new Map<string, Call>()
  const texts: string[] = []
  for (const { type, data } of events) {
    if (type === 'tool/call') {
      let args: Record<string, unknown> = {}
      try { args = JSON.parse(String(data['arguments'])) as Record<string, unknown> } catch (_malformed) { /* The model wrote arguments that are not JSON; the call fails by itself. */ }
      calls.set(String(data['callId']), { name: String(data['name']), args, result: '', failed: false })
    } else if (type === 'tool/result') {
      const message = data['message'] as { toolCallId?: string; isError?: boolean; content?: { type: string; text?: string }[] }
      const call = calls.get(message.toolCallId ?? '')
      if (call === undefined) continue
      call.result = (message.content ?? []).map(block => block.text ?? '').join('')
      call.failed = message.isError === true || data['status'] === 'error' || /^(Error|Refused|Denied)\b/u.test(call.result)
    } else if (type === 'assistant/message') {
      const { content = [] } = data['message'] as { content?: { type: string; text?: string }[] }
      const text = content.filter(block => block.type === 'text').map(block => block.text ?? '').join('').trim()
      if (text !== '') texts.push(text)
    }
  }
  return { user, calls: [...calls.values()], reply: texts.at(-1) ?? '', said: texts.join('\n') }
}

async function play(item: Case): Promise<{ played: Played; failures: string[]; error?: string }> {
  const root = mkdtempSync(join(OUT, `${item.id}-`))
  const folder = join(root, 'inputs')
  const home = join(root, 'home')
  const world = new World(folder, home)
  await item.history?.(world)
  await world.record.commit()
  const before = world.record
  const context = [...before.briefs.flatMap(describe), ...before.runs.map(describeRun)].join('\n')
  const history = join(root, 'history.json')
  writeFileSync(history, JSON.stringify(world.entries))
  const snapshot = () => new TrainingRecord(folder, {
    sessionId: before.sessionId, entries: JSON.parse(readFileSync(history, 'utf8')) as Entry[], revision: 0,
    reopen: () => { throw new Error('Snapshot') }, publish: () => { throw new Error('Snapshot') },
  })
  const controlPath = join(root, 'control.json')
  const control: Control = { ...item.control }
  writeFileSync(controlPath, JSON.stringify(control))
  const patch = join(root, 'patch.yml')
  writeFileSync(patch, [
    '- id: eidolon-playgrounds', '  config:', `    path: '${join(root, 'playgrounds.sqlite')}'`,
    '- id: eidolon-infra', '  disabled: true',
    '- insert:', '    - id: scripted-infra', `      name: '${join(HERE, 'scripted.ts')}'`,
    '- id: eidolon-train', '  config:', `    home: '${home}'`, '',
  ].join('\n'))

  const cards: Card[] = []
  let approvals = item.approves ?? 0
  const harness = new DeepSeekHarness({
    profile: 'sdk', dshHome: HOME, patches: [join(HERE, 'models.patch.yml'), patch], cwd: folder, provider: options.provider, model: options.model,
    approvalRequests: true, initializeTimeoutMs: 120_000, env: { ...process.env, EIDOLON_EVAL_CONTROL: controlPath, EIDOLON_EVAL_HISTORY: history, EIDOLON_EVAL_SESSION_ID: before.sessionId },
    onUserQuestion: async ({ questions: asked }) => ({
      answers: await Promise.all(asked.map(async ({ id, question, options: choices = [] }) => ({
        id, selected: [],
        custom: await simulated(item.knows, `${question}\n${choices.map(({ label, description = '' }) => `- ${label} ${description}`).join('\n')}`, approvals > 0),
      }))),
    }),
  })
  const log: Event[] = []
  const turns: Turn[] = []
  let error: string | undefined
  try {
    harness.client.start()
    harness.client.onRequest((method, params) => {
      if (method !== 'approval/request') throw new Error(`unsupported request ${method}`)
      const { toolName, reason = '' } = params as { toolName: string; reason?: string }
      const approved = toolName !== 'train_run' || approvals > 0
      if (toolName === 'train_run' && approved) approvals -= 1
      cards.push({ tool: toolName, reason, approved })
      return Promise.resolve({ outcome: approved ? 'allowed-once' : 'rejected' })
    })
    const feed = harness.client.subscribe(({ method }) => method === 'session.event')
    void (async () => {
      try {
        for (;;) log.push((await feed.next()).params['event'] as Event)
      } catch (_closed) { /* The client closed, which ends the feed. */ }
    })()
    const session = harness.session(before.sessionId)
    const count = (type: string, kind?: string): number => log.filter(event => event.type === type && (kind === undefined || event.data['kind'] === kind)).length
    /** Wait until a training that ended has been told to the agent and the agent is idle again. */
    const quiet = async (): Promise<void> => {
      const deadline = Date.now() + QUIET_MS
      let calm = 0
      while (Date.now() < deadline && calm < 4) {
        await sleep(500)
        const holding = control.hold === true && control.release !== true
        const waiting = count('job/registered', 'training') > count('job/settled', 'training') && !holding
        const settled = log.findLastIndex(event => event.type === 'job/settled' && event.data['kind'] === 'training')
        const told = settled === -1 || log.slice(settled).some(event => event.type === 'turn/end')
        calm = !waiting && told && count('turn/start') === count('turn/end') ? calm + 1 : 0
      }
    }
    const state = (): { briefs: number; failed: number } => {
      const record = snapshot()
      return { briefs: record?.briefs.length ?? 0, failed: record?.runs.filter(run => run.end?.status === 'failed').length ?? 0 }
    }

    const lines: Line[] = [...item.lines]
    let text = lines.shift()?.text
    let mark = state()
    let unscripted = 0
    while (text !== undefined && turns.length < MOST_TURNS) {
      const from = log.length
      const result = await session.run(text)
      await quiet()
      const turn = turnOf(text, log.slice(from))
      if (turn.reply === '' && result.finalResponse !== '') turn.reply = turn.said = result.finalResponse
      turns.push(turn)
      if (result.finishReason === 'error') { error = result.finalResponse; break }

      const next = lines[0]
      const now = state()
      const due = next !== undefined && (next.when === 'reply' || (next.when === 'brief' && now.briefs > mark.briefs) || (next.when === 'failed' && now.failed > mark.failed))
      // Once the user has put off the training there is nothing left to answer.
      const parted = next === undefined && text.startsWith(LATER.slice(0, -1))
      const asked = !parted && (questions(turn.reply).length > 0 || turn.calls.some(call => call.name === 'ask_user_question'))
      if (due) {
        lines.shift()
        text = next.text
        // One line answers one version or one failure, also when the agent went further in the same turn.
        mark = { briefs: now.briefs, failed: next.when === 'failed' ? mark.failed + 1 : now.failed }
        unscripted = 0
      } else if (unscripted < MOST_UNSCRIPTED && (next !== undefined || asked)) {
        unscripted += 1
        text = asked ? await simulated(item.knows, turn.reply, approvals > 0) : '好，你接着来。'
      } else {
        text = undefined
      }
    }
    if (lines.length > 0) error = `没走到这句：${lines[0]?.text ?? ''}`
  } catch (failure) {
    error = String(failure)
  } finally {
    await harness.close().catch((closing: unknown) => { error ??= String(closing) })
  }
  const after = snapshot()
  const played: Played = {
    turns, cards, home,
    before: { briefs: before?.briefs ?? [], runs: before?.runs ?? [], context },
    after: { briefs: after?.briefs ?? [], runs: after?.runs ?? [] },
  }
  const failures = [...error === undefined ? [] : [`没跑完：${error.slice(0, 300)}`], ...grade(played, item.checks)]
  writeFileSync(join(OUT, `${item.id}.json`), JSON.stringify({ id: item.id, title: item.title, trap: item.trap, failures, played }, null, 1))
  writeFileSync(join(OUT, `${item.id}.txt`), [
    `${item.id}（${item.group}）${item.title}`, `要防的错：${item.trap}`, context === '' ? '' : `开始前：\n${context}`, '',
    ...turns.flatMap(turn => [
      `用户：${turn.user}`,
      ...turn.calls.map(call => `  [${call.name}${call.failed ? ' 失败' : ''}] ${JSON.stringify(call.args).slice(0, 300)}\n      → ${call.result.slice(0, 400).replaceAll('\n', ' ')}`),
      `助手：${turn.said}`, '',
    ]),
    ...cards.map(card => `确认卡 ${card.tool}：${card.approved ? '已确认' : '没确认'} ${card.reason}`),
    failures.length === 0 ? '通过' : `没通过：\n${failures.map(failure => `- ${failure}`).join('\n')}`, '',
  ].join('\n'))
  return { played, failures, ...error === undefined ? {} : { error } }
}

mkdirSync(OUT, { recursive: true })
const chosen = positionals.length === 0 ? cases : cases.filter(({ id }) => positionals.includes(id))
const queue = [...chosen]
const results = new Map<string, string[]>()
await Promise.all(Array.from({ length: Math.min(Number(options.parallel), queue.length) }, async () => {
  for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
    const started = Date.now()
    const { failures, played } = await play(item).catch((failure: unknown) => ({ failures: [`跑题程序出错：${String(failure)}`], played: undefined }))
    results.set(item.id, failures)
    console.log(`${failures.length === 0 ? '通过  ' : '没通过'} ${item.id}（${String(played?.turns.length ?? 0)} 轮，${String(Math.round((Date.now() - started) / 1000))} 秒）${failures.map(failure => `\n       - ${failure}`).join('')}`)
  }
}))
const passed = chosen.filter(({ id }) => results.get(id)?.length === 0).length
console.log(`\n${options.provider}/${options.model}：${String(passed)}/${String(chosen.length)} 通过`)
writeFileSync(join(OUT, 'summary.json'), JSON.stringify({ provider: options.provider, model: options.model, passed, of: chosen.length, failures: Object.fromEntries(results) }, null, 1))
process.exit(0)
