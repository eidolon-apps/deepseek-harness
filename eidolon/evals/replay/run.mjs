/**
 * Replays of the installed plugin with a scripted model and a scripted site. No credential, model or compute is used.
 *   node eidolon/evals/replay/run.mjs [name …]            check, all scenarios by default
 *   node eidolon/evals/replay/run.mjs --record [name …]   write the expected transcripts after an intended change
 */
import assert from 'node:assert/strict'
import { mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { scenarios } from './scenarios.mjs'
import { perform } from './stage.mjs'

const { positionals, values: { record } } = parseArgs({ allowPositionals: true, options: { record: { type: 'boolean' } } })
assert(positionals.every(name => scenarios.some(row => row.name === name)), `Choose from ${scenarios.map(row => row.name).join(', ')}`)

/** Compare with an expected file, or write it after an intended change. */
function expect(path, rows) {
  const file = join(import.meta.dirname, path)
  if (record) writeFileSync(file, rows.map(row => JSON.stringify(row)).join('\n') + '\n')
  else assert.deepEqual(rows, readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line)))
}

async function check(scenario) {
  using sandbox = mkdtempDisposableSync(join(tmpdir(), 'eidolon-replay-'))
  const { seen, offered } = await perform(realpathSync(sandbox.path), scenario)
  expect(`expected/${scenario.name}.jsonl`, seen)
  if (scenario.name === 'question') expect('capabilities.expected.jsonl', offered)
}

const chosen = scenarios.filter(row => !positionals.length || positionals.includes(row.name))
const outcomes = await Promise.allSettled(chosen.map(check))
for (const [index, { reason }] of outcomes.entries()) {
  const { name, about } = chosen[index]
  console.log(reason ? `FAILED ${name}: ${reason.stack}` : `${record ? 'Recorded' : 'Passed'} ${name}: ${about}`)
  if (reason) process.exitCode = 1
}
