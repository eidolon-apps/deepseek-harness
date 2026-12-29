/** Paid, opt-in blind runs. Do not import from the offline test command. */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { latestPersistedSessionPaths } from '../../../packages/test-support/session-snapshot/lib/index.js'
import { profileFor } from '../replay/profile.mjs'
import { blind } from './suite.mjs'
import { scenarios } from './research.mjs'
import { materials } from './materials.mjs'
import { grade } from './grade.mjs'

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  out: { type: 'string' }, parallel: { type: 'string', default: '1' }, model: { type: 'string', default: 'deepseek-flash' },
} })
assert(process.env.DEEPSEEK_API_KEY, 'Set DEEPSEEK_API_KEY for a model-driven evaluation')
assert(values.out && positionals.length && new Set(positionals).size === positionals.length, 'Choose an output directory and distinct cases')
const out = resolve(values.out)
const parallel = Number(values.parallel)
assert(Number.isInteger(parallel) && parallel > 0 && parallel <= 4)
const pending = positionals.map(id => {
  const row = scenarios.find(item => item.id === id)
  assert(row, 'Unknown case ' + id)
  assert(!blind(row).turns.some(turn => turn.setup), 'Requires an existing record fixture: ' + id)
  assert(!existsSync(join(out, id + '.json')), 'Results already exist for ' + id)
  return row
})
mkdirSync(out, { recursive: true, mode: 0o700 })
const save = (path, data) => writeFileSync(join(out, path), data, { mode: 0o600, flag: 'wx' })
const read = path => readFileSync(path, 'utf8')
const safe = message => String(message).replaceAll(process.env.DEEPSEEK_API_KEY, '[redacted]').slice(0, 400)

async function collect(row) {
  using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-blind-'))
  const home = realpathSync(sandbox.path)
  const { options, calls, cwd } = profileFor(home, undefined, false)
  const files = materials(row.id)
  for (const [name, content] of Object.entries(files)) writeFileSync(join(cwd, name), content)
  const turns = []
  const result = { id: row.id, model: values.model, files: Object.keys(files), turns, denied: [], started: new Date().toISOString() }
  try {
    await using harness = new DeepSeekHarness({
      ...options, patches: [join(import.meta.dirname, 'blind.patch.yml')], provider: 'deepseek-official', model: values.model,
      requestTimeoutMs: 180_000,
      env: { ...options.env, DEEPSEEK_API_KEY: process.env.DEEPSEEK_API_KEY, EIDOLON_BLIND_ROOT: cwd },
    })
    harness.client.start()
    harness.client.onRequest(async (method, params) => {
      assert.equal(method, 'approval/request')
      result.denied.push(params.toolName)
      return { outcome: 'rejected' }
    })
    const session = harness.session('blind')
    for (const { prompt } of blind(row).turns) {
      const turn = await session.run(prompt)
      const tools = turn.events.filter(event => event.type === 'tool/call').map(event => event.data.name)
      turns.push({ prompt, tools, reply: turn.finalResponse, finish: turn.finishReason })
      if (turn.finishReason === 'error' || !turn.finalResponse) throw new Error(safe(turn.finalResponse || 'No response'))
    }
  } catch (error) {
    result.failure = safe(error.message)
  }
  result.site = existsSync(calls) ? read(calls).trim().split('\n') : []
  const log = join(home, 'sessions')
  const paths = existsSync(log) ? latestPersistedSessionPaths(readdirSync(log, { recursive: true })) : []
  if (paths.length === 1) {
    const raw = read(join(log, paths[0]))
    assert(!raw.includes(process.env.DEEPSEEK_API_KEY))
    save(row.id + '.jsonl', raw)
    if (!result.failure) {
      try { result.audit = grade(row, raw) } catch (error) { result.auditFailure = safe(error.message) }
    }
  } else result.failure ??= 'Missing isolated Session'
  if (result.site.some(name => name !== 'identity.py')) result.failure = 'Unexpected simulated execution'
  const json = JSON.stringify(result, null, 2)
  assert(!json.includes(process.env.DEEPSEEK_API_KEY))
  save(row.id + '.json', json + '\n')
  console.log(row.id, result.failure ?? result.auditFailure ?? 'checked', turns.map(turn => turn.tools.join(',')).join(' / '))
  if (result.failure) process.exitCode = 1
}

await Promise.all(Array.from({ length: Math.min(parallel, pending.length) }, async () => {
  while (pending.length && !process.exitCode) await collect(pending.shift())
}))
