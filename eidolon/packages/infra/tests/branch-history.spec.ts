/** Reopen each edit through the persisted plan schemas, independently of the tool and UI. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { expect, it } from 'vitest'
import { planView, readyItem, revisePlan, workEntries, workHistory } from '../src/train/plan.ts'

const [plan, , start, finish] = workEntries
type Log = Parameters<typeof workHistory>[0]
const at = '2026-01-01T00:00:00.000Z'
const owner = brandString<SessionId>('branch-test')
const design = (id: string) => ({ id, title: id, question: 'What changes?', deliverable: 'proposal' })
const report = (id: string) => ({ ...design(id), deliverable: 'data', unit: 'row', criteria: 'Unique', files: ['a.csv'] })
const target = (id: string, version = 1) => ({ id, version })
const source = (id: string, relation: string) => ({ ...target(id), relation, role: 'input' })
const origin = { intent: 'alternative', from: target('base') }
const message = { turnSeq: 0, messageSeq: 2, messageId: 'first' }
const later = { turnSeq: 6, messageSeq: 9, messageId: 'correction' }
const invalid = { name: 'TrainingError', code: 'BRIEF_INVALID', message: expect.stringMatching(/^No change saved\./u) }
const damaged = { name: 'TrainingError', code: 'RECORD_DAMAGED' }

function edit(log: Log, items: object[], selectedIds?: string[]) {
  const history = workHistory(log)
  const update = revisePlan(history, { revision: history.revision, goal: 'Compare', items, selectedIds })
  return plan.parse({ ...update, at })
}

function read(log: Log, id: string, version = 1) {
  const view = planView(workHistory(log), owner, 'local')!
  return view.items.find(value => value.id === id && value.version === version)!
}

it('keeps independent intent with identical evidence and pins prerequisites to each publication in either item order', () => {
  const base = edit([], [design('base')])
  const shared = { sources: [source('base', 'use')], dependsOn: ['prepare'] }
  const next = { ...origin, intent: 'continue' }
  const choices = edit([base], [
    { ...report('plain'), ...shared },
    { ...report('other'), ...shared, branch: origin },
    { ...report('follow'), ...shared, branch: next },
    report('prepare'),
  ])
  const revised = edit([base, choices], [{ id: 'prepare', criteria: 'Paired' }])
  const log = [base, choices, revised]
  expect(read(log, 'plain')).not.toHaveProperty('branch')
  expect(read(log, 'base')).not.toHaveProperty('prerequisites')
  expect(read(log, 'other').branch).toEqual(origin)
  expect(read(log, 'follow', 2).branch).toEqual(next)
  for (const id of ['plain', 'other', 'follow']) {
    expect(read(log, id)).toMatchObject({ ...shared, prerequisites: [target('prepare')] })
    expect(read(log, id, 2)).toMatchObject({ ...shared, prerequisites: [target('prepare', 2)] })
    expect(workHistory(log).latest.get(id)?.item).not.toHaveProperty('prerequisites')
  }
  expect(() => edit(log, [{ id: 'plain', prerequisites: [target('prepare')] }])).toThrow(expect.objectContaining(invalid))
})

it('requires an earlier origin, preserves it on explicit revisions and never makes a replacement its own discarded input', () => {
  const base = edit([], [design('base'), design('discard')])
  const replacement = { ...design('choice'), branch: origin, sources: [source('discard', 'replace')] }
  const choice = edit([base], [replacement])
  const revision = edit([base, choice], [{ id: 'choice', method: 'Revised', sources: [source('choice', 'revise')] }])
  expect(read([base, choice, revision], 'choice', 2)).toMatchObject({ branch: origin, sources: [source('choice', 'revise')] })
  expect(read([base, choice, revision], 'choice').sources).toEqual(replacement.sources)
  for (const items of [
    [design('new'), { ...design('sibling'), branch: { ...origin, from: target('new') } }],
    [{ ...replacement, branch: { ...origin, from: target('discard') } }],
    [{ ...replacement, branch: { ...origin, intent: 'replace' } }],
    [{ ...replacement, branch: { ...origin, from: { ...origin.from, sessionId: 'foreign' } } }],
  ]) {
    expect(() => edit([base], items)).toThrow(expect.objectContaining(invalid))
  }
  for (const branch of [{ ...origin, from: target('discard') }, { ...origin, intent: 'continue' }]) {
    expect(() => edit([base, choice], [{ id: 'base', title: 'Changed' }, { id: 'choice', branch }])).toThrow(expect.objectContaining(invalid))
    const rewritten = plan.parse({ ...revision, items: [{ ...revision.items[0], branch }] })
    expect(() => workHistory([base, choice, rewritten])).toThrow(expect.objectContaining(damaged))
  }
  const sibling = plan.parse({ ...choice, items: [...choice.items, { ...choice.items[0], id: 'sibling', branch: { ...origin, from: target('choice') } }] })
  expect(() => workHistory([base, sibling])).toThrow(expect.objectContaining(damaged))
})

it('keeps the compared set independent of an origin, including when replaying an expanded comparison', () => {
  const base = edit([], [design('base'), design('left'), design('right')])
  const pair = [source('left', 'compare'), source('right', 'compare')]
  const comparison = edit([base], [{ ...design('pair'), sources: pair, branch: origin }])
  const log = [base, comparison]
  expect(read(log, 'pair')).toMatchObject({ sources: pair, branch: origin, dependsOn: [] })
  const sources = [...pair, source('base', 'compare')]
  expect(() => edit(log, [{ id: 'pair', sources }])).toThrow(/Comparison inputs are pinned/u)
  const expanded = plan.parse({ ...comparison, revision: 3, items: [{ ...comparison.items[0], version: 2, sources }] })
  expect(() => workHistory([...log, expanded])).toThrow(expect.objectContaining(damaged))
  const separate = edit(log, [{ ...design('three'), sources }])
  expect(read([...log, separate], 'pair').sources).toEqual(pair)
})

it('clears changed field bindings and preserves only explicitly rebound or unchanged evidence on each version', () => {
  const question = { field: 'question', message }
  const criteria = { field: 'criteria', message }
  const facts = [question, criteria]
  const first = edit([], [{ ...design('base'), criteria: 'Ten', facts }])
  const changed = edit([first], [{ id: 'base', criteria: 'Eleven' }])
  const rebound = edit([first, changed], [{ id: 'base', criteria: 'Twelve', facts: [question, { ...criteria, message: later }] }])
  const cleared = edit([first, changed, rebound], [{ id: 'base', facts: [] }])
  const log = [first, changed, rebound, cleared]
  expect(read(log, 'base').facts).toEqual(facts)
  expect(read(log, 'base', 2).facts).toEqual([question])
  expect(read(log, 'base', 3).facts).toEqual([question, { field: 'criteria', message: later }])
  expect(read(log, 'base', 4)).not.toHaveProperty('facts')
  expect(cleared.items[0]).not.toHaveProperty('facts')
})

it('rejects missing fields, duplicate bindings, foreign identifiers and copied message text in edits and stored items', () => {
  const binding = { field: 'question', message }
  const base = design('base')
  const first = edit([], [base])
  for (const facts of [
    [binding, binding], [{ ...binding, field: 'method' }], [{ ...binding, field: 'decision.conclusion' }],
    [{ ...binding, message: { ...message, messageSeq: 0 } }], [{ ...binding, message: { ...message, messageId: '' } }],
    [{ ...binding, message: { ...message, sessionId: 'other' } }], [{ ...binding, message: { ...message, text: 'private' } }],
  ]) {
    expect(() => edit([], [{ ...base, facts }])).toThrow(expect.objectContaining(invalid))
    expect(plan.safeParse({ ...first, items: [{ ...first.items[0], facts }] }).success).toBe(false)
  }
})

it('accepts a human statement supporting the conclusion alone, without granting execution or promoting unrelated bindings', () => {
  const judgment = {
    ...design('finding'), criteria: 'Threshold', method: 'Count', why: 'Stop here',
    decision: { verdict: 'supported', conclusion: 'Two', uncertainty: 'Reported', action: 'stop' },
  }
  const facts = [{ field: 'decision.conclusion', message }]
  const first = edit([], [{ ...judgment, facts }])
  expect(read([first], 'finding')).toMatchObject({ facts, selected: false, decision: judgment.decision })
  expect(() => readyItem(workHistory([first]), 'finding', 1)).toThrow(expect.objectContaining({ code: 'BRIEF_NOT_READY' }))
  const unrelated = { field: 'why', message: later }
  expect(() => edit([first], [{ ...judgment, id: 'copy', sources: [], facts: [...facts, unrelated] }])).toThrow(/already exists/u)
  const branch = { intent: 'continue', from: target('finding') }
  expect(() => edit([first], [{ ...judgment, id: 'copy', branch }])).toThrow(/decision.conclusion/u)
  for (const field of ['question', 'criteria', 'why', 'method', 'decision.uncertainty']) {
    expect(() => edit([], [{ ...judgment, facts: [{ field, message }] }])).toThrow(/decision.conclusion/u)
  }
  const correction = edit([first], [{ ...judgment, id: 'corrected', sources: [source('finding', 'revise')],
    decision: { ...judgment.decision, conclusion: 'Three' }, facts: [{ field: 'decision.conclusion', message: later }] }])
  expect(read([first, correction], 'finding').facts).toEqual(facts)
  expect(read([first, correction], 'corrected').facts?.[0]?.message).toEqual(later)
})

it('projects goals per publication without revising past judgments or persisting display labels', () => {
  const base = edit([], [design('base')])
  const decision = { verdict: 'supported', conclusion: 'Meets the threshold', uncertainty: 'Small sample', action: 'stop' }
  const finding = edit([base], [{ ...design('finding'), decision, why: 'No further checks requested', sources: [source('base', 'use')] }])
  const log = [base, finding]
  const change = plan.parse({ ...revisePlan(workHistory(log), { revision: 2, goal: 'Estimate cost' }), at })
  const history = workHistory([...log, change])
  expect(change.items.map(item => item.id)).toEqual(['base'])
  expect(history.latest.get('finding')?.item).toEqual(finding.items[0])
  const view = planView(history, owner, 'local')!
  expect(view.origins).toEqual([
    { ...target('base'), revision: 1, originalGoal: base.goal },
    { ...target('finding'), revision: 2, originalGoal: base.goal },
    { ...target('base', 2), revision: 3 },
  ])
  for (const item of view.items) expect(item).not.toHaveProperty('originalGoal')
  const back = edit([...log, change], [])
  expect(planView(workHistory([...log, change, back]), owner, 'local')!.origins).toEqual([
    { ...target('base'), revision: 1 },
    { ...target('finding'), revision: 2 },
    { ...target('base', 2), revision: 3, originalGoal: change.goal },
    { ...target('base', 3), revision: 4 },
  ])
})

const hash = 'a'.repeat(64)
const digests = [hash, 'b'.repeat(64)]
const attempt = start.parse({
  kind: 'report', at, id: 'test', version: 1, run: 'report-' + 'a'.repeat(36), local: hash, orderHash: hash, implementation: hash,
  seconds: 60, cpu: 1, memory: 512, digests, authorization: { sessionId: owner, callId: 'one', site: 'test', workspace: 'one', scopeDigest: hash },
})

it('exposes approved experiment inputs per attempt and accepts only an exact terminal receipt as an origin', () => {
  const spec = { entry: 'check.py', outputs: ['scores.json'], seconds: 60, gpus: 0 }
  const test = { ...design('test'), deliverable: 'experiment', files: ['check.py', 'source.csv'], experiment: spec }
  const initial = edit([], [test], ['test'])
  expect(read([initial], 'test')).not.toHaveProperty('approvedInputs')
  const follow = { ...design('follow'), branch: { intent: 'continue', from: { ...target('test'), run: attempt.run } } }
  const pending = [initial, attempt]
  expect(read(pending, 'test')).toMatchObject({ approvedInputs: digests, status: 'pending' })
  expect(() => edit(pending, [follow])).toThrow(/final receipt/u)
  const end = finish.parse({ kind: 'report-end', at, ...target('test'), run: attempt.run, outcome: { status: 'stopped' } })
  const retry = start.parse({ ...attempt, retryOf: attempt.run, run: 'report-' + 'c'.repeat(36) })
  const log = [...pending, end, retry]
  const saved = edit(log, [follow])
  expect(read([...log, saved], 'follow')).toMatchObject({ branch: follow.branch, dependsOn: [] })
  expect(read(log, 'test')).toMatchObject({ run: retry.run, approvedInputs: digests, attempts: [{ run: attempt.run, approvedInputs: digests }] })
  expect(() => workHistory([...pending, saved])).toThrow(expect.objectContaining(damaged))
  expect(() => edit(log, [{ ...follow, branch: { ...origin, from: { ...target('test', 2), run: attempt.run } } }])).toThrow(/final receipt/u)
})

it('keeps approved inputs on a normal report receipt only', () => {
  const initial = edit([], [{ ...report('test'), files: ['a.csv', 'b.csv'] }], ['test'])
  const scores = { rows: 1, kept: 1, duplicates: 0, conflicts: 0, missing: 0, digest: hash, reloaded: true }
  const end = finish.parse({ kind: 'report-end', at, ...target('test'), run: attempt.run, outcome: { status: 'done', seconds: 2, scores } })
  const view = read([initial, attempt, end], 'test')
  expect(view.report?.inputs).toEqual(digests)
  expect(view).not.toHaveProperty('approvedInputs')
})
