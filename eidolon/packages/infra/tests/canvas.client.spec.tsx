// @vitest-environment jsdom
/** Exercise the assembled right tab with two evaluations of one recorded training run. */
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { artifactReference, firstPublication, type ArtifactOccurrence } from '../src/shared/artifacts.ts'
import type { BoardLayout, SavedProposal } from '../src/shared/board.ts'
import type { EidolonTrainingRunDetail, EidolonTrainingSnapshot, EidolonWorkId, TrainingHead, PlaygroundVersion } from '../src/shared/training.ts'
import type { LearningSummary } from '../src/shared/learning.ts'
import { researchGraph } from '../src/client/research-graph.ts'
import { cardKey, collectCards, reportCompletion, researchOrigin, selectionKey } from '../src/client/canvas-layout.ts'
import { artifactAddress } from '../src/client/canvas.ts'
import type { PrepareDraft } from '../src/client/draft.ts'
import { MaterialDock } from '../src/client/MaterialDock.tsx'
import { historyAddress, stateAddress } from '../src/client/training-state.ts'
import { en, zh } from '../src/client/locales.ts'
import { TrainingTab } from '../src/client/TrainingTab.tsx'
import type { CanvasTarget } from '../src/client/target.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules('@deepseek-ai/dsh-client-ui-slots/client')
  Object.defineProperty(ui.document.defaultView!, 'localStorage', { value: window.localStorage })
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})

const sessionId = 'main/1' as SessionId
const record: TrainingHead = {
  ownerId: sessionId,
  title: 'Support', revision: 9,
}
const target = { ownerId: record.ownerId, version: 1, runId: 'run-1' }
function occurrence(index: number, kinds: ArtifactOccurrence['kinds']): ArtifactOccurrence {
  return {
    target, kinds, commitId: ('00000000-0000-4000-8000-' + String(index).padStart(12, '0')) as ArtifactOccurrence['commitId'],
    callId: ('call-' + index) as ArtifactOccurrence['callId'], turnSeq: (index - 2) as SessionSeq,
    callSeq: (index - 1) as SessionSeq, resultSeq: index as SessionSeq,
  }
}
const start = occurrence(7, ['run'])
const done = occurrence(16, ['run', 'evaluation'])
const test = { ...occurrence(24, ['evaluation']), assessment: 'independent' } as const
const checked = { ...occurrence(32, ['run', 'evaluation']), commitId: test.commitId }
const afterVerification = firstPublication({
  ...occurrence(27, ['run', 'evaluation']), turnSeq: test.turnSeq, commitId: test.commitId,
}, [test])!
const entries = [checked, afterVerification, test, done, start]
const briefs = Array.from({ length: 16 }, (_, i) => ({
  ...occurrence(40 + i, ['brief']), target: { ownerId: record.ownerId, version: i + 2 },
}))
const reportItem = 'compare' as EidolonWorkId
const submittedReport = {
  ...occurrence(46, ['report']), target: { ownerId: record.ownerId, version: 1, itemId: reportItem },
}
const launch: PlaygroundVersion = {
  kind: 'report', commitId: submittedReport.commitId, taskId: reportItem, version: 1, runId: 'report-1',
  created: '2026-10-01T00:00:00Z',
}
const receipt: PlaygroundVersion = { ...launch, kind: 'report-end', status: 'done', commitId: occurrence(47, []).commitId }

it('projects shared inputs, replacements, revisions and a join without wiring ordering or missing evidence', () => {
  const node = (id: string, version = 1) => ({
    id: id as EidolonWorkId, version, title: id, question: 'How?', files: [], missing: [], dependsOn: [],
    deliverable: 'proposal', status: 'proposed', selected: false,
  } as const)
  const design = node('design')
  const first = { ...node('first'), sources: [{ ...design, relation: 'use', role: 'design' }] } as const
  const second = { ...node('second'), sources: [
    { ...design, relation: 'use', role: 'design' }, { ...first, relation: 'replace', role: 'discarded' },
  ] } as const
  const correction = { ...node('first', 2), sources: [{ ...first, relation: 'revise', role: 'original' }] } as const
  const join = { ...node('join'), sources: [
    { ...second, relation: 'compare', role: 'control' }, { ...correction, relation: 'compare', role: 'candidate' },
    { ...node('missing'), relation: 'use', role: 'unknown' },
  ] } as const
  const { points, edges } = researchGraph({ ownerId: sessionId, goal: 'Check', revision: 4, items: [
    join, correction, design, first, second, node('separate'),
  ] }, [])
  expect(points.size).toBe(6)
  expect(edges.map(row => [row.source, row.target])).toEqual([
    ['second@1', 'join@1'], ['first@2', 'join@1'], ['first@1', 'first@2'], ['design@1', 'first@1'], ['design@1', 'second@1'],
  ])
})

it('connects assessments to the exact run and leaves unmatched receipts independent', () => {
  const other = { ...occurrence(54, ['evaluation']), target: { ...target, runId: 'another' } }
  const { cards } = collectCards([], record, [done, start, test, other])
  const { points, edges } = researchGraph(undefined, cards)
  expect(points.size).toBe(4)
  expect(edges).toHaveLength(2)
  for (const { source, target } of edges) {
    expect(points.get(source)).toMatchObject({ card: { address: { kind: 'run', runId: 'run-1' } } })
    expect(points.get(target)).toMatchObject({ card: { address: { kind: 'evaluation', runId: 'run-1' } } })
  }
})

it('shares a verified input across two methods and retains both message destinations', () => {
  const a = { ...occurrence(4, ['brief', 'data']), target: { ownerId: sessionId, version: 1 } }
  const b = { ...occurrence(17, ['brief', 'data']), target: { ownerId: sessionId, version: 2 } }
  const later = { ...occurrence(29, ['run', 'evaluation']), target: { ...target, version: 2, runId: 'run-2' } }
  const { cards } = collectCards([], record, [later, b, done, a])
  const created = '2026-10-01T00:00:00Z'
  const versions: PlaygroundVersion[] = [
    { created, kind: 'brief', version: 1, commitId: a.commitId },
    { created, kind: 'run', version: 1, runId: 'run-1', commitId: start.commitId, briefCommitId: a.commitId },
    { created, kind: 'brief', version: 2, commitId: b.commitId, inputCommitId: a.commitId, sourceRun: 'run-1' },
    { created, kind: 'run', version: 2, runId: 'run-2', commitId: later.commitId, briefCommitId: b.commitId },
  ]
  const graph = researchGraph(undefined, cards, { state: 'ready', versions })
  const data = cards.filter(card => card.address.kind === 'data').map(card => 'result/' + selectionKey(card))
  expect(data).toHaveLength(2)
  expect(graph.points.size).toBe(7)
  expect(graph.edges).toHaveLength(6)
  expect(graph.edges.filter(row => row.source === data[1])).toHaveLength(2)
  expect(graph.resolve(data[0]!)).toMatchObject({ key: data[1], card: { occurrence: b } })
  expect(graph.resolve(data[1]!)).toMatchObject({ key: data[1], card: { occurrence: a } })
  const partial = researchGraph(undefined, cards, { state: 'ready', versions: versions.slice(1) })
  expect(partial.points.size).toBe(8)
  expect(partial.edges).toHaveLength(4)
  expect(researchGraph(undefined, cards, { state: 'forbidden' }).edges).toHaveLength(2)
})

it('locates the publication of an item version independently of reads and the current plan revision', () => {
  const item = { id: reportItem, version: 2, title: 'Question', question: 'How?', files: [], missing: [], dependsOn: [],
    deliverable: 'proposal', status: 'proposed', selected: false } as const
  const plan = { ownerId: record.ownerId, revision: 8, goal: 'Review', items: [item], origins: [{ id: reportItem, version: 2, revision: 4 }] }
  const origin = { ...occurrence(30, ['plan']), target: { ownerId: record.ownerId, version: 4, plan: true } } as const
  const read = { ...origin, ...occurrence(38, ['plan']), target: origin.target }
  const entry = { kind: 'plan', version: 4, commitId: origin.commitId, created: launch.created } as const
  const history = { state: 'ready', versions: [entry] } as const
  expect(researchOrigin(plan, item, history, [read, origin])).toBe(origin)
  expect(researchOrigin(plan, item, history, [read])).toBeUndefined()
  const attempt = { ...read, kinds: ['report'], target: { ownerId: record.ownerId, version: 2, itemId: reportItem } } as const
  const ending = { ...entry, kind: 'report-end', commitId: attempt.commitId, taskId: reportItem, runId: 'first', version: 2 } as const
  const withResult = { ...history, versions: [ending, entry] }
  expect(researchOrigin(plan, item, withResult, [origin, attempt], 'first')).toBe(attempt)
  expect(researchOrigin(plan, item, withResult, [origin, attempt], 'other')).toBeUndefined()
  expect(researchOrigin(plan, item, undefined, [origin])).toBeUndefined()
  expect(researchOrigin(plan, { ...item, version: 1 }, history, [origin])).toBeUndefined()
  expect(researchOrigin(plan, item, { ...history, versions: [entry, entry] }, [origin])).toBeUndefined()
})

it('only follows a unique report ending after the originating message with the matching task, version and run', () => {
  const [card] = collectCards([], record, [submittedReport]).cards
  if (card?.type !== 'result') throw new Error('Missing report')
  const completion = (...versions: PlaygroundVersion[]) => reportCompletion(card, { state: 'ready', versions })
  expect(completion(receipt, launch)).toBe(receipt.commitId)
  const second = { ...launch, runId: 'report-2', commitId: occurrence(48, []).commitId }
  const final = { ...receipt, runId: 'report-2', commitId: occurrence(49, []).commitId }
  expect(completion(final, second, receipt, launch)).toBe(receipt.commitId)
  expect(completion(final, second, launch)).toBeUndefined()
  expect(completion(launch, receipt)).toBeUndefined()
  expect(completion(receipt, receipt, launch)).toBeUndefined()
  expect(completion(receipt, { ...launch, commitId: 'another' })).toBeUndefined()
  for (const other of [{ runId: 'report-2' }, { taskId: 'clean' }, { version: 2 }]) {
    expect(completion({ ...receipt, ...other }, launch)).toBeUndefined()
  }
  const history = { state: 'ready', versions: [receipt, launch] } as const
  expect(reportCompletion({ ...card, historical: true }, history)).toBeUndefined()
  expect(reportCompletion({ ...card, record: { ...record, ownerId: 'other' as TrainingHead['ownerId'] } }, history)).toBeUndefined()
  expect(reportCompletion(card, { state: 'forbidden' })).toBeUndefined()
})

it('collapses status changes by run and retains separate internal and independent results', () => {
  const { cards } = collectCards([], record, entries)
  expect(cards.map(card => [card.address.kind, card.type === 'result' && card.occurrence.resultSeq])).toEqual([
    ['run', 32], ['evaluation', 32], ['evaluation', 24],
  ])
  const citation = { ...start, citation: { messageId: 'quote', turnSeq: 40, messageSeq: 42 } } as ArtifactOccurrence
  const selected = collectCards([], record, [citation, ...entries], { sessionId, occurrence: citation, kind: 'run' })
  expect(selected.cards.find(card => cardKey(card.address) === selected.focus)).toMatchObject({
    historical: true, occurrence: { resultSeq: 7, citation: { messageId: 'quote' } },
  })
  expect(collectCards([], { ...record, ownerId: 'other' as SessionId }, entries, { sessionId, occurrence: checked, kind: 'run' })).toEqual({ cards: [], focus: undefined })
  expect(collectCards([], record, entries, { sessionId, occurrence: citation, kind: 'run' }).focus).toBeUndefined()
})

it('keeps both assessment addresses when the first completed status follows verification at the same commit', () => {
  const messages = [checked, test, start]
  const internal = collectCards([], record, messages, { sessionId, occurrence: checked, kind: 'evaluation' })
  const verified = collectCards([], record, messages, { sessionId, occurrence: test, kind: 'evaluation' })
  expect(internal.cards).toHaveLength(3)
  expect(internal.focus).not.toBe(verified.focus)
  expect(internal.cards.find(card => cardKey(card.address) === internal.focus)).toMatchObject({
    independent: false, occurrence: checked, address: { assessment: 'internal' },
  })
  expect(verified.cards.find(card => cardKey(card.address) === verified.focus)).toMatchObject({
    independent: true, occurrence: test, address: { assessment: 'independent' },
  })
})

it('retains every saved decision with separate revision and fork sources', () => {
  const row = (id: string, parent: string | null, derivedFrom?: string) => ({
    proposalId: derivedFrom ? 'fork' : 'plan', versionId: id, parent, derivedFrom,
  }) as SavedProposal
  const versions = [row('original', null), row('edit', 'original'), row('branch', null, 'original')]
  const { cards, focus } = collectCards(versions, record, [], { sessionId, versionId: versions[0]!.versionId })
  expect(focus).toBe('proposal:original')
  const graph = researchGraph(undefined, cards)
  expect(graph.points.size).toBe(3)
  expect(graph.edges).toEqual([
    { source: 'result/proposal:original', target: 'result/proposal:edit' },
    { source: 'result/proposal:original', target: 'result/proposal:branch' },
  ])
  expect(researchGraph(undefined, cards.slice(1)).missing.size).toBe(2)
})

it('retains a run selection across status messages without conflating separate runs', () => {
  const point = (row: ArtifactOccurrence) => selectionKey(collectCards([], record, [row]).cards[0]!)
  expect(point(start)).toBe(point(done))
  expect(point(start)).not.toBe(point({ ...start, target: { ...target, runId: 'elsewhere' } }))
})

let root: Root
let container: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(740)
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(780)
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: vi.fn(), configurable: true })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
afterAll(async () => { await page.current?.dispose() })

function open(request?: CanvasTarget, failed = false, tracking?: { current: Partial<EidolonTrainingRunDetail> }) {
  const publication = {
    navigation: { revision: 1, params: request },
    versions: [] as SavedProposal[], current: record, stamp: 32, examples: false, loading: new Set<string>(), other: [] as ArtifactOccurrence[],
    retained: new Map<string, readonly ArtifactOccurrence[]>(),
    reports: [] as PlaygroundVersion[], layout: { revision: 3, items: [] } as BoardLayout,
    snapshot: undefined as ((address: string) => EidolonTrainingSnapshot) | undefined,
    input: { attachmentIds: [] as string[], draft: '', occurrences: [] as object[] },
    blank: true, canTrain: false,
  }
  const appendFeedback = vi.fn(async (_draft: object) => 'added')
  const fromMessage = request && 'occurrence' in request && request.error ? request.occurrence : undefined
  const reveal = vi.fn(async () => 'landed')
  const draft = vi.fn<PrepareDraft>(() => 'duplicate')
  const read = vi.fn((address: string) => {
    if (address.startsWith('dsh-resource://eidolon-playgrounds/')) {
      return { state: 'ready', head: publication.current, canTrain: publication.canTrain }
    }
    if (address.startsWith('dsh-resource://eidolon-board/')) return { state: 'ready', artifactSeq: publication.stamp, versions: publication.versions, layout: publication.layout }
    if (address.startsWith('dsh-resource://eidolon-history/')) return { state: 'ready', versions: [
      ...publication.reports,
      ...!tracking ? [{ kind: 'evaluation', runId: 'run-1', version: 1, commitId: test.commitId }] : [],
      ...!tracking || tracking.current.status === 'done' ? [{ kind: 'end', runId: 'run-1', status: 'done', commitId: done.commitId }] : [],
      { kind: 'run', runId: 'run-1', version: 1, commitId: start.commitId },
    ] }
    if (address.startsWith('dsh-resource://eidolon-artifacts/')) {
      const retained = publication.retained.get(address)
      if (retained) return { state: 'ready', occurrences: retained, more: false }
      if (publication.reports.length) return { state: 'ready', occurrences: [submittedReport], more: false }
      if (tracking) return { state: 'ready', occurrences: fromMessage ? [fromMessage, start] : [...publication.other, start], more: false }
      return failed ? { state: 'unavailable' } : { state: 'ready', occurrences: fromMessage ? [fromMessage, ...entries] : [...publication.other, ...entries], more: false }
    }
    if (address.startsWith('dsh-resource://eidolon-training-errors/')) {
      if (publication.examples) return { state: 'ready', offset: 0, total: 1, rows: [
        { row: 177, input: 'Pinned row 177', right: 'Negative', model: 'Positive' },
      ] }
      if (fromMessage) return { state: 'ready', offset: 10, total: 12, rows: [
        { row: 47, input: 'Review excerpt', right: 'Negative', model: 'Positive' },
        { row: 53, input: 'Other record', right: 'Negative', model: 'Positive' },
      ] }
      return { state: 'ready', offset: 0, total: 0, rows: [] }
    }
    if (publication.reports.length) {
      const finished = address.endsWith('/' + receipt.commitId)
      return { state: 'empty', plan: { ownerId: record.ownerId, revision: 1, goal: 'Evaluate', items: [{
        id: reportItem, version: 1, title: 'Baseline', question: 'Which records differ?', criteria: 'Exact',
        files: [], missing: [], dependsOn: [], unit: 'row', selected: true, deliverable: 'baseline', run: launch.runId,
        status: finished ? 'done' : 'pending', report: finished ? {
          run: launch.runId, rows: 16000, kept: 16000, compared: 16000, correct: 11852, wrong: 4148,
          duplicates: 0, missing: 0, conflicts: 0, reloaded: true, volume: 'volume', path: 'data', digest: 'digest',
        } : undefined,
      }] } }
    }
    if (publication.snapshot) return publication.snapshot(address)
    const submitted = address.includes(start.commitId)
    return {
      state: 'ready', record: { id: record.ownerId, version: 1, goal: 'Triage', train: 342, dev: 72, test: 83 },
      runs: [], selected: { id: 'run-1', status: submitted ? 'pending' : 'done', version: 1, gpus: 1,
        ...!submitted && tracking?.current,
        selfTest: submitted ? undefined : { rows: 72, limits: [], metric: 'wrong', verdict: 'met', errors: 0, value: 0 },
        acceptance: submitted ? undefined : { rows: 83, limits: [], metric: 'wrong', verdict: 'met', errors: 0, value: 0 } },
      learning: { model: 'student', evaluation: address.includes(test.commitId) ? {
        run: 'run-1', verdict: 'blocked', rows: 100, matched: 83, fields: [], whole: { baseline: 29, candidate: 2 },
        critical: { eligible: 33, baseline: 1, candidate: 2 },
      } : undefined },
    }
  })
  const props = {
    sessionId, appendFeedback, revealCitation: reveal, refreshBoard: vi.fn(), revealResult: reveal, prepareDraft: draft,
    t: (key: keyof typeof zh, params: Record<string, unknown> = {}) =>
      zh[key].replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name])),
    useResource: (address: string) => publication.loading.has(address) ? { status: 'loading' } : { status: 'live', value: read(address) },
    useInput: (select: (state: object) => unknown) => select(publication.input),
    useSession: (select: (state: object) => unknown) => select({ blank: publication.blank }),
    useProjection: () => null,
    useTabInfo: () => ({ tab: { visible: true, navigation: publication.navigation } } as ReturnType<ComponentProps<typeof TrainingTab>['useTabInfo']>),
  } as ComponentProps<typeof TrainingTab>
  const render = (id = sessionId) => { act(() => { root.render(<TrainingTab {...props} sessionId={id} />) }) }
  render()
  return { read, reveal, draft, appendFeedback, render, publication }
}

function openReceipts(...args: Parameters<typeof open>) {
  const result = open(...args)
  click(container, zh.inspectRecords)
  return result
}

function click(scope: ParentNode, label: string) {
  const button = [...scope.querySelectorAll('button')].find(node => node.textContent === label)
  if (!button) throw new Error('Missing button ' + label)
  act(() => { button.click() })
}

function material(kind: 'model' | 'evaluation' | 'dataset', letter: string, offset = 0) {
  const id = letter.repeat(64)
  const clipboardText = '\n[eidolon-asset:' + id + ']\n{"kind":"' + kind + '"}\n{"private":"secret"}\n'
  return { source: 'eidolon-asset', label: kind, occurrenceId: letter.charCodeAt(0), ref: id + clipboardText,
    clipboardText, offset, length: clipboardText.length }
}

it('continues a discussion with the available materials without assuming a comparison or creating a draft', () => {
  const { publication, render, draft } = open()
  publication.current = { ...record, revision: 0 }
  publication.canTrain = true
  publication.blank = false
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [])
  render()
  expect(container.querySelector('h2')?.textContent).toBe(zh.guideResumeChat)
  expect(container.textContent).toContain(zh.guideChat)
  const evaluation = material('evaluation', 'a')
  const model = material('model', 'b')
  publication.input.occurrences = [evaluation, model]
  render()
  expect(container.querySelector('h2')?.textContent).toBe(zh.draftMaterials)
  expect(container.textContent).toContain(zh.guideMixedMaterials)
  expect(container.textContent).not.toContain(zh.guideCompare)
  expect(container.textContent).not.toContain('secret')
  publication.input.occurrences = [evaluation, material('evaluation', 'c')]
  render()
  expect(container.textContent).toContain(zh.guideReports)
  publication.input.occurrences = [evaluation, { ...model, invalid: true }]
  render()
  expect(container.textContent).toContain(zh.guideResults)
  expect(container.textContent).not.toContain(zh.guideMixedMaterials)
  expect(container.querySelector('textarea,input')).toBeNull()
  expect(draft).not.toHaveBeenCalled()
})

it('keeps the board summary read-only and leaves the question preview in chat', () => {
  const { publication, render, draft } = open()
  publication.current = { ...record, revision: 0 }
  publication.canTrain = true
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [])
  const dataset = material('dataset', 'a')
  const input = publication.input
  input.draft = dataset.clipboardText
  input.occurrences = [dataset]
  render()
  expect(container.textContent).toContain(zh.guideData)
  expect(container.textContent).not.toContain(zh.discussErrors)
  input.draft += 'Keep my method and only discuss the limits.'
  render()
  expect(container.textContent).toContain(zh.guideWritten)
  expect(container.textContent).not.toContain(zh.discussErrors)
  expect(container.textContent).not.toContain('secret')
  input.draft = dataset.clipboardText
  input.attachmentIds = ['file']
  render()
  expect(container.querySelector('[aria-label="' + zh.questionIdeas + '"]')).toBeNull()
  expect(draft).not.toHaveBeenCalled()
})

type DockProps = ComponentProps<typeof MaterialDock>
function questions(copy = zh) {
  const confirm = vi.fn(() => 'added' as const)
  const prepareDraft = vi.fn<PrepareDraft>(prompt => ({ prompt, confirm }))
  const t: DockProps['t'] = (key, values) => copy[key as keyof typeof zh].replace(/\{(\w+)\}/gu, (_, name: string) => String(values?.[name]))
  const readMaterial = vi.fn<DockProps['readMaterial']>()
  const inputActions = { captureInsertion: vi.fn(), insertText: vi.fn() }
  const render = (input: DockProps['input']) => {
    act(() => { root.render(<MaterialDock t={t} input={input} prepareDraft={prepareDraft} inputActions={inputActions} readMaterial={readMaterial} />) })
  }
  const dialog = () => page.current!.document.querySelector('[role=dialog]')!
  return { render, prepareDraft, confirm, dialog, inputActions, readMaterial }
}

it.each([zh, en])('previews a single record on demand and rechecks it before adding a question ($materialDiscover)', async copy => {
  const { render, readMaterial, prepareDraft, confirm, dialog, inputActions } = questions(copy)
  const dataset = material('dataset', 'a')
  const verify = vi.fn(async () => true).mockResolvedValueOnce(false)
  readMaterial.mockResolvedValue({
    source: 'Support · v2', verify,
    summary: { type: 'split', train: 20, dev: 2, test: 3, teacher: false, comparison: { compared: 14, disagreements: 1 } },
  })
  render({ draft: 'DPO + LoRA' + dataset.clipboardText, occurrences: [{ ...dataset, offset: 10 }], draftRev: 4, attachmentIds: [] })
  expect(readMaterial).not.toHaveBeenCalled()
  const choose = async () => {
    await act(async () => { click(container, copy.materialDiscover) })
    expect(readMaterial).toHaveBeenLastCalledWith(4, dataset.occurrenceId, expect.any(AbortSignal))
    expect(dialog().textContent).toContain('Support · v2')
    expect(dialog().textContent).toContain(copy.findingComparison)
    expect(dialog().textContent).not.toMatch(/secret|LoRA/u)
    click(dialog(), copy.ideaDisagreements + copy.ideaDisagreementsPrompt)
    expect(prepareDraft).toHaveBeenLastCalledWith(copy.ideaDisagreementsPrompt, undefined, { draftRev: 4, attachmentIds: [], inputActions })
  }
  await choose()
  expect(verify).not.toHaveBeenCalled()
  await act(async () => { click(dialog(), copy.exampleAppend) })
  expect(verify).toHaveBeenCalledOnce()
  expect(dialog()).toBeNull()
  expect(container.textContent).toContain(copy.materialUnavailable)
  expect(confirm).not.toHaveBeenCalled()
  await choose()
  expect(confirm).not.toHaveBeenCalled()
  await act(async () => { click(dialog(), copy.exampleAppend) })
  expect(verify).toHaveBeenCalledTimes(2)
  expect(confirm).toHaveBeenCalledOnce()
  expect(dialog()).toBeNull()
})

it('ignores a late record and still offers general questions if there is no accessible summary', async () => {
  const { render, readMaterial, prepareDraft, dialog } = questions()
  const report = material('evaluation', 'b')
  const input = { draft: report.clipboardText, occurrences: [report], draftRev: 1, attachmentIds: [] }
  const response = Promise.withResolvers<Awaited<ReturnType<DockProps['readMaterial']>>>()
  const verify = vi.fn(async () => true)
  readMaterial.mockReturnValueOnce(response.promise).mockRejectedValueOnce(new Error('secret'))
    .mockResolvedValueOnce({ source: 'Support', summary: undefined, verify })
  render(input)
  click(container, zh.materialDiscover)
  expect(container.textContent).toContain(zh.materialChecking)
  render({ ...input, draft: input.draft + 'different question', draftRev: 2 })
  expect(readMaterial.mock.calls[0]![2].aborted).toBe(true)
  await act(async () => { response.resolve({ source: 'Support', summary: { type: 'report', compared: 12 }, verify }) })
  expect(dialog()).toBeNull()
  await act(async () => { click(container, zh.materialDiscover) })
  expect(container.textContent).toContain(zh.materialUnavailable)
  expect(container.textContent).not.toContain('secret')
  await act(async () => { click(container, zh.materialDiscover) })
  expect(container.textContent).toContain(zh.materialNoSummary)
  expect(container.textContent).toContain(zh.discussEvidence)
  expect(dialog()).toBeNull()
  expect(prepareDraft).not.toHaveBeenCalled()
  expect(verify).not.toHaveBeenCalled()
  const model = material('model', 'c')
  render({ ...input, draft: model.clipboardText, occurrences: [model] })
  expect(container.textContent).not.toContain(zh.materialDiscover)
})

it('cancels an in-flight record check when the user dismisses the preview or changes the material', async () => {
  const { render, readMaterial, confirm, dialog } = questions()
  const report = material('evaluation', 'a')
  const input = { draft: report.clipboardText, occurrences: [report], draftRev: 1, attachmentIds: [] }
  render(input)
  for (const cancel of [() => click(dialog(), zh.cancel), () => render({ ...input, draft: '', occurrences: [], draftRev: 2 })]) {
    const response = Promise.withResolvers<boolean>()
    const verify = vi.fn((_signal: AbortSignal) => response.promise)
    readMaterial.mockResolvedValueOnce({ source: 'Support', summary: { type: 'report', compared: 12, wrong: 1 }, verify })
    await act(async () => { click(container, zh.materialDiscover) })
    click(dialog(), zh.ideaDisagreements + zh.ideaDisagreementsPrompt)
    click(dialog(), zh.exampleAppend)
    cancel()
    expect(verify.mock.calls[0]![0].aborted).toBe(true)
    await act(async () => { response.resolve(true) })
    expect(dialog()).toBeNull()
    expect(confirm).not.toHaveBeenCalled()
  }
})

it.each([zh, en])('lets an undecided user compare possible uses of a dataset ($materialIdeas)', copy => {
  const { render, confirm, dialog, prepareDraft, inputActions } = questions(copy)
  const dataset = material('dataset', 'a')
  render({ draft: dataset.clipboardText, occurrences: [dataset], draftRev: 1, attachmentIds: [] })
  click(container, copy.discussDifference)
  const preview = dialog()
  expect(preview.querySelector('[aria-pressed=true]')?.textContent).toBe(copy.discussDifference)
  expect(preview.textContent).toContain(copy.discussDifferencePrompt)
  expect(preview.textContent).not.toContain('secret')
  expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(copy.discussDifferencePrompt, undefined, {
    draftRev: 1, attachmentIds: [], inputActions,
  })
  expect(confirm).not.toHaveBeenCalled()
  click(preview, copy.exampleAppend)
  expect(confirm).toHaveBeenCalledOnce()
  expect(dialog()).toBeNull()
})

it('switches the suggested use of one dataset inside one preview and respects existing text on either side', () => {
  const { render, confirm, dialog, prepareDraft, inputActions } = questions()
  const dataset = material('dataset', 'a')
  const input = { draft: dataset.clipboardText, occurrences: [dataset], draftRev: 1, attachmentIds: [] }
  render(input)
  expect(prepareDraft).not.toHaveBeenCalled()
  click(container, zh.discussErrors)
  const preview = dialog()
  expect(preview.textContent).toContain(zh.discussErrorsPrompt)
  expect(preview.textContent).not.toContain('secret')
  click(preview, zh.discussSamples)
  expect(dialog()).toBe(preview)
  expect(dialog().textContent).toContain(zh.discussSamplesPrompt)
  expect(dialog().textContent).not.toContain(zh.discussErrorsPrompt)
  click(preview, zh.cancel)
  expect(confirm).not.toHaveBeenCalled()
  for (const prefix of ['', 'DPO + LoRA']) {
    const draft = prefix + dataset.clipboardText + (prefix ? '' : '先别读取文件')
    render({ ...input, draft, draftRev: prefix ? 3 : 2, occurrences: [{ ...dataset, offset: prefix.length }] })
    expect(container.textContent).not.toContain(zh.discussErrors)
    expect(container.textContent).not.toMatch(/secret|LoRA|先别读取文件/u)
    click(container, zh.materialIdeas)
    click(container, zh.discussIndependence)
    expect(dialog().textContent).toContain(zh.discussIndependencePrompt)
    if (!prefix) click(dialog(), zh.cancel)
  }
  expect(prepareDraft).toHaveBeenLastCalledWith(zh.discussIndependencePrompt, undefined, {
    draftRev: 3, attachmentIds: [], inputActions,
  })
  click(dialog(), zh.exampleAppend)
  expect(confirm).toHaveBeenCalledOnce()
  expect(inputActions.insertText).not.toHaveBeenCalled()
})

it('previews only general questions for attachments and dismisses the preview if the attachment changes', () => {
  const { render, confirm, dialog } = questions()
  const dataset = material('dataset', 'a')
  type FileId = DockProps['input']['attachmentIds'][number]
  const input = { draft: '', draftRev: 1, attachmentIds: ['secret.csv' as FileId], occurrences: [] }
  const toggle = zh.materialFileIdeas.replace('{count}', '1')
  render(input)
  expect(container.textContent).toBe(toggle)
  click(container, toggle)
  click(container, zh.materialFilePurpose)
  expect(dialog().textContent).toContain(zh.materialFilePurposePrompt)
  expect(dialog().textContent).not.toContain('secret')
  click(dialog(), zh.materialFileScope)
  expect(dialog().textContent).toContain(zh.materialFileScopePrompt)
  render({ ...input, attachmentIds: ['other' as FileId] })
  expect(dialog()).toBeNull()
  render({ ...input, draftRev: 2, draft: dataset.clipboardText, occurrences: [dataset] })
  expect(container.textContent).not.toContain(zh.materialDiscover)
  click(container, toggle)
  expect(container.textContent).toContain(zh.materialFileScope)
  expect(container.textContent).not.toContain(zh.discussErrors)
  expect(container.textContent).not.toContain(zh.discussDifference)
  expect(confirm).not.toHaveBeenCalled()
})

it('offers distinct readings of two reports and withdraws guidance on unknown or invalid references', () => {
  const { render, prepareDraft, dialog } = questions()
  const first = material('evaluation', 'a')
  const second = material('evaluation', 'b', first.length)
  const input = { draft: first.clipboardText + second.clipboardText, draftRev: 1, attachmentIds: [], occurrences: [first, second] }
  render(input)
  expect(container.textContent).not.toContain(zh.materialDiscover)
  click(container, zh.compareRead)
  expect(dialog().textContent).toContain(zh.compareReadPrompt)
  click(dialog(), zh.compareDesign)
  expect(dialog().textContent).toContain(zh.compareDesignPrompt)
  click(dialog(), zh.compareRetest)
  expect(dialog().textContent).toContain(zh.compareRetestPrompt)
  for (const other of [{ ...second, source: 'foreign' }, { ...second, invalid: true }, { ...second, ref: 'unknown' }]) {
    render({ ...input, occurrences: [first, other] })
    expect(container.textContent).toBe('')
    expect(dialog()).toBeNull()
  }
  render({ ...input, hasQuotes: true })
  expect(container.textContent).toBe('')
  expect(prepareDraft).toHaveBeenCalledTimes(3)
})

it('separates keeping both questions from explicitly replacing the previous question', () => {
  const { render, dialog, confirm, prepareDraft } = questions()
  const dataset = material('dataset', 'a')
  const replace = vi.fn(() => 'draftBlocked' as const)
  prepareDraft.mockReturnValueOnce('duplicate')
  prepareDraft.mockImplementation(prompt => ({ prompt, confirm, replace: { previous: zh.discussErrorsPrompt, confirm: replace } }))
  render({ draft: dataset.clipboardText + zh.discussErrorsPrompt, draftRev: 2, attachmentIds: [], occurrences: [dataset] })
  click(container, zh.materialIdeas)
  click(container, zh.discussErrors)
  const preview = dialog()
  expect(preview.textContent).toContain(zh.duplicate)
  expect(preview.querySelector('[aria-pressed=true]')?.textContent).toBe(zh.discussErrors)
  expect(preview.textContent).toContain(zh.discussErrorsPrompt)
  expect(preview.textContent).not.toContain(zh.exampleAppend)
  expect(preview.textContent).not.toContain(zh.materialReplace)
  click(preview, zh.discussSamples)
  expect(dialog()).toBe(preview)
  expect(dialog().querySelector('[aria-pressed=true]')?.textContent).toBe(zh.discussSamples)
  expect(dialog().textContent).not.toContain(zh.duplicate)
  expect(replace).not.toHaveBeenCalled()
  expect(confirm).not.toHaveBeenCalled()
  expect(dialog().textContent).toContain(zh.discussErrorsPrompt)
  expect(dialog().textContent).toContain(zh.discussSamplesPrompt)
  click(dialog(), zh.materialReplace)
  expect(replace).toHaveBeenCalledOnce()
  expect(confirm).not.toHaveBeenCalled()
  expect(dialog().textContent).toContain(zh.draftBlocked)
  expect(dialog().querySelector('[aria-pressed]')).toBeNull()
  act(() => { dialog().querySelector<HTMLButtonElement>('[aria-label="' + zh.cancel + '"]')!.click() })
  click(container, zh.discussSamples)
  click(dialog(), zh.materialKeepBoth)
  expect(confirm).toHaveBeenCalledOnce()
  expect(replace).toHaveBeenCalledOnce()
})

it('enters a historical professional result from chat and keeps its exact origin on the graph', async () => {
  const { reveal, draft } = open({ sessionId, occurrence: start, kind: 'run' })
  const selected = container.querySelector('article[data-kind=run]')!
  expect(container.querySelectorAll('.react-flow__node')).toHaveLength(3)
  expect(container.querySelectorAll('article')).toHaveLength(1)
  expect(container.textContent).not.toMatch(/版本|第 .+ 版|调整整体方案|手动排列/u)
  await act(async () => { click(selected, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(start, 'run', expect.any(AbortSignal))
  click(container, zh.branchHere)
  expect(draft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ quote: artifactReference(start, 'run') }))
})

it('keeps the selected saved proposal visible when another decision is saved and hides a revoked one', () => {
  const id = 'original' as SavedProposal['versionId']
  const { publication, render, draft } = open({ sessionId, versionId: id })
  const original = { versionId: id, proposalId: 'primary', parent: null, revision: 1, choices: { goal: 'Initial goal' } } as SavedProposal
  publication.versions = [original, { ...original, parent: id, revision: 2, versionId: 'later' as typeof id, choices: { goal: 'New goal' } }]
  render()
  expect(container.querySelector('article')?.textContent).toContain('Initial goal')
  expect(container.querySelector('article')?.textContent).not.toContain('New goal')
  expect(container.querySelector('article [aria-haspopup=menu]')).toBeNull()
  publication.versions = publication.versions.slice(1)
  render()
  expect(container.textContent).toContain(zh.canvasMissing)
  expect(container.querySelector('article')).toBeNull()
  expect(draft).not.toHaveBeenCalled()
})

it('does not infer the latest decision from an expired lookup with the same name', () => {
  const prior = { ...occurrence(59, ['plan']), target: { ownerId: sessionId, version: 1, itemId: reportItem } }
  const { publication, render, draft } = open({ sessionId, occurrence: prior, kind: 'plan' })
  const address = artifactAddress(sessionId, 1, prior.resultSeq, publication.stamp)
  const input = { id: reportItem, version: 1, title: 'Samples', question: 'Which source?', files: [], missing: [],
    dependsOn: [], deliverable: 'proposal', status: 'proposed', selected: false } as const
  publication.snapshot = () => ({ state: 'empty', plan: { ownerId: sessionId, goal: 'Check', revision: 2,
    items: [{ ...input, version: 2, question: 'What changed?' }, input], changedIds: [reportItem] } })
  publication.retained.set(address, [prior])
  render()
  const active = () => container.querySelector('[aria-current="true"]')
  expect(active()?.textContent).toContain('Which source?')
  expect(active()?.textContent).not.toContain('What changed?')
  expect(container.querySelector('strong[aria-live="polite"]')?.textContent).toContain('Which source?')
  publication.retained.set(address, [{ ...prior, target: { ...prior.target, version: 2 } }])
  render()
  expect(container.textContent).toContain(zh.canvasMissing)
  expect(active()).toBeNull()
  expect(container.textContent).not.toContain('What changed?')
  expect(draft).not.toHaveBeenCalled()
})

it('resolves the selected side of a sent comparison and fails closed on a missing input', async () => {
  const citation = { messageId: 'msg', turnSeq: 46, messageSeq: 47 } as NonNullable<ArtifactOccurrence['citation']>
  const research = { token: artifactReference(start, 'run'), resultSeq: start.resultSeq, kind: 'run' } as const
  const { publication, render, reveal } = open({ sessionId, research, citation })
  expect(container.querySelector('article[data-kind=run]')).toBeTruthy()
  await act(async () => { click(container, zh.linkedMessage) })
  expect(reveal).toHaveBeenCalledWith(citation, expect.any(AbortSignal))
  publication.retained.set(artifactAddress(sessionId, 1, start.resultSeq, publication.stamp), [checked])
  render()
  expect(container.textContent).toContain(zh.canvasMissing)
  expect(container.querySelector('article')).toBeNull()
})

it('warns when an explicit source or a pinned comparison disappears', () => {
  const { publication, render, draft } = open()
  const input = { id: reportItem, version: 1, title: 'Evidence', question: 'What matters?', files: [], missing: [],
    dependsOn: [], deliverable: 'proposal', status: 'proposed', selected: false } as const
  const revised = { ...input, version: 2, title: 'Finding', sources: [{ ...input, relation: 'revise', role: 'base' }] } as const
  const items = [revised, input]
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [])
  publication.snapshot = () => ({ state: 'empty', plan: { ownerId: sessionId, goal: 'Check', revision: items.length, items: [...items] } })
  render()
  const node = (id: string) => container.querySelector<HTMLElement>('[data-id="' + id + '"]')!
  act(() => { node('compare@1').click() })
  click(container, zh.compareHere)
  act(() => { node('compare@2').click() })
  items.pop()
  render()
  expect(container.textContent).toContain(zh.missingSource)
  expect(container.textContent).toContain(zh.canvasMissing)
  expect(container.textContent).not.toContain(zh.comparePreview)
  click(container, zh.cancelCompare)
  expect(draft).not.toHaveBeenCalled()
})

it('shows a completed baseline in the open detail and card without a second tool call and preserves the launch record', async () => {
  const { render, publication, reveal } = openReceipts()
  publication.reports = [launch]
  render()
  click(container, zh.canvasDetail)
  expect(container.textContent).toContain(zh.pendingWork)
  publication.reports = [receipt, launch]
  publication.current = { ...record, revision: record.revision + 1 }
  render()
  expect(container.textContent).toContain('4,148 / 16,000')
  click(container, zh.canvasOriginal)
  expect(container.textContent).toContain(zh.pendingWork)
  expect(container.textContent).not.toContain('4,148')
  click(container, zh.canvasFinished)
  expect(container.textContent).toContain('4,148 / 16,000')
  click(container, zh.canvasBack)
  expect(container.querySelectorAll('article')).toHaveLength(1)
  expect(container.textContent).toContain('4148')
  expect(container.textContent).toContain('25.9%')
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(submittedReport, 'report', expect.any(AbortSignal))
})

it.each([380, 740])('reads nearby receipts only and retains a live run among 17 cards at %i px', width => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width)
  type Change = { target: Element; isIntersecting: boolean }
  const targets = new Set<Element>()
  let intersect: (entries: Change[]) => void
  vi.stubGlobal('IntersectionObserver', class {
    constructor(notify: typeof intersect) { intersect = notify }
    observe(element: Element) { targets.add(element) }
    disconnect() { targets.clear() }
  })
  const tracking: { current: Partial<EidolonTrainingRunDetail> } = { current: { status: 'active', stage: 'training' } }
  const { publication, render, read } = openReceipts(undefined, false, tracking)
  publication.other = briefs
  read.mockClear()
  render()
  const cards = [...container.querySelectorAll('article')]
  const run = cards.at(-1)!
  expect(cards).toHaveLength(17)
  expect(targets.size).toBe(17)
  const reads = () => read.mock.calls.filter(([address]) => address.includes('eidolon-training/'))
  expect(reads()).toHaveLength(0)
  act(() => { intersect([{ target: cards[0]!, isIntersecting: true }]) })
  expect(reads()).toHaveLength(1)
  expect(run.dataset.kind).toBe('run')
})

it('does not recapture focus from Chat when the same requested source reloads', () => {
  const { render, publication } = openReceipts({ sessionId, occurrence: start, kind: 'run' })
  expect(document.activeElement?.tagName).not.toBe('ARTICLE')
  const chat = document.createElement('textarea')
  container.append(chat)
  chat.focus()
  publication.loading.add(artifactAddress(sessionId, 1, start.resultSeq, publication.stamp))
  render()
  publication.loading.clear()
  render()
  expect(document.activeElement).toBe(chat)
})

it.each(['access change', 'switch'])('preserves the selected row and focus through a new receipt until %s', reason => {
  const { publication, render, read, appendFeedback } = openReceipts()
  publication.examples = true
  click(container.querySelectorAll('article')[1]!, zh.canvasDetail)
  click(container, zh.showErrors)
  const row = container.querySelector<HTMLInputElement>('input[type=checkbox]')!
  act(() => { row.click() })
  const prompt = row
  prompt.focus()
  expect(row.checked).toBe(true)
  const addresses = () => read.mock.calls.map(([address]) => address)
  const pinned = addresses().find(address => address.includes('/commit/' + done.commitId))!
  expect(pinned).toBeDefined()
  const index = artifactAddress(sessionId, 1, undefined, publication.stamp)
  publication.current = { ...record, revision: record.revision + 1 }
  publication.stamp++
  const next = artifactAddress(sessionId, 1, undefined, publication.stamp)
  publication.loading.add(next)
  read.mockClear()
  render()
  expect(addresses()).toContain(index)
  expect(addresses()).toContain(pinned)
  expect(document.activeElement).toBe(prompt)
  expect(row.isConnected && row.checked).toBe(true)
  publication.loading.clear()
  render()
  expect(document.activeElement).toBe(prompt)
  expect(container.textContent).toContain(zh.errorNoExamples)
  if (reason === 'access change') {
    publication.current = { ...record, ownerId: 'other' as SessionId }
    render()
    publication.current = record
    render()
  } else {
    const other = 'main/2' as SessionId
    publication.current = { ...record, ownerId: other }
    render(other)
  }
  expect(prompt.isConnected).toBe(false)
  expect(container.textContent).not.toContain('Pinned row 177')
  expect(container.textContent).not.toContain(zh.errorNoExamples)
  expect(appendFeedback).not.toHaveBeenCalled()
})

it('keeps one live card and focus while receipts update, then shows the same measured points in details', () => {
  const tracking: { current: Partial<EidolonTrainingRunDetail> } = { current: { status: 'active', stage: 'queued' } }
  const { render, draft } = openReceipts(undefined, false, tracking)
  const card = container.querySelector('article')!
  expect(card.textContent).toContain(zh.queued)
  expect(card.textContent).toContain(zh.iterationProgress)
  expect(card.textContent).not.toContain(zh.iterationRun)
  tracking.current = { status: 'active', stage: 'submitting' }
  render()
  expect(card.textContent).toContain(zh.submitting)
  expect(card.textContent).not.toContain(zh.trainingWait)
  tracking.current = { status: 'pending' }
  render()
  expect(card.textContent).toContain(zh.pendingHint)
  expect(card.textContent).not.toContain(zh.reviewResults)
  expect(card.querySelector('svg[role="img"]')).toBeNull()
  const handle = card.querySelector('button')!
  act(() => { handle.focus() })
  const curve = { total: 10, points: [{ step: 1, loss: 1.25 }, { step: 4, loss: 0.5 }] }
  tracking.current = { status: 'active', stage: 'training', curve, seconds: 12 }
  render()
  expect(card.textContent).toContain('第 4 / 10 步')
  expect(card.textContent).toContain('12 秒')
  expect(card.querySelector('svg[role="img"]')?.getAttribute('aria-label')).toContain('第 4 步为 0.5')
  expect(card.querySelector('polyline')?.getAttribute('points')).toMatch(/^5,5 95,/u)
  tracking.current = { status: 'pending', stage: 'unreachable', curve, seconds: 12 }
  render()
  expect(card.textContent).toContain(zh.unreachable)
  expect(card.textContent).toContain('0.5')
  tracking.current = { status: 'done', seconds: 28, curve: { total: 10, points: [...curve.points, { step: 10, loss: 0.16 }] } }
  render()
  expect(container.querySelectorAll('article')).toHaveLength(1)
  expect(document.activeElement).toBe(handle)
  expect(card.textContent).toContain(zh.iterationRun)
  expect(card.textContent).not.toContain(zh.iterationProgress)
  expect(card.textContent).toContain('第 10 / 10 步')
  expect(card.textContent).toContain(zh.done)
  click(card, zh.canvasDetail)
  expect(container.textContent).toContain('批次损失 0.16')
  expect(draft).not.toHaveBeenCalled()
})

it('previews a check of the original pending order in Runs and Overview without submitting or changing the draft on cancel', () => {
  const tracking: { current: Partial<EidolonTrainingRunDetail> } = { current: { status: 'pending', canCheckProgress: true } }
  const { render, draft } = openReceipts(undefined, false, tracking)
  const confirm = vi.fn(() => 'added' as const)
  draft.mockImplementation(prompt => ({ prompt, confirm }))
  click(container, zh.canvasDetail)
  expect(container.textContent).toContain(zh.pendingHint)
  const check = [...container.querySelectorAll('button')].find(node => node.textContent === zh.askProgress)!
  act(() => { check.focus() })
  tracking.current = { ...tracking.current, stage: 'unreachable' }
  render()
  expect(document.activeElement).toBe(check)
  expect(container.textContent).toContain(zh.unreachable)
  expect(draft).not.toHaveBeenCalled()
  click(container, zh.askProgress)
  const prompt = zh.askProgressPrompt.replace('{version}', '1').replace('{run}', 'run-1')
  expect(draft).toHaveBeenCalledWith(prompt, { address: expect.stringMatching(/\/1\/run-1$/u), ownerId: record.ownerId, target })
  expect(page.current!.document.body.textContent).toContain('只恢复对这次调用的跟踪')
  expect(page.current!.document.body.textContent).toContain('不要重新提交训练')
  click(page.current!.document, zh.cancel)
  expect(confirm).not.toHaveBeenCalled()
  click(container, zh.sectionOverview)
  click(container, zh.askProgress)
  expect(draft.mock.calls[1]).toEqual(draft.mock.calls[0])
  click(page.current!.document, zh.append)
  expect(confirm).toHaveBeenCalledTimes(1)
  tracking.current = { status: 'active', stage: 'training' }
  render()
  expect(container.textContent).not.toContain(zh.askProgress)
  click(container, zh.sectionExperiments)
  expect(container.textContent).not.toContain(zh.askProgress)
})

it('withholds the progress draft for a Session without the original order and dismisses it when access changes', () => {
  const tracking: { current: Partial<EidolonTrainingRunDetail> } = { current: { status: 'pending' } }
  const { render, publication, draft } = openReceipts(undefined, false, tracking)
  const confirm = vi.fn(() => 'added' as const)
  draft.mockImplementation(prompt => ({ prompt, confirm }))
  click(container, zh.canvasDetail)
  expect(container.textContent).not.toContain(zh.askProgress)
  click(container, zh.sectionOverview)
  expect(container.textContent).not.toContain(zh.askProgress)
  tracking.current = { status: 'pending', canCheckProgress: true }
  render()
  click(container, zh.askProgress)
  expect(page.current!.document.body.textContent).toContain(zh.draftPreview)
  publication.current = { ...record, ownerId: 'other' as SessionId }
  render()
  expect(page.current!.document.body.textContent).not.toContain(zh.draftPreview)
  expect(container.textContent).not.toContain(zh.askProgress)
  expect(confirm).not.toHaveBeenCalled()
})

it('inspects an actual optimizer step while new samples arrive and resumes following the latest loss', () => {
  const points = [{ step: 1, loss: 5.7 }, { step: 53, loss: 0.45 }, { step: 99, loss: 0.53 }]
  const tracking: { current: Partial<EidolonTrainingRunDetail> } = {
    current: { status: 'active', stage: 'training', curve: { total: 1528, points } },
  }
  const { render } = openReceipts(undefined, false, tracking)
  click(container, zh.canvasDetail)
  const slider = container.querySelector<HTMLInputElement>('input[type=range]')!
  expect(slider.getAttribute('aria-valuetext')).toBe('第 99 / 1528 步 · 批次损失 0.53')
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '1')
    slider.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(slider.getAttribute('aria-valuetext')).toBe('第 53 / 1528 步 · 批次损失 0.45')
  tracking.current = { ...tracking.current, curve: { total: 1528, points: [...points, { step: 166, loss: 0.32 }] } }
  render()
  expect(slider.max).toBe('3')
  expect(slider.getAttribute('aria-valuetext')).toBe('第 53 / 1528 步 · 批次损失 0.45')
  click(container, zh.trainingLatest)
  expect(slider.getAttribute('aria-valuetext')).toBe('第 166 / 1528 步 · 批次损失 0.32')
})

it('opens the completed self-test directly from one tracked run without a status turn', () => {
  const { read, draft } = openReceipts(undefined, false, { current: { status: 'done' } })
  expect(container.querySelectorAll('article')).toHaveLength(1)
  click(container.querySelector('article')!, zh.reviewResults)
  click(container, zh.showErrors)
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/run-1/0/' + done.commitId))
  expect(draft).not.toHaveBeenCalled()
})

it('keeps reviewed rows on their completion when a later revision arrives and checks the current link', async () => {
  const { publication, render, appendFeedback } = openReceipts(undefined, false, { current: { status: 'done' } })
  publication.examples = true
  click(container.querySelector('article')!, zh.reviewResults)
  click(container, zh.showErrors)
  const row = container.querySelector<HTMLInputElement>('input[type=checkbox]')!
  act(() => { row.click() })
  publication.current = { ...record, revision: record.revision + 1 }
  publication.loading.add(historyAddress(sessionId, publication.current))
  publication.stamp++
  render()
  expect(row.isConnected && row.checked).toBe(true)
  await act(async () => { click(container, zh.append) })
  expect(appendFeedback).toHaveBeenCalledWith(expect.objectContaining({
    target: { ...target, commitId: done.commitId },
    origin: { record: publication.current, occurrence: start, kind: 'run', runEnd: done.commitId },
    selected: [{ row: 177, offset: 0 }],
  }))
})

it('resolves run citations to their completed self-test and reveals the exact question', async () => {
  const occurrence = { ...start, citation: { messageSeq: 89, messageId: 'question', turnSeq: 88 } } as ArtifactOccurrence
  const error = { row: 47, offset: 10 }
  const { read, reveal } = open({ sessionId, occurrence, kind: 'run', error }, false, { current: { status: 'done' } })
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/run-1/10/' + done.commitId))
  expect(document.activeElement?.textContent).toContain('Review excerpt')
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(occurrence, 'run', expect.any(AbortSignal))
})

it('blocks cited examples when a run has no confirmed completion', () => {
  const occurrence = { ...start, citation: { messageSeq: 89, messageId: 'question', turnSeq: 88 } } as ArtifactOccurrence
  const { read } = open({ sessionId, occurrence, kind: 'run', error: { row: 47, offset: 10 } }, false, { current: { status: 'active' } })
  expect(container.textContent).toContain(zh.errorExpired)
  expect(read).not.toHaveBeenCalledWith(expect.stringContaining('eidolon-training-errors'))
})

it('shows distinct held-out and internal metrics, a read-only list and quote-only interaction', async () => {
  const { draft } = openReceipts()
  const cards = [...container.querySelectorAll('article')]
  expect(cards.map(node => node.querySelector('h3')?.textContent)).toEqual([zh.canvasRun, zh.canvasScore, zh.independentAssessment])
  expect(cards[2]!.textContent).toContain('29 → 2减少 27 条')
  expect(cards[2]!.textContent).toContain('1 → 2增加 1 条')
  expect(cards[1]!.textContent).toContain('83')
  expect(cards[1]!.textContent).not.toContain(zh.independentAssessment)
  await act(async () => {
    cards[0]!.querySelector('h3')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  })
  expect(container.querySelectorAll('article')).toHaveLength(3)
  expect(draft).not.toHaveBeenCalled()
  act(() => { cards[1]!.querySelector<HTMLButtonElement>('button[aria-label="' + zh.canvasQuote + '"]')!.click() })
  expect(draft).toHaveBeenCalledWith('', expect.objectContaining({
    quote: expect.stringContaining(artifactReference(checked, 'evaluation') + '\n'), target,
  }))
})

it('returns to the exact historical call selected in chat and never starts a draft by browsing', async () => {
  const { reveal, draft } = openReceipts({ sessionId, occurrence: start, kind: 'run' })
  const card = container.querySelector('article')!
  expect(card.getAttribute('data-selected')).toBe('true')
  expect(card.textContent).toContain(zh.done)
  expect(card.textContent).toContain(zh.iterationRun)
  expect(card.textContent).not.toContain(zh.iterationProgress)
  click(card, zh.iterationRun)
  const dialog = page.current!.document.querySelector('[role="dialog"]')!
  expect(dialog.querySelector('blockquote')!.textContent).toContain('自测错例')
  click(dialog, zh.cancel)
  await act(async () => { click(card, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(start, 'run', expect.any(AbortSignal))
  expect(draft).not.toHaveBeenCalled()
})

it.each([checked, afterVerification, start])('opens the original completion from run message $resultSeq after multiple reads and a retest', async source => {
  expect(afterVerification.kinds).toEqual(['run', 'evaluation'])
  const { read, reveal, publication, appendFeedback } = openReceipts(source === checked ? undefined : { sessionId, occurrence: source, kind: 'run' })
  publication.examples = true
  const card = container.querySelector('article')!
  expect(container.querySelectorAll('article')).toHaveLength(3)
  if (source === start) {
    expect(card.textContent).not.toContain(zh.pendingHint)
    expect(card.textContent).toContain(zh.done)
  }
  read.mockClear()
  click(card, zh.reviewResults)
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/commit/' + done.commitId))
  expect(read).not.toHaveBeenCalledWith(expect.stringContaining('/commit/' + test.commitId))
  click(container, zh.showErrors)
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/run-1/0/' + done.commitId))
  act(() => { container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click() })
  await act(async () => { click(container, zh.append) })
  expect(appendFeedback).toHaveBeenCalledWith(expect.objectContaining({
    target: { ...target, commitId: done.commitId },
    origin: { record, occurrence: source, kind: 'run', runEnd: done.commitId },
  }))
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(source, 'run', expect.any(AbortSignal))
  click(container, zh.openRetest)
  expect(container.textContent).not.toContain(zh.showErrors)
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(test, 'evaluation', expect.any(AbortSignal))
})

it('returns from internal scores to the status call and from the retest to the verification call at the same commit', async () => {
  const { reveal, read, publication, appendFeedback } = openReceipts({ sessionId, occurrence: checked, kind: 'evaluation' })
  const internal = container.querySelector('article[data-selected=true]')!
  expect(internal.querySelector('h3')?.textContent).toEqual(zh.canvasScore)
  publication.examples = true
  click(internal, zh.canvasDetail)
  click(container, zh.showErrors)
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/run-1/0/' + done.commitId))
  act(() => { container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click() })
  await act(async () => { click(container, zh.append) })
  expect(appendFeedback).toHaveBeenCalledWith(expect.objectContaining({
    origin: { record, occurrence: checked, kind: 'evaluation', runEnd: done.commitId },
  }))
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(checked, 'evaluation', expect.any(AbortSignal))
  click(container, zh.canvasBack)
  const independent = [...container.querySelectorAll('article')].find(card => card.querySelector('h3')?.textContent === zh.independentAssessment)!
  click(independent, zh.canvasDetail)
  expect(container.textContent).not.toContain(zh.showErrors)
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(test, 'evaluation', expect.any(AbortSignal))
})

it('loads self-test errors on request from internal acceptance only and keeps independent reports aggregate-only', () => {
  const { read, draft } = openReceipts()
  const pages = () => read.mock.calls.filter(([address]) => address.startsWith('dsh-resource://eidolon-training-errors/'))
  click(container.querySelectorAll('article')[2]!, zh.canvasDetail)
  expect(container.textContent).not.toContain(zh.showErrors)
  click(container, zh.canvasBack)
  click(container.querySelectorAll('article')[1]!, zh.canvasDetail)
  expect(pages()).toHaveLength(0)
  click(container, zh.showErrors)
  expect(pages().length).toBeGreaterThan(0)
  expect(container.textContent).toContain(zh.noErrors)
  expect(draft).not.toHaveBeenCalled()
})

it('moves between published assessments of one run and returns to the corresponding message each time', async () => {
  const { publication, render, reveal, draft } = openReceipts({ sessionId, occurrence: checked, kind: 'evaluation' })
  publication.other = [second]
  render()
  click(container.querySelector('article[data-selected=true]')!, zh.canvasDetail)
  expect(container.textContent).toContain(zh.showErrors)
  click(container, zh.openRetest)
  expect(container.textContent).not.toContain(zh.showErrors)
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(test, 'evaluation', expect.any(AbortSignal))
  click(container, zh.openAcceptance)
  expect(container.textContent).toContain(zh.showErrors)
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(checked, 'evaluation', expect.any(AbortSignal))
  expect(draft).not.toHaveBeenCalled()
})

it('never offers another run’s internal results as the source of a retest', () => {
  const { publication, render } = openReceipts()
  publication.other = [second]
  publication.snapshot = address => result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  expect(container.textContent).toContain(zh.independentAssessment)
  expect(container.textContent).not.toContain(zh.openAcceptance)
})

it('links a newly published retest from training without interrupting the self-test or changing its chat source', async () => {
  const { publication, render, reveal, draft, appendFeedback } = openReceipts(undefined, false, { current: { status: 'done' } })
  publication.stamp = start.resultSeq
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [start])
  publication.examples = true
  render()
  click(container, zh.reviewResults)
  click(container, zh.showErrors)
  const row = container.querySelector<HTMLInputElement>('input[type=checkbox]')!
  act(() => { row.click() })
  const editor = row
  editor.focus()
  expect(container.textContent).not.toContain(zh.openRetest)
  publication.stamp = test.resultSeq
  const latest = artifactAddress(sessionId, 1, undefined, publication.stamp)
  publication.loading.add(latest)
  publication.other = [test]
  render()
  expect(container.textContent).not.toContain(zh.openRetest)
  publication.loading.clear()
  render()
  expect(container.textContent).toContain(zh.openRetest)
  expect(row.isConnected && row.checked).toBe(true)
  expect(document.activeElement).toBe(editor)
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(start, 'run', expect.any(AbortSignal))
  click(container, zh.openRetest)
  expect(container.textContent).toContain(zh.independentAssessment)
  expect(container.textContent).not.toContain(zh.showErrors)
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(test, 'evaluation', expect.any(AbortSignal))
  expect(draft).not.toHaveBeenCalled()
  expect(appendFeedback).not.toHaveBeenCalled()
})

it('offers no training shortcut for a retest from another record, version or run', () => {
  const { publication, render } = openReceipts(undefined, false, { current: { status: 'done' } })
  publication.other = [
    { ...test, target: { ...target, ownerId: '00000000-0000-4000-8000-000000000002' as TrainingHead['ownerId'] } },
    { ...test, target: { ...target, version: 2 } },
    { ...test, target: { ...target, runId: 'run-2' } },
  ]
  render()
  click(container, zh.reviewResults)
  expect(container.textContent).toContain(zh.showErrors)
  expect(container.textContent).not.toContain(zh.openRetest)
})

type Receipt = NonNullable<LearningSummary['delivery']>
const deploy = occurrence(35, ['delivery'])
const use = occurrence(38, ['delivery'])
const served: Receipt = { run: 'run-1', action: 'deploy', name: 'private-test', rows: 2, state: 'ready', at: '2026-12-21T11:15:00Z' }
const stopped: Receipt = { ...served, state: 'stopped', action: 'stop', rows: 0, at: '2026-12-21T11:18:00Z' }
const second = { ...test, ...occurrence(42, ['evaluation']), target: { ...target, runId: 'run-2', version: 2 } }

function result(version: 1 | 2, delivery?: Receipt, key = 'same') {
  const first = version === 1
  const run = first ? 'run-1' : 'run-2'
  const learning: LearningSummary = {
    model: 'teacher', sourceDigest: 'data', callDigest: 'call', canDeliver: true,
    ...delivery && { delivery },
    evaluation: {
      run, weights: 'weights-' + version, inference: 'input', scoring: 'scores-' + version,
      matched: 100, rows: 120, whole: { baseline: 17, candidate: first ? 8 : 5 }, fields: [],
      critical: { eligible: 40, baseline: 1, candidate: first ? 2 : 3 }, verdict: 'passed',
    },
  }
  const runs = [2, 1].map(number => ({
    id: 'run-' + number, version: number, created: served.at, status: 'done' as const,
  }))
  const score = { rows: 100, of: 100, errors: 2, value: 2, metric: 'wrong', verdict: 'met', limits: [] } as const
  return {
    state: 'ready', learning, runs, record: {
      id: record.ownerId, version, latestVersion: 2, standardVersion: 1, versions: [2, 1], goal: 'Triage',
      train: 640, dev: 100, test: 100, ...!first && { basedOn: 1, sourceRun: 'run-1' },
    },
    selected: {
      id: run, version, status: 'done', created: served.at, minutes: 3, gpus: 1, memoryGiB: 16, comparisonKey: key,
      acceptance: score, selfTest: score, adjustments: ['instruction'],
    },
  } as const satisfies EidolonTrainingSnapshot
}

it('shows receipts in publication order with no inferred stage or grouping controls', () => {
  const { publication, render, draft } = openReceipts()
  const prepared = { ...occurrence(3, ['data', 'brief']), target: { ownerId: sessionId, version: 1 } }
  const stop = occurrence(49, ['delivery'])
  publication.stamp = 49
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [stop, second, done, start, prepared])
  publication.snapshot = address => address.includes(stop.commitId) ? result(1, stopped) : result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  expect([...container.querySelectorAll('article')].map(row => row.dataset.kind))
    .toEqual(['delivery', 'evaluation', 'run', 'evaluation', 'data', 'brief'])
  expect(container.querySelector('h2')).toBeNull()
  expect(draft).not.toHaveBeenCalled()
})

it('keeps a data receipt pinned even with just one run and preserves the original chat link', () => {
  const { publication, render, reveal, draft } = openReceipts()
  const data = { ...occurrence(4, ['data']), target: { ownerId: sessionId, version: 1 } }
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [done, start, data])
  publication.snapshot = () => result(1)
  render()
  click(container.querySelector('article[data-kind="data"]')!, zh.canvasDetail)
  expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(zh.sectionData)
  click(container, zh.canvasReveal)
  expect(reveal).toHaveBeenCalledWith(data, 'data', expect.anything())
  expect(draft).not.toHaveBeenCalled()
})

it('leaves an unbound data record at its own commit when two runs share a version', () => {
  const { publication, render, read } = openReceipts()
  const data = { ...occurrence(4, ['data']), target: { ownerId: sessionId, version: 1 } }
  const other = { ...occurrence(20, ['run']), target: { ...target, runId: 'run-2' } }
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [other, done, start, data])
  publication.snapshot = () => result(1)
  render()
  read.mockClear()
  click(container.querySelector('article[data-kind="data"]')!, zh.canvasDetail)
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/commit/' + data.commitId + '/1'))
  expect(read).not.toHaveBeenCalledWith(expect.stringMatching(/\/1\/run-[12]$/u))
})

it('reads a published plan without a result message and restores navigation when that message arrives', () => {
  const { publication, render, draft, reveal } = open()
  const address = artifactAddress(sessionId, 1, undefined, publication.stamp)
  publication.retained.set(address, [])
  publication.snapshot = () => ({ state: 'empty', plan: {
    ownerId: sessionId, goal: 'Design a replication', revision: 1, changedIds: [reportItem],
    items: [{ id: reportItem, version: 1, title: 'Replication protocol', question: 'What is comparable?',
      files: [], dependsOn: [], missing: ['Independent test set'], deliverable: 'proposal', selected: false, status: 'proposed' }],
  } })
  render()
  expect(container.textContent).toContain('Replication protocol')
  expect(container.textContent).toContain('Independent test set')
  expect(container.textContent).toContain(zh.recordWithoutMessage)
  expect(container.textContent).not.toContain(zh.canvasEmpty)
  expect(container.textContent).not.toContain(zh.canvasReveal)
  publication.retained.set(address, [{ ...occurrence(16, ['plan']), target: { ownerId: sessionId, version: 1, plan: true } }])
  render()
  expect(container.textContent).not.toContain(zh.recordWithoutMessage)
  click(container, zh.inspectRecords)
  expect(container.querySelectorAll('article[data-kind="plan"]')).toHaveLength(1)
  expect(draft).not.toHaveBeenCalled()
  expect(reveal).not.toHaveBeenCalled()
})

it('shows the new research decision and its pinned input on a plan card without a classifier record', () => {
  const { publication, render, draft } = openReceipts()
  const current: ArtifactOccurrence = { ...occurrence(16, ['plan']), target: { ownerId: sessionId, version: 2, plan: true } }
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [current])
  const original = {
    id: reportItem, version: 1, title: 'Original inputs', question: 'What is covered?',
    files: [], dependsOn: [], missing: [], deliverable: 'proposal', selected: false, status: 'proposed',
  } as const
  publication.snapshot = () => ({ state: 'empty', plan: {
    ownerId: sessionId, goal: 'Evaluate two models', revision: 2, changedIds: [reportItem],
    items: [{ ...original, version: 2, title: 'Annotated inputs', missing: ['Independent test set'],
      sources: [{ id: reportItem, version: 1, role: 'labels', relation: 'revise' }] }, original],
  } })
  render()
  const card = container.querySelector('article[data-kind="plan"]')
  expect(card?.textContent).toContain('Annotated inputs')
  expect(card?.textContent).toContain(zh.guideGap.replace('{items}', 'Independent test set'))
  expect(card?.textContent).toContain('修订自 · labels · Original inputs')
  expect(card?.textContent).toContain(zh.researchProposal)
  expect(container.querySelector('article[data-kind="run"]')).toBeNull()
  expect(draft).not.toHaveBeenCalled()
})

it('keeps the chosen review across loading and new evidence, and opens chat destinations on the map', () => {
  const { publication, render, draft } = open()
  const input = { id: reportItem, version: 1, title: 'Compare queues', question: 'Which policy shortens waiting?',
    files: [], missing: [], dependsOn: [], deliverable: 'proposal', status: 'proposed', selected: false } as const
  const check = { id: 'counts' as EidolonWorkId, version: 1, title: 'Recorded wait', digest: 'c'.repeat(64),
    measurements: [{ name: 'rows', value: 10 }] }
  const result = { ...input, id: 'result' as EidolonWorkId, title: 'Limited coverage',
    sources: [{ id: check.id, version: 1, relation: 'use', role: 'Checked rows' }],
    decision: { action: 'stop', conclusion: 'Only daytime records were checked.', uncertainty: 'Night queues are unknown.' },
  } as const
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [])
  publication.snapshot = () => ({ state: 'empty', plan: { ownerId: sessionId, goal: 'Reduce waits', revision: 1, items: [input] } })
  render()
  const selectedTab = () => container.querySelector('[role=tab][aria-selected=true]')?.textContent
  click(container, zh.studyReview)
  expect(selectedTab()).toBe(zh.studyReview)
  publication.loading.add(stateAddress(sessionId))
  render()
  expect(container.textContent).not.toContain(input.question)
  publication.loading.clear()
  publication.current = { ...record, revision: record.revision + 1 }
  const address = artifactAddress(sessionId, 1, undefined, ++publication.stamp)
  publication.loading.add(address)
  render()
  expect(selectedTab()).toBeUndefined()
  publication.loading.clear()
  publication.retained.set(address, [])
  publication.snapshot = () => ({ state: 'empty', plan: { ownerId: sessionId, goal: 'Reduce waits', revision: 2,
    items: [input, result], observations: [check], changedIds: [result.id] } })
  render()
  expect(selectedTab()).toBe(zh.studyReview)
  const review = container.querySelector('[role=tabpanel]:not([hidden])')!
  expect(review.textContent).toContain(result.decision.conclusion)
  const finding = [...review.querySelectorAll('button')].find(button => button.textContent?.includes(result.title))!
  act(() => { finding.click() })
  click(review, zh.studyCheck)
  expect(selectedTab()).toBe(zh.studyMap)
  expect(container.querySelector('[aria-current=true]')?.textContent).toContain(check.title)
  click(container, zh.studyReview)
  publication.navigation = { revision: 2, params: { sessionId, research: { key: 'compare@1' },
    citation: { messageId: 'msg', turnSeq: 46, messageSeq: 47 } as NonNullable<ArtifactOccurrence['citation']> } }
  render()
  expect(selectedTab()).toBe(zh.studyMap)
  expect(container.querySelector('[aria-current=true]')?.textContent).toContain(input.title)
  click(container, zh.studyReview)
  const previous = publication.navigation
  const other = 'main/2' as SessionId
  publication.navigation = { revision: previous.revision, params: undefined }
  publication.current = { ...record, ownerId: other }
  publication.retained.set(artifactAddress(other, 1, undefined, publication.stamp), [])
  const otherInput = { ...input, title: 'Separate study' }
  publication.snapshot = () => ({ state: 'empty', plan: { ownerId: other, goal: 'Other goal', revision: 1, items: [otherInput] } })
  render(other)
  expect(selectedTab()).toBe(zh.studyMap)
  expect(container.textContent).toContain(otherInput.title)
  expect(container.textContent).not.toContain(input.title)
  publication.navigation = { revision: 3, params: previous.params }
  render(other)
  expect(container.textContent).toContain(zh.mismatch)
  expect(selectedTab()).toBeUndefined()
  expect(container.textContent).not.toContain(result.decision.conclusion)
  expect(draft).not.toHaveBeenCalled()
})

it('restores only live versions of open judgments after the board unloads and a new goal receives a finding', () => {
  const { publication, render, draft } = open()
  const address = artifactAddress(sessionId, 1, undefined, publication.stamp)
  publication.retained.set(address, [])
  const input = { id: reportItem, version: 2, title: 'Scope', question: 'Which records count?', criteria: 'Available rows',
    files: [], missing: [], dependsOn: [], deliverable: 'proposal', status: 'proposed', selected: false } as const
  const old = { ...input, id: 'timing' as EidolonWorkId, version: 1, title: 'Waiting time', criteria: 'Same period',
    decision: { action: 'stop', conclusion: 'The sample covers weekdays.', uncertainty: 'Weekends were not measured.' } } as const
  const current = { ...old, id: 'cost' as EidolonWorkId, title: 'Cost estimate',
    decision: { action: 'stop', conclusion: 'The storage costs vary.', uncertainty: 'No seasonal data.' } } as const
  const plan = { ownerId: sessionId, goal: 'Reduce costs', revision: 3, items: [input, old], origins: [
    { id: old.id, version: 1, revision: 2, originalGoal: 'Reduce waiting' }, { id: input.id, version: 2, revision: 3 },
  ] }
  publication.snapshot = () => ({ state: 'empty', plan })
  render()
  click(container, zh.studyReview)
  const panel = () => container.querySelector('[role=tabpanel]:not([hidden])')!
  const toggle = (name: string) => act(() => {
    Array.from(panel().querySelectorAll<HTMLButtonElement>('button[aria-expanded]')).find(button => button.textContent?.includes(name))!.click()
  })
  toggle(old.title)
  toggle(input.title)
  expect(panel().textContent).toContain(old.decision.uncertainty)
  publication.loading.add(stateAddress(sessionId))
  render()
  expect(container.textContent).not.toContain(old.decision.conclusion)
  publication.loading.clear()
  publication.current = { ...record, revision: record.revision + 1 }
  publication.snapshot = () => ({ state: 'empty', plan: { ...plan, revision: 4, items: [...plan.items, current],
    origins: [...plan.origins, { id: current.id, version: 1, revision: 4 }] } })
  render()
  expect(panel().querySelector('li')?.textContent).toContain(old.decision.uncertainty)
  expect(panel().querySelector('button[aria-pressed=true]')?.getAttribute('aria-label')).toContain('Reduce waiting')
  expect(panel().textContent).toContain(input.criteria)
  expect(panel().textContent).toContain(current.decision.conclusion)
  expect(panel().textContent).not.toContain(current.decision.uncertainty)
  act(() => { panel().querySelector<HTMLButtonElement>('button[aria-pressed=false]')!.click() })
  publication.loading.add(address)
  render()
  expect(container.textContent).not.toContain(current.decision.conclusion)
  publication.loading.clear()
  render()
  expect(panel().querySelector('li')?.textContent).toContain(current.decision.uncertainty)
  expect(panel().textContent).toContain(old.decision.uncertainty)
  publication.snapshot = () => ({ state: 'forbidden' })
  render()
  expect(container.textContent).not.toContain(old.title)
  expect(container.textContent).not.toContain(current.title)
  publication.snapshot = () => ({ state: 'empty', plan: { ...plan, items: [{ ...input, version: 3, criteria: 'Revised criteria' }] } })
  render()
  expect(panel().textContent).toContain(input.title)
  expect(panel().textContent).not.toContain('Revised criteria')
  expect(panel().textContent).not.toContain(old.decision.uncertainty)
  expect(draft).not.toHaveBeenCalled()
})

it('holds a manually selected standalone check across loading without transferring it to another navigation', () => {
  const { publication, render } = open()
  const address = artifactAddress(sessionId, 1, undefined, publication.stamp)
  publication.retained.set(address, [])
  const check = { id: 'counts' as EidolonWorkId, version: 1, title: 'Before', digest: 'c'.repeat(64),
    measurements: [{ name: 'rows', value: 10 }] }
  const later = { ...check, version: 2, title: 'After', digest: 'b'.repeat(64) }
  const plan = { ownerId: sessionId, goal: '', items: [], revision: 0, observations: [later, check] }
  publication.snapshot = () => ({ state: 'empty', plan })
  render()
  click(container, zh.studyReview)
  const selected = () => container.querySelector('section[aria-label] [role=tabpanel]:not([hidden]) button[aria-expanded=true]')
  const earlier = container.querySelector<HTMLButtonElement>('[role=tabpanel]:not([hidden]) button[aria-expanded=false]')!
  act(() => { earlier.click() })
  expect(selected()?.textContent).toContain(check.title)
  publication.loading.add(address)
  render()
  expect(container.textContent).not.toContain(check.title)
  publication.loading.clear()
  const newest = { ...check, version: 3, title: 'This week', digest: 'a'.repeat(64) }
  publication.snapshot = () => ({ state: 'empty', plan: { ...plan, observations: [newest, later, check] } })
  render()
  expect(selected()?.textContent).toContain(check.title)
  publication.navigation.revision++
  render()
  click(container, zh.studyReview)
  expect(selected()?.textContent).toContain(newest.title)
})

it('keeps a cited attempt separate from its successful retry through refresh and revocation', () => {
  const { publication, render, draft } = open()
  const current: ArtifactOccurrence = { ...occurrence(62, ['plan']), target: { ownerId: sessionId, version: 2, plan: true } }
  const address = artifactAddress(sessionId, 1, undefined, publication.stamp)
  publication.retained.set(address, [current])
  const result = { run: 'first', volume: 'remote', seconds: 10, files: [], metrics: [{ name: 'progress', value: 14 }],
    missing: ['summary'], digest: 'initial' }
  const source = {
    id: reportItem, version: 1, title: 'Run study', question: 'Repeatable?', files: ['verify.py'], dependsOn: [],
    missing: [], deliverable: 'experiment', experiment: { entry: 'verify.py', outputs: ['summary'], seconds: 30, gpus: 0 },
    status: 'done', selected: true, run: 'retry', result: { ...result, run: 'retry', digest: 'successful',
      metrics: [{ name: 'progress', value: 99 }], missing: [] },
  } as const
  const finding = {
    id: 'judgment' as EidolonWorkId, version: 1, title: 'Review first attempt', question: 'Why did it stop?',
    files: [], dependsOn: [], missing: [], deliverable: 'proposal', status: 'proposed', selected: false,
    sources: [{ id: reportItem, version: 1, role: 'earlier evidence', relation: 'use', run: 'first' }],
  } as const
  const snapshot = (include: boolean): EidolonTrainingSnapshot => ({
    state: 'empty', plan: { ownerId: sessionId, revision: 2, goal: 'Check attempts', changedIds: [finding.id],
      items: [finding, { ...source, attempts: include ? [{ run: 'first', status: 'failed', result }] : [] }] },
  } as const)
  publication.snapshot = () => snapshot(true)
  const trail = () => container.querySelector('section[aria-label="' + zh.researchProgress + '"]')!
  render()
  const button = [...trail().querySelectorAll('button')].find(node => node.textContent?.includes('earlier evidence'))!
  act(() => { button.click() })
  expect(trail().textContent).toContain('progress · 14')
  expect(trail().textContent).toContain(zh.runFailed)
  expect(trail().textContent).not.toContain('successful')
  expect(trail().textContent).not.toContain(zh.experimentRetry)
  publication.current = { ...record, revision: record.revision + 1 }
  publication.loading.add(address)
  render()
  expect(trail()).toBeNull()
  publication.loading.clear()
  render()
  expect(trail().textContent).toContain('progress · 14')
  click(trail(), zh.compareHere)
  click(trail(), zh.researchVersion)
  const failure = zh.researchAttempt.replace('{number}', '1').replace('{state}', zh.runFailed)
  const retry = zh.researchAttempt.replace('{number}', '2').replace('{state}', zh.done)
  click(trail(), retry)
  expect(trail().textContent).toContain('progress · 99')
  click(trail(), zh.comparePreview)
  expect(draft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
    attempt: 'retry', compare: expect.objectContaining({ attempt: 'first' }),
    quote: '[train_plan compare@1 run first]\n[train_plan compare@1 run retry]',
  }))
  draft.mockClear()
  click(trail(), zh.cancelCompare)
  click(trail(), zh.researchVersion)
  click(trail(), failure)
  publication.snapshot = () => snapshot(false)
  render()
  expect(container.textContent).toContain(zh.canvasMissing)
  expect(container.textContent).not.toContain('progress · 99')
  expect(container.textContent).not.toContain(zh.branchHere)
  click(container, zh.researchLatest)
  act(() => { trail().querySelector<HTMLElement>('[data-id="compare@1"]')!.click() })
  click(trail(), zh.canvasDetail)
  expect(trail().textContent).toContain('progress · 99')
  publication.snapshot = () => ({ state: 'forbidden' })
  render()
  expect(trail()).toBeNull()
  expect(container.textContent).not.toContain('progress · 99')
  expect(draft).not.toHaveBeenCalled()
})

it('selects a prior input in the graph and prepares an unsent comparison on demand', () => {
  const { publication, render, draft } = open()
  const row = { ...occurrence(62, ['plan']), target: { ownerId: sessionId, version: 2, plan: true } } as const
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [row])
  const input = { id: reportItem, version: 1, title: 'Samples', question: 'Which source?', files: [], missing: [],
    dependsOn: [], deliverable: 'proposal', status: 'proposed', selected: false } as const
  const updated = { ...input, title: 'Clean samples', version: 2,
    sources: [{ ...input, relation: 'revise', role: 'raw' }] } as const
  publication.snapshot = () => ({ state: 'empty', plan: {
    ownerId: sessionId, goal: 'Check', revision: 2, items: [updated, input], changedIds: [reportItem],
  } })
  render()
  expect(container.querySelectorAll('.react-flow__node')).toHaveLength(2)
  expect(container.textContent).not.toMatch(/第 \d+ 版|版本/u)
  click(container, zh.compareHere)
  const older = container.querySelector<HTMLElement>('[data-id="compare@1"]')!
  act(() => { older.click() })
  expect(draft).not.toHaveBeenCalled()
  expect(container.textContent).toContain('Clean samples')
  click(container, zh.comparePreview)
  expect(draft).toHaveBeenCalledWith(expect.stringContaining('Samples'), expect.objectContaining({
    quote: '[train_plan compare@2]\n[train_plan compare@1]', target: { ownerId: sessionId, itemId: reportItem, version: 1 },
    compare: expect.objectContaining({ target: { ownerId: sessionId, itemId: reportItem, version: 2 } }),
  }))
  click(container, zh.redoHere)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('重新做'), expect.objectContaining({ quote: '[train_plan compare@1]' }))
})

it('keeps an older branch selected across a long history and follows new decisions only after returning', () => {
  const { publication, render, draft, appendFeedback } = open()
  const row: ArtifactOccurrence = { ...occurrence(88, ['plan']), target: { ownerId: sessionId, version: 60, plan: true } }
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [row])
  const items = Array.from({ length: 60 }, (_, index) => ({
    id: reportItem, version: 60 - index, title: 'Revision ' + (60 - index), question: 'Evidence ' + (60 - index),
    files: [], dependsOn: [], missing: [], deliverable: 'proposal', selected: false, status: 'proposed',
    sources: index < 59 ? [{ id: reportItem, version: 59 - index, role: 'revision', relation: 'revise' as const }] : [],
  } as const))
  publication.snapshot = () => ({ state: 'empty', plan: {
    ownerId: sessionId, goal: 'Retain prior decisions', revision: items.length, items, changedIds: [reportItem],
  } })
  const trail = () => container.querySelector('section[aria-label="' + zh.researchProgress + '"]')!
  render()
  const prior = trail().querySelector<HTMLElement>('[data-id="' + reportItem + '@2"]')!
  act(() => { prior.click() })
  expect(trail().textContent).toContain('Evidence 2')
  expect(trail().textContent).not.toMatch(/第 \d+ 版|版本/u)
  items.unshift({ ...items[0]!, title: 'Revision 61', version: 61, question: 'New information' })
  publication.current = { ...record, revision: record.revision + 1 }
  render()
  expect(trail().textContent).toContain('Evidence 2')
  click(trail(), zh.researchLatest)
  expect(trail().textContent).toContain('New information')
  expect(draft).not.toHaveBeenCalled()
  expect(appendFeedback).not.toHaveBeenCalled()
})

it('renders measured program outputs and missing files without announcing a successful evaluation', () => {
  const { publication, render, draft } = openReceipts()
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [submittedReport])
  publication.snapshot = () => ({ state: 'empty', plan: {
    ownerId: sessionId, goal: 'Measure', revision: 1, changedIds: [reportItem],
    items: [{
      id: reportItem, title: 'Independent study', version: 1, question: 'How stable?',
      files: ['main.py'], dependsOn: [], missing: [], deliverable: 'experiment', selected: true, status: 'failed',
      experiment: { entry: 'main.py', seconds: 15, gpus: 0, outputs: ['metrics.json', 'checkpoint'] },
      result: { run: 'report-1', volume: 'volume', seconds: 5, files: [{ path: 'metrics.json', digest: 'abc', bytes: 43 }],
        metrics: [{ name: 'variance', value: 0.45 }], digest: 'abc', missing: ['checkpoint'] },
    }],
  } })
  render()
  const card = container.querySelector('article[data-kind="report"]')
  for (const text of ['Independent study', zh.runFailed, 'variance', '0.45', 'checkpoint']) expect(card?.textContent).toContain(text)
  expect(draft).not.toHaveBeenCalled()
})

it('shows one current task for a revised standard and keeps previous plans out of the training versions', () => {
  const { publication, render, draft } = openReceipts()
  const prior: ArtifactOccurrence = { ...occurrence(6, ['plan']), target: { ownerId: sessionId, version: 1, plan: true } }
  const current = { ...occurrence(16, ['plan']), target: { ...prior.target, version: 2 } }
  const complete = { ...occurrence(19, ['report']), target: { ownerId: sessionId, itemId: reportItem, version: 2 } }
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [complete, current, prior])
  const first = {
    id: reportItem, version: 1, title: 'Scope', question: 'How to review?', unit: 'Comment', criteria: 'Keep songs',
    files: [], dependsOn: [], missing: [], deliverable: 'standard', selected: true, status: 'done',
  } as const
  const updated = { ...first, version: 2, criteria: 'Keep songs and original videos' }
  publication.snapshot = address => ({ state: 'empty', plan: {
    ownerId: sessionId, goal: 'Find spam', revision: address.includes(prior.commitId) ? 1 : 2,
    items: address.includes(prior.commitId) ? [first] : [updated, { ...first, selected: false }],
  } })
  render()
  expect(container.querySelector('article[data-kind="report"]')?.textContent).toContain(updated.criteria)
  expect(container.querySelector('article[data-kind="plan"]')?.textContent).toContain('1 项任务')
  expect(container.querySelectorAll('article')).toHaveLength(3)
  expect(container.querySelectorAll('article[data-kind="plan"]')).toHaveLength(2)
  expect(container.querySelector('article[data-kind="run"]')).toBeNull()
  expect(draft).not.toHaveBeenCalled()
})

it('identifies each delivery by its own dated result in the receipts and research view', async () => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(380)
  const { publication, render, draft } = openReceipts()
  const trial = occurrence(33, ['delivery'])
  const stop = occurrence(40, ['delivery'])
  const records: [ArtifactOccurrence, Receipt][] = [
    [stop, stopped],
    [use, { ...served, action: 'invoke', rows: 1, at: '2026-12-21T11:17:00Z' }],
    [deploy, served],
    [trial, { ...served, action: 'trial', state: 'released', at: '2026-12-21T11:13:00Z' }],
  ]
  publication.other = records.map(([source]) => source)
  publication.snapshot = address => result(1, records.find(([source]) => address.includes(source.commitId))?.[1] ?? stopped)
  render()
  const cards = [...container.querySelectorAll('article[data-kind="delivery"]')]
  const titles = [zh.deliveryStop, zh.deliveryInvoke, zh.deliveryDeploy, zh.deliveryTrial]
  expect(cards.map(card => card.querySelector('h3')?.textContent)).toEqual(titles)
  expect(cards.map(card => card.querySelector('time')?.dateTime)).toEqual(records.map(([, receipt]) => receipt.at))
  expect(cards.map(card => card.querySelector('[data-state]')?.firstElementChild?.firstElementChild?.textContent)).toEqual([
    zh.deliveryStopped, zh.deliveryResponded, zh.deliveryResponded, zh.deliveryReleased,
  ])
  expect(cards.map(card => card.querySelector('button')?.textContent)).toEqual([
    zh.modelAndService, zh.predictionsInChat, zh.predictionsInChat, zh.predictionsInChat,
  ])
  for (const [index, card] of cards.entries()) {
    const heading = card.querySelector('h3')!
    expect(card.getAttribute('aria-labelledby')).toBe(heading.id)
    expect(container.querySelector('h2')).toBeNull()
    expect(card.querySelector('header')?.textContent).not.toContain('第 1 版')
    expect(card.textContent).not.toContain(served.name)
    expect(card.textContent).toContain([zh.stoppedRecord, zh.invocationRecord, zh.deploymentRecord, zh.trialRecord][index])
  }
  click(cards[2]!, zh.locatePoint)
  expect(container.querySelector('article time')?.getAttribute('datetime')).toBe(served.at)
  expect(draft).not.toHaveBeenCalled()
})

it('drops the action label and prediction shortcut if a refresh no longer identifies the published delivery', () => {
  const { publication, render } = openReceipts()
  publication.other = [deploy]
  publication.snapshot = () => result(1, served)
  render()
  const card = container.querySelector('article[data-kind="delivery"]')!
  expect(card.querySelector('h3')?.textContent).toBe(zh.deliveryDeploy)
  publication.snapshot = () => result(1, { ...served, run: 'run-2' })
  render()
  expect(card.querySelector('h3')?.textContent).toBe(zh.artifactDelivery)
  expect(card.textContent).not.toContain(zh.predictionsInChat)
  expect(card.textContent).not.toContain(zh.deliveryResponded)
  expect(card.textContent).toContain(zh.canvasMissing)
})

it('keeps each delivery receipt and its chat destination while using the latest state of the same run for actions', async () => {
  const { publication, render, reveal, draft } = openReceipts()
  publication.other = [deploy, use]
  publication.snapshot = address => result(1, address.includes(deploy.commitId) ? served : stopped)
  render()
  const receipts = [...container.querySelectorAll('article[data-kind="delivery"]')]
  expect(receipts).toHaveLength(2)
  expect(receipts[0]!.textContent).toContain(zh.deliveryStopped)
  expect(receipts[0]!.textContent).toContain(zh.canvasReveal)
  expect(receipts[0]!.textContent).not.toContain(zh.predictionsInChat)
  expect(receipts[1]!.textContent).toContain(zh.deliveryResponded)
  click(receipts[1]!, zh.modelAndService)
  const original = container.querySelector('details summary')
  expect(original?.textContent).toBe([zh.originalReceipt, zh.deliveryDeploy, zh.deliveryResponded].join(' · '))
  expect(original?.closest('details')?.open).toBe(false)
  const latest = container.querySelector('section strong')
  expect(latest?.textContent).toBe([zh.lastReceipt, zh.deliveryStop].join(' · '))
  expect(latest?.closest('section')?.textContent).toContain(zh.deliveryStopped)
  expect(latest?.closest('section')?.querySelector('time')?.dateTime).toBe(stopped.at)
  const functionName = container.querySelector('details bdi')
  expect(functionName?.textContent).toBe(served.name)
  expect(functionName?.closest('details')?.open).toBe(false)
  expect(container.textContent).not.toContain(zh.previewStop)
  expect(container.textContent).not.toContain(zh.previewInvoke)
  expect(draft).not.toHaveBeenCalled()
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(deploy, 'delivery', expect.any(AbortSignal))
})

it('shows the latest stop once and offers a new trial when there is no later action', () => {
  const { publication, render, draft } = openReceipts()
  publication.other = [use]
  publication.snapshot = () => result(1, { ...stopped })
  render()
  click(container, zh.modelAndService)
  expect(container.textContent).not.toContain(zh.originalReceipt)
  expect(container.querySelectorAll('time')).toHaveLength(1)
  expect(container.textContent).toContain([zh.lastReceipt, zh.deliveryStop].join(' · '))
  expect(container.textContent).toContain(zh.previewTrial)
  expect(container.textContent).toContain(zh.previewDeploy)
  expect(container.textContent).not.toContain(zh.previewInvoke)
  expect(draft).not.toHaveBeenCalled()
})

it('takes each prediction link to its own trial, deployment or call and leaves the newer receipt separate', async () => {
  const { publication, render, reveal, draft } = openReceipts()
  const trial = occurrence(33, ['delivery'])
  const released: Receipt = { ...served, action: 'trial', state: 'released', at: '2026-12-21T11:13:00Z' }
  const called: Receipt = { ...served, action: 'invoke', rows: 1, at: '2026-12-21T11:17:00Z' }
  publication.other = [trial, deploy, use]
  publication.snapshot = address => result(1, address.includes(trial.commitId) ? released : address.includes(deploy.commitId) ? served : called)
  render()
  const receipts = container.querySelectorAll('article[data-kind="delivery"]')
  for (const [index, source] of [use, deploy, trial].entries()) {
    await act(async () => { click(receipts[index]!, zh.predictionsInChat) })
    expect(reveal).toHaveBeenLastCalledWith(source, 'predictions', expect.any(AbortSignal))
  }
  click(receipts[1]!, zh.modelAndService)
  expect(container.textContent).toContain('输入 2 条')
  expect(container.textContent).toContain(zh.lastReceipt)
  expect(container.textContent).toContain('输入 1 条')
  expect(container.textContent?.split(zh.canvasReveal)).toHaveLength(2)
  expect(container.textContent).not.toContain(zh.predictionsInChat)
  expect(container.textContent).toContain(zh.previewInvoke)
  expect(container.textContent).toContain(zh.previewStop)
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(deploy, 'delivery', expect.any(AbortSignal))
  expect(draft).not.toHaveBeenCalled()
})

it('keeps the ordinary chat link for citations, uncertain calls and receipts without access to outputs', async () => {
  const citation = { ...deploy, citation: { messageId: 'quote', turnSeq: 40, messageSeq: 42 } } as ArtifactOccurrence
  const { publication, render, reveal } = openReceipts({ sessionId, occurrence: citation, kind: 'delivery' })
  publication.other = [citation, deploy, use]
  publication.snapshot = address => result(1, address.includes(use.commitId) ? { ...served, state: 'unknown' } : served)
  render()
  const deliveries = () => [...container.querySelectorAll('article[data-kind="delivery"]')]
  expect(container.textContent).not.toContain(zh.predictionsInChat)
  await act(async () => { click(deliveries()[1]!, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(citation, 'delivery', expect.any(AbortSignal))
  const approved = result(1, served)
  const { canDeliver, ...restricted } = approved.learning
  publication.snapshot = () => ({ ...approved, learning: restricted })
  render()
  expect(container.textContent).not.toContain(zh.predictionsInChat)
  await act(async () => { click(deliveries()[0]!, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(use, 'delivery', expect.any(AbortSignal))
})

it('uses compute permission for trials and calls and separate approval for publication and shutdown', () => {
  for (const language of [zh, en]) {
    for (const prompt of [language.trialPrompt, language.deployPrompt, language.invokePrompt, language.stopPrompt]) {
      expect(prompt).not.toMatch(/train_deliver|JSON/u)
      expect(prompt).not.toContain('{version}')
      expect(prompt).toContain('{run}')
      if (prompt === language.trialPrompt || prompt === language.invokePrompt) {
        expect(prompt).toMatch(/算力授权|compute permission/u)
        expect(prompt).not.toMatch(/单独确认|separate approval/u)
      } else expect(prompt).toMatch(/单独确认|separate approval/u)
      if (prompt !== language.stopPrompt) {
        expect(prompt).toMatch(/仅作.*输入数据|input data/u)
        expect(prompt).toContain('{missingInput}')
      }
    }
    expect(language.stopPrompt).toMatch(/工作空间内的所有人|everyone in the workspace/u)
    expect(language.stopPrompt).not.toContain('{missingInput}')
  }
})

it('prepares the older approved run for chat and requests input only for actions requiring examples', () => {
  const { publication, render, draft } = openReceipts()
  publication.snapshot = () => result(1)
  render()
  click(container, zh.modelAndService)
  expect(container.querySelector('textarea')).toBeNull()
  expect(container.textContent).toContain(zh.trialInChat)
  expect(draft).not.toHaveBeenCalled()
  click(container, zh.previewTrial)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining(zh.trialMissing),
    expect.objectContaining({ ...target, scoring: 'scores-1' }))
  click(container, zh.previewDeploy)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining(zh.trialMissing), expect.objectContaining({ ...target }))
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('给我试用页地址'), expect.objectContaining({ ...target }))
  publication.snapshot = () => result(1, served)
  render()
  expect(container.textContent).not.toContain(zh.previewDeploy)
  expect(container.textContent).toContain(zh.manageService)
  click(container, zh.previewInvoke)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('已发布的模型'), expect.objectContaining({ ...target }))
  click(container, zh.previewStop)
  expect(draft).toHaveBeenLastCalledWith(expect.not.stringContaining(zh.trialMissing), expect.objectContaining({ ...target }))
  publication.snapshot = () => result(1, { ...served, state: 'unknown' })
  render()
  expect(container.querySelector('textarea')).toBeNull()
  expect(container.textContent).toContain(zh.resolveService)
  expect(container.textContent).toContain(zh.previewStop)
  expect(container.textContent).not.toContain(zh.previewInvoke)
  publication.snapshot = address => address.includes('/commit/') ? result(1) : result(1, { ...served, state: 'cancelled' })
  render()
  expect(container.textContent).toContain(zh.deliveryCancelled)
  expect(container.textContent).toContain(zh.previewTrial)
  expect(container.textContent).not.toContain(zh.previewStop)
  const approved = result(1)
  const { canDeliver, ...restricted } = approved.learning
  publication.snapshot = address => address.includes('/commit/') ? approved : { ...approved, learning: restricted }
  render()
  expect(container.textContent).toContain(zh.modelIneligible)
  expect(container.querySelector('textarea')).toBeNull()
  expect(container.textContent).not.toContain(zh.previewTrial)
  publication.snapshot = address => address.includes('/commit/') ? result(1) : result(2)
  render()
  expect(container.textContent).toContain(zh.modelChanged)
  expect(container.textContent).not.toContain(zh.previewStop)
  expect(container.textContent).not.toContain(zh.previewTrial)
})

it('offers a call or a stop on a newer deployment without changing the evaluation receipt', () => {
  const { publication, render, draft } = openReceipts()
  publication.snapshot = address => address.includes('/commit/') ? result(1) : result(1, served)
  render()
  click(container.querySelector('article[aria-label="' + zh.independentAssessment + '"]')!, zh.canvasDetail)
  click(container, '管理模型服务')
  expect(container.textContent).toContain(zh.previewInvoke)
  expect(container.textContent).toContain(zh.previewStop)
  expect(container.textContent).not.toContain(zh.previewDeploy)
  expect(container.textContent).not.toContain(zh.previewTrial)
  expect(draft).not.toHaveBeenCalled()
})

it('prepares a targeted evaluation request with its exact result in the composer', () => {
  const { publication, render, draft } = openReceipts()
  const prepared = { ...occurrence(3, ['brief', 'data']), target: { ownerId: sessionId, version: 1 } }
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [done, start, prepared])
  publication.snapshot = () => {
    const { learning: _student, selected, ...record } = result(1)
    const byClass = [{ label: '1', name: '广告', actual: 28, missed: 2, extra: 1 }]
    return { ...record, textRelease: { run: selected.id }, selected: { ...selected, byClass, gpus: 0 } }
  }
  const confirm = vi.fn(() => 'added' as const)
  draft.mockImplementation(prompt => ({ prompt, confirm }))
  render()
  const dialog = () => page.current!.document.querySelector('[role="dialog"]')!
  click(container.querySelector('article[data-kind="evaluation"]')!, zh.iterationScore)
  const prompt = dialog().querySelector('blockquote')!.textContent
  expect(prompt).toMatchInlineSnapshot(`"用这次验收的统计，算一下每类挑出的有多少是对的、实际有多少被找到了。列出分子和分母，解释漏掉和多挑的影响。只分析已有结果。"`)
  click(dialog(), zh.append)
  expect(draft).toHaveBeenCalledWith(prompt, expect.objectContaining({
    target, quote: artifactReference(done, 'evaluation') + '\n验收结果 · run-1',
  }))
  expect(confirm).toHaveBeenCalledTimes(1)
})

it('shows review volume on the same labeled set without sending a pilot to the student retest', () => {
  const { publication, render } = openReceipts()
  publication.other = [second]
  publication.snapshot = address => {
    const { learning: _student, selected, ...record } = result(address.endsWith('/2/run-2') ? 2 : 1)
    const byClass = [{ label: '1', name: '广告', actual: 28, missed: 2, extra: 1 }]
    return { ...record, textRelease: { run: selected.id }, selected: { ...selected, byClass, gpus: 0 } }
  }
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  const table = container.querySelector('table[aria-label="各类判定结果（条）"]')!
  expect([...table.querySelectorAll('tr')].map(row => [...row.cells].map(cell => cell.textContent))).toEqual([
    ['类别', '实际', '挑出', '漏掉', '多挑'],
    ['广告', '28', '27', '2', '1'],
  ])
  const rates = container.querySelector('table[aria-label="' + zh.precisionRecall + '"] tbody tr')!
  expect([...rates.children].map(cell => cell.textContent)).toEqual(['广告', '96.3%26 / 27', '92.9%26 / 28'])
  const changes = container.querySelector('table[aria-label="各类判定变化（条）"] tbody tr')!
  expect([...changes.children].map(cell => cell.textContent)).toEqual(['广告', '27 → 27', '2 → 2', '1 → 1'])
  expect(container.textContent).toContain(zh.internalPilot)
  expect(container.textContent).not.toContain(zh.compareReview)
  expect(container.textContent).not.toContain(zh.missingRetest)
})

it('keeps the evaluation tab on a run change and returns to that run’s own chat result', () => {
  const { publication, render, reveal, draft } = openReceipts()
  publication.other = [second]
  publication.snapshot = address => result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  click(container, 'run-2')
  click(page.current!.document, 'run-1 · 已完成')
  expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(zh.sectionEvaluation)
  expect(container.textContent).toContain('基于这次训练另拟方案')
  expect(container.textContent).not.toContain('第 2 版')
  click(container, zh.canvasReveal)
  expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ target, commitId: test.commitId }), 'evaluation', expect.anything())
  expect(draft).not.toHaveBeenCalled()
})

it('keeps an unlinked run read-only without a button pointing at the wrong chat turn', () => {
  const { publication, render, draft } = openReceipts()
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [second])
  publication.snapshot = address => result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  click(container, 'run-2')
  click(page.current!.document, 'run-1 · 已完成')
  expect(container.textContent).toContain(zh.runReadOnly)
  expect(container.textContent).not.toContain(zh.canvasReveal)
  expect(container.textContent).not.toContain('基于这次训练另拟方案')
  expect(draft).not.toHaveBeenCalled()
})

it('compares identical conditions, warns on critical regressions and removes the delta on a mismatched split', () => {
  const { publication, render, draft } = openReceipts()
  publication.other = [second]
  publication.snapshot = address => result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  const metrics = () => container.querySelector('table[aria-label="' + zh.runComparison + '"]')
  expect(metrics()?.textContent).toContain(zh.criticalErrors)
  expect(metrics()?.textContent).toContain('增加 1 条')
  expect(metrics()?.textContent).toContain('减少 3 条')
  expect(container.textContent).toContain(zh.adjustInstruction)
  expect(container.textContent).toContain('复测通过')
  expect(container.textContent).toContain('试用或发布模型')
  expect(container.textContent).toContain('暂不建议替换对照模型。即使能试用，也请先核对错误变化和验收结果。')
  expect(container.textContent).not.toContain(zh.compareCandidate)
  expect(draft).not.toHaveBeenCalled()
  click(container, '查看run-1的模型与服务')
  click(container, zh.previewTrial)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('run-1'),
    expect.objectContaining({ ...target, scoring: 'scores-1' }))
  click(container, '基于这次训练另拟方案')
  expect(draft).toHaveBeenCalledWith(expect.stringContaining('run-2'), expect.objectContaining(second.target))
  publication.snapshot = address => address.endsWith('/2/run-2') ? result(2) : result(1, undefined, 'other')
  render()
  expect(container.textContent).toContain(zh.conditionsDiffer)
  expect(container.textContent).not.toContain('查看run-1的模型与服务')
  expect(container.querySelector('textarea')).toBeNull()
  expect(metrics()).toBeNull()
})

it('names the selected trial even when the reference has since been deployed', () => {
  const { publication, render, draft } = openReceipts()
  publication.other = [second]
  publication.snapshot = address => address.endsWith('/2/run-2') ? result(2) : result(1, address.includes('/commit/') ? undefined : served)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  click(container, '查看run-1的模型与服务')
  expect(container.textContent).toContain(zh.previewInvoke)
  expect(container.textContent).not.toContain(zh.previewTrial)
  expect(draft).not.toHaveBeenCalled()
  click(container.querySelector('[role="group"][aria-label="run-2"]')!, '试用或发布模型')
  click(container, zh.previewTrial)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('run-2'),
    expect.objectContaining({ ...second.target, scoring: 'scores-2' }))
})

it.each(['trial', 'deploy'] as const)('explains when to wait and offers only a stop request until a %s result arrives', action => {
  const { publication, render, draft } = openReceipts()
  let receipt: Receipt = { ...served, action, state: 'unknown' }
  publication.snapshot = address => address.includes('/commit/') ? result(1) : result(1, receipt)
  render()
  click(container.querySelector('article[aria-label="' + zh.independentAssessment + '"]')!, zh.canvasDetail)
  click(container, '核对运行状态')
  expect(container.textContent).toContain('尚未收到结果')
  expect(container.textContent).toContain('仍在执行，请等待结果')
  expect(container.textContent).toContain('若操作已中断，请核对函数名并申请停用，不要重复提交')
  expect(container.textContent).toContain(zh.previewStop)
  expect(container.textContent).not.toContain(zh.previewInvoke)
  expect(container.textContent).not.toContain(zh.previewTrial)
  expect(container.textContent).not.toContain(zh.previewDeploy)
  expect(container.querySelector('textarea')).toBeNull()
  receipt = action === 'trial' ? { ...served, action, state: 'released' } : served
  render()
  expect(container.textContent).not.toContain(zh.deliveryUnknown)
  expect(container.textContent).not.toContain(zh.serviceUnknown)
  expect(container.textContent).toContain(action === 'trial' ? zh.previewTrial : zh.previewInvoke)
  expect(draft).not.toHaveBeenCalled()
})

it('names the version to check before it has independent results', () => {
  const { publication, render, draft } = openReceipts(undefined, false, { current: { status: 'done' } })
  const first = result(1)
  publication.snapshot = () => ({ ...first, record: { ...first.record, latestVersion: 1, versions: [1] }, learning: {
    model: 'teacher', sourceDigest: 'data', callDigest: 'call', gate: { field: 'status', falsePositive: 'paid', maxErrors: 5 },
  } })
  render()
  click(container.querySelector('article')!, zh.reviewResults)
  expect(container.textContent).not.toContain('试用或发布模型')
  click(container, '申请独立复测')
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('run-1'), expect.objectContaining(target))
})

it('offers review and training on separate turns from a saved revision and hides both after submission', () => {
  const { publication, render, draft } = openReceipts()
  const brief = briefs[0]!
  publication.other = [brief]
  const { selected, ...untrained } = result(2)
  publication.snapshot = () => untrained
  render()
  const goalCard = container.querySelector('article')!
  expect(goalCard.textContent).toContain(untrained.record.goal)
  expect(goalCard.textContent).toContain(zh.standard.replace('{version}', '1'))
  expect(goalCard.querySelector('dl')).toBeNull()
  click(goalCard, zh.canvasDetail)
  expect(container.textContent).not.toContain(zh.requestTraining)
  click(container, zh.learningAllow)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('所选教师标注'), expect.objectContaining({ target: brief.target }))
  publication.snapshot = address => address.includes('/commit/') ? untrained : {
    ...untrained, learning: { ...untrained.learning, review: { decision: 'accept', reason: 'Reviewed', sampleSize: 3 } },
  }
  render()
  click(container, zh.requestTraining)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('算力授权'), expect.objectContaining({ target: brief.target }))
  publication.snapshot = address => address.includes('/commit/') ? untrained : { ...untrained, selected }
  render()
  expect(container.textContent).not.toContain(zh.requestTraining)
  expect(container.textContent).not.toContain(zh.learningAllow)
})

it('distinguishes failed reads from a blank session', () => {
  open(undefined, true)
  expect(container.textContent).toContain(zh.canvasFailure)
  expect(container.textContent).not.toContain(zh.canvasEmpty)
})

it('opens the referenced internal error on its original page and returns to the selected user message', async () => {
  const occurrence = { ...done, citation: { messageSeq: 89, messageId: 'question', turnSeq: 88 } } as ArtifactOccurrence
  const error = { row: 47, offset: 10 }
  const { reveal, read, appendFeedback } = open({ sessionId, occurrence, kind: 'evaluation', error })
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/run-1/10/' + done.commitId))
  expect(document.activeElement?.textContent).toContain('Review excerpt')
  expect(appendFeedback).not.toHaveBeenCalled()
  const checks = () => [...container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
  act(() => { checks()[0]!.click() })
  expect(container.textContent).toContain(zh.errorNoExamples)
  expect(container.textContent).not.toContain(zh.errorUntrusted)
  act(() => { checks().at(-1)!.click() })
  expect(container.textContent).toContain(zh.errorUntrusted)
  expect(container.textContent).toContain('"Review excerpt"')
  act(() => { checks()[1]!.click() })
  expect(container.textContent).toContain(zh.errorNoExamples)
  click(container, zh.planImprovement)
  expect(container.querySelector('textarea')).toBeNull()
  expect(container.textContent).toContain(zh.errorStrategy)
  click(container, zh.analyzeCauses)
  await act(async () => { click(container, zh.append) })
  expect(appendFeedback).toHaveBeenCalledWith(expect.objectContaining({
    selected: [error, { row: 53, offset: 10 }], prompt: zh.errorQuestion,
    target: { ...target, commitId: done.commitId }, origin: { record, occurrence, kind: 'evaluation', runEnd: done.commitId, row: error },
  }))
  expect(appendFeedback.mock.calls[0]?.[0]).not.toHaveProperty('examples')
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(occurrence, 'evaluation', expect.any(AbortSignal))
  click(container, zh.canvasBack)
  expect(container.querySelector('article[data-kind=evaluation]')?.textContent).toContain(zh.canvasScore)
})

it('does not offer a nearby self-test example when the cited record is missing', () => {
  const occurrence = { ...done, citation: { messageSeq: 92, messageId: 'question', turnSeq: 91 } } as ArtifactOccurrence
  open({ sessionId, occurrence, kind: 'evaluation', error: { row: 48, offset: 10 } })
  expect(container.textContent).toContain(zh.errorExpired)
  expect(container.textContent).not.toContain('Review excerpt')
})
