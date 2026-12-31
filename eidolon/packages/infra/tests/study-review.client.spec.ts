/** Evidence, interpretations and attempts in a single Playground review. */
import { brandNumber, brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { expect, it } from 'vitest'
import { studyReview } from '../src/client/study-review.ts'
import type {
  EidolonPlan, EidolonPlanSource, EidolonWorkId, EidolonWorkItem, ExperimentResult, ResearchObservation,
} from '../src/shared/training.ts'

const plan: EidolonPlan = { ownerId: brandString<SessionId>('main'), revision: 4, goal: 'Study dispatch', items: [] }
const question: EidolonWorkItem = {
  id: brandString<EidolonWorkId>('routing'), version: 1, title: 'Dispatch', question: 'Does routing reduce delays?',
  deliverable: 'proposal', status: 'proposed', selected: false, files: [], dependsOn: [], missing: [],
}
const check: ResearchObservation = {
  id: brandString<EidolonWorkId>('check-routes'), version: 1, title: 'Dispatch', digest: 'a'.repeat(64),
  inspection: { on: 'training', briefVersion: 3, trainingDigest: 'b'.repeat(64), filters: 1 },
  measurements: [{ name: 'conflicts', value: 0 }],
}
const inspected: EidolonPlanSource = { id: check.id, version: 1, relation: 'use', role: 'Coverage' }

it('keeps a user statement and its limits without attributing a receipt or verdict', () => {
  const message = { turnSeq: brandNumber<SessionSeq>(1), messageSeq: brandNumber<SessionSeq>(2), messageId: brandString<MessageId>('m') }
  const item: EidolonWorkItem = {
    ...question, facts: [{ field: 'decision.conclusion', message }], unavailableFacts: ['criteria'],
    criteria: 'No live dispatch', decision: { action: 'stop', conclusion: 'The user reports a gain', uncertainty: 'Unverified' },
  }
  expect(studyReview({ ...plan, items: [item] })).toStrictEqual([
    { key: 'routing@1', item, attempts: [], sources: [], corrections: [] },
  ])
})

it('preserves opposing judgments and links only explicit corrections between judgments', () => {
  const original: EidolonWorkItem = {
    ...question, question: 'Were all routes checked?', sources: [inspected], why: 'The training set was checked',
    decision: { action: 'stop', verdict: 'supported', conclusion: 'All routes were covered', uncertainty: 'Training data only' },
  }
  const other: EidolonWorkItem = {
    ...original, id: brandString<EidolonWorkId>('scope'), why: 'The check covers one filter',
    decision: { action: 'stop', verdict: 'refuted', conclusion: 'Coverage is incomplete', uncertainty: 'Other routes unknown' },
  }
  const revise: EidolonPlanSource = { id: original.id, version: 1, relation: 'revise', role: 'Narrow the claim' }
  const correction = { ...other, id: brandString<EidolonWorkId>('limit'), sources: [revise, inspected] }
  const design = { ...question, id: brandString<EidolonWorkId>('design'), sources: [revise] }
  const items = [other, original, design, correction]
  const review = studyReview({ ...plan, items, observations: [check] })
  expect(review.map(row => row.item)).toStrictEqual(items)
  expect(review.map(row => row.corrections)).toEqual([[], ['limit@1'], [], []])
  expect(review[3]?.sources).toStrictEqual([
    { key: 'routing@1', kind: 'design', ref: revise },
    { key: 'check-routes@1', kind: 'observation', ref: inspected, check },
  ])
})

it('retains the exact check scope and zero count without borrowing a newer check', () => {
  const newer = { ...check, version: 2, digest: 'c'.repeat(64), measurements: [{ name: 'conflicts', value: 1 }] }
  const observations = [newer, check]
  expect(studyReview({ ...plan, revision: 0, observations })).toEqual([])
  const items = [{ ...question, sources: [inspected] }]
  expect(studyReview({ ...plan, items, observations })[0]?.sources).toStrictEqual([
    { key: 'check-routes@1', kind: 'observation', ref: inspected, check },
  ])
  expect(studyReview({ ...plan, items, observations: [newer] })[0]?.sources).toStrictEqual([
    { key: 'check-routes@1', kind: 'missing', ref: inspected },
  ])
})

const partial: ExperimentResult = {
  run: 'initial', volume: 'test', seconds: 8, files: [], digest: 'd'.repeat(64),
  metrics: [{ name: 'delay', value: 2 }], missing: ['summary.csv'],
}
const stopped = { run: 'second', status: 'stopped' } as const
const failed = { run: partial.run, status: 'failed', result: partial } as const
const retry = {
  run: 'retry', status: 'done', approvedInputs: ['e'.repeat(64)],
  result: { ...partial, run: 'retry', missing: [], metrics: [], files: [{ path: 'summary.csv', bytes: 10, digest: 'f'.repeat(64) }] },
} as const
const experiment: EidolonWorkItem = {
  ...question, id: brandString<EidolonWorkId>('trial'), deliverable: 'experiment',
  attempts: [failed, stopped], files: ['test.py'], experiment: { entry: 'test.py', seconds: 10, outputs: ['summary.csv'], gpus: 0 },
}
const design: EidolonPlanSource = { id: experiment.id, version: 1, relation: 'use', role: 'Design' }

it('separates the design, partial output, stopped attempt and successful retry without metrics', () => {
  const first = { ...design, relation: 'compare', role: 'Delay', run: failed.run } as const
  const last = { ...first, run: retry.run }
  const gap = { ...first, relation: 'use', role: 'Missing output' } as const
  const absent = { ...design, run: 'missing' }
  const item = { ...question, sources: [first, last, absent, design, gap] }
  const rows = studyReview({ ...plan, items: [item, { ...experiment, ...retry }] })
  expect(rows[1]?.attempts).toStrictEqual([failed, stopped, retry])
  expect(rows[0]?.sources).toStrictEqual([
    { key: 'trial@1', ref: first, kind: 'attempt', attempt: failed },
    { key: 'trial@1', ref: last, kind: 'attempt', attempt: retry },
    { key: 'trial@1', ref: absent, kind: 'missing' },
    { key: 'trial@1', ref: design, kind: 'design' },
    { key: 'trial@1', ref: gap, kind: 'attempt', attempt: failed },
  ])
})

it.each(['pending', 'running'] as const)('keeps a %s attempt visible without accepting it as a receipt', status => {
  const current = { ...experiment, status, run: retry.run, approvedInputs: retry.approvedInputs }
  const ref = { ...design, run: retry.run }
  const rows = studyReview({ ...plan, items: [current, { ...question, sources: [ref] }] })
  expect(rows[0]?.attempts).toStrictEqual([failed, stopped, { run: 'retry', status, approvedInputs: retry.approvedInputs }])
  expect(rows[1]?.sources).toStrictEqual([{ key: 'trial@1', ref, kind: 'missing' }])
})

it('keeps report counts on their own version and separates prerequisites and branch origins from citations', () => {
  const standard: EidolonWorkItem = { ...question, deliverable: 'standard', status: 'done' }
  const from = { id: standard.id, version: 1 }
  const report = {
    run: 'baseline', volume: 'test', path: 'baseline/data.jsonl', digest: 'f'.repeat(64), rows: 5, kept: 5,
    duplicates: 0, conflicts: 0, missing: 0, reloaded: true, compared: 5, correct: 5, wrong: 0,
  }
  const baseline: EidolonWorkItem = {
    ...question, id: brandString<EidolonWorkId>('baseline'), deliverable: 'baseline', status: 'done',
    run: report.run, report, branch: { intent: 'continue', from }, dependsOn: [from.id], prerequisites: [from],
  }
  const current = { ...baseline, version: 2, run: 'repeat', report: { ...report, run: 'repeat', correct: 3, wrong: 2 } }
  const ref = { ...design, id: baseline.id, run: report.run }
  const wrongVersion = { ...ref, version: 2 }
  const query = { ...question, id: brandString<EidolonWorkId>('query'), sources: [ref, wrongVersion] }
  const rows = studyReview({ ...plan, items: [standard, current, query, baseline] })
  expect(rows[0]?.attempts).toEqual([])
  expect(rows[3]?.sources).toEqual([])
  expect(rows[2]?.sources).toStrictEqual([
    { key: 'baseline@1', ref, kind: 'attempt', attempt: { run: report.run, status: 'done', report } },
    { key: 'baseline@2', ref: wrongVersion, kind: 'missing' },
  ])
})
