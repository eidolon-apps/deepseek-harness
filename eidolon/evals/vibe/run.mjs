/** Offline-only case runner. Reads local data and never launches an agent, process or site. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'
import { blind, cases, exercise } from './suite.mjs'
import { grade } from './grade.mjs'

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  blind: { type: 'boolean' }, turn: { type: 'string' }, trace: { type: 'string' }, list: { type: 'boolean' }, domain: { type: 'string' },
} })
const chosen = cases.filter(row => (!positionals.length || positionals.includes(row.id)) && (!values.domain || values.domain === row.domain))
assert(chosen.length && positionals.every(id => chosen.some(row => row.id === id)), 'Unknown case or empty selection')
assert([values.blind, values.list, values.trace].filter(Boolean).length <= 1, 'Choose only one output mode')
if (values.turn !== undefined) assert(values.blind && chosen.length === 1, 'Use --turn with --blind and one case')
if (values.trace) {
  assert.equal(chosen.length, 1, 'Select one case for a trace')
  console.log(JSON.stringify({ id: chosen[0].id, checks: grade(chosen[0], readFileSync(values.trace, 'utf8')) }, null, 2))
} else if (values.blind) {
  for (const row of chosen) console.log(JSON.stringify(blind(row, values.turn === undefined ? undefined : Number(values.turn))))
} else if (values.list) {
  for (const { id, domain, method, level, turns } of chosen) console.log([id, domain, method, level, turns.length].join('\t'))
} else {
  const routes = chosen.flatMap(exercise)
  const count = key => new Set(chosen.map(row => row[key])).size
  console.log(JSON.stringify({
    mode: 'offline advice with supplied semantics', cases: chosen.length, turns: routes.length,
    domains: count('domain'), methods: count('method'), multiTurn: chosen.filter(row => row.turns.length > 1).length,
    routes: Object.fromEntries(Array.from(Map.groupBy(routes, name => name), ([name, rows]) => [name, rows.length])),
  }, null, 2))
}
