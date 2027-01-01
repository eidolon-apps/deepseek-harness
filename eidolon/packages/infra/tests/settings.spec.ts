/** Signed-in, simulated Hosts with independent credentials, approval and account-card behavior. */
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import * as Connection from '@deepseek-ai/dsh-client-connection'
import * as ShellEnv from '@deepseek-ai/dsh-shell-env'
import type { RemoteInvocation } from '@deepseek-ai/dsh-typert-protocol'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { SiteSelection, parseServerUrl } from '../src/site.ts'
import { createHost, SERVER } from './harness.ts'

declare module '@deepseek-ai/dsh-typert-protocol' {
  interface PrincipalMap {
    'infra-test-guest': { readonly kind: 'infra-test-guest' }
  }
}

const key = 'a'.repeat(64)
const connected = { state: 'connected', user: 'Lin', workspace: 'demo', environment: 'dev', login_key: key }
const target = 'https://another.example:52308'

async function fixture(locked = false) {
  const host = await createHost()
  onTestFinished(() => host.dispose())
  const { ctx, subprocess, home } = host
  await ctx.plugin(Connection).await()
  await ctx.plugin(ShellEnv).await()
  ctx.provide('remoteAccess', { allows: () => true })
  const owner = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  const invocation: RemoteInvocation = {
    service: 'eidolonSettings', request: { namespace: 'eidolonSettings', method: 'watch', args: {} },
    peer: owner, signal: owner.signal, uplink: () => { throw new Error('Unexpected uplink') },
  }
  subprocess.auth = process => {
    const reply = process.args[1] === 'probe' ? { ok: true } : connected
    process.reply({ stdout: JSON.stringify(reply) })
  }
  const page = await host.load({ serverUrl: SERVER, lockServerUrl: locked })
  const idle = () => vi.waitFor(() => { expect(page.source.snapshot().operation).toBeUndefined() })
  await idle()
  const remote = ctx.extend({ invocation }).eidolonSettings
  const read = async () => {
    for await (const snapshot of remote.watch(owner.signal)) return snapshot
    throw new Error('No settings')
  }
  const set = async (enabled: boolean) => remote.setAutoCompute({ revision: (await read()).revision, enabled }, owner.signal)
  const executable = join(home, 'cli/bin/eidolon')
  const shell = async (command: string, prior: 'allow' | 'ask' | 'deny' = 'allow') => {
    const exec = { name: 'bash', token: {}, arguments: { command } } as ToolExecution
    const decision = await ctx.waterfall('tools/pre-execute', exec, async () =>
      prior === 'deny' ? { kind: prior, reason: 'other policy' } : { kind: prior })
    return { exec, decision: decision.kind, env: ctx.shellEnv.collect(exec) }
  }
  return { ...host, page, idle, remote, read, set, shell, executable, invocation, signal: owner.signal }
}

it('allows the six direct CPU commands in a research session without waiving deletion, publishing or other policies', async () => {
  const { read, remote, signal, set, shell, executable, ctx } = await fixture()
  const first = await read()
  expect(first).toMatchObject({ connected: true, autoCompute: false, serverUrl: SERVER, storageReady: false })
  expect(JSON.stringify(first)).not.toContain(key)
  const run = 'mkdir -p logs\nset +e\nPYTHONUNBUFFERED=1 "' + executable + '" run experiment.py > logs/run 2>&1\nexit $?'
  expect((await shell(run)).decision).toBe('ask')
  expect(await set(true)).toEqual({ ok: true })
  expect(await remote.setAutoCompute({ revision: first.revision, enabled: false }, signal)).toEqual({ ok: false, reason: 'conflict' })
  const current = await read()
  expect(current.autoCompute).toBe(true)
  for (const label of ['baseline', 'one', 'two', 'three', 'four', 'history']) {
    const auto = await shell(run.replace('experiment', label))
    expect(auto.decision).toBe('allow')
    expect(auto.env).toMatchObject({ DSH_EIDOLON_COMMANDS: 'run', DSH_EIDOLON_LOGIN: key, DSH_EIDOLON_SITE: SERVER })
  }
  expect((await shell(run, 'ask')).decision).toBe('ask')
  expect((await shell(run, 'deny')).decision).toBe('deny')
  expect((await shell(executable + ' deploy app.py')).decision).toBe('ask')
  expect((await shell(executable + ' run a.py; ' + executable + ' volume rm data file')).decision).toBe('ask')
  expect((await shell('/other/eidolon run a.py')).decision).toBe('ask')
  expect((await shell(executable + ' run a.py; /other/eidolon run b.py')).decision).toBe('ask')
  expect((await shell('echo ' + executable + ' run a.py')).decision).toBe('ask')
  expect((await shell(executable + ' run a.py; ' + executable + ' deploy b.py')).decision).toBe('ask')
  const approved = await shell(run)
  const grant = ctx.eidolonInfra.autoCompute?.({ site: SERVER, loginKey: key })
  expect(grant?.aborted).toBe(false)
  expect(await set(false)).toEqual({ ok: true })
  expect(grant?.aborted).toBe(true)
  expect((await shell(run)).decision).toBe('ask')
  await set(true)
  expect((await shell(run)).env.DSH_EIDOLON_GRANT).not.toBe(approved.env.DSH_EIDOLON_GRANT)
  const dispatch = vi.fn()
  await expect(ctx.waterfall('tools/execute', approved.exec, dispatch)).rejects.toMatchObject({ code: 'INFRA_SITE_CONFLICT' })
  expect(dispatch).not.toHaveBeenCalled()
})

it('persists the selected login only for its profile and expires approval on sign-out or a different login', async () => {
  const { read, page, idle, set, subprocess, home } = await fixture()
  await set(true)
  for (const profile of [home, 'another-profile']) {
    const saved = new SiteSelection(home, { serverUrl: SERVER }, profile)
    await saved.open()
    expect(saved.allows(key)).toBe(profile === home)
    expect(saved.allows('b'.repeat(64))).toBe(false)
  }
  subprocess.auth = p => p.reply({ stdout: JSON.stringify({ ...connected, login_key: 'b'.repeat(64) }) })
  page.source.start('check')
  await idle()
  expect((await read()).autoCompute).toBe(false)
  await set(true)
  subprocess.auth = p => p.reply({ stdout: '{"state":"signed-out","revoked":true}' })
  page.source.start('sign-out')
  await idle()
  expect(await read()).toMatchObject({ autoCompute: false, connected: false })
  expect(await set(true)).toEqual({ ok: false, reason: 'signed-out' })
})

it('does not probe for a non-owner or forward a rejected or pinned origin', async () => {
  const { ctx, remote, signal, subprocess, invocation, read } = await fixture(true)
  const peer = ctx.connection.createPeer({ principal: { kind: 'infra-test-guest' } })
  const guest = ctx.extend({ invocation: { ...invocation, peer } }).eidolonSettings
  const revision = (await read()).revision
  expect(await guest.watch(peer.signal)[Symbol.asyncIterator]().next()).toMatchObject({ done: true })
  expect(await guest.setAutoCompute({ revision, enabled: true }, peer.signal)).toEqual({ ok: false, reason: 'forbidden' })
  expect(await guest.switchSite({ revision, serverUrl: target }, peer.signal)).toEqual({ ok: false, reason: 'forbidden' })
  const before = subprocess.processes.length
  expect(await ctx.eidolonSettings.probe({ serverUrl: SERVER }, signal)).toEqual({ ok: false, reason: 'forbidden' })
  expect(await ctx.eidolonSettings.setAutoCompute({ revision: '', enabled: true }, signal)).toEqual({ ok: false, reason: 'forbidden' })
  expect(await remote.probe({ serverUrl: target }, signal)).toEqual({ ok: false, reason: 'locked' })
  for (const url of ['https://u:p@x', 'https://x?x', 'https://x/path', 'https://x#y', 'https://api.modal.com', 'http://127.1']) {
    expect(() => parseServerUrl(url)).toThrow()
    expect(await remote.probe({ serverUrl: url }, signal)).toEqual({ ok: false, reason: 'invalid' })
  }
  expect(subprocess.processes.length).toBe(before)
})

it('keeps the previous account after failed probes and cancelled sign-ins, then switches without carrying permission', async () => {
  const { home, read, set, site, subprocess, signal, remote, page, idle } = await fixture()
  await set(true)
  const change = async () => remote.switchSite({ revision: (await read()).revision, serverUrl: target }, signal)
  subprocess.auth = p => p.reply({ exitCode: 4, stdout: '{"ok":false,"reason":"tls"}' })
  expect(await change()).toEqual({ ok: false, reason: 'tls' })
  expect(site()).toMatchObject({ server_url: SERVER })
  subprocess.auth = p => {
    if (p.args[1] === 'probe') p.reply({ stdout: '{"ok":true}' })
    else p.write('stdout', '{"event":"link","url":"https://another.example:5179/authorize","code":"TEST","opened":false}\n')
  }
  expect(await change()).toEqual({ ok: true })
  await vi.waitFor(() => { expect(page.source.snapshot().operation?.authorizationUrl).toContain('another.example') })
  await page.source.cancel(page.source.snapshot().operation!.id)
  expect(await read()).toMatchObject({ connected: true, autoCompute: true, serverUrl: SERVER })
  subprocess.auth = p => {
    if (p.args[1] === 'probe') p.reply({ stdout: '{"ok":true}' })
    else p.reply({ stdout: JSON.stringify({ event: 'complete', ...connected, workspace: 'new', login_key: 'c'.repeat(64) }) + '\n' })
  }
  expect(await change()).toEqual({ ok: true })
  await idle()
  expect(await read()).toMatchObject({ connected: true, serverUrl: target, workspace: 'new', autoCompute: false })
  expect(site()).toEqual({ server_url: target, default_server_url: SERVER })
  const next = new SiteSelection(home, { serverUrl: SERVER }, home)
  await next.open()
  expect(next.url).toBe(target)
})

it('allows revocation during account outages and never restores a withdrawn grant', async () => {
  const { read, page, idle, set, shell, executable, subprocess } = await fixture()
  await set(true)
  const status = async (value: object) => {
    subprocess.auth = p => p.reply({ stdout: JSON.stringify(value) })
    page.source.start('check')
    await idle()
  }
  await status({ state: 'unreachable' })
  expect(await read()).toMatchObject({ paused: true, autoCompute: false })
  expect((await shell(executable + ' run a.py')).decision).toBe('ask')
  await status(connected)
  expect(await read()).toMatchObject({ paused: false, autoCompute: true })
  await status({ state: 'unreachable' })
  expect(await set(false)).toEqual({ ok: true })
  await status(connected)
  expect(await read()).toMatchObject({ paused: false, autoCompute: false })
})

it('blocks a site switch during a managed launch but permits withdrawing authorization for the next call', async () => {
  const { read, set, remote, shell, executable, ctx, signal } = await fixture()
  await set(true)
  const run = await shell(executable + ' run a.py')
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const active = ctx.waterfall('tools/execute', run.exec, async () => {
    started.resolve()
    await finish.promise
    return { isError: false as const, content: [], value: null }
  })
  await started.promise
  try {
    const state = await read()
    expect(state.busy).toBe(true)
    expect(await remote.switchSite({ revision: state.revision, serverUrl: target }, signal)).toEqual({ ok: false, reason: 'busy' })
    expect(await set(false)).toEqual({ ok: true })
    expect(await set(true)).toEqual({ ok: false, reason: 'busy' })
  } finally {
    finish.resolve()
    await active
  }
  expect(await read()).toMatchObject({ autoCompute: false, busy: false, serverUrl: SERVER })
})

it('commits a fresh login on the same site with automatic use off and expires pending approvals', async () => {
  const { page, idle, read, set, shell, executable, ctx, subprocess } = await fixture()
  const prior = await shell(executable + ' run pending.py')
  await set(true)
  subprocess.auth = p => p.reply({ stdout: JSON.stringify({ ...connected, event: 'complete', login_key: 'f'.repeat(64) }) + '\n' })
  page.source.start('sign-in')
  await idle()
  expect(await read()).toMatchObject({ serverUrl: SERVER, autoCompute: false, connected: true })
  const dispatch = vi.fn()
  await expect(ctx.waterfall('tools/execute', prior.exec, dispatch)).rejects.toMatchObject({ code: 'INFRA_SITE_CONFLICT' })
  expect(dispatch).not.toHaveBeenCalled()
})

it('does not reuse a selected endpoint after an administrator changes or pins the default', async () => {
  const { home } = await fixture()
  const selected = new SiteSelection(home, { serverUrl: SERVER }, home)
  await selected.open()
  await selected.save(target, undefined, new AbortController().signal)
  const deployed = 'https://replacement.example.org:52308'
  const changed = new SiteSelection(home, { serverUrl: deployed }, home)
  await changed.open()
  expect(changed.url).toBe(deployed)
  expect(selected.matchesDisk()).toBe(false)
  await changed.save(target, undefined, new AbortController().signal)
  const pinned = new SiteSelection(home, { serverUrl: deployed, caFile: '/etc/test.crt' }, home)
  await pinned.open()
  expect(pinned.url).toBe(deployed)
  expect(pinned.locked).toBe(true)
})
