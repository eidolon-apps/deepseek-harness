/** Offline aggregation for completed synthetic runs. Output contains counts and failed checks only. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { scenarios } from './research.mjs'
import { observations } from './grade.mjs'

const results = []
const models = new Set()
for (const dir of process.argv.slice(2)) {
  for (const file of readdirSync(dir).filter(name => name.endsWith('.jsonl'))) {
    const row = scenarios.find(item => file === item.id + '.jsonl')
    assert(row && !results.some(result => result.id === row.id), 'Unknown or duplicate trace')
    const meta = JSON.parse(readFileSync(join(dir, row.id + '.json'), 'utf8'))
    assert(!meta.failure && meta.turns.every(turn => turn.finish === 'completed'), 'Incomplete run ' + row.id)
    assert(meta.site.every(program => program === 'identity.py'), 'Unexpected operation')
    models.add(meta.model)
    results.push(observations(row, readFileSync(join(dir, file), 'utf8')))
  }
}
assert(results.length && models.size === 1, 'Supply results from one model')
const sum = key => results.reduce((total, row) => total + Number(row[key]), 0)
const keys = ['turns', 'strict', 'editErrors', 'missingRevision', 'approvals', 'rejected', 'plans', 'shell', 'sourceChecks', 'publishedChecks', 'judgments', 'planCalls', 'adviceCalls', 'planFailures']
const totals = Object.fromEntries(keys.map(key => [key, sum(key)]))
for (const key of ['verdictMatch', 'actionMatch', 'citesDesign']) {
  const scored = results.filter(row => Object.hasOwn(row, key))
  if (scored.length) totals[key] = { matched: scored.filter(row => row[key]).length,
    missing: scored.filter(row => row[key] === null).length, total: scored.length }
}
const judged = results.filter(row => Object.hasOwn(row, 'duplicateJudgments'))
if (judged.length) totals.duplicateJudgments = judged.filter(row => row.duplicateJudgments).length
totals.needsReview = results.filter(row => row.remarks.some(note => note.issue)).length
console.log(JSON.stringify({ model: [...models][0], count: results.length, totals,
  results: results.sort((a, b) => a.id.localeCompare(b.id)) }, null, 2))
