/** The catalog checks authored metadata and never imports the advice engine or grader. */
import assert from 'node:assert/strict'
import test from 'node:test'
import { indexLibrary, query, readLibrary } from './catalog.mjs'

const library = readLibrary()
const index = indexLibrary(library)

test('every source turn has one annotation independent of file order and expected routes', () => {
  const { cases, mapping, contrasts } = library
  const turns = cases.reduce((sum, item) => sum + item.turns.length, 0)
  assert.equal(mapping.length, turns)
  assert.deepEqual(query(index, []), { cases: cases.length, turns, contrasts: contrasts.length })
  const copy = structuredClone(library)
  copy.cases.reverse()
  for (const item of copy.cases) {
    for (const turn of item.turns) delete turn.expect
  }
  assert.deepEqual(indexLibrary(copy).rows, index.rows)
})

test('filters must coincide on one turn and counts deduplicate cases', () => {
  const tags = ['algorithm=dpo', 'constraint=missing']
  const result = query(index, tags)
  const pair = result.matches.filter(row => row.ref.startsWith('missing-pairs#'))
  assert.deepEqual(pair.map(row => row.ref).sort(), ['missing-pairs#1', 'missing-pairs#2'])
  assert(!pair.some(row => row.tags.includes('signal=preference') || row.tags.includes('algorithm=sft')))
  assert(!query(index, [...tags, 'goal=fit', 'signal=candidates']).matches.some(row => row.ref.startsWith('missing-pairs#')))
  const counts = query(index, ['--count', 'algorithm', 'constraint=missing'])
  assert.deepEqual(counts.find(row => row.tag === 'algorithm=dpo'), {
    tag: 'algorithm=dpo', cases: new Set(result.matches.map(row => row.ref.split('#')[0])).size, turns: result.matches.length,
  })
})

test('filtering a subset keeps zero counts and does not copy candidate probes into coverage', () => {
  const subset = query({ ...index, rows: [] }, ['--count', 'update'])
  assert.deepEqual(subset.find(row => row.tag === 'update=lora'), { tag: 'update=lora', cases: 0, turns: 0 })
  for (const { id, probe, cases, turns } of query(index, ['--probes'])) {
    const result = query(index, probe)
    assert.equal(cases, result.cases, id)
    assert.equal(turns, result.turns, id)
  }
})

test('a guide contains only the separately authored questions', () => {
  const guide = query(index, ['--guide'])
  assert.deepEqual(guide, library.contrasts.map(card => card.guide))
  for (const text of guide) {
    assert.equal(typeof text, 'string')
    assert(!index.rows.some(row => text.includes(row.ref)))
  }
  assert.throws(() => query(index, ['--guide', 'goal=fit']), /Unexpected arguments/u)
})

test('unknown and repeated filters cannot silently become empty slices', () => {
  assert.throws(() => query(index, ['--count', 'typo']), /known axis/u)
  assert.throws(() => query(index, ['task=not-declared']), /Unknown tag/u)
  assert.throws(() => query(index, ['task=asr', 'task=asr']), /duplicate/u)
})

function rejects(edit, message) {
  const copy = structuredClone(library)
  edit(copy)
  assert.throws(() => indexLibrary(copy), message)
}

test('missing, duplicate or displaced turns require a mapping review', () => {
  rejects(({ mapping }) => mapping.pop(), /Missing mappings/u)
  rejects(({ mapping }) => mapping.push(mapping[0]), /duplicate mapping/u)
  rejects(({ cases }) => cases.push(cases[0]), /duplicate case/u)
  rejects(({ mapping }) => { mapping[0].ref = 'missing#0' }, /Unknown or duplicate mapping/u)
  rejects(({ mapping }) => { mapping[0].cue = 'changed wording' }, /changed prompt/u)
  rejects(({ mapping }) => { mapping[0].route = 'example' }, /Unexpected mapping fields/u)
})

test('annotation tags need declared values, a requested outcome and a review focus', () => {
  rejects(({ mapping }) => mapping[0].tags.push('state=ready'), /Unknown tag/u)
  rejects(({ mapping }) => mapping[0].tags.push('task=unlisted'), /Unknown tag/u)
  rejects(({ mapping }) => mapping[0].tags.push(mapping[0].tags[0]), /duplicate/u)
  rejects(({ mapping }) => { mapping[0].tags = ['outcome=answer'] }, /Missing capability/u)
  rejects(({ mapping }) => { mapping[0].tags = ['capability=scope'] }, /Missing outcome/u)
})

test('each dimension has a question, named values and resolvable sources', () => {
  rejects(({ sources }) => { delete sources.cs229 }, /Unknown source/u)
  rejects(({ sources }) => { sources.cs229.url = 'file:///invalid' }, /Expected HTTPS/u)
  rejects(({ taxonomy }) => { taxonomy.task.question = '' }, /Missing text/u)
  rejects(({ taxonomy }) => { taxonomy.task.values = {} }, /Empty axis/u)
  rejects(({ taxonomy }) => { taxonomy.goal = taxonomy.task }, /reserved axis/u)
})

test('contrast designs need two distinct alternatives and a checkable counterexample', () => {
  rejects(({ contrasts }) => contrasts.push(contrasts[0]), /duplicate/u)
  rejects(({ contrasts }) => contrasts[0].anchors.push('absent#1'), /Unknown anchor/u)
  rejects(({ contrasts }) => contrasts[0].probe.push('unknown=value'), /Unknown tag/u)
  rejects(({ contrasts }) => contrasts[0].vary.pop(), /two alternatives/u)
  rejects(({ contrasts }) => { contrasts[0].vary = ['same', 'same'] }, /duplicate/u)
  rejects(({ contrasts }) => { contrasts[0].reject = '' }, /Missing text/u)
})
