// @vitest-environment jsdom
/** Exercise the assembled right tab with two evaluations of one recorded training run. */
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { artifactReference, firstPublication, type ArtifactOccurrence } from '../src/shared/artifacts.ts'
import type { LayoutInput, SavedProposal } from '../src/shared/board.ts'
import type { EidolonTrainingRunDetail, PlaygroundProject } from '../src/shared/training.ts'
import { arrange, cardKey, collectCards } from '../src/client/canvas-layout.ts'
import { artifactAddress } from '../src/client/canvas.ts'
import { historyAddress } from '../src/client/projects.ts'
import { zh } from '../src/client/locales.ts'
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
const project: PlaygroundProject = {
  projectId: '00000000-0000-4000-8000-000000000001' as PlaygroundProject['projectId'],
  title: 'Support', revision: 9, linkedSessionIds: [sessionId], archived: false,
}
const target = { projectId: project.projectId, version: 1, runId: 'run-1' }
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

it('collapses status changes by run and retains separate internal and independent results', () => {
  const { cards } = collectCards([], [project], entries)
  expect(cards.map(card => [card.address.kind, card.type === 'result' && card.occurrence.resultSeq])).toEqual([
    ['run', 32], ['evaluation', 32], ['evaluation', 16],
  ])
  const citation = { ...start, citation: { messageId: 'quote', turnSeq: 40, messageSeq: 42 } } as ArtifactOccurrence
  const selected = collectCards([], [project], [citation, ...entries], { sessionId, occurrence: citation, kind: 'run' })
  expect(selected.cards.find(card => cardKey(card.address) === selected.focus)).toMatchObject({
    historical: true, occurrence: { resultSeq: 7, citation: { messageId: 'quote' } },
  })
  expect(collectCards([], [], entries, { sessionId, occurrence: checked, kind: 'run' })).toEqual({ cards: [], focus: undefined })
  expect(collectCards([], [project], entries, { sessionId, occurrence: citation, kind: 'run' }).focus).toBeUndefined()
  expect(artifactAddress(sessionId, [{ ...project, archived: true }])).not.toContain(project.projectId)
})

it('keeps an existing editor on its reviewed version while a second window publishes a new proposal', () => {
  const versions = [1, 2].map(revision => ({ proposalId: 'plan', versionId: 'choice-' + revision, revision }) as SavedProposal)
  expect(collectCards(versions, [], []).cards[0]).toMatchObject({ version: { revision: 2 } })
  expect(collectCards(versions, [], [], undefined, versions[0]!.versionId).cards[0]).toMatchObject({ version: { revision: 1 } })
})

it('fits automatic cards around stored positions and reveals a hidden destination only on request', () => {
  const { cards } = collectCards([], [project], entries)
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
  const publication = { current: project, stamp: 32, examples: false, loading: new Set<string>() }
  const appendFeedback = vi.fn(async (_draft: object) => 'added')
  const fromMessage = request && 'occurrence' in request && request.error ? request.occurrence : undefined
  const save = vi.fn(async (_input: LayoutInput) => ({ state: 'ready', revision: 4 }))
  const reveal = vi.fn(async () => 'landed')
  const draft = vi.fn(() => 'duplicate')
  const read = vi.fn((address: string) => {
    if (address.startsWith('dsh-resource://eidolon-projects/')) return { state: 'ready', workspaceId: 'w', projects: [publication.current] }
    if (address.startsWith('dsh-resource://eidolon-board/')) return { state: 'ready', artifactSeq: publication.stamp, versions: [], layout: { revision: 3, items: [] } }
    if (address.startsWith('dsh-resource://eidolon-history/')) return { state: 'ready', versions: [
      ...!tracking ? [{ kind: 'evaluation', runId: 'run-1', version: 1, commitId: test.commitId }] : [],
      ...!tracking || tracking.current.status === 'done' ? [{ kind: 'end', runId: 'run-1', status: 'done', commitId: done.commitId }] : [],
      { kind: 'run', runId: 'run-1', version: 1, commitId: start.commitId },
    ] }
    if (address.startsWith('dsh-resource://eidolon-artifacts/')) {
      if (tracking) return { state: 'ready', occurrences: fromMessage ? [fromMessage, start] : [start], more: false }
      return failed ? { state: 'unavailable' } : { state: 'ready', occurrences: fromMessage ? [fromMessage, ...entries] : entries, more: false }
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
    const submitted = address.includes(start.commitId)
    return {
      state: 'ready', project: { id: project.projectId, version: 1, goal: 'Triage', train: 342, dev: 72, test: 83 },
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

it.each(['unlink', 'switch'])('preserves the selected row and focus through a new receipt until %s', reason => {
  const { publication, render, read, appendFeedback } = open()
  publication.examples = true
  click(container.querySelectorAll('article')[2]!, zh.canvasDetail)
  click(container, zh.showErrors)
  const row = container.querySelector<HTMLInputElement>('input[type=checkbox]')!
  act(() => { row.click() })
  const prompt = container.querySelector('textarea')!
  prompt.focus()
  expect(row.checked).toBe(true)
  const addresses = () => read.mock.calls.map(([address]) => address)
  const pinned = addresses().find(address => address.includes('/commit/' + done.commitId))!
  expect(pinned).toBeDefined()
  const index = artifactAddress(sessionId, [project], 1, undefined, publication.stamp)
  publication.current = { ...project, revision: project.revision + 1 }
  publication.stamp++
  const next = artifactAddress(sessionId, [publication.current], 1, undefined, publication.stamp)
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
  if (reason === 'unlink') {
    publication.current = { ...project, linkedSessionIds: [] }
    render()
    publication.current = project
    render()
  } else {
    const other = 'main/2' as SessionId
    publication.current = { ...project, linkedSessionIds: [sessionId, other] }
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
  expect(card.textContent).not.toContain(zh.reviewResults)
  expect(card.querySelector('svg[role="img"]')).toBeNull()
  const handle = card.querySelector('h3')!
  handle.focus()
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
  expect(card.textContent).toContain('第 10 / 10 步')
  expect(card.textContent).toContain(zh.done)
  click(card, zh.canvasDetail)
  expect(container.textContent).toContain('批次损失 0.16')
  expect(save).not.toHaveBeenCalled()
  expect(draft).not.toHaveBeenCalled()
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
  publication.current = { ...project, revision: project.revision + 1 }
  publication.loading.add(historyAddress(sessionId, publication.current))
  publication.stamp++
  render()
  expect(row.isConnected && row.checked).toBe(true)
  await act(async () => { click(container, zh.append) })
  expect(appendFeedback).toHaveBeenCalledWith(expect.objectContaining({
    target: { ...target, commitId: done.commitId },
    origin: { project: publication.current, occurrence: start, runEnd: done.commitId },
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
  const cards = [...container.querySelectorAll('article')]
  expect(cards.map(node => node.querySelector('h3')?.textContent)).toEqual([zh.canvasRun, zh.independentAssessment, zh.canvasScore])
  expect(cards[1]!.textContent).toContain('29 → 2减少 27 条')
  expect(cards[1]!.textContent).toContain('1 → 2增加 1 条')
  expect(cards[2]!.textContent).toContain('83')
  expect(cards[2]!.textContent).not.toContain(zh.independentAssessment)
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
  click(cards[2]!, zh.canvasQuote)
  expect(draft).toHaveBeenCalledWith('', expect.objectContaining({
    quote: expect.stringContaining(artifactReference(done, 'evaluation') + '\n'), target,
  }), project)
})

it('returns to the exact historical call selected in chat and never starts a draft by browsing', async () => {
  const { reveal, draft } = open({ sessionId, occurrence: start, kind: 'run' })
  const card = container.querySelector('article')!
  expect(card.getAttribute('data-selected')).toBe('true')
  expect(card.textContent).toContain('历史记录')
  await act(async () => { click(card, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(start, 'run', expect.any(AbortSignal))
  expect(draft).not.toHaveBeenCalled()
})

it.each([checked, afterVerification, start])('opens the original completion from run message $resultSeq after multiple reads and a retest', async source => {
  expect(afterVerification).toMatchObject({ assessment: 'independent', kinds: ['run'] })
  const { read, reveal, publication, appendFeedback } = open(source === checked ? undefined : { sessionId, occurrence: source, kind: 'run' })
  publication.examples = true
  const card = container.querySelector('article')!
  expect(container.querySelectorAll('article')).toHaveLength(3)
  if (source === start) expect(card.textContent).toContain(zh.canvasMessage)
  read.mockClear()
  click(card, source === start ? zh.canvasFinished : zh.reviewResults)
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/commit/' + done.commitId))
  expect(read).not.toHaveBeenCalledWith(expect.stringContaining('/commit/' + test.commitId))
  click(container, zh.showErrors)
  expect(read).toHaveBeenCalledWith(expect.stringContaining('/run-1/0/' + done.commitId))
  act(() => { container.querySelector<HTMLInputElement>('input[type=checkbox]')!.click() })
  await act(async () => { click(container, zh.append) })
  expect(appendFeedback).toHaveBeenCalledWith(expect.objectContaining({
    target: { ...target, commitId: done.commitId },
    origin: { project, occurrence: source, runEnd: done.commitId },
  }))
  await act(async () => { click(container, zh.canvasReveal) })
  expect(reveal).toHaveBeenCalledWith(source, 'run', expect.any(AbortSignal))
  click(container, zh.canvasBack)
  click(container.querySelectorAll('article')[1]!, zh.canvasDetail)
  expect(container.textContent).not.toContain(zh.showErrors)
})

it('loads self-test errors on request from internal acceptance only and keeps independent reports aggregate-only', () => {
  const { read, draft } = open()
  const pages = () => read.mock.calls.filter(([address]) => address.startsWith('dsh-resource://eidolon-training-errors/'))
  click(container.querySelectorAll('article')[1]!, zh.canvasDetail)
  expect(container.textContent).not.toContain(zh.showErrors)
  click(container, zh.canvasBack)
  click(container.querySelectorAll('article')[2]!, zh.canvasDetail)
  expect(pages()).toHaveLength(0)
  click(container, zh.showErrors)
  expect(pages().length).toBeGreaterThan(0)
  expect(container.textContent).toContain(zh.noErrors)
  expect(draft).not.toHaveBeenCalled()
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
  await act(async () => { click(container, zh.append) })
  expect(appendFeedback).toHaveBeenCalledWith(expect.objectContaining({
    selected: [error, { row: 53, offset: 10 }], prompt: zh.errorQuestion,
    target: { ...target, commitId: done.commitId }, origin: { project, occurrence, row: error },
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
