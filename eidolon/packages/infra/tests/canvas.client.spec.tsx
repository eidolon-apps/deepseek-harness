// @vitest-environment jsdom
/** Exercise the assembled right tab with two evaluations of one recorded training run. */
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { artifactReference, firstPublication, type ArtifactOccurrence } from '../src/shared/artifacts.ts'
import type { BoardLayout, LayoutInput, SavedProposal } from '../src/shared/board.ts'
import type { EidolonTrainingRunDetail, EidolonTrainingSnapshot, EidolonWorkId, TrainingHead, PlaygroundVersion } from '../src/shared/training.ts'
import type { LearningSummary } from '../src/shared/learning.ts'
import { arrange, cardKey, collectCards, overviewColumns, reportCompletion, tile } from '../src/client/canvas-layout.ts'
import { artifactAddress } from '../src/client/canvas.ts'
import type { PrepareDraft } from '../src/client/draft.ts'
import { historyAddress } from '../src/client/training-state.ts'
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
  const address = { ...target, kind: 'evaluation' as const, commitId: test.commitId, assessment: 'independent' as const }
  const placement = { x: 10, y: 20, width: 318, height: 252, hidden: false }
  const old = { revision: 1, items: [{ address, placement }] }
  const positions = arrange(internal.cards, old, 2)
  expect(positions.find(row => row.id === verified.focus)).toMatchObject({ address, previous: placement })
  expect(positions.find(row => row.id === internal.focus)?.previous).toBeNull()
  const later = { ...old, items: [...old.items, { address: { ...address, assessment: 'internal' as const }, placement: { ...placement, x: 380 } }] }
  expect(arrange(internal.cards, later, 2).map(row => row.previous?.x)).toEqual([undefined, 380, 10])
  expect(arrange(collectCards([], record, [checked]).cards, old, 2)[1]?.previous).toBeNull()
})

it('keeps an existing editor on its reviewed version while a second window publishes a new proposal', () => {
  const versions = [1, 2].map(revision => ({ proposalId: 'plan', versionId: 'choice-' + revision, revision }) as SavedProposal)
  expect(collectCards(versions, record, []).cards[0]).toMatchObject({ version: { revision: 2 } })
  expect(collectCards(versions, record, [], undefined, versions[0]!.versionId).cards[0]).toMatchObject({ version: { revision: 1 } })
})

it('fits 17 cards into four columns without overlap or crowding a small set', () => {
  const size = { width: 770, height: 720 }
  expect(overviewColumns(1, size)).toBe(1)
  expect(overviewColumns(2, size)).toBe(2)
  const cards = collectCards([], record, [...briefs, start]).cards
  const cols = overviewColumns(cards.length, size)
  expect(cols).toBe(4)
  const placed = arrange(cards, null, cols).map(item => item.placement)
  for (const [i, box] of placed.entries()) {
    for (const previous of placed.slice(0, i)) {
      expect(Math.abs(box.x - previous.x) >= tile.width + tile.gap || Math.abs(box.y - previous.y) >= tile.height + tile.gap).toBe(true)
    }
  }
})

it('fits automatic cards around stored positions and reveals a hidden destination only on request', () => {
  const { cards } = collectCards([], record, entries)
  const pinned = cards[2]!.address
  const hidden = cards[1]!.address
  const placement = { x: 4, y: 4, width: 320, height: 250, hidden: false }
  const layout = { revision: 2, items: [{ address: pinned, placement }, { address: hidden, placement: { ...placement, hidden: true } }] }
  const view = arrange(cards, layout, 2)
  expect(view).toHaveLength(2)
  expect(view[0]!.placement.x).toBeGreaterThan(placement.x + placement.width)
  expect(view[1]!.placement).toEqual(placement)
  expect(arrange(cards, layout, 2, cardKey(hidden))).toHaveLength(3)
  expect(layout.items[1]!.placement.hidden).toBe(true)
})

it('retains the moved launch card across receipts without borrowing placements from another run', () => {
  const initial = collectCards([], record, [start]).cards
  const address = initial[0]!.address
  const placement = { x: 37, y: 64, width: 318, height: 252, hidden: false }
  const layout = { revision: 4, items: [{ address, placement }] }
  const [launch] = arrange(initial, layout, 2)
  const [finished] = arrange(collectCards([], record, entries).cards, layout, 2)
  expect(finished).toMatchObject({ id: launch!.id, placement, address, card: { address: { commitId: checked.commitId } } })
  const fresh = { ...checked, target: { ...target, runId: 'run-2' } }
  expect(arrange(collectCards([], record, [fresh]).cards, layout, 2)[0]!.previous).toBeNull()
  expect(arrange(collectCards([], record, [checked]).cards, layout, 2)[0]!.previous).toBeNull()
})

let root: Root
let container: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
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
    current: record, stamp: 32, examples: false, loading: new Set<string>(), other: [] as ArtifactOccurrence[],
    retained: new Map<string, readonly ArtifactOccurrence[]>(),
    reports: [] as PlaygroundVersion[], layout: { revision: 3, items: [] } as BoardLayout,
    snapshot: undefined as ((address: string) => EidolonTrainingSnapshot) | undefined,
  }
  const appendFeedback = vi.fn(async (_draft: object) => 'added')
  const fromMessage = request && 'occurrence' in request && request.error ? request.occurrence : undefined
  const save = vi.fn(async (_input: LayoutInput) => ({ state: 'ready', revision: 4 }))
  const reveal = vi.fn(async () => 'landed')
  const draft = vi.fn<PrepareDraft>(() => 'duplicate')
  const read = vi.fn((address: string) => {
    if (address.startsWith('dsh-resource://eidolon-playgrounds/')) return { state: 'ready', head: publication.current }
    if (address.startsWith('dsh-resource://eidolon-board/')) return { state: 'ready', artifactSeq: publication.stamp, versions: [], layout: publication.layout }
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
    sessionId, appendFeedback, saveLayout: save, refreshBoard: vi.fn(), revealResult: reveal, prepareDraft: draft,
    t: (key: keyof typeof zh, params: Record<string, unknown> = {}) =>
      zh[key].replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name])),
    useResource: (address: string) => publication.loading.has(address) ? { status: 'loading' } : { status: 'live', value: read(address) },
    useInput: (select: (state: object) => unknown) => select({ attachmentIds: [], draft: '', occurrences: [] }),
    useSession: (select: (state: object) => unknown) => select({ blank: true }),
    useProjection: () => null,
    useTabInfo: () => ({ tab: { visible: true, navigation: { revision: 1, params: request } } }),
  } as ComponentProps<typeof TrainingTab>
  const render = (id = sessionId) => { act(() => { root.render(<TrainingTab {...props} sessionId={id} />) }) }
  render()
  return { read, save, reveal, draft, appendFeedback, render, publication }
}

function click(scope: ParentNode, label: string) {
  const button = [...scope.querySelectorAll('button')].find(node => node.textContent === label)
  if (!button) throw new Error('Missing button ' + label)
  act(() => { button.click() })
}

it('shows a completed baseline in the open detail and card without a second tool call and preserves the launch record', async () => {
  const { render, publication, reveal, save } = open()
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
  expect(save).not.toHaveBeenCalled()
})

it.each([380, 740])('reads nearby cards only and locates a live run among 17 cards at %i px', width => {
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
  const { publication, render, read, save } = open(undefined, false, tracking)
  publication.other = briefs
  render()
  const cards = [...container.querySelectorAll('article')]
  const run = cards.at(-1)!
  expect(cards).toHaveLength(17)
  expect(targets.size).toBe(17)
  const reads = () => read.mock.calls.filter(([address]) => address.includes('eidolon-training/'))
  expect(reads()).toHaveLength(0)
  act(() => { intersect([{ target: cards[0]!, isIntersecting: true }]) })
  expect(reads()).toHaveLength(1)
  const narrow = width < 390
  expect(run.dataset.list).toBe('true')
  if (!narrow) {
    click(container, zh.canvasMap)
    click(container, zh.canvasFit)
    expect(run.dataset.overview).toBe('true')
    expect(parseFloat(run.parentElement!.style.width)).toBeCloseTo(width)
    expect(parseFloat(run.parentElement!.style.height)).toBeLessThanOrEqual(780)
    click(run, zh.canvasInto)
    expect(document.activeElement).toBe(run)
    expect(run.style.transform).toContain('scale(1)')
    expect(run.dataset.overview).toBe('false')
    click(container, zh.canvasFit)
  }
  click(container, zh.canvasLocateRun)
  expect(document.activeElement).toBe(run)
  expect(run.getAttribute('data-selected')).toBe('true')
  if (!narrow) expect(run.style.transform).toContain('scale(1)')
  click(container, narrow ? zh.canvasMap : zh.canvasList)
  expect(run.dataset.list).toBe(String(!narrow))
  expect(document.activeElement).toBe(run)
  act(() => { intersect([{ target: run, isIntersecting: false }]) })
  const points = [{ step: 1, loss: 8 }, { step: 40, loss: 0.85 }]
  tracking.current = { ...tracking.current, curve: { total: 1200, points } }
  render()
  expect(run.textContent).toContain('第 40 / 1200 步')
  const handle = cards[0]!.querySelector('button')!
  act(() => { handle.focus() })
  tracking.current = { ...tracking.current, curve: { total: 1200, points: [...points, { step: 64, loss: 0.1 }] } }
  render()
  expect(document.activeElement).toBe(handle)
  expect(run.textContent).not.toContain('第 64 / 1200 步')
  click(container, zh.canvasLocateRun)
  expect(run.textContent).toContain('第 64 / 1200 步')
  click(run, zh.canvasDetail)
  click(container, zh.canvasBack)
  const restored = container.querySelector('article[data-selected="true"]')!
  expect(restored.getAttribute('data-list')).toBe(String(!narrow))
  expect(restored.textContent).toContain('第 64 / 1200 步')
  expect(save).not.toHaveBeenCalled()
})

it('keeps a visible selected card in view on responsive reflow without refocusing it or undoing a deliberate scroll', () => {
  let measure: () => void
  vi.stubGlobal('ResizeObserver', class {
    constructor(callback: () => void) { measure = callback }
    observe() {}
    disconnect() {}
  })
  const { render, publication, save } = open(undefined, false, { current: { status: 'active' } })
  publication.other = briefs
  render()
  click(container, zh.canvasLocateRun)
  const run = container.querySelector('article[data-selected="true"]')!
  const scroll = vi.spyOn(run, 'scrollIntoView').mockClear()
  const geometry = vi.spyOn(run, 'getBoundingClientRect').mockReturnValue(new DOMRect(180, 148, 318, 252))
  const chat = document.createElement('textarea')
  container.append(chat)
  chat.focus()
  const width = vi.spyOn(Element.prototype, 'clientWidth', 'get')
  for (const [index, value] of [340, 740, 1240].entries()) {
    width.mockReturnValue(value)
    act(() => { measure() })
    expect(run.getAttribute('data-list')).toBe('true')
    expect(scroll).toHaveBeenCalledTimes(index + 1)
    expect(document.activeElement).toBe(chat)
  }
  geometry.mockReturnValue(new DOMRect(180, 1550, 318, 252))
  width.mockReturnValue(370)
  act(() => { measure() })
  expect(scroll).toHaveBeenCalledTimes(3)
  expect(save).not.toHaveBeenCalled()
})

it('keeps a manually positioned run and the existing column count while fitting the whole board', () => {
  const { render, publication, save } = open(undefined, false, { current: { status: 'active' } })
  publication.other = briefs
  const { address } = collectCards([], record, [start]).cards[0]!
  publication.layout = { revision: 4, items: [{ address, placement: { x: 75, y: 120, width: 318, height: 252, hidden: false } }] }
  render()
  const run = [...container.querySelectorAll('article')].at(-1)!
  click(container, zh.canvasMap)
  const before = run.style.transform
  click(container, zh.canvasFit)
  const placed = arrange(collectCards([], record, [...briefs, start]).cards, publication.layout, 2)
  const bottom = Math.max(...placed.map(row => row.placement.y + row.placement.height))
  expect(run.style.transform).toContain('scale(' + (780 - 2 * tile.gap) / bottom + ')')
  click(run, zh.canvasInto)
  expect(run.style.transform).toBe(before)
  expect(save).not.toHaveBeenCalled()
})

it('does not recapture focus from Chat when the same requested source reloads', () => {
  const { render, publication } = open({ sessionId, occurrence: start, kind: 'run' })
  expect(document.activeElement?.tagName).toBe('ARTICLE')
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
  const { publication, render, read, appendFeedback } = open()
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
  const { render, draft, save } = open(undefined, false, tracking)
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
  expect(save).not.toHaveBeenCalled()
  expect(draft).not.toHaveBeenCalled()
})

it('previews a check of the original pending order in Runs and Overview without submitting or changing the draft on cancel', () => {
  const tracking: { current: Partial<EidolonTrainingRunDetail> } = { current: { status: 'pending', canCheckProgress: true } }
  const { render, draft, save } = open(undefined, false, tracking)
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
  expect(save).not.toHaveBeenCalled()
  tracking.current = { status: 'active', stage: 'training' }
  render()
  expect(container.textContent).not.toContain(zh.askProgress)
  click(container, zh.sectionExperiments)
  expect(container.textContent).not.toContain(zh.askProgress)
})

it('withholds the progress draft for a Session without the original order and dismisses it when access changes', () => {
  const tracking: { current: Partial<EidolonTrainingRunDetail> } = { current: { status: 'pending' } }
  const { render, publication, draft } = open(undefined, false, tracking)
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
  const { render, save } = open(undefined, false, tracking)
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
  expect(save).not.toHaveBeenCalled()
})

it('opens the completed self-test directly from one tracked run without a status turn', () => {
  const { read, draft } = open(undefined, false, { current: { status: 'done' } })
  expect(container.querySelectorAll('article')).toHaveLength(1)
  click(container.querySelector('article')!, zh.reviewResults)
  click(container, zh.showErrors)
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/run-1/0/' + done.commitId))
  expect(draft).not.toHaveBeenCalled()
})

it('keeps reviewed rows on their completion when a later revision arrives and checks the current link', async () => {
  const { publication, render, appendFeedback } = open(undefined, false, { current: { status: 'done' } })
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

it('shows distinct held-out and internal metrics, keyboard layout saves and quote-only interaction', async () => {
  const { save, draft } = open()
  click(container, zh.canvasMap)
  const cards = [...container.querySelectorAll('article')]
  expect(cards.map(node => node.querySelector('h3')?.textContent)).toEqual([zh.canvasRun, zh.canvasScore, zh.independentAssessment])
  expect(cards[2]!.textContent).toContain('29 → 2减少 27 条')
  expect(cards[2]!.textContent).toContain('1 → 2增加 1 条')
  expect(cards[1]!.textContent).toContain('83')
  expect(cards[1]!.textContent).not.toContain(zh.independentAssessment)
  expect(save).not.toHaveBeenCalled()
  await act(async () => {
    cards[0]!.querySelector('h3')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  })
  expect(save.mock.calls[0]![0]).toMatchObject({
    sessionId, revision: 3, changes: [{ address: { commitId: checked.commitId }, previous: null, next: { x: 8, y: 0 } }],
  })
  click(container, zh.canvasList)
  expect(container.querySelectorAll('article')).toHaveLength(3)
  expect(draft).not.toHaveBeenCalled()
  act(() => { cards[1]!.querySelector<HTMLButtonElement>('button[aria-label="' + zh.canvasQuote + '"]')!.click() })
  expect(draft).toHaveBeenCalledWith('', expect.objectContaining({
    quote: expect.stringContaining(artifactReference(checked, 'evaluation') + '\n'), target,
  }))
})

it('returns to the exact historical call selected in chat and never starts a draft by browsing', async () => {
  const { reveal, draft } = open({ sessionId, occurrence: start, kind: 'run' })
  const card = container.querySelector('article')!
  expect(card.getAttribute('data-selected')).toBe('true')
  expect(card.textContent).toContain(zh.done)
  expect(card.textContent).toContain(zh.iterationRun)
  expect(card.textContent).not.toContain(zh.iterationProgress)
  click(card, zh.iterationRun)
  const dialog = page.current!.document.querySelector('[role="dialog"]')!
  expect(dialog.querySelector('textarea')!.value).toContain('自测错例')
  click(dialog, zh.cancel)
  await act(async () => { click(card, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(start, 'run', expect.any(AbortSignal))
  expect(draft).not.toHaveBeenCalled()
})

it.each([checked, afterVerification, start])('opens the original completion from run message $resultSeq after multiple reads and a retest', async source => {
  expect(afterVerification.kinds).toEqual(['run', 'evaluation'])
  const { read, reveal, publication, appendFeedback } = open(source === checked ? undefined : { sessionId, occurrence: source, kind: 'run' })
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
  const { reveal, read, publication, appendFeedback } = open({ sessionId, occurrence: checked, kind: 'evaluation' })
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
  const { read, draft } = open()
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
  const { publication, render, reveal, draft } = open({ sessionId, occurrence: checked, kind: 'evaluation' })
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
  const { publication, render } = open()
  publication.other = [second]
  publication.snapshot = address => result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  expect(container.textContent).toContain(zh.independentAssessment)
  expect(container.textContent).not.toContain(zh.openAcceptance)
})

it('links a newly published retest from training without interrupting the self-test or changing its chat source', async () => {
  const { publication, render, reveal, draft, appendFeedback } = open(undefined, false, { current: { status: 'done' } })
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
  const { publication, render } = open(undefined, false, { current: { status: 'done' } })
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

it('keeps an older version’s later delivery with its own steps and folds it without saving a new layout', () => {
  const { publication, render, save, draft } = open()
  const prepared = { ...occurrence(3, ['data', 'brief']), target: { ownerId: sessionId, version: 1 } }
  const stop = occurrence(49, ['delivery'])
  publication.stamp = 49
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [stop, second, done, start, prepared])
  publication.snapshot = address => address.includes(stop.commitId) ? result(1, stopped) : result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  expect([...container.querySelectorAll('h2, article')].map(row => row.getAttribute('data-kind') ?? row.textContent)).toMatchInlineSnapshot(`
    [
      "第 2 版1 条记录",
      "evaluation",
      "第 1 版5 条记录",
      "brief",
      "data",
      "run",
      "evaluation",
      "delivery",
    ]
  `)
  click(container, '第 1 版5 条记录')
  expect(container.querySelectorAll('article')).toHaveLength(1)
  click(container, '第 1 版5 条记录')
  expect(container.querySelectorAll('article')).toHaveLength(6)
  expect(save).not.toHaveBeenCalled()
  expect(draft).not.toHaveBeenCalled()
})

it('opens data on the only run of the same version while keeping the original chat link', () => {
  const { publication, render, reveal, draft } = open()
  const data = { ...occurrence(4, ['data']), target: { ownerId: sessionId, version: 1 } }
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [done, start, data])
  publication.snapshot = () => result(1)
  render()
  click(container.querySelector('article[data-kind="data"]')!, zh.canvasDetail)
  expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(zh.sectionData)
  click(container, zh.sectionExperiments)
  expect(container.textContent).toContain('GPU')
  click(container, zh.canvasReveal)
  expect(reveal).toHaveBeenCalledWith(data, 'data', expect.anything())
  expect(draft).not.toHaveBeenCalled()
})

it('leaves an unbound data record at its own commit when two runs share a version', () => {
  const { publication, render, read } = open()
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
  const { publication, render, draft, save, reveal } = open()
  const address = artifactAddress(sessionId, 1, undefined, publication.stamp)
  publication.retained.set(address, [])
  publication.snapshot = () => ({ state: 'empty', plan: {
    ownerId: sessionId, goal: 'Design a replication', revision: 1, changedIds: [reportItem],
    items: [{ id: reportItem, version: 1, title: 'Replication protocol', question: 'What is comparable?',
      files: [], dependsOn: [], missing: ['Independent test set'], deliverable: 'proposal', selected: false, status: 'proposed' }],
  } })
  render()
  expect(container.textContent).toContain('Replication protocol')
  expect(container.textContent).toContain(zh.needs.replace('{items}', 'Independent test set'))
  expect(container.textContent).toContain(zh.recordWithoutMessage)
  expect(container.textContent).not.toContain(zh.canvasEmpty)
  expect(container.textContent).not.toContain(zh.canvasReveal)
  publication.retained.set(address, [{ ...occurrence(16, ['plan']), target: { ownerId: sessionId, version: 1, plan: true } }])
  render()
  expect(container.textContent).not.toContain(zh.recordWithoutMessage)
  expect(container.querySelectorAll('article[data-kind="plan"]')).toHaveLength(1)
  expect(draft).not.toHaveBeenCalled()
  expect(save).not.toHaveBeenCalled()
  expect(reveal).not.toHaveBeenCalled()
})

it('shows the new research decision and its pinned input on a plan card without a classifier record', () => {
  const { publication, render, draft } = open()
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
  expect(card?.textContent).toContain('修订自 · labels · Original inputs · 第 1 版')
  expect(card?.textContent).toContain(zh.researchProposal)
  expect(container.querySelector('article[data-kind="run"]')).toBeNull()
  expect(draft).not.toHaveBeenCalled()
})

it('renders measured program outputs and missing files without announcing a successful evaluation', () => {
  const { publication, render, draft } = open()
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
  const { publication, render, draft } = open()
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
  expect(container.querySelectorAll('article')).toHaveLength(2)
  click(container, zh.earlierPlans + '1 条记录')
  expect(container.querySelectorAll('article[data-kind="plan"]')).toHaveLength(2)
  expect(container.querySelector('article[data-kind="run"]')).toBeNull()
  expect(draft).not.toHaveBeenCalled()
})

it('identifies each delivery by its own dated result in the list, overview and draggable canvas', async () => {
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(380)
  const { publication, render, draft, save } = open()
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
  const cards = [...container.querySelectorAll('article[data-kind="delivery"]')].reverse()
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
    expect(container.querySelector('h2')?.textContent).toContain('第 1 版')
    expect(card.querySelector('header')?.textContent).not.toContain('第 1 版')
    expect(card.textContent).not.toContain(served.name)
    expect(card.textContent).toContain([zh.stoppedRecord, zh.invocationRecord, zh.deploymentRecord, zh.trialRecord][index])
  }
  click(container, zh.canvasMap)
  click(container, zh.canvasFit)
  expect(cards.map(card => card.querySelector('button')?.getAttribute('aria-label'))).toEqual(
    titles.map(title => zh.canvasOpen.replace('{title}', title)))
  click(cards[2]!, zh.canvasInto)
  const handle = cards[2]!.querySelector('h3')!
  await act(async () => {
    handle.focus()
    handle.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  })
  expect(document.activeElement).toBe(handle)
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ changes: [
    expect.objectContaining({ address: expect.objectContaining({ commitId: deploy.commitId, kind: 'delivery' }) }),
  ] }), expect.any(AbortSignal))
  expect(draft).not.toHaveBeenCalled()
})

it('drops the action label and prediction shortcut if a refresh no longer identifies the published delivery', () => {
  const { publication, render } = open()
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
  const { publication, render, reveal, draft } = open()
  publication.other = [deploy, use]
  publication.snapshot = address => result(1, address.includes(deploy.commitId) ? served : stopped)
  render()
  const receipts = [...container.querySelectorAll('article[data-kind="delivery"]')].reverse()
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
  const { publication, render, draft } = open()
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
  const { publication, render, reveal, draft } = open()
  const trial = occurrence(33, ['delivery'])
  const released: Receipt = { ...served, action: 'trial', state: 'released', at: '2026-12-21T11:13:00Z' }
  const called: Receipt = { ...served, action: 'invoke', rows: 1, at: '2026-12-21T11:17:00Z' }
  publication.other = [trial, deploy, use]
  publication.snapshot = address => result(1, address.includes(trial.commitId) ? released : address.includes(deploy.commitId) ? served : called)
  render()
  const receipts = container.querySelectorAll('article[data-kind="delivery"]')
  for (const [index, source] of [trial, deploy, use].entries()) {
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
  const { publication, render, reveal } = open({ sessionId, occurrence: citation, kind: 'delivery' })
  publication.other = [citation, deploy, use]
  publication.snapshot = address => result(1, address.includes(use.commitId) ? { ...served, state: 'unknown' } : served)
  render()
  const receipts = () => [...container.querySelectorAll('article[data-kind="delivery"]')].reverse()
  expect(container.textContent).not.toContain(zh.predictionsInChat)
  await act(async () => { click(receipts()[1]!, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(citation, 'delivery', expect.any(AbortSignal))
  const approved = result(1, served)
  const { canDeliver, ...restricted } = approved.learning
  publication.snapshot = () => ({ ...approved, learning: restricted })
  render()
  expect(container.textContent).not.toContain(zh.predictionsInChat)
  await act(async () => { click(receipts()[0]!, zh.canvasReveal) })
  expect(reveal).toHaveBeenLastCalledWith(use, 'delivery', expect.any(AbortSignal))
})

it('keeps private model actions in plain language with the version, separate approval and workspace impact', () => {
  for (const language of [zh, en]) {
    for (const prompt of [language.trialPrompt, language.deployPrompt, language.invokePrompt, language.stopPrompt]) {
      expect(prompt).not.toMatch(/train_deliver|JSON/u)
      expect(prompt).toContain('{version}')
      expect(prompt).toContain('{run}')
      expect(prompt).toMatch(/单独确认|separate approval/u)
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
  const { publication, render, draft } = open()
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
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('已发布的第'), expect.objectContaining({ ...target }))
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
  const { publication, render, draft } = open()
  publication.snapshot = address => address.includes('/commit/') ? result(1) : result(1, served)
  render()
  click(container.querySelector('article[aria-label="' + zh.independentAssessment + '"]')!, zh.canvasDetail)
  click(container, '管理第 1 版服务')
  expect(container.textContent).toContain(zh.previewInvoke)
  expect(container.textContent).toContain(zh.previewStop)
  expect(container.textContent).not.toContain(zh.previewDeploy)
  expect(container.textContent).not.toContain(zh.previewTrial)
  expect(draft).not.toHaveBeenCalled()
})

it('separates version planning from a request about one saved evaluation and keeps its exact result in the composer', () => {
  const { publication, render, draft, save } = open()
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
  click(container, zh.iterationVersion)
  expect(dialog().textContent).toContain(zh.iterationManual)
  expect(dialog().querySelector('textarea')!.value).toContain('先讨论，不保存也不执行')
  click(dialog(), zh.cancel)
  expect(draft).not.toHaveBeenCalled()
  click(container.querySelector('article[data-kind="evaluation"]')!, zh.iterationScore)
  expect(dialog().textContent).not.toContain(zh.iterationManual)
  const prompt = dialog().querySelector('textarea')!.value
  expect(prompt).toMatchInlineSnapshot(`"用第 1 版这次验收的统计，算一下每类挑出的有多少是对的、实际有多少被找到了。列出分子和分母，解释漏掉和多挑的影响。只分析已有结果。"`)
  click(dialog(), zh.append)
  expect(draft).toHaveBeenCalledWith(prompt, expect.objectContaining({
    target, quote: artifactReference(done, 'evaluation') + '\n第 1 版 · 验收结果 · run-1',
  }))
  expect(confirm).toHaveBeenCalledTimes(1)
  expect(save).not.toHaveBeenCalled()
})

it('shows review volume on the same labeled set without sending a pilot to the student retest', () => {
  const { publication, render } = open()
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
  const { publication, render, reveal, draft } = open()
  publication.other = [second]
  publication.snapshot = address => result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  click(container, '第 2 版')
  click(page.current!.document, 'run-1 · 第 1 版 · 已完成')
  expect(container.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe(zh.sectionEvaluation)
  expect(container.textContent).toContain('基于第 1 版另拟训练方案')
  expect(container.textContent).not.toContain('基于第 2 版另拟训练方案')
  click(container, zh.canvasReveal)
  expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ target, commitId: test.commitId }), 'evaluation', expect.anything())
  expect(draft).not.toHaveBeenCalled()
})

it('keeps an unlinked run read-only without a button pointing at the wrong chat turn', () => {
  const { publication, render, draft } = open()
  publication.retained.set(artifactAddress(sessionId, 1, undefined, publication.stamp), [second])
  publication.snapshot = address => result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  click(container, '第 2 版')
  click(page.current!.document, 'run-1 · 第 1 版 · 已完成')
  expect(container.textContent).toContain(zh.runReadOnly)
  expect(container.textContent).not.toContain(zh.canvasReveal)
  expect(container.textContent).not.toContain('基于第 1 版另拟训练方案')
  expect(draft).not.toHaveBeenCalled()
})

it('compares identical conditions, warns on critical regressions and removes the delta on a mismatched split', () => {
  const { publication, render, draft } = open()
  publication.other = [second]
  publication.snapshot = address => result(address.endsWith('/2/run-2') ? 2 : 1)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  const metrics = () => container.querySelector('table[aria-label="' + zh.runComparison + '"]')
  expect(metrics()?.textContent).toContain(zh.criticalErrors)
  expect(metrics()?.textContent).toContain('增加 1 条')
  expect(metrics()?.textContent).toContain('减少 3 条')
  expect(container.textContent).toContain(zh.adjustInstruction)
  expect(container.textContent).toContain('本版复测通过')
  expect(container.textContent).toContain('试用或发布第 2 版')
  expect(container.textContent).toContain('暂不建议替换对照版。即使能试用，也请先核对错误变化和验收结果。')
  expect(container.textContent).not.toContain(zh.compareCandidate)
  expect(draft).not.toHaveBeenCalled()
  click(container, '查看第 1 版的模型与服务')
  click(container, zh.previewTrial)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('第 1 版 run-1'),
    expect.objectContaining({ ...target, scoring: 'scores-1' }))
  click(container, '基于第 2 版另拟训练方案')
  expect(draft).toHaveBeenCalledWith(expect.stringContaining('第 2 版 run-2'), expect.objectContaining(second.target))
  publication.snapshot = address => address.endsWith('/2/run-2') ? result(2) : result(1, undefined, 'other')
  render()
  expect(container.textContent).toContain(zh.conditionsDiffer)
  expect(container.textContent).not.toContain('查看第 1 版的模型与服务')
  expect(container.querySelector('textarea')).toBeNull()
  expect(metrics()).toBeNull()
})

it('names the selected trial even when the reference has since been deployed', () => {
  const { publication, render, draft } = open()
  publication.other = [second]
  publication.snapshot = address => address.endsWith('/2/run-2') ? result(2) : result(1, address.includes('/commit/') ? undefined : served)
  render()
  click(container.querySelector('article')!, zh.canvasDetail)
  click(container, '查看第 1 版的模型与服务')
  expect(container.textContent).toContain(zh.previewInvoke)
  expect(container.textContent).not.toContain(zh.previewTrial)
  expect(draft).not.toHaveBeenCalled()
  click(container.querySelector('[role="group"][aria-label="run-2 · 第 2 版"]')!, '试用或发布第 2 版')
  click(container, zh.previewTrial)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('第 2 版 run-2'),
    expect.objectContaining({ ...second.target, scoring: 'scores-2' }))
})

it.each(['trial', 'deploy'] as const)('explains when to wait and offers only a stop request until a %s result arrives', action => {
  const { publication, render, draft } = open()
  let receipt: Receipt = { ...served, action, state: 'unknown' }
  publication.snapshot = address => address.includes('/commit/') ? result(1) : result(1, receipt)
  render()
  click(container.querySelector('article[aria-label="' + zh.independentAssessment + '"]')!, zh.canvasDetail)
  click(container, '核对第 1 版状态')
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
  const { publication, render, draft } = open(undefined, false, { current: { status: 'done' } })
  const first = result(1)
  publication.snapshot = () => ({ ...first, record: { ...first.record, latestVersion: 1, versions: [1] }, learning: {
    model: 'teacher', sourceDigest: 'data', callDigest: 'call', gate: { field: 'status', falsePositive: 'paid', maxErrors: 5 },
  } })
  render()
  click(container.querySelector('article')!, zh.reviewResults)
  expect(container.textContent).not.toContain('试用或发布第 1 版')
  click(container, '检查第 1 版复测条件')
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('第 1 版 run-1'), expect.objectContaining(target))
})

it('offers review and training on separate turns from a saved revision and hides both after submission', () => {
  const { publication, render, draft } = open()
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
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('第 2 版'), expect.objectContaining({ target: brief.target }))
  publication.snapshot = address => address.includes('/commit/') ? untrained : {
    ...untrained, learning: { ...untrained.learning, review: { decision: 'accept', reason: 'Reviewed', sampleSize: 3 } },
  }
  render()
  click(container, zh.requestTraining)
  expect(draft).toHaveBeenLastCalledWith(expect.stringContaining('训练确认卡'), expect.objectContaining({ target: brief.target }))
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
  expect(container.querySelector('article[data-selected=true]')?.textContent).toContain(zh.canvasScore)
})

it('does not offer a nearby self-test example when the cited record is missing', () => {
  const occurrence = { ...done, citation: { messageSeq: 92, messageId: 'question', turnSeq: 91 } } as ArtifactOccurrence
  open({ sessionId, occurrence, kind: 'evaluation', error: { row: 48, offset: 10 } })
  expect(container.textContent).toContain(zh.errorExpired)
  expect(container.textContent).not.toContain('Review excerpt')
})
