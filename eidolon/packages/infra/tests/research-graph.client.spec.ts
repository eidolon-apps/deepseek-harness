/** Branch origins, citations and execution prerequisites in one authorized plan. */
import { expect, it } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { researchGraph } from '../src/client/research-graph.ts'
import { pinnedWork, researchIndex } from '../src/shared/research.ts'
import type { EidolonPlan, EidolonPlanSource, EidolonWorkId, EidolonWorkItem } from '../src/shared/training.ts'

function work(id: string, sources: readonly EidolonPlanSource[] = []): EidolonWorkItem {
  return {
    id: id as EidolonWorkId, version: 1, title: id, question: 'How?', files: [], missing: [], dependsOn: [],
    deliverable: 'proposal', status: 'proposed', selected: false, sources,
  }
}

function plan(...items: EidolonWorkItem[]): EidolonPlan {
  return { ownerId: 'main' as SessionId, revision: 4, goal: 'Compare methods', items }
}

const experiment: EidolonWorkItem = {
  ...work('trial'), deliverable: 'experiment', status: 'done', run: 'retry',
  attempts: [{ run: 'initial', status: 'failed' }],
}
const compared = { id: experiment.id, version: 1, relation: 'compare', role: 'output' } as const
const first = { ...compared, run: 'initial' }
const retry = { ...compared, run: 'retry' }
const material = work('material')
const input = { id: material.id, version: 1, relation: 'use', role: 'input' } as const
const original = work('method', [input])
const method = { id: original.id, version: 1 }
const reference = { ...method, relation: 'use', role: 'reference' } as const
const choice = work('choice', [input, reference])

it('keeps a blocked retry request out of the original failed receipt', () => {
  const failed: EidolonWorkItem = {
    ...work('trial'), deliverable: 'experiment', status: 'failed', run: 'initial', files: ['data.csv'],
    inputBlock: { reason: 'reserved', fileIndex: 0 },
  }
  const receipt = pinnedWork(failed, 'initial')
  expect(receipt).toMatchObject({ status: 'failed', run: 'initial', selected: false })
  expect(receipt).not.toHaveProperty('inputBlock')
  expect(failed.inputBlock?.reason).toBe('reserved')
})

it('keeps both attempts and each role on one edge, separate from citations by another decision', () => {
  const failure = { ...first, relation: 'use', role: 'failure' } as const
  const timing = { ...failure, role: 'elapsed time' }
  const comparison = work('comparison', [first, retry, failure])
  const review = work('review', [failure, timing])
  const graph = researchGraph(plan(experiment, comparison, review), [])
  expect(graph.edges).toEqual([
    { source: 'trial@1', target: 'comparison@1', citations: [first, retry, failure] },
    { source: 'trial@1', target: 'review@1', citations: [failure, timing] },
  ])
  expect(graph.missing.size).toBe(0)
})

it('marks the missing attempt even when the retry still connects the same two records', () => {
  const comparison = work('comparison', [first, retry])
  const graph = researchGraph(plan({ ...experiment, attempts: [] }, comparison), [])
  expect(graph.edges).toEqual([{ source: 'trial@1', target: 'comparison@1', citations: [retry] }])
  expect(graph.missing.has('comparison@1')).toBe(true)
  const newer = researchGraph(plan({ ...experiment, version: 2 }, comparison), [])
  expect(newer.edges).toEqual([])
  expect(newer.missing.has('comparison@1')).toBe(true)
})

it('shares the stated input across replacements and keeps revisions attached to the original', () => {
  const prior = { ...method, role: 'method' }
  const replacement = work('other', [input, { ...prior, relation: 'replace' }])
  const revision = { ...work('method', [{ ...prior, relation: 'revise' }]), version: 2 }
  const snapshot = plan(revision, replacement, original, material)
  expect(researchGraph(snapshot, []).edges.map(edge => [edge.source, edge.target])).toEqual([
    ['method@1', 'method@2'], ['material@1', 'other@1'], ['material@1', 'method@1'],
  ])
  expect(researchIndex(snapshot).successors.get('method@1')?.map(link => link.source.relation))
    .toEqual(['revise', 'replace'])
  const withoutInput = work('other', [{ ...prior, relation: 'replace' }])
  expect(researchGraph(plan(material, original, withoutInput), []).edges.map(edge => edge.target)).toEqual(['method@1'])
})

it('shows a parallel alternative and a continuation with the same two citations', () => {
  const project = (intent: 'alternative' | 'continue') =>
    researchGraph(plan(material, original, { ...choice, branch: { intent, from: method } }), [])
  const alternative = project('alternative')
  const continuation = project('continue')
  expect(alternative.edges.map(edge => [edge.source, edge.target])).toEqual([
    ['material@1', 'method@1'], ['material@1', 'choice@1'],
  ])
  expect(continuation.edges.map(edge => [edge.source, edge.target])).toEqual([
    ['material@1', 'method@1'], ['method@1', 'choice@1'],
  ])
  for (const intent of ['alternative', 'continue'] as const) {
    const graph = intent === 'alternative' ? alternative : continuation
    expect(graph.relations.filter(link => link.target === 'choice@1')).toEqual([
      { source: 'material@1', target: 'choice@1', citations: [input] },
      { source: 'method@1', target: 'choice@1', citations: [reference], branch: { intent, from: method } },
    ])
  }
})

it('preserves both compared attempts when a separate alternative origin is unavailable', () => {
  const branch = { intent: 'alternative', from: method } as const
  const pair = { ...work('pair', [first, retry]), branch }
  const graph = researchGraph(plan(experiment, pair), [])
  expect(graph.missing.has('pair@1')).toBe(true)
  expect(graph.edges).toEqual([{ source: 'trial@1', target: 'pair@1', citations: [first, retry] }])
  const restored = researchGraph(plan(experiment, material, original, pair), [])
  expect(restored.missing.size).toBe(0)
  expect(restored.relations).toContainEqual({ source: 'method@1', target: 'pair@1', branch })
  expect(restored.edges.filter(edge => edge.target === 'pair@1')).toEqual(graph.edges)
})

it('keeps a branch origin independent of citations and a discarded choice out of the visible path', () => {
  const design = work('design')
  const from = { id: design.id, version: 1 }
  const branch = { intent: 'continue', from } as const
  const follow = { ...work('follow'), branch }
  const shared = { ...from, relation: 'use', role: 'design' } as const
  const discarded = { id: follow.id, version: 1, relation: 'replace', role: 'old' } as const
  const replacement = { ...work('replacement', [shared, discarded]), branch: { intent: 'alternative', from } } as const
  const revision = { ...work('follow', [{ id: follow.id, version: 1, relation: 'revise', role: 'original' }]), version: 2, branch }
  const graph = researchGraph(plan(design, follow, replacement, revision), [])
  expect(graph.edges.map(edge => [edge.source, edge.target])).toEqual([
    ['design@1', 'follow@1'], ['design@1', 'replacement@1'], ['follow@1', 'follow@2'],
  ])
  expect(graph.relations).toContainEqual({ source: 'design@1', target: 'follow@1', branch })
  expect(graph.relations).toContainEqual({ source: 'follow@1', target: 'replacement@1', citations: [discarded] })
})

it('pins an earlier attempt independently of a retry and a prerequisite on the same version', () => {
  const prerequisite = { id: experiment.id, version: 1 }
  const branch = { intent: 'continue', from: { ...prerequisite, run: first.run } } as const
  const result = { ...retry, relation: 'use' } as const
  const follow: EidolonWorkItem = {
    ...work('follow', [result]), deliverable: 'baseline', branch,
    dependsOn: [experiment.id], prerequisites: [prerequisite],
  }
  const graph = researchGraph(plan(experiment, follow), [])
  expect(graph.edges).toEqual([{ source: 'trial@1', target: 'follow@1', branch, citations: [result], prerequisite }])
  expect(graph.relations).toEqual(graph.edges)
  const partial = researchGraph(plan({ ...experiment, attempts: [] }, follow), [])
  expect(partial.missing.has('follow@1')).toBe(true)
  expect(partial.edges).toEqual([])
  expect(partial.relations).toEqual([{ source: 'trial@1', target: 'follow@1', citations: [result], prerequisite }])
})

it('keeps the original input digests on the cited attempt without borrowing a retry approval', () => {
  const approvedInputs = ['a'.repeat(64), 'b'.repeat(64)]
  const trial = { ...experiment, files: ['check.py', 'data.csv'], approvedInputs }
  const earlier = { run: first.run, status: 'failed', approvedInputs } as const
  const history = { ...trial, attempts: [earlier] }
  const review = work('review', [{ ...first, relation: 'use' }])
  const graph = researchGraph(plan(history, review), [])
  expect(graph.relations[0]?.citations?.[0]?.run).toBe(first.run)
  expect(pinnedWork(history, first.run)).toMatchObject(earlier)
  expect(pinnedWork(trial, first.run)).not.toHaveProperty('approvedInputs')
  expect(pinnedWork(trial, retry.run)?.approvedInputs).toEqual(approvedInputs)
})

it('uses the prerequisite versions at publication without drawing execution order as derivation', () => {
  const standard = { ...work('standard'), deliverable: 'standard' } as const
  const earlier = { id: standard.id, version: 1 }
  const later = { ...earlier, version: 2 }
  const trial = { id: experiment.id, version: 1 }
  const prior: EidolonWorkItem = {
    ...work('report'), deliverable: 'baseline', dependsOn: [standard.id, experiment.id], prerequisites: [earlier, trial],
  }
  const current = { ...prior, version: 2, prerequisites: [later, trial] }
  const snapshot = plan(current, { ...standard, version: 2 }, experiment, prior, standard)
  const graph = researchGraph(snapshot, [])
  expect(graph.edges).toEqual([])
  expect(graph.relations).toEqual([
    { source: 'standard@2', target: 'report@2', prerequisite: later },
    { source: 'trial@1', target: 'report@2', prerequisite: trial },
    { source: 'standard@1', target: 'report@1', prerequisite: earlier },
    { source: 'trial@1', target: 'report@1', prerequisite: trial },
  ])
  const partial = researchGraph(plan(current, { ...standard, version: 2 }, experiment, prior), [])
  expect(partial.missing).toEqual(new Set(['report@1']))
  expect(partial.relations.filter(link => link.target === 'report@1')).toEqual([
    { source: 'trial@1', target: 'report@1', prerequisite: trial },
  ])
  const legacy = { ...work('report'), deliverable: 'baseline', dependsOn: [standard.id] } as const
  const unpinned = researchGraph(plan(legacy, standard), [])
  expect(unpinned.relations).toEqual([])
  expect(unpinned.missing.has('report@1')).toBe(true)
})

it('leaves intent open when only citations and titles are available', () => {
  const incoming = (snapshot: EidolonPlan) => researchGraph(snapshot, []).edges.filter(edge => edge.target === 'choice@1')
  const expected = [
    { source: 'material@1', target: 'choice@1', citations: [input] },
    { source: 'method@1', target: 'choice@1', citations: [reference] },
  ]
  const alternative = plan(material, original, { ...choice, title: 'Another method' })
  const continuation = plan(material, original, { ...choice, title: 'Next step' })
  expect(incoming(alternative)).toEqual(expected)
  expect(incoming(continuation)).toEqual(expected)
  const reopened = structuredClone(continuation)
  expect(incoming({ ...reopened, revision: 5, items: [work('unrelated'), ...reopened.items] })).toEqual(expected)
})
