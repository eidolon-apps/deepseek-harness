/** Independent case inputs, synthetic prior state and deterministic offline advice checks. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { adviceParameter, advise } from '../../packages/infra/src/train/advice.ts'

const directory = join(import.meta.dirname, 'cases')
const states = new Set(['designed', 'design-gap', 'prepared', 'pending', 'parallel', 'failed', 'retrying', 'partial', 'ready', 'missing', 'revised', 'training', 'mixed', 'old-open', 'unselected', 'done'])
const routes = new Set(['proposal', 'inspect', 'discuss', 'analyze', 'blocked', 'clarify', 'trial', 'data', 'standard', 'baseline', 'specialist',
  'experiment', 'resolve', 'stop', 'stop-training', 'follow', 'status', 'read', 'review', 'request', 'retry'])

/** @param name - synthetic prerequisite. @returns minimal current Session facts without an expected action. */
export function prior(name) {
  if (!name) return {}
  assert(states.has(name), 'Unknown fixture ' + name)
  const specialist = { version: 1, run: 'run-1', active: true }
  if (name === 'training') return { specialist }
  const item = (id, version, status, run) => ({
    id, version, title: id, status, run, selected: name !== 'unselected', missing: name === 'missing' ? ['source'] : [],
    deliverable: 'experiment', files: ['main.py'], dependsOn: [], question: 'Compare measurements',
    experiment: { entry: 'main.py', seconds: 30, gpus: 0, outputs: ['metrics.json'] },
  })
  const status = { prepared: 'ready', missing: 'blocked', unselected: 'proposed', partial: 'failed', parallel: 'pending', mixed: 'pending', retrying: 'running' }[name] ?? name
  const base = item('study', 1, status, ['ready', 'blocked', 'proposed'].includes(status) ? undefined : 'report-00000000-0000-4000-8000-000000000001')
  const items = [base]
  if (name === 'designed' || name === 'design-gap') {
    base.deliverable = 'proposal'
    base.status = 'proposed'
    base.selected = false
    base.files = []
    base.missing = name === 'design-gap' ? ['Evaluation permission'] : []
    delete base.experiment
    delete base.run
  }
  if (name === 'prepared') base.id = 'program'
  if (name === 'parallel') items.push(item('second', 1, 'running', 'report-00000000-0000-4000-8000-000000000002'))
  if (name === 'partial') base.result = { missing: ['checkpoint'], files: [{ path: 'metrics.json' }] }
  if (name === 'retrying') {
    base.run = 'report-00000000-0000-4000-8000-000000000002'
    base.attempts = [{ run: 'report-00000000-0000-4000-8000-000000000001', status: 'failed' }]
  }
  if (name === 'old-open' || name === 'revised') {
    base.status = name === 'old-open' ? 'pending' : 'proposed'
    base.selected = false
    if (base.status === 'proposed') delete base.run
    items.unshift(item('study', 2, 'ready'))
  }
  return { plan: { revision: 2, goal: 'Compare measurements', items, changedIds: [base.id] }, ...name === 'mixed' && { specialist } }
}

/** @param rows - data-only cases. @returns cases after checking independent scenario and grading fields. */
export function validate(rows) {
  const ids = new Set()
  const { properties } = adviceParameter
  assert(rows.length > 0)
  for (const { id, domain, method, level, turns } of rows) {
    assert(/^[a-z][a-z0-9-]+$/u.test(id) && !ids.has(id), 'Invalid or duplicate case ' + id)
    ids.add(id)
    assert(domain && method && level && turns.length, id)
    for (const [index, { prompt, facts, state, expect }] of turns.entries()) {
      assert(prompt.trim() && expect.check.trim() && routes.has(expect.route), id)
      assert(Object.keys(facts).every(key => Object.hasOwn(properties, key)), 'Unexpected model input in ' + id)
      assert(properties.goal.enum.includes(facts.goal), id)
      assert(!facts.evidence || facts.evidence.every(name => properties.evidence.items.enum.includes(name)), id)
      assert((facts.id === undefined) === (facts.version === undefined), id)
      if (facts.version !== undefined) assert(Number.isSafeInteger(facts.version) && facts.version > 0, id)
      if (facts.execute !== undefined) assert.equal(typeof facts.execute, 'boolean', id)
      if (expect.deny) assert(facts.execute && ['request', 'trial', 'retry'].includes(expect.route), id)
      if (expect.targetTurn) assert(Number.isInteger(expect.targetTurn) && expect.targetTurn <= index && expect.targetTurn > 0, id)
      if (expect.lookupTurn) assert(expect.lookup && Number.isInteger(expect.lookupTurn) && expect.lookupTurn <= index && expect.lookupTurn > 0, id)
      if (expect.sources) assert(expect.relation, id)
      if (expect.relation) assert(['use', 'revise', 'replace', 'compare'].includes(expect.relation), id)
      for (const [relation, from] of expect.sources ?? []) {
        assert(['use', 'revise', 'replace', 'compare'].includes(relation) && Number.isInteger(from) && from > 0 && from <= index, id)
      }
      if (state) prior(state)
    }
  }
  return rows
}

export const cases = validate(readdirSync(directory).filter(name => name.endsWith('.json')).sort()
  .flatMap(name => JSON.parse(readFileSync(join(directory, name), 'utf8'))))

/** @param item - one complete case. @param number - optional one-based turn to release.
 * @returns user prompts and starting conditions, excluding identifiers, rubrics and extracted semantics.
 */
export function blind(item, number) {
  if (number !== undefined) assert(Number.isInteger(number) && number > 0 && number <= item.turns.length, 'Unknown turn')
  // Let the tested agent keep its own earlier decisions and identifiers.
  const turns = item.turns.map(({ prompt, state }, index) => {
    const seed = state && (index === 0 || (state !== item.turns[index - 1].state && state !== 'designed' && state !== 'prepared'))
    return { prompt, ...seed && { setup: prior(state) } }
  })
  return { turns: number === undefined ? turns : [turns[number - 1]] }
}

/** @param item - one case. @returns per-turn decisions using production advice, never a model score. */
export function exercise(item) {
  return item.turns.map(({ facts, state, expect }, index) => {
    const context = prior(state)
    const before = structuredClone(context)
    const answer = advise(facts, context)
    assert.deepEqual(context, before, item.id)
    assert.equal(answer.route, expect.route, item.id + ' turn ' + (index + 1))
    if (facts.run && ['follow', 'stop', 'retry', 'read'].includes(answer.route)) assert.equal(answer.item?.run ?? answer.target?.run, facts.run)
    return answer.route
  })
}
