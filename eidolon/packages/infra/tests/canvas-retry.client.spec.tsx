// @vitest-environment jsdom
/** A mounted board and the published DSH resource registry share one listing per address. */
import { Context } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { act, useSyncExternalStore, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { BoardPanel } from '../src/client/BoardPanel.tsx'
import { artifactAddress, canvasFor, registerCanvas } from '../src/client/canvas.ts'
import { zh } from '../src/client/locales.ts'
import type { TrainingHead } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules('@deepseek-ai/dsh-client-ui-slots/client', '@deepseek-ai/dsh-client-resources/client')
  Object.defineProperty(ui.document.defaultView!, 'localStorage', { value: window.localStorage })
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })
afterEach(() => { vi.unstubAllGlobals() })

const sessionId = 'main/1' as SessionId
const record: TrainingHead = {
  ownerId: sessionId,
  title: '', revision: 0,
}
const ready = { ok: true, value: { state: 'ready', page: { entries: [] } } }
const address = artifactAddress(sessionId, 1, undefined, 7)

async function setup() {
  const browser = page.current?.document.defaultView
  if (!browser) throw new Error('Missing browser')
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  for (const key of ['AbortController', 'AbortSignal', 'Event', 'EventTarget'] as const) vi.stubGlobal(key, browser[key])
  const resources = await page.current?.modules.import('@deepseek-ai/dsh-client-resources/client') as
    typeof import('@deepseek-ai/dsh-client-resources/client')
  const ctx = new Context()
  const artifacts = vi.fn(async (_input: object, _signal: AbortSignal): Promise<object> => ready)
  const followBoard = vi.fn(async function* (_input: object, signal: AbortSignal) {
    yield { state: 'ready', versions: [], artifactSeq: 7, layout: { revision: 1, placements: [] } }
    if (!signal.aborted) await new Promise<void>(resolve => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
  })
  ctx.provide('slots', { provideRoot: vi.fn() })
  ctx.provide('remote', { eidolonBoard: { artifacts, followBoard } })
  ctx.provide('connection', { generation: { getSnapshot: () => ({ id: 1 }), subscribe: () => () => {} } })
  await ctx.plugin(resources)
  const connection = ctx.get('connection') as ConnectionHandle
  const feeds = registerCanvas(ctx, connection)
  const actions = canvasFor(ctx, sessionId, feeds)
  onTestFinished(async () => { await ctx.fiber.dispose() })
  return { ctx, actions, artifacts, followBoard }
}

it('reports a disconnected, interrupted or denied read separately from a missing record', async () => {
  const { actions } = await setup()
  const container = document.createElement('div')
  const root = createRoot(container)
  const refreshTraining = vi.fn()
  const render = (state: 'reconnecting' | 'disconnected' | 'unavailable' | 'forbidden') => {
    const props = {
      useInput: vi.fn(), useSession: vi.fn(),
      ...actions, sessionId, directory: '/record', request: undefined, refreshTraining,
      addAsset: vi.fn(), chooseAsset: vi.fn(), beginExploration: vi.fn(), t: (key: keyof typeof zh) => zh[key],
      children: null, prepareDraft: vi.fn(), refresh: vi.fn(), detail: vi.fn(),
      useResource: vi.fn().mockReturnValue({ status: 'live', value: { state }, failure: undefined }),
    } as ComponentProps<typeof BoardPanel>
    act(() => { root.render(<BoardPanel {...props} />) })
  }
  try {
    for (const state of ['disconnected', 'reconnecting'] as const) {
      render(state)
      expect(container.querySelector('[role="status"]')?.textContent).toBe(zh[state])
      expect(container.querySelector('button')).toBeNull()
    }
    render('unavailable')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(zh.playgroundUnavailable)
    act(() => { container.querySelector('button')!.click() })
    expect(refreshTraining).toHaveBeenCalledOnce()
    render('forbidden')
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(zh.forbidden)
    expect(container.textContent).not.toContain(zh.canvasMissing)
  } finally {
    act(() => { root.unmount() })
  }
})

it('retries a failed index from the visible button without restarting the board or queueing extra attempts', async () => {
  const { ctx, actions, artifacts, followBoard } = await setup()
  const pending = Promise.withResolvers<object>()
  artifacts.mockRejectedValueOnce(new Error('Disconnected')).mockReturnValueOnce(pending.promise)
  const refreshTraining = vi.fn()
  const container = document.createElement('div')
  const root = createRoot(container)
  let draft = ''
  let blank = true
  let running = false
  const attachmentIds: string[] = []
  const occurrences: object[] = []
  let interaction: string | undefined
  const prepareDraft = Object.assign(vi.fn(), {
    interaction: { getSnapshot: () => interaction, subscribe: () => () => {} },
  })
  const props = {
    useInput: vi.fn(select => select({ draft, attachmentIds, occurrences })),
    useSession: vi.fn(select => select({ blank, running })),
    ...actions, addAsset: vi.fn(), chooseAsset: vi.fn(), sessionId, directory: '/record', refreshTraining, request: undefined,
    t: (key: keyof typeof zh) => zh[key],
    useResource(key: string) {
      const source = ctx.resources.source(key)
      const snapshot = useSyncExternalStore(source.subscribe, source.getSnapshot)
      if (key.startsWith('dsh-resource://eidolon-playgrounds/')) return { status: 'live', value: { state: 'ready', head: record, canTrain: true } }
      return snapshot
    },
    detail: vi.fn(), refresh: vi.fn(), prepareDraft, beginExploration: vi.fn(), children: null,
  } as ComponentProps<typeof BoardPanel>
  try {
    await act(async () => { root.render(<BoardPanel {...props} />) })
    expect(container.textContent).toContain(zh.canvasFailure)
    expect(artifacts).toHaveBeenCalledOnce()
    const retry = [...container.querySelectorAll('button')].find(button => button.textContent === zh.retry)!
    await act(async () => { retry.click() })
    await act(async () => { retry.click() })
    await act(async () => { pending.resolve({ ok: true, value: { state: 'unavailable' } }) })
    expect(artifacts).toHaveBeenCalledTimes(2)
    expect(container.textContent).toContain(zh.canvasFailure)
    await act(async () => { retry.click() })
    expect(container.textContent).toContain(zh.canvasEmpty)
    expect(container.textContent).toContain(zh.explore)
    expect(container.textContent).toContain(zh.canvasIntro)
    const button = (label: string) => [...container.querySelectorAll('button')].find(row => row.textContent === label)!
    await act(async () => { button(zh.reuse).click() })
    expect(props.chooseAsset).toHaveBeenCalledOnce()
    expect(props.prepareDraft).not.toHaveBeenCalled()
    const check = (text: string) => {
      act(() => { root.render(<BoardPanel {...props} />) })
      expect(container.textContent).toContain(text)
      expect(container.textContent).not.toContain('secret')
      expect(props.prepareDraft).not.toHaveBeenCalled()
    }
    blank = false
    check(zh.guideChat)
    running = true
    check(zh.guidePending)
    running = false
    draft = 'secret'
    check(zh.guideDraft)
    attachmentIds.push('file')
    check(zh.guideFiles)
    draft = ''
    attachmentIds.pop()
    for (const kind of ['model', 'dataset']) {
      const id = (kind === 'model' ? 'a' : 'b').repeat(64)
      const clipboardText = '\n[eidolon-asset:' + id + ']\n{"kind":"' + kind + '"}\n{"private":"secret"}\n'
      occurrences.push({ source: 'eidolon-asset', label: kind, ref: id + clipboardText, clipboardText, occurrenceId: occurrences.length })
      check(kind === 'model' ? zh.guideModel : zh.guidePair)
    }
    running = true
    check(zh.guidePending)
    interaction = 'question'
    check(zh.guideQuestion)
    expect(container.textContent).not.toContain(zh.guidePair)
    expect(container.textContent).toContain('dataset')
    interaction = 'approval'
    check(zh.approvalInChat)
    expect(container.textContent).not.toContain(zh.guideQuestion)
    interaction = undefined
    running = false
    occurrences.shift()
    check(zh.guideData)
    occurrences.length = 0
    attachmentIds.push('file')
    check(zh.guideFiles)
    expect(container.textContent).not.toContain(zh.guidePair)
    for (const label of [zh.trainingRecord, zh.exploreMethod, zh.exploreScenario]) {
      expect(container.textContent).not.toContain(label)
    }
    expect(container.querySelector('textarea,input')).toBeNull()
    expect(container.textContent).not.toContain(zh.canvasFailure)
    expect(followBoard).toHaveBeenCalledOnce()
    expect(refreshTraining).not.toHaveBeenCalled()
    expect(artifacts).toHaveBeenCalledTimes(3)
    for (const [input] of artifacts.mock.calls) expect(input).toEqual({ sessionId })
  } finally {
    act(() => { root.unmount() })
  }
  expect(artifacts.mock.calls[0]![1].aborted).toBe(true)
})

it('releases a failed listing with the last reader and ignores retries for a different page', async () => {
  const { ctx, actions, artifacts } = await setup()
  artifacts.mockResolvedValueOnce({ ok: false, error: { code: 'remote-access/denied' } })
  const listing = ctx.resources.source(address)
  const first = listing.subscribe(() => {})
  const last = listing.subscribe(() => {})
  await vi.waitFor(() => { expect(listing.getSnapshot().status).toBe('failed') })
  actions.refreshBoard(artifactAddress(sessionId, 2, undefined, 7))
  await Promise.resolve()
  expect(artifacts).toHaveBeenCalledOnce()
  first()
  const signal = artifacts.mock.calls[0]![1]
  expect(signal.aborted).toBe(false)
  last()
  expect(signal.aborted).toBe(true)
  actions.refreshBoard(address)
  await Promise.resolve()
  expect(artifacts).toHaveBeenCalledOnce()
  expect(listing.getSnapshot().status).toBe('loading')
})

it('retains the requested older message on retry and discards a response after release', async () => {
  const { ctx, actions, artifacts } = await setup()
  const key = artifactAddress(sessionId, 1, 4, 27)
  const head = { ok: true, value: { state: 'ready', page: { entries: [], beforeSeq: 11 } } }
  const pending = Promise.withResolvers<object>()
  artifacts.mockResolvedValueOnce(head).mockRejectedValueOnce(new Error('Disconnected'))
    .mockResolvedValueOnce(head).mockReturnValueOnce(pending.promise)
  const listing = ctx.resources.source(key)
  const release = listing.subscribe(() => {})
  await vi.waitFor(() => { expect(listing.getSnapshot().value).toEqual({ state: 'unavailable' }) })
  actions.refreshBoard(key)
  await vi.waitFor(() => { expect(artifacts).toHaveBeenCalledTimes(4) })
  const scope = { sessionId }
  const earlier = { ...scope, beforeSeq: 5 }
  expect(artifacts.mock.calls.map(([input]) => input)).toEqual([scope, earlier, scope, earlier])
  release()
  expect(artifacts.mock.calls[3]![1].aborted).toBe(true)
  pending.resolve(ready)
  await pending.promise
  expect(listing.getSnapshot()).toMatchObject({ status: 'loading', value: undefined })
})
