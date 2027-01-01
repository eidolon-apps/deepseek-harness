// @vitest-environment jsdom
/** Show the Playground only while the Host runs the training plugin, and take everything back when it is switched off. */
import { Context, Service } from '@deepseek-ai/cordis'
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'
import { zh } from '../src/client/locales.ts'
import type { PlaygroundInjected } from '../src/client/PlaygroundTab.tsx'
import type { StarterDockInjected } from '../src/client/Starter.tsx'
import { snapshotAddress } from '../src/client/training-snapshot.ts'
import type { clientModules } from './client-modules.ts'
import { connection, observable } from './reads.client.fixture.ts'
import { history, ref, sessionId } from './trials.client.fixture.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules('@deepseek-ai/dsh-client-resources/client')
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

it('tracks the active Host training plugin and clears even a held record when it is switched off', async () => {
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); vi.unstubAllGlobals() })
  // The native resource provider and registry must share one window's AbortSignal brand.
  const browser = page.current?.document.defaultView
  if (!browser) throw new Error('Missing browser')
  for (const key of ['AbortController', 'AbortSignal', 'Event', 'EventTarget'] as const) vi.stubGlobal(key, browser[key])
  vi.stubGlobal('matchMedia', () => ({ matches: true }))
  const resources = await page.current?.modules.import('@deepseek-ai/dsh-client-resources/client') as
    typeof import('@deepseek-ai/dsh-client-resources/client')
  const ready = { state: 'ready', revision: 1, trials: history, looks: [] }
  const remote = { snapshot: vi.fn(async () => ({ ok: true, value: ready })) }
  const inventory = (enabled: boolean, fiberPhase: string | null) => ({ ok: true, value: { entries: [
    { moduleName: '@eidolon-apps/dsh-infra', enabled: true, fiberPhase: 'active' },
    { moduleName: '@eidolon-apps/dsh-infra/train', enabled, fiberPhase },
  ] } })
  const active = inventory(true, 'active')
  const list = vi.fn(async () => inventory(false, null))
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
  const registered = new Set<string>()
  /** Keeps a contribution until its disposer runs. */
  const keep = (name: string) => {
    expect(registered.has(name), name).toBe(false)
    registered.add(name)
    return () => { registered.delete(name) }
  }
  const openTab = vi.fn()
  let expanded = true
  const register = vi.fn((_tab: SidebarRightTabDefinition) => keep('tab'))
  const rows = new Map<string, { key?: string; inject?: (session: string) => Record<string, (...args: unknown[]) => void> }>()
  ctx.provide('remote', {
    $mount: async () => unmount, eidolonTraining: remote, pluginInventory: { list },
    $on: (event: string, fn: () => void) => {
      expect(event).toBe('plugin-manager/changed')
      return changes.subscribe(fn)
    },
  })
  ctx.provide('remote:pluginInventory', { list })
  ctx.provide('sidebarRightTabs', { register })
  const mounted = observable<string | undefined>(sessionId)
  ctx.provide('sidebarRight', { openTab, mounted, isExpanded: () => expanded })
  ctx.provide('connection', { generation: connection() })
  ctx.provide('uiSession', { pendingInteractions: observable(new Map()) })
  ctx.provide('sessions', { binding: () => ({ sessionId, session: observable({ sessionId, openState: 'open', removed: false, subagent: null }), ctx }),
    retainInfo: () => observable({ retainedBy: { mainView: 1 } }), sessionOf: () => observable({ openState: 'open' }) })
  ctx.provide('uiConversation', {
    events: { register: ({ kind }: { kind: string }) => keep('event ' + kind) }, userText: { register: ({ id }: { id: string }) => keep('text ' + id) },
  })
  ctx.provide('locale', { register: (name: string) => keep('locale ' + name), bind: () => (key: keyof typeof zh) => zh[key] })
  ctx.provide('slots', {
    provideRoot: vi.fn(),
    inject: (_name: string, run: () => () => void) => run(),
    register: (row: { name: string; key?: string }) => {
      const name = [row.name, row.key].filter(Boolean).join(' ')
      rows.set(name, row)
      return keep('slot ' + name)
    },
  })
  await ctx.plugin(resources)
  const fiber = ctx.plugin({ inject, apply })
  await fiber.await()
  ctx.provide('remote:eidolonTraining', remote)
  await vi.waitFor(() => { expect(list).toHaveBeenCalledOnce() })
  list.mockResolvedValueOnce(inventory(true, 'pending'))
  changed()
  await Promise.resolve()
  await Promise.resolve()
  expect(registered.size).toBe(0)
  list.mockResolvedValueOnce(active)
  changed()
  await vi.waitFor(() => { expect(register).toHaveBeenCalledOnce() })
  const id = '@eidolon-apps/dsh-infra'
  const all = [
    'locale eidolonTraining', 'tab', 'slot sidebar.right.pane.tab ' + id, 'slot sidebar.right.pane.tab.title ' + id,
    'slot conversation.hero.options', 'slot conversation.session.header.utilities', 'slot conversation.input.dock', 'slot conversation.input.overlay',
    'event eidolonTraining', 'event eidolonApprovalAudit', 'event eidolon-approval-result', 'event eidolon-result', 'text eidolon-trial',
    'slot conversation.chat.node eidolon-approval-result', 'slot conversation.chat.node eidolon-result', 'slot conversation.user.text.node eidolon-trial',
  ]
  expect([...registered].sort()).toEqual(all.toSorted())
  expect(register.mock.calls[0]![0]).toMatchObject({ id, kind: 'eidolon-training', guide: [{ order: 50 }] })

  // Every way in leads to the same tab, and only for the conversation on screen.
  const actions = (slot: string) => rows.get(slot)!.inject!(sessionId)
  const link = { trial: ref(1) }
  actions('conversation.hero.options').openPlayground!()
  expect(openTab).toHaveBeenLastCalledWith('eidolon-training')
  actions('conversation.chat.node eidolon-result').openLink!(link)
  expect(openTab).toHaveBeenLastCalledWith('eidolon-training', { params: { sessionId, link } })
  const reveal = actions('conversation.input.overlay').revealFirstResult!
  reveal()
  expect(openTab, 'an open sidebar stays on what the user chose').toHaveBeenCalledTimes(2)
  expanded = false
  reveal()
  expect(openTab).toHaveBeenCalledTimes(3)
  mounted.set('other')
  reveal()
  expect(openTab).toHaveBeenCalledTimes(3)

  // Home follows every pane that shows the ways to begin in the same conversation.
  const { hooks } = rows.get('conversation.input.dock')!.inject!(sessionId) as object as StarterDockInjected
  const { offerStart } = rows.get('sidebar.right.pane.tab ' + id)!.inject!(sessionId) as object as PlaygroundInjected
  const offered = vi.fn(() => hooks.offered.getSnapshot())
  const unfollow = hooks.offered.subscribe(offered)
  const [first, second] = [offerStart(), offerStart()]
  first()
  expect(offered).toHaveLastReturnedWith([sessionId])
  second()
  expect(offered).toHaveLastReturnedWith([])
  unfollow()

  expect(remote.snapshot).not.toHaveBeenCalled()
  const source = ctx.resources.source(snapshotAddress(sessionId))
  const release = source.subscribe(() => {})
  await vi.waitFor(() => { expect(source.getSnapshot().value).toEqual(ready) })
  const late = Promise.withResolvers<typeof active>()
  list.mockImplementationOnce(() => late.promise)
  changed()
  changed()
  await vi.waitFor(() => { expect(registered.size).toBe(0) })
  expect(unmount).not.toHaveBeenCalled()
  expect(source.getSnapshot()).toMatchObject({ status: 'none', value: undefined })
  late.resolve(active)
  await late.promise
  await Promise.resolve()
  expect(register).toHaveBeenCalledOnce()
  list.mockResolvedValue(active)
  ctx.emit('connection/reset')
  await vi.waitFor(() => { expect([...registered].sort()).toEqual(all.toSorted()) })
  expect(remote.snapshot).toHaveBeenCalledTimes(2)
  release()
  const afterUnload = Promise.withResolvers<typeof active>()
  list.mockImplementationOnce(() => afterUnload.promise)
  changed()
  await fiber.dispose()
  afterUnload.resolve(active)
  await afterUnload.promise
  await Promise.resolve()
  expect(registered.size).toBe(0)
  expect(changes.listeners.size).toBe(0)
  expect(unmount).toHaveBeenCalledOnce()
})
