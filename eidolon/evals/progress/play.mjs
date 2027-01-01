/** Play one case once: a real agent with the installed plugin, a simulated user and real compute on the connected site. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { decide } from './budget.mjs'
import { writeMaterials } from './calibrate.mjs'
import { deliveryOf, factsOf, folderOf, readOrders, readTurn, scoreOf, sessionKey } from './facts.mjs'
import { answerQuestion, nextMessage } from './user.mjs'

const run = promisify(execFile)
const MOST_TURNS = 8
const ATTEMPT_MS = 75 * 60_000
/** A finished job wakes the agent by itself. Past this the agent will not speak again without the user. */
const NOTICE_MS = 45_000
const PLUGIN = 'node_modules/@eidolon-apps/dsh-infra'

function yaml(id, config) {
  return [`- id: ${id}`, '  config:', ...Object.entries(config).map(([key, value]) => `    ${key}: ${JSON.stringify(value)}`)]
}

/** @param infra - connected plugin home. @param host - host name to reach without a proxy. @returns the environment of the managed command. */
function commandEnv({ infra, host }) {
  const direct = [process.env.NO_PROXY, 'localhost', '127.0.0.1', host].filter(Boolean).join(',')
  return { PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, NO_PROXY: direct, no_proxy: direct, EIDOLON_HOME: infra }
}

/** @param site - connection settings. @param args - managed command. @returns its output without printing the site on failure. */
export async function eidolon(site, args) {
  try {
    return (await run(join(site.infra, 'cli/bin/eidolon'), args, { env: commandEnv(site), maxBuffer: 256 * 1024 * 1024 })).stdout
  } catch (error) {
    throw new Error(`eidolon ${args.slice(0, 2).join(' ')} 失败，退出码 ${error.code}：${String(error.stderr ?? '').replaceAll(site.host, '<站点>').trim().slice(-300)}`)
  }
}

/** Collects the main Session's events and knows when the agent has nothing left to say. */
export class Feed {
  events = []
  constructor(client, sessionId) {
    const subscription = client.subscribe(({ method, params }) => method === 'session.event' && params.sessionId === sessionId)
    void (async () => {
      try {
        for (;;) this.events.push((await subscription.next()).params.event)
      } catch (_closed) { /* The client closed, which ends the subscription. */ }
    })()
  }

  count(type) { return this.events.filter(event => event.type === type).length }

  /** @returns why the last turn failed, or undefined. Nobody answers a job notice after that, for example when the model account is empty. */
  broken() {
    const reason = this.events.findLast(event => event.type === 'turn/end')?.data.reason
    return reason?.kind === 'error' ? reason.error.message : undefined
  }

  /** @param deadline - epoch milliseconds. @returns false when jobs or the agent were still busy at the deadline. A failed turn ends the wait. */
  async quiet(deadline) {
    for (let calm = 0; calm < 4;) {
      if (Date.now() > deadline) return false
      await sleep(500)
      if (this.broken()) return true
      const settled = this.events.findLastIndex(event => event.type === 'job/settled')
      const told = settled < 0 || this.events.slice(settled).some(event => event.type === 'turn/end')
        || Date.now() - this.events[settled].data.finishedAt > NOTICE_MS
      const busy = this.count('job/registered') > this.count('job/settled') || this.count('turn/start') > this.count('turn/end')
      calm = !busy && told ? calm + 1 : 0
    }
    return true
  }
}

/** Stop only applications that this attempt submitted and that have no confirmed release. */
async function release(site, plugin, orders) {
  const failures = []
  for (const [name, { path, release: done, submitted }] of orders) {
    if (!submitted || (done?.state === 'STOPPED' && done.tasks === 0)) continue
    try { await eidolon(site, ['python', join(plugin, 'train/launch.py'), 'stop', path]) } catch (error) { failures.push(`${name}：${error.message}`) }
  }
  return failures
}

/**
 * Stop what an interrupted attempt submitted.
 * @param site - connection settings.
 * @param folder - attempt folder.
 * @returns runs whose release is not confirmed.
 */
export async function stopAttempt(site, folder) {
  const orders = join(folder, 'home/orders')
  if (!existsSync(orders)) return []
  return (await Promise.all(readdirSync(orders).map(key => release(site, join(folder, 'home/profiles/sdk', PLUGIN), readOrders(join(orders, key)))))).flat()
}

/**
 * Read the delivered files back from the volume and check them against the receipt before scoring.
 * @param site - connection settings.
 * @param trials - attempts, which receive the file text or the reason why it is missing.
 * @param file - agreed exam file.
 * @param folder - private folder for the copies.
 */
export async function fetchDeliveries(site, trials, file, folder) {
  for (const trial of trials) {
    const output = trial.outputs.find(row => row.path === file)
    if (!output || trial.status !== 'done') continue
    const target = join(folder, `${trial.number}-${file}`)
    try {
      await eidolon(site, ['volume', 'get', '--force', trial.volume, `${trial.run}/outputs/${file}`, target])
      const bytes = readFileSync(target)
      if (createHash('sha256').update(bytes).digest('hex') !== output.digest) throw new Error('取回的文件与回执摘要不一致')
      trial.files[file] = bytes.toString('utf8')
    } catch (error) { trial.fetchFailure = error.message }
  }
}

/**
 * A user who is satisfied first tries the result, when the case says so. The words are fixed, so that the grader knows the examples.
 * @param item - case to play.
 * @param turns - finished turns.
 * @param next - what the user would say now.
 * @returns the examples once, otherwise `next`.
 */
export function tryNext({ user: { tries } }, turns, next) {
  return next.end && tries && !turns.some(turn => turn.user === tries.say) ? { text: tries.say, end: false } : next
}

/**
 * @param item - case to play.
 * @param setup - installed SDK home, connected site, model route, speaker and output folder.
 * @returns everything the graders need. The attempt's private home stays on disk for follow-up.
 */
export async function play(item, { sdk, site, route, speaker, folder }) {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const root = realpathSync(folder)
  const [home, facts] = ['home', 'facts'].map(name => join(root, name))
  const workspace = join(home, 'workspace')
  for (const path of [home, facts, workspace]) mkdirSync(path, { mode: 0o700 })
  const profile = join(home, 'profiles/sdk')
  cpSync(join(sdk, 'profiles/sdk'), profile, { recursive: true, verbatimSymlinks: true })
  const plugin = join(profile, PLUGIN)
  const made = item.materials()
  writeMaterials(workspace, made.files)
  const sessionId = `session-${randomUUID().replaceAll('-', '')}`
  const orders = join(home, 'orders')
  const patch = join(home, 'progress.yml')
  writeFileSync(patch, [
    ...yaml('credentials', { path: route.credentials }),
    ...route.providers ? [...yaml('llm-pi-ai', { providers: route.providers }), ...yaml('auxiliary-model', { model: { provider: route.provider, model: route.model } })] : [],
    ...yaml('session-persistence-jsonl', { root: join(home, 'sessions'), compression: 'none' }),
    ...yaml('skill-filesystem', { includeDefaultRoots: false }),
    ...yaml('eidolon-infra', { home: site.infra, serverUrl: site.serverUrl }),
    ...yaml('eidolon-train', { home: orders, maxSeconds: 900, maxGpus: 1, maxViewBytes: 16 * 1024 * 1024, ...site.modelHub && { modelHub: site.modelHub } }),
    '- insert:', '    - id: eidolon-progress-host', `      name: ${JSON.stringify(join(import.meta.dirname, 'host.mjs'))}`, '',
  ].join('\n'), { mode: 0o600 })

  const turns = []
  const cards = []
  const started = Date.now()
  const deadline = started + ATTEMPT_MS
  let notices = []
  let text = item.user.opening
  let failure
  // The approval text names the site, then the workspace and the account.
  const redact = text => String(text).replaceAll(site.host, '<站点>').replace(/(<站点>(?::\d+)?) \/ \S+ \/ [^\s.]+/g, '$1')
  const harness = new DeepSeekHarness({
    profile: 'sdk', dshHome: home, cwd: workspace, processCwd: workspace, patches: [patch], provider: route.provider, model: route.model,
    approvalRequests: true, initializeTimeoutMs: 120_000, shutdownTimeoutMs: 15_000,
    env: {
      ...commandEnv(site), DSH_AGENTS_HOME: join(home, '.agents'), DSH_TELEMETRY_DISABLED: '1', EIDOLON_PROGRESS_FACTS: facts, EIDOLON_PROGRESS_SESSION: sessionId,
      EIDOLON_PROGRESS_ROOTS: JSON.stringify([workspace, join(plugin, 'skills'), join(home, 'spill')]),
    },
    onUserQuestion: async ({ questions }) => ({
      answers: await Promise.all(questions.map(async question => {
        const custom = await answerQuestion(speaker, item, turns, { user: text, notices }, question)
        notices.push(`助手问：${question.question} 你答：${custom}`)
        return { id: question.id, selected: [], custom }
      })),
    }),
  })
  try {
    harness.client.start()
    harness.client.onRequest((method, { toolName, reason = '', callId }) => {
      assert.equal(method, 'approval/request')
      const used = [...readOrders(join(orders, sessionKey(sessionId))).values()].map(({ order, receipt }) => ({ limit: order.seconds, seconds: receipt?.seconds, gpus: order.gpus }))
      const decision = decide(item.budget, used, toolName, reason)
      cards.push({ tool: toolName, callId, reason: redact(reason), at: Date.now(), step: feed.count('step/start'), ...decision })
      notices.push(decision.approved ? '你同意了一次计算申请' : `你拒绝了一次申请：${decision.why}`)
      return Promise.resolve({ outcome: decision.approved ? 'allowed-once' : 'rejected' })
    })
    const feed = new Feed(harness.client, sessionId)
    const session = harness.session(sessionId)
    while (text !== undefined && turns.length < MOST_TURNS) {
      const from = feed.events.length
      const begun = Date.now()
      const result = await session.run(text)
      const settled = await feed.quiet(deadline)
      turns.push({ user: text, notices, ...readTurn(feed.events.slice(from)), seconds: Math.round((Date.now() - begun) / 1000) })
      notices = []
      const broken = feed.broken() ?? (result.finishReason === 'error' ? result.finalResponse : undefined)
      if (broken !== undefined) throw new Error(`智能体这一轮出错：${redact(broken).slice(0, 300)}`)
      if (!settled) throw new Error(`超过 ${ATTEMPT_MS / 60_000} 分钟仍有任务没结束`)
      const next = tryNext(item, turns, await nextMessage(speaker, item, turns))
      if (next.end) turns.at(-1).farewell = next.text
      text = next.end ? undefined : next.text
    }
    await sleep(1500)
  } catch (error) {
    failure = redact(error.message)
  } finally {
    await harness.close().catch(error => { failure ??= redact(error.message) })
  }

  const orderFolder = join(orders, sessionKey(sessionId))
  const unreleased = await release(site, plugin, readOrders(orderFolder))
  const saved = join(facts, 'record.json')
  const found = factsOf(existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')) : undefined, readOrders(orderFolder))
  if (item.exam) {
    await fetchDeliveries(site, found.trials, item.exam.file, facts)
    for (const trial of found.trials) {
      if (!trial.files[item.exam.file]) continue
      trial.exam = scoreOf(item, trial.files, made.answers)
    }
  }
  const denied = join(facts, 'denied.jsonl')
  const logs = existsSync(join(home, 'sessions')) ? readdirSync(join(home, 'sessions'), { recursive: true }).filter(name => name.endsWith('.jsonl') && name.includes(sessionId)) : []
  return {
    id: item.id, sessionId, turns, cards, failure, unreleased, ...found, made, minutes: (Date.now() - started) / 60_000,
    final: item.exam && deliveryOf(found, item.exam.file), ...folderOf(workspace, item, made),
    denied: existsSync(denied) ? readFileSync(denied, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [],
    log: logs[0] && join(home, 'sessions', logs[0]),
  }
}
