// @vitest-environment jsdom
/** Use the Playground tab: its states, the list, the map and links from chat, while new results keep arriving. */
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import type { AddRequest } from '../src/client/composer.ts'
import { en, zh } from '../src/client/locales.ts'
import { PlaygroundTab } from '../src/client/PlaygroundTab.tsx'
import { requestFor } from '../src/client/start.ts'
import { placeTrials } from '../src/client/trial-map.ts'
import { trialRows } from '../src/client/trial-view.ts'
import type { PlaygroundLink } from '../src/shared/links.ts'
import type { Trial } from '../src/shared/trials.ts'
import type { clientModules } from './client-modules.ts'
import { history, objective, ref, sessionId, trial } from './trials.client.fixture.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

type Props = ComponentProps<typeof PlaygroundTab>
interface View {
  state?: object
  snapshot?: object
  visible?: boolean
  link?: PlaygroundLink | undefined
  owner?: string
  revision?: number
  running?: boolean
  pending?: object
  draft?: string
}

const ready = (trials: readonly Trial[], extra: object = {}) =>
  ({ status: 'live', value: { state: 'ready', revision: 1, goal: 'Answer refunds correctly', objective, trials, looks: [], ...extra } })

function mount(copy: Record<string, string> = zh) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('CSS', { escape: (text: string) => text.replace(/[^\w-]/gu, '\\$&') })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  // JSDOM has no layout, so observed sizes never change.
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const scroll = vi.fn()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scroll, configurable: true })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => { root.unmount() })
    host.remove()
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    vi.unstubAllGlobals()
  })
  const t = (key: string, values: Record<string, unknown> = {}) => copy[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(values[name]))
  const refreshRecord = vi.fn()
  const addRequest = vi.fn<AddRequest>(() => 'added')
  const withdraw = vi.fn()
  const offerStart = vi.fn(() => withdraw)
  /** Whether home is told right now that the choices are on screen here. */
  const offers = () => offerStart.mock.calls.length - withdraw.mock.calls.length
  const reads: string[] = []
  const render = ({ state = { status: 'live', value: { state: 'ready', revision: 1, canTrain: true } }, snapshot = ready(history), visible = true, link, owner = sessionId, revision = 0, running = false, pending, draft = '' }: View = {}) => {
    const props = {
      t, sessionId, refreshRecord, refreshEvidence: vi.fn(), addRequest, offerStart,
      useTabInfo: () => ({ tab: { visible, navigation: { address: 'tab', revision, params: link && { sessionId: owner, link } } } }),
      useSession: (select: (session: object) => unknown) => select({ running }),
      useInput: (select: (input: object) => unknown) => select({ draft, occurrences: [] }),
      usePending: (select: (requests: Map<string, object>) => unknown) => select(new Map(pending ? [[sessionId, pending]] : [])),
      useResource: (address: string) => {
        reads.push(address)
        return { failure: undefined, value: undefined, ...address.includes('eidolon-state') ? state : address.includes('eidolon-training') ? snapshot : { status: 'loading' } }
      },
    } as Props
    act(() => { root.render(<PlaygroundTab {...props} />) })
  }
  const button = (text: string) => [...host.querySelectorAll<HTMLElement>('button')].find(el => el.textContent === text)!
  const click = (element: HTMLElement) => act(() => { element.click() })
  const row = (number: number) => host.querySelector<HTMLElement>(`[data-trial="t${String(number)}@1"]`)
  const scroller = () => host.querySelector<HTMLElement>('[id$="list-panel"]')!
  const card = (number: number) => host.querySelector<HTMLElement>(`.react-flow__node[data-id="t${String(number)}@1"]`)
  return { host, t, render, button, click, row, card, scroller, scroll, reads, refreshRecord, addRequest, offers }
}

it.each([zh, en])('says why nothing can be shown, and offers to read again unless the connection returns by itself ($unavailable)', copy => {
  const { host, render, button, click, refreshRecord } = mount(copy)
  const state = (value: string) => ({ status: 'live', value: { state: value } })
  render({ state: { status: 'loading' } })
  expect(host.textContent).toBe(copy.loading)
  for (const lost of ['reconnecting', 'disconnected'] as const) {
    render({ state: state(lost) })
    expect(host.textContent).toBe(copy[lost])
  }
  for (const reason of ['forbidden', 'mismatch', 'unavailable'] as const) {
    render({ state: state(reason) })
    expect(host.textContent).toContain(copy[reason])
    render({ snapshot: state(reason) })
    expect(host.textContent).toContain(copy[reason])
  }
  click(button(copy.retry))
  expect(refreshRecord).toHaveBeenCalledOnce()
  render({ snapshot: { status: 'failed' } })
  expect(host.textContent).toContain(copy.unavailable)
  render({ snapshot: { ...ready(history), status: 'failed' } })
  expect(host.textContent, 'earlier content stays beside the warning').toContain(copy.stale)
  expect(host.textContent).toContain('Trial 1')
})

it.each([zh, en])('starts an empty conversation from a problem or a method and shows what the message box already holds ($emptyTitle)', copy => {
  const { host, render, t, addRequest, click } = mount(copy)
  const empty = ready([], { revision: 0, goal: undefined, objective: undefined })
  const card = (name: string) => [...host.querySelectorAll<HTMLElement>('button[aria-pressed]')].find(el => el.textContent!.includes(name))!
  render({ snapshot: empty })
  expect(host.textContent).toContain(copy.emptyHint)
  expect(host.textContent).toContain(copy.supervisedTerms)
  click(card(copy.review))
  const review = requestFor(t, { problem: 'review' })
  expect(addRequest.mock.lastCall![0].text).toBe(review)
  render({ snapshot: empty, draft: review })
  expect(card(copy.review).getAttribute('aria-pressed')).toBe('true')
  click(card(copy.pretraining))
  expect(addRequest.mock.lastCall![0]).toMatchObject({ text: requestFor(t, { problem: 'review', method: 'pretraining' }), replaces: review })
  render({ snapshot: empty, running: true })
  expect(host.textContent).toContain(copy.emptyTitle)
  expect(host.textContent).not.toContain(copy.startProblem)
  render({ snapshot: empty, state: { status: 'live', value: { state: 'ready', revision: 0, canTrain: false } } })
  expect(host.textContent).toContain(copy.emptyUnavailable)
  expect(host.textContent).not.toContain(copy.startProblem)
})

it('tells home that the choices are on screen here for exactly as long as they are', () => {
  const { host, render, offers } = mount()
  const empty = ready([], { revision: 0, goal: undefined, objective: undefined })
  // The choices appear as soon as the record is read, so home makes room only once.
  render({ snapshot: { status: 'loading' } })
  expect(offers()).toBe(1)
  render({ snapshot: empty })
  expect(host.textContent).toContain(zh.startProblem)
  expect(offers()).toBe(1)
  for (const change of [
    { visible: false }, { running: true }, { pending: { kind: 'question' } }, { snapshot: ready(history) },
    { snapshot: { status: 'live', value: { state: 'unavailable' } } }, { state: { status: 'loading' } },
    { state: { status: 'live', value: { state: 'ready', revision: 0, canTrain: false } } },
  ]) {
    render({ snapshot: empty, ...change })
    expect(host.textContent, JSON.stringify(change)).not.toContain(zh.startProblem)
    expect(offers(), JSON.stringify(change)).toBe(0)
    render({ snapshot: empty })
    expect(offers()).toBe(1)
  }
})

it.each([zh, en])('confirms a request on screen, and says nothing when a choice is taken back ($added)', copy => {
  const { render, t, addRequest, click } = mount(copy)
  const empty = ready([], { revision: 0, goal: undefined, objective: undefined })
  const card = (name: string) => [...document.querySelectorAll<HTMLElement>('button[aria-pressed]')].find(el => el.textContent!.includes(name))!
  const both = requestFor(t, { problem: 'review', method: 'pretraining' })
  render({ snapshot: empty })
  const told = () => page.current!.document.body.textContent + document.body.textContent!
  for (const draft of [both, requestFor(t, { problem: 'review' })]) {
    render({ snapshot: empty, draft })
    click(card(copy.sorting))
    expect(told()).toContain(copy.added)
    click(card(copy.review))
    expect(addRequest.mock.lastCall![0].replaces).toBe(draft)
    expect(told()).not.toContain(copy.added)
  }
  addRequest.mockReturnValueOnce('draftBlocked')
  click(card(copy.review))
  expect(told(), 'a choice that could not be taken back').toContain(copy.draftBlocked)
})

it('reads nothing while hidden and returns to the same place with the same rows open', () => {
  const { host, render, click, row, scroller, reads } = mount()
  render()
  click(row(1)!.querySelector('button')!)
  const list = scroller()
  list.scrollTop = 240
  act(() => { list.dispatchEvent(new Event('scroll')) })
  render({ visible: false })
  expect(host.textContent).toBe('')
  reads.length = 0
  render({ visible: false })
  expect(reads).toEqual([])
  render()
  expect(scroller()).not.toBe(list)
  expect(scroller().scrollTop).toBe(240)
  expect(row(1)!.dataset.open).toBe('true')
})

it('keeps the view, the place and the open rows while results arrive', () => {
  const { render, click, row, card, button, scroller } = mount()
  render()
  click(row(3)!.querySelector('button')!)
  const list = scroller()
  render({ snapshot: ready([...history, trial(4, { status: 'running', basedOn: ref(3) })]) })
  expect(scroller()).toBe(list)
  expect(row(3)!.dataset.open).toBe('true')
  click(button(zh.viewMap))
  expect(card(5)).toBeNull()
  render({ snapshot: ready([...history, trial(4, { value: 78, basedOn: ref(3) }), trial(5, { status: 'running', basedOn: ref(4) })]) })
  expect(card(5), 'a new result never leaves the map').not.toBeNull()
  expect(row(3)).toBeNull()
})

it('opens a trial from chat once, from the map as well, and ignores a link of another conversation', () => {
  const { render, button, click, row, card, scroll } = mount()
  render({ link: { trial: ref(1) } })
  expect(row(1)!.dataset.open).toBe('true')
  expect(scroll).toHaveBeenCalledOnce()
  click(button(zh.viewMap))
  expect(row(1)).toBeNull()
  expect(card(1)).not.toBeNull()
  // The same destination again is a new navigation.
  render({ link: { trial: ref(3) }, revision: 1 })
  expect(row(3)!.dataset.open).toBe('true')
  expect(scroll).toHaveBeenCalledTimes(2)
  click(button(zh.viewMap))
  render({ revision: 2 })
  expect(card(1), 'showing the tab again changes nothing').not.toBeNull()
  render({ link: { trial: ref(2) }, owner: 'other', revision: 3 })
  expect(card(1)).not.toBeNull()
  expect(scroll).toHaveBeenCalledTimes(2)
})

it.each([zh, en])('offers the map only for related trials and returns to the list with the chosen one open ($viewMap)', copy => {
  const { host, t, render, button, click, row, card } = mount(copy)
  render({ snapshot: ready([trial(1, { value: 70 }), trial(2, { value: 72 })]) })
  expect(host.querySelector('[role=tablist]')).toBeNull()
  expect(host.querySelector('[role=tabpanel]')).toBeNull()
  render({ snapshot: ready([...history, trial(4, { value: 90, breaches: ['errors'], basedOn: ref(3), uses: [ref(1)], metrics: [{ name: 'errors', value: 3 }] })]) })
  expect(host.querySelector('[role=tablist]')!.getAttribute('aria-label')).toBe(copy.views)
  click(button(copy.viewMap))
  expect(card(3)!.textContent).toBe('Trial 3' + [t('trialsNumber', { number: 3 }), copy.trialsBest, '75%'].join(' · '))
  expect(card(2)!.textContent).toContain(copy.trialFailed)
  expect(card(4)!.textContent).toContain(copy.trialCrossed)
  expect(host.textContent).toContain(copy.mapKeyFrom)
  expect(host.textContent).toContain(copy.mapKeyUses)
  click(card(3)!)
  expect(row(3)!.dataset.open).toBe('true')
  click(button(copy.viewMap))
  act(() => { card(1)!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })) })
  expect(row(1)!.dataset.open).toBe('true')
  expect(host.querySelector('[role=tabpanel]')!.getAttribute('aria-labelledby')).toBe(host.querySelector('[role=tab][aria-selected=true]')!.id)
})

it('places every trial below the ones it builds on', () => {
  const { cards, lines } = placeTrials(trialRows([...history, trial(4, { basedOn: ref(3), uses: [ref(1)] })], objective))
  const top = (key: string) => cards.find(({ row }) => row.key === key)!.position.y
  expect(lines.map(({ source, target, kind }) => [source, target, kind])).toEqual([
    ['t1@1', 't2@1', 'from'], ['t1@1', 't3@1', 'from'], ['t3@1', 't4@1', 'from'], ['t1@1', 't4@1', 'uses'],
  ])
  for (const { source, target } of lines) expect(top(source)).toBeLessThan(top(target))
  expect(top('t2@1'), 'variants of one trial share a row').toBe(top('t3@1'))
})

it('takes the headline from the request that is open in this conversation', () => {
  const { host, t, render } = mount()
  const snapshot = ready([...history, trial(4, { status: 'ready', run: undefined, title: 'Lower rate' })])
  const headline = (pending: object) => {
    render({ snapshot, pending, running: true })
    return host.querySelector('[role=status]')!.textContent
  }
  expect(headline({ kind: 'approval', toolName: 'train_trial' })).toBe(t('momentApproval', { action: t('approveTrial', { title: 'Lower rate' }) }))
  expect(headline({ kind: 'approval', toolName: 'bash' })).toBe(zh.momentApprovalOther)
  expect(headline({ kind: 'question' })).toBe(zh.momentQuestion)
})
