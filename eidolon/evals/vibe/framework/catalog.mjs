/** Offline case selection for authors. Only local JSON files contribute to the index. */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

function read(path) {
  return JSON.parse(readFileSync(join(import.meta.dirname, path), 'utf8'))
}

/** @returns Independent copies of the source cases and the four catalog documents. */
export function readLibrary() {
  const files = readdirSync(join(import.meta.dirname, '../cases')).filter(file => file.endsWith('.json')).sort()
  return {
    cases: files.flatMap(file => read('../cases/' + file)),
    mapping: read('mapping.json'),
    taxonomy: read('taxonomy.json'),
    sources: read('sources.json'),
    contrasts: read('contrasts.json'),
  }
}

function label(value, context) {
  assert(typeof value === 'string' && value.trim(), 'Missing text in ' + context)
}

function distinct(items, context) {
  assert(Array.isArray(items) && items.length && new Set(items).size === items.length, 'Empty or duplicate entries in ' + context)
  for (const item of items) label(item, context)
}

function dimensions(taxonomy, sources) {
  const tags = new Set()
  for (const [key, source] of Object.entries(sources)) {
    label(source.name, key)
    label(source.use, key)
    assert.equal(new URL(source.url).protocol, 'https:', 'Expected HTTPS for ' + key)
  }
  const slug = /^[a-z][a-z0-9-]*$/u
  for (const [axis, definition] of Object.entries(taxonomy)) {
    assert(slug.test(axis) && !['level', 'goal', 'evidence', 'state'].includes(axis), 'Invalid or reserved axis ' + axis)
    label(definition.question, axis)
    distinct(definition.sources, axis)
    for (const key of definition.sources) assert(Object.hasOwn(sources, key), 'Unknown source ' + key + ' in ' + axis)
    assert(Object.keys(definition.values).length, 'Empty axis ' + axis)
    for (const [key, name] of Object.entries(definition.values)) {
      assert(slug.test(key), 'Invalid value ' + key + ' in ' + axis)
      label(name, axis + '=' + key)
      tags.add(axis + '=' + key)
    }
  }
  return tags
}

function sourceTurns(cases) {
  const turns = new Map()
  for (const { id, level, turns: rows } of cases) {
    assert(/^[a-z][a-z0-9-]+$/u.test(id) && !turns.has(id + '#1'), 'Invalid or duplicate case ' + id)
    assert(Array.isArray(rows) && rows.length, 'No turns in ' + id)
    label(level, id)
    for (const [index, { prompt, facts, state }] of rows.entries()) {
      const ref = id + '#' + (index + 1)
      label(prompt, ref)
      label(facts.goal, ref)
      const tags = ['level=' + level, 'goal=' + facts.goal]
      for (const item of facts.evidence ?? []) tags.push('evidence=' + item)
      if (state) tags.push('state=' + state)
      turns.set(ref, { id, prompt, tags })
    }
  }
  return turns
}

function known(values, allowed, context) {
  distinct(values, context)
  for (const value of values) assert(allowed.has(value), 'Unknown tag ' + value + ' in ' + context)
}

/**
 * @param library - Case and catalog documents from readLibrary.
 * @returns Reviewer metadata and a turn index that omits the suite's prompts and expected routes.
 * @throws On incomplete coverage, stale prompt excerpts or invalid references.
 */
export function indexLibrary({ cases, mapping, taxonomy, sources, contrasts }) {
  const declared = dimensions(taxonomy, sources)
  const available = new Set(declared)
  const remaining = sourceTurns(cases)
  const rows = new Map()
  assert(remaining.size, 'No case turns found')
  for (const item of mapping) {
    const { ref, cue, tags } = item
    assert.deepEqual(Object.keys(item).sort(), ['cue', 'ref', 'tags'], 'Unexpected mapping fields in ' + ref)
    const turn = remaining.get(ref)
    assert(turn, 'Unknown or duplicate mapping ' + ref)
    label(cue, ref)
    assert(turn.prompt.includes(cue), 'Review the changed prompt and tags for ' + ref)
    known(tags, declared, ref)
    for (const axis of ['outcome', 'capability']) {
      assert(tags.some(tag => tag.startsWith(axis + '=')), 'Missing ' + axis + ' in ' + ref)
    }
    for (const tag of turn.tags) available.add(tag)
    rows.set(ref, { id: turn.id, ref, cue, tags: [...tags, ...turn.tags] })
    remaining.delete(ref)
  }
  assert.equal(remaining.size, 0, 'Missing mappings for ' + [...remaining.keys()].join(', '))
  distinct(contrasts.map(card => card.id), 'contrast IDs')
  for (const card of contrasts) {
    for (const key of ['guide', 'fixed', 'observe', 'reject']) label(card[key], card.id + '.' + key)
    distinct(card.anchors, card.id)
    for (const ref of card.anchors) assert(rows.has(ref), 'Unknown anchor ' + ref + ' in ' + card.id)
    distinct(card.vary, card.id)
    assert.equal(card.vary.length, 2, 'Expected two alternatives in ' + card.id)
    known(card.probe, available, card.id)
  }
  return { rows: [...rows.values()], available, contrasts }
}

function select(rows, filters) {
  return rows.filter(row => filters.every(tag => row.tags.includes(tag)))
}

function totals(rows) {
  return { cases: new Set(rows.map(row => row.id)).size, turns: rows.length }
}

/**
 * @param index - Validated catalog.
 * @param args - Optional view and exact axis=value filters, intersected within each turn.
 * @returns Questions alone for --guide, otherwise reviewer-only counts or matching turns.
 * @throws When a requested dimension, tag or option is unknown.
 */
export function query({ rows, available, contrasts }, args) {
  const [view, axis, ...rest] = args
  if (view === '--guide' || view === '--probes') {
    assert.equal(args.length, 1, 'Unexpected arguments after ' + view)
    if (view === '--guide') return contrasts.map(card => card.guide)
    return contrasts.map(({ id, probe }) => ({ id, probe, ...totals(select(rows, probe)) }))
  }
  const filters = view === '--count' ? rest : args
  if (filters.length) known(filters, available, 'query')
  const matches = select(rows, filters)
  if (view === '--count') {
    const values = [...available].filter(tag => tag.startsWith(axis + '='))
    assert(values.length, 'Expected a known axis after --count, received ' + axis)
    return values.map(tag => ({ tag, ...totals(select(matches, [tag])) }))
  }
  if (!filters.length) return { ...totals(rows), contrasts: contrasts.length }
  return { ...totals(matches), matches: matches.map(({ ref, cue, tags }) => ({ ref, cue, tags })) }
}

if (import.meta.main) {
  const index = indexLibrary(readLibrary())
  console.log(JSON.stringify(query(index, process.argv.slice(2)), null, 2))
}
