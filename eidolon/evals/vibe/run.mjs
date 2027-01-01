/** Look up cases and check a saved conversation. Reads local files only. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { ACTS, blind, scenarios } from './suite.mjs'
import { grade } from './grade.mjs'

const { positionals, values: { domain, turn, trace, ...modes } } = parseArgs({ allowPositionals: true, options: {
  blind: { type: 'boolean' }, turn: { type: 'string' }, trace: { type: 'string' }, domain: { type: 'string' },
} })
const chosen = scenarios.filter(row => (!positionals.length || positionals.includes(row.id)) && (!domain || domain === row.domain))
assert(chosen.length && positionals.every(id => chosen.some(row => row.id === id)), 'Unknown case or empty selection')
if (trace) {
  assert.equal(chosen.length, 1, 'Select one case for a trace')
  const turns = grade(chosen[0], readFileSync(trace, 'utf8'))
  console.log(JSON.stringify(turns, null, 2))
  process.exitCode = turns.some(row => row.problems.length) ? 1 : 0
} else if (modes.blind) {
  assert(turn === undefined || chosen.length === 1, 'Select one case with --turn')
  for (const row of chosen) console.log(JSON.stringify(blind(row, turn && Number(turn))))
} else {
  for (const { id, domain: field, method, level, turns } of chosen) console.log([id, field, method, level, turns.map(row => ACTS[row.expect.act]).join(' → ')].join('\t'))
}
