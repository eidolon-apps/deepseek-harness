// @vitest-environment jsdom
/** Exercise the real browser controls, Session-scoped reads and native training turns. */
import { Context, Service } from '@deepseek-ai/cordis'
import { apply, inject } from '../src/client/index.ts'
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionGeneration } from '@deepseek-ai/dsh-client-connection/client'
import type { JobsSnapshot, JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import type { ConversationTimelineSnapshot, ConversationViewDefinition, ConversationViewNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { TrainingTab } from '../src/client/TrainingTab.tsx'
import { trainingTurn, TrainingAction, type TrainingActionInjected } from '../src/client/TrainingAction.tsx'
import { zh, en } from '../src/client/locales.ts'
import { TrainingResources, trainingAddress } from '../src/client/resource.ts'
import type { EidolonTrainingRunDetail, EidolonTrainingSnapshot } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules('@deepseek-ai/dsh-client-ui-slots/client', '@deepseek-ai/dsh-client-ui-conversation/client',
    '@deepseek-ai/dsh-client-resources/client')
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})

const SESSION = 'session/1' as SessionId
const OTHER = 'session/2' as SessionId
const ready = {
  state: 'ready',
  project: { version: 3, standardVersion: 2, goal: 'Route support tickets', method: 'Fine-tune', train: 30, dev: 8, test: 12,
    versions: [3, 2, 1], gpus: 0, minutes: 12 },
  runs: [
    { id: 'run-2', version: 2, created: '2026-12-01T14:00:00Z', status: 'active' },
    { id: 'run-1', version: 1, created: '2026-11-30T14:00:00Z', status: 'done' },
  ],
} as const
const latest: EidolonTrainingRunDetail = { ...ready.runs[0], stage: 'training', seconds: 0, gpus: 1, minutes: 5, memoryGiB: 4 }
const historical: EidolonTrainingRunDetail = {
  ...ready.runs[1], seconds: 63, gpus: 2, minutes: 9, memoryGiB: 8,
  acceptance: { metric: 'miss', value: 0, rows: 100, errors: 0, of: 90, verdict: 'missed',
    limits: [{ isMain: false, metric: 'false_alarm', value: 8, max: 5, verdict: 'missed' }] },
  selfTest: { metric: 'miss', value: null, of: 0, errors: 0, rows: 20, verdict: 'unclear', limits: [] },
  baseline: { metric: 'manual', value: 100, of: 100, errors: 100, rows: 100, verdict: 'met', limits: [] },
  acceptanceUse: 1,
}

type View = ResourceSnapshot<ResourceProtocolMap['eidolon-training']>
const live = (value: View['value']): View => ({ status: 'live', value, failure: undefined })
const translate = (dict: typeof zh) => (key: keyof typeof zh, params: Record<string, unknown> = {}) =>
  dict[key].replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name]))

let root: Root
let container: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})
afterAll(async () => { await page.current?.dispose() })

function renderTab(read: (address: string) => View, options: {
  lang?: typeof zh; sessionId?: SessionId; directory?: string; revision?: number; visible?: boolean
} = {}) {
  const refresh = vi.fn()
  const props = {
    sessionId: options.sessionId ?? SESSION, refresh, t: translate(options.lang ?? zh), useResource: read,
    useProjection: (key: string) => key === 'workingDirectory' ? options.directory ?? '/first' : null,
    useTabInfo: () => ({ tab: { visible: options.visible ?? true, navigation: { revision: options.revision ?? 1 } } }),
  } as ComponentProps<typeof TrainingTab>
  act(() => { root.render(<TrainingTab {...props} />) })
  return refresh
}

function click(label: string, parent: ParentNode = container) {
  const button = [...parent.querySelectorAll('button')].find(node => node.textContent?.includes(label))
  if (!button) throw new Error('Missing button ' + label)
  act(() => { button.click() })
}

describe('Training page', () => {
  it('distinguishes pending, disconnected, unreachable, empty, loading and retryable failure states', () => {
    renderTab(() => ({ status: 'loading', value: undefined, failure: undefined }))
    expect(container.querySelector('[role=status]')?.getAttribute('aria-label')).toBe(zh.loading)
    renderTab(() => live({ state: 'empty' }))
    expect(container.textContent).toContain(zh.emptyHint)
    renderTab(() => live({ state: 'ready', project: ready.project, runs: [] }))
    expect(container.textContent).toContain(zh.noRuns)
    renderTab(() => live({ state: 'forbidden' }))
    expect(container.textContent).toContain(zh.forbidden)
    expect(container.textContent).not.toContain(ready.project.goal)
    const refresh = renderTab(() => live({ state: 'unavailable' }))
    click(zh.retry)
    expect(refresh).toHaveBeenCalledOnce()
    renderTab(() => live({ state: 'disconnected' }))
    expect(container.textContent).toContain(zh.disconnected)
    expect(container.querySelector('button')?.disabled).toBe(true)
    const pending = { ...ready.runs[0], status: 'pending' as const, minutes: 6, memoryGiB: 4, gpus: 0 }
    renderTab(() => live({ ...ready, selected: pending }))
    expect(container.textContent).toContain(zh.pendingHint)
    expect(container.textContent).not.toContain(zh.queued)
    renderTab(() => live({ ...ready, selected: { ...pending, stage: 'unreachable' } }))
    expect(container.textContent).toContain(zh.unreachable)
    expect(container.textContent).not.toContain(zh.disconnected)
  })

  it('combines only the sole matching condition with the main measure', () => {
    const main = { metric: 'miss', value: 8, verdict: 'missed' } as const
    const limit = { ...main, max: 5, isMain: true }
    const display = (limits: NonNullable<EidolonTrainingRunDetail['acceptance']>['limits']) => {
      const acceptance = { ...main, rows: 100, errors: 8, of: 100, limits }
      renderTab(() => live({ ...ready, selected: { ...latest, status: 'done', acceptance } }))
      return container.textContent ?? ''
    }
    const compact = display([limit])
    expect(compact.match(/漏判率/gu)).toHaveLength(1)
    expect(compact.match(/未达标/gu)).toHaveLength(1)
    expect(compact).toContain('上限 5%')
    expect(display([{ ...limit, isMain: false }])).toContain('漏判率 8% · 上限 5%')
    expect(display([{ ...limit, value: 9 }])).toContain('漏判率 9% · 上限 5%')
    expect(display([limit, { ...limit, metric: 'manual', isMain: false }])).toContain('漏判率 8% · 上限 5%')
  })

  it('selects a previous run, separates its limits from the newest brief, and resets on directory changes', () => {
    const read = vi.fn((address: string) => live({ ...ready, selected: address.endsWith('/run-1') ? historical : latest }))
    const refresh = renderTab(read)
    expect(container.textContent).toContain('已用 0 秒')
    expect(container.textContent).toContain('最新任务书 · 第 3 版')
    expect(container.textContent).toContain('run-2 · 第 2 版')
    click('run-2')
    click('run-1', page.current?.document)
    expect(container.textContent).toContain('run-1 · 第 1 版')
    expect(container.textContent).toContain('时限 9 分钟')
    expect(container.textContent).toContain('时限 12 分钟')
    expect(container.textContent).toContain('0%（0/90）')
    expect(container.textContent).toContain('综合判定 · 未达标')
    expect(container.textContent).toContain('误报率 8% · 上限 5%')
    expect(container.textContent).toContain(zh.unmeasured)
    expect(container.textContent).toContain(zh.baseline)
    expect(container.textContent).not.toContain('0/0')
    click(zh.refresh)
    expect(refresh).toHaveBeenCalledWith(trainingAddress(SESSION, JSON.stringify(['/first', null]), 'run-1'))
    renderTab(read, { directory: '/second', lang: en })
    expect(read).toHaveBeenLastCalledWith(trainingAddress(SESSION, JSON.stringify(['/second', null])))
    expect(container.textContent).toContain('Training')
    expect(container.textContent).not.toContain('run-1')
    renderTab(read, { sessionId: OTHER, visible: false })
    expect(container.textContent).toBe('')
    renderTab(read, { sessionId: OTHER })
    expect(read).toHaveBeenLastCalledWith(trainingAddress(OTHER, JSON.stringify(['/first', null])))
  })
})

function observable<T>(value: T) {
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    set(next: T) { value = next; for (const fn of listeners) fn() },
    listeners,
  }
}

const connection = () => observable<ConnectionGeneration | undefined>({ id: 1, host: { home: '/home' } })
const empty = { ok: true, value: { state: 'empty' } } as const

describe('Training resource', () => {
  it('drops late results after a disconnect, refreshes after reconnect and releases on close', async () => {
    const generation = connection()
    const result = Promise.withResolvers<RemoteResult<EidolonTrainingSnapshot>>()
    const snapshot = vi.fn(async () => empty as RemoteResult<EidolonTrainingSnapshot>).mockImplementationOnce(() => result.promise)
    const source = new TrainingResources({ snapshot }, generation)
    const controller = new AbortController()
    const stream = source.open(trainingAddress(SESSION, 'scope', 'run-1'), controller)[Symbol.asyncIterator]()
    const first = stream.next()
    generation.set(undefined)
    result.resolve({ ok: true, value: ready })
    expect((await first).value).toEqual({ ok: true, value: { state: 'disconnected' } })
    generation.set({ id: 2, host: { home: '/new-home' } })
    expect((await stream.next()).value).toEqual(empty)
    expect(snapshot).toHaveBeenLastCalledWith({ sessionId: SESSION, runId: 'run-1' }, expect.any(AbortSignal))
    controller.abort()
    expect((await stream.next()).done).toBe(true)
    expect(generation.listeners.size).toBe(0)
  })

  it('clears stale snapshots on a permission denial and observes Jobs only for authorized projects', async () => {
    const error = new RemoteError('remote-access/denied', 'private', { action: 'eidolonTraining/snapshot', reason: 'no-allow' })
    const snapshot = vi.fn(async (): Promise<RemoteResult<EidolonTrainingSnapshot>> => ({ ok: false, error }))
      .mockResolvedValueOnce({ ok: true, value: ready })
    const source = new TrainingResources({ snapshot }, connection())
    const address = trainingAddress(SESSION, 'scope')
    const controller = new AbortController()
    const release = vi.fn()
    const watchRows = vi.fn(() => release)
    const dispose = source.watch({ state: observable<JobsSnapshot>({ rows: {}, observed: {} }), watchRows })
    const stream = source.open(address, controller)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toEqual({ ok: true, value: ready })
    expect(watchRows).toHaveBeenCalledWith(SESSION)
    source.refresh(address)
    expect((await stream.next()).value).toEqual({ ok: true, value: { state: 'forbidden' } })
    expect(release).toHaveBeenCalledOnce()
    dispose()
    controller.abort()
    await stream.next()
  })

  it('rereads only on matching training job changes or when chat reopens this Session', async () => {
    const generation = connection()
    const snapshot = vi.fn(async () => ({ ok: true, value: ready } as const))
    const source = new TrainingResources({ snapshot }, generation)
    const controller = new AbortController()
    const address = trainingAddress(SESSION, 'scope')
    const stream = source.open(address, controller)[Symbol.asyncIterator]()
    const roster = observable<JobsSnapshot>({ rows: {}, observed: {} })
    const release = vi.fn()
    const dispose = source.watch({ state: roster, watchRows: () => release })
    await stream.next()
    const job: JobView = { id: 'training-7' as JobView['id'], kind: 'training', label: 'Training', startedAt: 5,
      status: 'running', output: { total: 0, earliest: 0 } }
    const change = stream.next()
    roster.set({ rows: { [OTHER]: [job], [SESSION]: [{ ...job, kind: 'bash' }] }, observed: {} })
    source.refreshLatest(OTHER)
    await Promise.resolve()
    expect(snapshot).toHaveBeenCalledOnce()
    roster.set({ rows: { [SESSION]: [job] }, observed: {} })
    await change
    const next = stream.next()
    roster.set({ rows: { [SESSION]: [{ ...job, progress: 'private log line' }] }, observed: {} })
    await next
    expect(snapshot).toHaveBeenCalledTimes(3)
    expect(snapshot).toHaveBeenLastCalledWith({ sessionId: SESSION }, expect.any(AbortSignal))
    dispose()
    expect(release).toHaveBeenCalledOnce()
    expect(roster.listeners.size).toBe(0)
    source.refreshLatest(SESSION)
    await stream.next()
    expect(snapshot).toHaveBeenCalledTimes(4)
    controller.abort()
    await stream.next()
  })
})

it('publishes an action on a successful training turn through live updates and replay', async () => {
  const lib = await page.current?.modules.import('@deepseek-ai/dsh-client-ui-conversation/client') as
    typeof import('@deepseek-ai/dsh-client-ui-conversation/client')
  const ctx = new Context()
  const registry = new lib.ConversationEventRegistry(ctx)
  const target: ConversationViewDefinition<ConversationViewNode, ConversationTimelineSnapshot> = {
    target: 'test',
    create: () => ({
      empty: { turnOrder: [], turns: new Map() },
      replace: ({ timeline }) => timeline,
      apply: ({ timeline }) => timeline,
    }),
  }
  const at = (seq: number, type: string, data: object) => ({
    type: 'event' as const,
    event: { seq, time: seq * 1000, type, data, ...type === 'tool/result' ? { surfaceOp: 'append' } : {} } as SessionEvent,
  })
  const call = (seq: number, callId: string, name: string) =>
    at(seq, 'tool/call', { turn: 1, step: 1, name, callId, arguments: '{}' })
  const result = (seq: number, callId: string, isError = false) => at(seq, 'tool/result', {
    turn: 1, step: 1, message: { id: 'result-' + callId, role: 'tool', source: { kind: 'tool', callId }, isError, content: [] },
  })
  const earlier = [
    at(1, 'turn/start', { turn: 1 }), call(2, 'train', 'train_run'), result(3, 'train', true),
    call(4, 'other', 'read'), result(5, 'other'), call(6, 'brief', 'train_brief'),
  ]
  const success = result(7, 'brief')
  const openTraining = vi.fn()
  try {
    registry.register(trainingTurn)
    const model = new lib.ConversationNodeAssembler(registry, { entries: () => [target] })
    const view = () => {
      const timeline = model.snapshot('test') as ConversationTimelineSnapshot
      const turn = timeline.turns.get(1)
      const props = { turn, t: translate(zh), openTraining } as ComponentProps<typeof TrainingAction>
      act(() => { root.render(<TrainingAction {...props} />) })
    }
    model.replaceWindow(earlier, false)
    model.activateTarget('test')
    view()
    expect(container.textContent).toBe('')
    model.append(success)
    model.flush()
    view()
    click(zh.open)
    expect(openTraining).toHaveBeenCalledOnce()
    model.replaceWindow([...earlier, success], false)
    model.flush()
    view()
    expect(container.textContent).toBe(zh.open)
  } finally {
    await ctx.fiber.dispose()
  }
})

it('tracks the active Host training plugin and clears even a held tab on hot disable', async () => {
  const ctx = new Context()
  // The native resource provider and registry must share one window's AbortSignal brand.
  const browser = page.current?.document.defaultView
  if (!browser) throw new Error('Missing browser')
  for (const key of ['AbortController', 'AbortSignal', 'Event', 'EventTarget'] as const) vi.stubGlobal(key, browser[key])
  const resources = await page.current?.modules.import('@deepseek-ai/dsh-client-resources/client') as
    typeof import('@deepseek-ai/dsh-client-resources/client')
  const remote = { snapshot: vi.fn(async () => ({ ok: true, value: ready })) }
  const inventory = (enabled: boolean, fiberPhase: string | null) => ({ ok: true, value: { entries: [
    { moduleName: '@eidolon-apps/dsh-infra', enabled: true, fiberPhase: 'active' },
    { moduleName: '@eidolon-apps/dsh-infra/train', enabled, fiberPhase },
  ] } })
  const active = inventory(true, 'active')
  const inactive = inventory(false, null)
  const list = vi.fn(async () => inactive)
  const changes = observable(0)
  const changed = () => { changes.set(changes.getSnapshot() + 1) }
  class Access extends Service {
    whenAccess(action: string, callback: () => Iterable<() => void, void, void>) {
      expect(action).toBe('pluginInventory/list')
      return this.ctx.effect(callback)
    }
  }
  new Access(ctx, 'remoteAccess')
  const unmount = vi.fn(async () => {})
  const openTabIn = vi.fn()
  const unregisterType = vi.fn()
  const register = vi.fn((_definition: SidebarRightTabDefinition) => unregisterType)
  const unregisterLocale = vi.fn()
  const unregisterTurn = vi.fn()
  const slots = new Map<string, { name: string; key?: string; inject?: (sessionId: SessionId) => TrainingActionInjected }>()
  ctx.provide('remote', {
    $mount: async () => unmount, eidolonTraining: remote, pluginInventory: { list },
    $on: (event: string, fn: () => void) => {
      expect(event).toBe('plugin-manager/changed')
      return changes.subscribe(fn)
    },
  })
  ctx.provide('remote:pluginInventory', { list })
  ctx.provide('sidebarRightTabs', { register })
  ctx.provide('sidebarRight', { openTabIn })
  ctx.provide('connection', { generation: connection() })
  ctx.provide('uiSession', {})
  ctx.provide('uiConversation', { events: { register: () => unregisterTurn } })
  ctx.provide('locale', { register: () => unregisterLocale, bind: () => translate(zh) })
  ctx.provide('slots', {
    provideRoot: vi.fn(),
    inject: (_name: string, run: () => () => void) => run(),
    register: (row: { name: string }) => {
      slots.set(row.name, row)
      return () => { slots.delete(row.name) }
    },
  })
  try {
    await ctx.plugin(resources)
    const fiber = ctx.plugin({ inject, apply })
    await fiber.await()
    expect(register).not.toHaveBeenCalled()
    ctx.provide('remote:eidolonTraining', remote)
    await vi.waitFor(() => { expect(list).toHaveBeenCalledOnce() })
    expect(register).not.toHaveBeenCalled()
    expect(slots.size).toBe(0)
    list.mockResolvedValueOnce(inventory(true, 'pending'))
    changed()
    await Promise.resolve()
    await Promise.resolve()
    expect(register).not.toHaveBeenCalled()
    list.mockResolvedValueOnce(active)
    changed()
    await vi.waitFor(() => { expect(register).toHaveBeenCalledOnce() })
    const tab = register.mock.calls[0]?.[0]
    expect(tab?.guide?.[0]?.title()).toEqual('训练')
    expect(tab?.kind).toBe('eidolon-training')
    expect(slots.get('sidebar.right.pane.tab')?.key).toBe(tab?.id)
    expect(slots.get('sidebar.right.pane.tab.title')?.key).toBe(tab?.id)
    expect(slots.has('tool.call.toolview')).toBe(false)
    slots.get('conversation.chat.turnTail')?.inject?.(SESSION).openTraining()
    expect(openTabIn).toHaveBeenCalledWith(SESSION, tab?.kind)
    expect(remote.snapshot).not.toHaveBeenCalled()
    const source = ctx.resources.source(trainingAddress(SESSION, 'directory'))
    const release = source.subscribe(() => {})
    await vi.waitFor(() => { expect(source.getSnapshot().value).toEqual(ready) })
    const late = Promise.withResolvers<typeof active>()
    list.mockImplementationOnce(() => late.promise)
    changed()
    changed()
    await vi.waitFor(() => { expect(slots.size).toBe(0) })
    expect(unmount).not.toHaveBeenCalled()
    expect(source.getSnapshot()).toMatchObject({ status: 'none', value: undefined })
    late.resolve(active)
    await late.promise
    await Promise.resolve()
    expect(register).toHaveBeenCalledOnce()
    list.mockResolvedValue(active)
    ctx.emit('connection/reset')
    await vi.waitFor(() => { expect(register).toHaveBeenCalledTimes(2) })
    expect(slots.size).toBe(3)
    expect(remote.snapshot).toHaveBeenCalledTimes(2)
    release()
    const afterUnload = Promise.withResolvers<typeof active>()
    list.mockImplementationOnce(() => afterUnload.promise)
    changed()
    await fiber.dispose()
    afterUnload.resolve(active)
    await afterUnload.promise
    await Promise.resolve()
    expect(register).toHaveBeenCalledTimes(2)
    expect(slots.size).toBe(0)
    expect(changes.listeners.size).toBe(0)
    expect(unmount).toHaveBeenCalledOnce()
    for (const dispose of [unregisterType, unregisterLocale, unregisterTurn]) expect(dispose).toHaveBeenCalledTimes(2)
  } finally {
    await ctx.fiber.dispose()
  }
})
