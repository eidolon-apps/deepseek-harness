/**
 * Talk through cases with a real model. Costs model credit and is never part of a test command. The site is scripted and every card is declined.
 *   node eidolon/evals/vibe/collect.mjs --out <folder> [--parallel 2] [--model <name>] <case …>
 */
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { profileFor, SESSION } from '../replay/profile.mjs'
import { grade } from './grade.mjs'
import { materials } from './materials.mjs'
import { blind, scenarios } from './suite.mjs'

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  out: { type: 'string' }, parallel: { type: 'string', default: '1' }, model: { type: 'string', default: 'deepseek-flash' },
} })
const { DEEPSEEK_API_KEY: key } = process.env
assert(key, 'Set DEEPSEEK_API_KEY for a real model')
assert(values.out && positionals.length && new Set(positionals).size === positionals.length, 'Choose an output folder and distinct cases')
const out = resolve(values.out)
const parallel = Number(values.parallel)
assert(Number.isInteger(parallel) && parallel > 0 && parallel <= 4, 'Run one to four cases at a time')
const pending = positionals.map(id => {
  const row = scenarios.find(item => item.id === id)
  assert(row, 'Unknown case ' + id)
  assert(!blind(row).setup, `${id} starts from earlier work that this script cannot prepare`)
  assert(!existsSync(join(out, id + '.json')), 'Results already exist for ' + id)
  return row
})
mkdirSync(out, { recursive: true, mode: 0o700 })

/** Save a result after removing the key from it. */
const save = (name, text) => writeFileSync(join(out, name), text.replaceAll(key, '[redacted]'), { mode: 0o600, flag: 'wx' })

async function collect(row) {
  using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-case-'))
  const home = realpathSync(sandbox.path)
  const { options, cwd, site } = profileFor(home)
  const { EIDOLON_REPLAY_STEP: _scriptedModel, ...env } = options.env
  const facts = join(home, 'facts')
  mkdirSync(facts)
  for (const [name, content] of Object.entries(materials(row.id))) writeFileSync(join(cwd, name), content)
  const result = { id: row.id, model: values.model, started: new Date().toISOString() }
  try {
    await using harness = new DeepSeekHarness({
      ...options, patches: [...options.patches, join(import.meta.dirname, 'host.patch.yml')], provider: 'deepseek-official', model: values.model, requestTimeoutMs: 180_000,
      env: {
        ...env, DEEPSEEK_API_KEY: key, EIDOLON_PROGRESS_FACTS: facts, EIDOLON_PROGRESS_SESSION: SESSION,
        EIDOLON_PROGRESS_ROOTS: JSON.stringify([cwd, join(home, 'profiles/sdk/node_modules/@eidolon-apps/dsh-infra/skills')]),
      },
    })
    harness.client.start()
    harness.client.onRequest(() => Promise.resolve({ outcome: 'rejected' }))
    const session = harness.session(SESSION)
    for (const prompt of blind(row).prompts) {
      const { finishReason, finalResponse } = await session.run(prompt)
      assert(finishReason !== 'error' && finalResponse, finalResponse || 'No response')
    }
  } catch (error) {
    result.failure = error.message
  }
  const sessions = join(home, 'sessions')
  const log = existsSync(sessions) && readdirSync(sessions, { recursive: true }).find(name => name.endsWith('.jsonl'))
  if (log) {
    const text = readFileSync(join(sessions, log), 'utf8')
    save(row.id + '.jsonl', text)
    if (!result.failure) result.turns = grade(row, text)
  }
  const calls = join(site, 'calls.jsonl')
  if (existsSync(calls) && readFileSync(calls, 'utf8').trim().split('\n').some(line => JSON.parse(line).action !== 'identity')) result.failure = 'A declined request reached the site'
  save(row.id + '.json', JSON.stringify(result, null, 2) + '\n')
  const problems = result.turns?.flatMap(turn => turn.problems) ?? []
  console.log(row.id, result.failure ?? (problems.join('；') || '没有发现问题'))
  if (result.failure || problems.length) process.exitCode = 1
}

await Promise.all(Array.from({ length: Math.min(parallel, pending.length) }, async () => {
  for (let row = pending.shift(); row; row = pending.shift()) await collect(row)
}))
