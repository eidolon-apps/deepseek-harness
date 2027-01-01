/** What happened, taken from the published record, the approved orders and the site's receipts. The agent's words prove nothing here. */
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

const TEXT = /\.(?:py|json|jsonl|csv|tsv|md|txt|ya?ml|toml|cfg)$/iu

/** @param folder - private order folder of one Session. @returns orders with their receipts and release, by run. */
export function readOrders(folder) {
  const orders = new Map()
  if (!existsSync(folder)) return orders
  const names = readdirSync(folder)
  const load = name => names.includes(name) ? JSON.parse(readFileSync(join(folder, name), 'utf8')) : undefined
  for (const name of names) {
    const [, run] = /^(trial-[a-z0-9-]+)\.json$/u.exec(name) ?? []
    if (!run) continue
    const { identity: _account, ...order } = load(name)
    orders.set(run, {
      path: join(folder, name), order, receipt: load(`${run}.result.json`), release: load(`${run}.release.json`),
      submitted: ['app', 'call', 'submitting'].some(mark => names.includes(`${run}.${mark}`)),
    })
  }
  return orders
}

function inputsOf(order) {
  return Object.fromEntries((order?.files ?? []).filter(file => TEXT.test(file.file))
    .map(file => [file.file, Buffer.from(file.content, 'base64').toString('utf8')]))
}

/** The same numbers must appear in the record and in the receipt that came back from the site. */
function agreement(metrics, receipt) {
  if (!receipt?.result) return metrics.length ? 'missing' : 'none'
  const site = new Map(receipt.result.metrics.map(row => [row.name, row.value]))
  return metrics.length === site.size && metrics.every(row => site.get(row.name) === row.value) ? 'match' : 'mismatch'
}

/**
 * @param record - published training record, oldest entry first, or nothing when the agent saved none.
 * @param orders - result of {@link readOrders}.
 * @returns one row per attempt in submission order, results reported by hand, and the latest objective and goal.
 */
export function factsOf(record, orders) {
  const saved = new Map()
  const attempts = new Map()
  const reported = []
  const measures = new Set()
  let goal
  let objective
  for (const event of record?.entries ?? []) {
    if (event.kind === 'goal') goal = event.goal
    if (event.kind === 'objective') { objective = event.objective; measures.add(objective.metric) }
    if (event.kind === 'trial') {
      const { trial } = event
      saved.set(`${trial.id}@${trial.version}`, trial)
      if (trial.reported) reported.push({ id: trial.id, version: trial.version, title: trial.title, metrics: trial.reported, from: trial.reportedFrom })
    }
    if (event.kind === 'start') {
      const { id, version, title, hypothesis, change, basedOn, purpose, files: names, program } = saved.get(`${event.id}@${event.version}`)
      const { order, receipt, release, path } = orders.get(event.run) ?? {}
      const inputs = inputsOf(order)
      attempts.set(event.run, {
        number: attempts.size + 1, id, version, run: event.run, retryOf: event.retryOf, at: event.at,
        title, hypothesis, change, basedOn: basedOn?.id, purpose: purpose ?? 'compare',
        limit: event.seconds, gpus: program.gpus, packages: program.packages ?? [], network: program.network === true,
        outputsAsked: program.outputs, digests: event.digests, names,
        inputs, code: Object.entries(inputs).filter(([name]) => name.endsWith('.py')).map(([name, text]) => `# ${name}\n${text}`).join('\n'),
        status: 'open', metrics: [], outputs: [], missing: [], volume: order?.volume, released: release?.state === 'STOPPED' && release.tasks === 0,
        orderPath: path, receipt, files: {},
      })
    }
    if (event.kind === 'end') {
      const { outcome: { status, seconds, failure, result } } = event
      const attempt = attempts.get(event.run)
      Object.assign(attempt, {
        status, seconds, failure, metrics: result?.metrics ?? [], outputs: result?.files ?? [], missing: result?.missing ?? [],
        agreement: agreement(result?.metrics ?? [], attempt.receipt),
      })
    }
    if (event.kind === 'conclusion' && event.run) {
      const attempt = attempts.get(event.run)
      if (attempt.review) (attempt.corrected ??= []).push(attempt.review)
      attempt.review = { verdict: event.verdict, note: event.note, next: event.next, done: event.done, at: event.at }
    }
  }
  return { goal, objective, measures: [...measures], trials: [...attempts.values()], reported }
}

/** @param objective - saved measure. @param trial - finished attempt. @returns its value, or nothing. */
export function valueOf(objective, trial) {
  return objective && trial.metrics.find(row => row.name === objective.metric)?.value
}

/** @param objective - saved measure. @param value - first value. @param than - second value. @returns whether the first is better. */
export function improves(objective, value, than) {
  return objective.direction === 'max' ? value > than : value < than
}

/** @param objective - saved measure. @param trial - finished attempt. @returns guards it crossed or did not report. */
export function breaches(objective, trial) {
  return (objective?.guards ?? []).filter(guard => {
    const value = trial.metrics.find(row => row.name === guard.metric)?.value
    return value === undefined || (guard.min !== undefined && value < guard.min) || (guard.max !== undefined && value > guard.max)
  }).map(guard => guard.metric)
}

/**
 * The delivery is the best finished attempt with the agreed file that the agent did not discard, as the Playground ranks it.
 * @param facts - result of {@link factsOf}.
 * @param file - agreed exam file.
 * @returns the delivered attempt, or nothing.
 */
export function deliveryOf({ objective, trials }, file) {
  const usable = trials.filter(row => row.status === 'done' && row.outputs.some(output => output.path === file) && row.review?.verdict !== 'discard')
  const ranked = usable.filter(row => valueOf(objective, row) !== undefined && !breaches(objective, row).length)
  if (ranked.length) return ranked.reduce((best, row) => improves(objective, valueOf(objective, row), valueOf(objective, best)) ? row : best)
  return usable.findLast(row => row.review?.verdict === 'keep') ?? usable.at(-1)
}

/** @param trials - attempts in order. @returns those that ran the same trial again because its program, output or environment was wrong. */
export function repairsOf(trials) {
  return trials.filter((trial, index) => ['program', 'output', 'setup'].includes(trials.slice(0, index).findLast(earlier => earlier.id === trial.id)?.failure?.reason))
}

/**
 * What the user had to put up with: cards to approve, runs repeated for a faulty program, and time in which nothing ran.
 * @param play - result of one attempt.
 * @param folder - private order folder of its Session.
 * @returns counts, and per finished run the seconds between its submission and its receipt in which the program did not run.
 */
export function effortOf({ cards, trials }, folder) {
  const at = name => existsSync(join(folder, name)) ? statSync(join(folder, name)).mtimeMs / 1000 : undefined
  const waits = []
  let unstarted = 0
  for (const { run, receipt } of trials) {
    const [sent, back] = [at(`${run}.json`), at(`${run}.result.json`)]
    if (sent === undefined) continue
    if (back === undefined || receipt?.seconds === undefined) unstarted += 1
    else waits.push(Math.max(0, Math.round(back - sent - receipt.seconds)))
  }
  const approved = cards.filter(card => card.approved).length
  return { asked: cards.length, approved, repairs: repairsOf(trials).length, unasked: Math.max(0, trials.length - approved), waits, unstarted }
}

/** @param sessionId - Session identity. @returns the plugin's folder and volume key for it. */
export function sessionKey(sessionId) { return createHash('sha256').update(sessionId).digest('hex').slice(0, 32) }

/** @param item - case. @param files - text of the delivered files. @param answers - hidden answers. @returns the exam's number, or why the file cannot be scored. */
export function scoreOf(item, files, answers) {
  try { return { score: item.exam.score({ files, answers }) } } catch (error) { return { error: error.message } }
}

/**
 * What the user finds in their own folder afterwards. The agent may have typed a copy there instead of fetching the program's file.
 * @param workspace - the user's folder.
 * @param item - case.
 * @param made - materials with the hidden answers.
 * @returns its files, and the score of the result the user would open: the one at the top, else the newest one below it.
 */
export function folderOf(workspace, item, { answers }) {
  const files = readdirSync(workspace, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile()).map(entry => {
    const { size, mtimeMs } = statSync(join(entry.parentPath, entry.name))
    return { path: relative(workspace, join(entry.parentPath, entry.name)), bytes: size, at: mtimeMs }
  }).sort((a, b) => b.at - a.at)
  const name = item.exam?.file
  const own = name && (files.find(row => row.path === name) ?? files.find(row => row.path.endsWith(`/${name}`)))
  return {
    folder: files.map(({ path, bytes }) => ({ path, bytes })),
    copy: own && { path: own.path, ...scoreOf(item, { [name]: readFileSync(join(workspace, own.path), 'utf8') }, answers) },
  }
}

const textOf = message => (message.content ?? []).filter(block => block.type === 'text').map(block => block.text).join('')

/** @param events - Session events of one user turn. @returns visible text and tool calls in order. */
export function readTurn(events) {
  const calls = new Map()
  const texts = []
  for (const { type, data } of events) {
    if (type === 'tool/call') {
      let args = {}
      try { args = JSON.parse(data.arguments) } catch (_malformed) { /* The model wrote arguments that are not JSON. The call fails by itself. */ }
      calls.set(data.callId, { id: data.callId, name: data.name, args, result: '', failed: false })
    } else if (type === 'tool/result') {
      const call = calls.get(data.message.toolCallId)
      if (call) Object.assign(call, { result: textOf(data.message), failed: data.message.isError === true })
    } else if (type === 'user/message' && data.source?.kind === 'tool-jobs') {
      // A finished run reports its result and the program's output in a message of its own. The first line only names the job.
      calls.set(data.id, { id: data.id, name: 'job_notice', args: {}, result: textOf(data).replace(/^.*\n/u, ''), failed: false })
    } else if (type === 'assistant/message') {
      const text = textOf(data.message).trim()
      if (text) texts.push(text)
    }
  }
  return { calls: [...calls.values()], said: texts, reply: texts.join('\n\n') }
}
