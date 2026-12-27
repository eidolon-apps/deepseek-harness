// @vitest-environment jsdom
/** Exercise the assembled right tab with two evaluations of one recorded training run. */
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { artifactReference, type ArtifactOccurrence } from '../src/shared/artifacts.ts'
import type { LayoutInput, SavedProposal } from '../src/shared/board.ts'
import type { PlaygroundProject } from '../src/shared/training.ts'
import { arrange, cardKey, collectCards } from '../src/client/canvas-layout.ts'
import { artifactAddress } from '../src/client/canvas.ts'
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
const entries = [checked, test, done, start]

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

function open(request?: CanvasTarget, failed = false) {
  const save = vi.fn(async (_input: LayoutInput) => ({ state: 'ready', revision: 4 }))
  const reveal = vi.fn(async () => 'landed')
  const draft = vi.fn(() => 'duplicate')
  const read = vi.fn((address: string) => {
    if (address.startsWith('dsh-resource://eidolon-projects/')) return { state: 'ready', workspaceId: 'w', projects: [project] }
    if (address.startsWith('dsh-resource://eidolon-board/')) return { state: 'ready', versions: [], layout: { revision: 3, items: [] } }
    if (address.startsWith('dsh-resource://eidolon-artifacts/')) {
      return failed ? { state: 'unavailable' } : { state: 'ready', occurrences: entries, more: false }
    }
    if (address.startsWith('dsh-resource://eidolon-training-errors/')) return { state: 'ready', offset: 0, total: 0, rows: [] }
    const submitted = address.includes(start.commitId)
    return {
      state: 'ready', project: { id: project.projectId, version: 1, goal: 'Triage', train: 342, dev: 72, test: 83 },
      runs: [], selected: { id: 'run-1', status: submitted ? 'pending' : 'done', version: 1, gpus: 1,
        selfTest: submitted ? undefined : { rows: 72, limits: [], metric: 'wrong', verdict: 'met', errors: 0, value: 0 },
        acceptance: submitted ? undefined : { rows: 83, limits: [], metric: 'wrong', verdict: 'met', errors: 0, value: 0 } },
      learning: { model: 'student', evaluation: address.includes(test.commitId) ? {
        run: 'run-1', verdict: 'blocked', rows: 100, matched: 83, fields: [], whole: { baseline: 29, candidate: 2 },
        critical: { eligible: 33, baseline: 1, candidate: 2 },
      } : undefined },
    }
  })
  const props = {
    sessionId, saveLayout: save, refreshBoard: vi.fn(), revealResult: reveal, prepareDraft: draft,
    t: (key: keyof typeof zh, params: Record<string, unknown> = {}) =>
      zh[key].replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name])),
    useResource: (address: string) => ({ status: 'live', value: read(address) }),
    useProjection: () => null,
    useTabInfo: () => ({ tab: { visible: true, navigation: { revision: 1, params: request } } }),
  } as ComponentProps<typeof TrainingTab>
  act(() => { root.render(<TrainingTab {...props} />) })
  return { read, save, reveal, draft }
}

function click(scope: ParentNode, label: string) {
  const button = [...scope.querySelectorAll('button')].find(node => node.textContent === label)
  if (!button) throw new Error('Missing button ' + label)
  act(() => { button.click() })
}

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
