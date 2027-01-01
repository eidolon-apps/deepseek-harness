// @vitest-environment jsdom
/** Infra settings with the published DSH form controls and live Host snapshots. */
import { Context, Service } from '@deepseek-ai/cordis'
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest'
import { InfraSettingsSection, registerSettings } from '../src/client/Settings.tsx'
import { en, zh } from '../src/client/settings-copy.ts'
import type { InfraSettings, SettingsResult } from '../src/shared/settings.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules('@deepseek-ai/dsh-client-resources/client')
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})

const name = '@eidolon-apps/dsh-infra'
const connected: InfraSettings = {
  revision: 'r1', serverUrl: 'https://api.private.example', defaultServerUrl: 'https://api.default.example',
  busy: false, locked: false, installed: true, connected: true, user: 'demo', workspace: 'lab',
  environment: 'dev', storageReady: true, paused: false, autoCompute: false,
}
type Props = ComponentProps<typeof InfraSettingsSection>
const run = vi.fn<Props['run']>()
const read = vi.fn<(address: string) => void>()
let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  run.mockReset().mockResolvedValue({ ok: true })
  read.mockClear()
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
afterAll(async () => { await page.current?.dispose() })

function render(value: InfraSettings | 'unavailable' | undefined = connected, {
  generation = 1, disconnected = false, bundle = name, enabled = true, training = true, dict = zh, status = 'live',
} = {}) {
  const props = {
    subject: { kind: 'bundle', pkg: { name: bundle, installed: true, official: false, availability: 'profile', enabled: true,
      rows: [
        { rowId: 'eidolon-infra', moduleName: name, enabled },
        { rowId: 'eidolon-train', moduleName: name + '/train', enabled: training },
      ],
    } },
    packageName: name,
    t: (key: keyof typeof zh, args?: { url: string }) => dict[key].replace('{url}', args?.url ?? ''),
    run,
    useSettingsHost: () => disconnected ? undefined : generation,
    useResource: (address: string) => {
      read(address)
      return { value, status, failure: undefined }
    },
  } as Props
  act(() => root.render(<InfraSettingsSection {...props} />))
}
const toggle = () => host.querySelector<HTMLButtonElement>('[role="switch"]')!
const button = (text: string) => [...host.querySelectorAll('button')].find(node => node.textContent === text)!
const input = () => host.querySelector('input')!
const click = async (label: string) => act(async () => { button(label).click() })
function edit(url: string) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input(), url)
    input().dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it('keeps settings available without training and only subscribes on the active Infra detail', () => {
  render(connected, { bundle: 'other' })
  render(connected, { enabled: false })
  expect(read).not.toHaveBeenCalled()
  expect(host.textContent).toBe('')
  render(connected, { training: false, dict: en })
  expect(host.textContent).toContain(en.noTraining)
  expect(host.textContent).toContain('demo / lab / dev')
  expect(host.textContent).toContain(en.cost)
  expect(input().value).toBe(connected.serverUrl)
  expect(host.querySelectorAll('[role="switch"]')).toHaveLength(1)
})

it('tests a draft without switching, keeps a rejected address editable and stages the default until explicit login', async () => {
  render()
  const candidate = 'https://other.example:52308'
  edit(candidate)
  expect(host.textContent).toContain(connected.serverUrl)
  expect(host.textContent).toContain(zh.switchHint)
  expect(toggle().disabled).toBe(true)
  run.mockResolvedValueOnce({ ok: false, reason: 'tls' })
  await click(zh.probe)
  expect(run.mock.calls[0]?.[0]).toEqual({ kind: 'probe', serverUrl: candidate })
  expect(host.querySelector('[role="alert"]')?.textContent).toBe(zh.tls)
  expect(input().value).toBe(candidate)
  await click(zh.restore)
  expect(input().value).toBe(connected.defaultServerUrl)
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(run).toHaveBeenCalledOnce()
  await click(zh.probe)
  expect(host.textContent).toContain(zh.reachable)
  await click(zh.switchSite)
  expect(run.mock.calls[2]?.[0]).toEqual({ kind: 'switch', revision: 'r1', serverUrl: connected.defaultServerUrl })
  expect(host.textContent).toContain(zh.switched)
  render({ ...connected, serverUrl: connected.defaultServerUrl, connected: false })
  expect(toggle().disabled).toBe(true)
  expect(host.textContent).not.toContain('demo / lab')
})

it('keeps the switch host-controlled and allows revocation during a job on a locked site', async () => {
  render({ ...connected, locked: true })
  expect(input().readOnly).toBe(true)
  expect(button(zh.switchSite)).toBeUndefined()
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  const granted = Promise.withResolvers<SettingsResult>()
  run.mockReturnValueOnce(granted.promise)
  act(() => toggle().click())
  expect(toggle().disabled).toBe(true)
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  expect(run.mock.calls[0]?.[0]).toEqual({ kind: 'permission', enabled: true, revision: 'r1' })
  await act(async () => { granted.resolve({ ok: true }) })
  render({ ...connected, revision: 'r2', locked: true, busy: true, autoCompute: true })
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  await act(async () => toggle().click())
  expect(run.mock.calls[1]?.[0]).toEqual({ kind: 'permission', enabled: false, revision: 'r2' })
})

it('preserves the current target on a busy host and drops late replies after reconnecting elsewhere', async () => {
  render({ ...connected, busy: true })
  await click(zh.restore)
  expect(button(zh.switchSite).disabled).toBe(true)
  expect(host.textContent).toContain(zh.busy)
  const late = Promise.withResolvers<SettingsResult>()
  run.mockReturnValueOnce(late.promise)
  act(() => button(zh.probe).click())
  expect(input().readOnly).toBe(true)
  render({ ...connected, serverUrl: 'https://other.example', storageReady: false }, { generation: 2 })
  expect(run.mock.calls[0]?.[2].aborted).toBe(true)
  await act(async () => { late.resolve({ ok: false, reason: 'timeout' }) })
  expect(input().value).toBe('https://other.example')
  expect(host.textContent).toContain(zh.noRecords)
  expect(host.textContent).not.toContain(zh.timeout)
})

it('requires a fresh read on revision conflict and hides the previous grant if the stream fails', async () => {
  render()
  run.mockResolvedValueOnce({ ok: false, reason: 'conflict' })
  await act(async () => toggle().click())
  expect(toggle().disabled).toBe(true)
  expect(host.textContent).toContain(zh.conflict)
  const first = read.mock.lastCall?.[0]
  await click(zh.retry)
  expect(read.mock.lastCall?.[0]).not.toBe(first)
  render('unavailable')
  expect(toggle()).toBeNull()
  expect(host.textContent).not.toContain(connected.serverUrl)
  expect(host.textContent).toContain(zh.unavailableSettings)
  render(connected, { status: 'loading' })
  expect(host.textContent).toBe(zh.loading)
})

it('removes login information during disconnect and cannot grant compute without a configured site', () => {
  render(connected)
  render(connected, { disconnected: true })
  expect(host.textContent).toBe(zh.disconnected)
  expect(toggle()).toBeNull()
  render({ ...connected, connected: false, serverUrl: '', defaultServerUrl: '', installed: false })
  expect(host.textContent).toContain(zh.noSite)
  expect(host.querySelector('input')).toBeNull()
  expect(toggle()).toBeNull()
})

it('clears an active settings subscription on access withdrawal even if the page remains open', async () => {
  const ctx = new Context()
  const registry = await page.current!.modules.import('@deepseek-ai/dsh-client-resources/client') as
    typeof import('@deepseek-ai/dsh-client-resources/client')
  const watch = vi.fn(async function* (signal: AbortSignal) {
    yield connected
    if (!signal.aborted) await new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
  })
  let grant: () => () => void
  class Access extends Service {
    whenAccess(action: string, callback: () => Iterable<() => void, void, void>) {
      expect(action).toBe('eidolonSettings/watch')
      grant = () => this.ctx.effect(callback)
    }
  }
  new Access(ctx, 'remoteAccess')
  const active = new Set<string>()
  ctx.provide('remote', { eidolonSettings: { watch } })
  ctx.provide('connection', { generation: { getSnapshot: () => ({ id: 1 }) } })
  ctx.provide('locale', { register: () => vi.fn() })
  ctx.provide('slots', {
    provideRoot: vi.fn(),
    inject: (_slot: string, mount: () => () => void) => mount(),
    register: ({ name: slot }: { name: string }) => {
      active.add(slot)
      return () => { active.delete(slot) }
    },
  })
  try {
    await ctx.plugin(registry)
    registerSettings(ctx, name)
    render()
    const source = ctx.resources.source(read.mock.calls[0]![0])
    const release = source.subscribe(() => {})
    expect(watch).not.toHaveBeenCalled()
    const revoke = grant!()
    await vi.waitFor(() => expect(source.getSnapshot().value).toEqual(connected))
    expect([...active].sort()).toEqual(['plugins.bundle.settings', 'plugins.detail.section'])
    expect(watch).toHaveBeenCalledOnce()
    revoke()
    await vi.waitFor(() => expect(source.getSnapshot()).toMatchObject({ status: 'none', value: undefined }))
    expect(watch.mock.calls[0]?.[0].aborted).toBe(true)
    expect(active.size).toBe(0)
    release()
  } finally {
    await ctx.fiber.dispose()
  }
})

it('lets the owner turn off saved authorization during a connection outage', async () => {
  render({ ...connected, connected: false, paused: true })
  expect(host.textContent).toContain(zh.paused)
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  await act(async () => toggle().click())
  expect(run.mock.calls[0]?.[0]).toEqual({ kind: 'permission', enabled: false, revision: 'r1' })
})
