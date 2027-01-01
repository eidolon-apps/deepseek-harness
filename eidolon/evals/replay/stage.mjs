/** Plays one scenario in its own DSH home: what the user says, which cards they accept, when the site answers and when DSH restarts. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { profileFor, SESSION } from './profile.mjs'

const WAIT_MS = 30_000
const lines = path => existsSync(path) ? readFileSync(path, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : []
const textOf = ({ content }) => content.filter(block => block.type === 'text').map(block => block.text).join('\n')

/** @returns what a tool answered: its data, its plain text, or the error code with the text. */
function answerOf({ message, error }) {
  const text = textOf(message)
  if (message.isError) return { code: error?.code, text }
  try { return JSON.parse(text) } catch (_plainText) { return text }
}

/** Store a recorded conversation where DSH looks for it. The recording leaves out the folder, the identity, the tool definitions and the event numbers. */
function restore(home, cwd, recording) {
  const [header, ...events] = recording.replaceAll('{{cwd}}', cwd).replaceAll('{{session:1}}', SESSION).replaceAll(/,"tools":"\{\{tools\}\}"/gu, '').trim().split('\n').map(line => JSON.parse(line))
  const text = [header, ...events.map((event, seq) => ({ ...event, seq, time: header.createdAt + seq }))].map(row => JSON.stringify(row)).join('\n') + '\n'
  const folder = join(home, 'sessions', `--${cwd.slice(1).replaceAll('/', '-')}--`, SESSION)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'session.v4.jsonl'), text)
}

/** @param events - Session events, oldest first. @returns what the user and the model saw, without identifiers that change with every run. */
function transcript(events, home) {
  const runs = []
  const numbered = run => `trial-{{run:${(runs.includes(run) ? runs.indexOf(run) : runs.push(run) - 1) + 1}}}`
  const stable = value => JSON.parse(JSON.stringify(value).replaceAll(home, '{{home}}')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, '{{at}}').replace(/trial-[0-9a-f]{16}(?![0-9a-f])/gu, '{{job}}').replace(/trial-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/gu, numbered)
    // The card names the exact request by a digest that covers the run it continues from.
    .replace(/( · [a-z0-9_-]+ · )[0-9a-f]{12}(?=\\n)/gu, '$1{{scope}}'))
  return events.flatMap(({ type, data }) => {
    switch (type) {
      case 'user/message': return ['user', 'tool-jobs'].includes(data.source.kind) ? [{ [data.source.kind === 'user' ? 'user' : 'notice']: textOf(data) }] : []
      case 'assistant/message': return textOf(data.message) ? [{ reply: textOf(data.message) }] : []
      case 'tool/call': return [{ call: data.name, args: JSON.parse(data.arguments) }]
      case 'approval/asked': return [{ card: data.reason }]
      case 'approval/decided': return [{ decided: data.outcome }]
      case 'tool/result': return [{ result: answerOf(data), ...data.meta && { link: data.meta } }]
      default: return []
    }
  }).map(stable)
}

/**
 * @param home - empty private folder.
 * @param scenario - files of the user, results of the site by submitted order, a saved conversation to continue, and the play itself.
 * @returns what the user and the model saw, after the saved conversation if there is one, and what the plugin offered with each model request.
 */
export async function perform(home, { files = {}, results = [], recording, play }) {
  const { options, cwd, site } = profileFor(home)
  const put = (name, text) => { mkdirSync(dirname(join(cwd, name)), { recursive: true }); writeFileSync(join(cwd, name), text) }
  for (const [name, text] of Object.entries(files)) put(name, text)
  writeFileSync(join(site, 'plan.json'), JSON.stringify(results))
  if (recording) restore(home, cwd, recording)
  const log = () => lines(join(home, 'sessions', readdirSync(join(home, 'sessions'), { recursive: true }).find(name => name.endsWith('.jsonl'))))

  let answers = 0
  let expected = []
  let harness
  let session
  let events = []
  async function connect(resume) {
    harness = new DeepSeekHarness(options)
    harness.client.start()
    harness.client.onRequest(async (method, { toolName }) => {
      const outcome = expected.shift()
      assert.deepEqual([method, toolName, typeof outcome], ['approval/request', 'train_trial', 'string'], 'A card that the scenario does not expect')
      return { outcome }
    })
    const seen = []
    events = seen
    const feed = harness.client.subscribe(({ method, params }) => method === 'session.event' && params.sessionId === SESSION)
    void (async () => {
      try { for (;;) seen.push((await feed.next()).params.event) } catch (_closed) { /* DSH closed, which ends the subscription. */ }
    })()
    session = resume ? await harness.resumeSession(SESSION) : harness.session(SESSION)
  }

  /** Wait for the end of a turn that starts after `from`, and of a run when `settled` is set. */
  async function ended(from, settled) {
    const deadline = Date.now() + WAIT_MS
    for (;;) {
      const after = events.slice(from)
      const begun = settled ? after.findIndex(event => event.type === 'job/settled') : 0
      const end = begun < 0 ? undefined : after.slice(begun).find(event => event.type === 'turn/end')
      if (end) {
        assert.equal(end.data.reason.kind, 'completed', JSON.stringify(end.data.reason))
        assert.deepEqual(expected, [], 'A card that never came')
        return Object.fromEntries(after.filter(event => event.type === 'tool/result').map(({ data }) => [data.message.toolCallId, answerOf(data)]))
      }
      assert(Date.now() < deadline, 'The turn did not end')
      await sleep(20)
    }
  }
  const prepare = (calls, { reply = '好。', cards = [] } = {}) => {
    expected = [...cards]
    writeFileSync(options.env.EIDOLON_REPLAY_STEP, JSON.stringify({ calls: calls.map(([id, name, args]) => ({ id, name, args })), reply }))
    return events.length
  }

  const talk = {
    cwd, put,
    /** The user says something. @param calls - `[id, tool, arguments]` in order. @returns results by call id. */
    async say(text, calls = [], settings) {
      const from = prepare(calls, settings)
      await session.run(text)
      return ended(from, false)
    },
    /** The site answers once, which wakes the agent. @returns results of the calls it then makes. */
    async answer(calls = [], settings) {
      const from = prepare(calls, settings)
      writeFileSync(join(site, 'open'), String(answers += 1))
      return ended(from, true)
    },
    /** DSH closes and opens the same conversation again. */
    async restart() {
      await harness.close()
      await connect(true)
    },
    /** @returns every command that reached the site, with runs, in order. */
    commands: () => lines(join(site, 'calls.jsonl')),
    log,
  }
  try {
    await connect(!!recording)
    await play(talk)
  } finally { await harness.close() }
  const known = recording?.trim().split('\n').length ?? 0
  return { seen: transcript(log().slice(known), home), offered: lines(join(site, 'requests.jsonl')) }
}
