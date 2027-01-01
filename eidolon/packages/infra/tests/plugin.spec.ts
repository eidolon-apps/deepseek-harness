import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as shellEnv from '@deepseek-ai/dsh-shell-env'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { approvalReason, GUARDED } from '../src/gate.ts'
import { en, zh } from '../src/locales.ts'
import { SIGN_IN_MESSAGE } from '../src/refusal.ts'
import { EidolonCli } from '../src/cli.ts'
import { createHost, SERVER, type InfraHost, type InfraPage } from './harness.ts'

let host: InfraHost
beforeEach(async () => { host = await createHost() })
afterEach(async () => { await host.dispose() })

const CONNECTED = '{"state": "connected", "workspace": "team", "user": "lin", "expires_at": 1893456000}\n'

const idle = (page: InfraPage) => vi.waitFor(() => {
  const view = page.source.snapshot()
  expect(view.operation).toBeUndefined()
  expect(view.result).toBeDefined()
  return view
})
const shown = (page: InfraPage) => page.present(page.source.snapshot())
const skills = async () => (await host.ctx.skills.list()).map(skill => skill.name)

describe('without an Infra address', () => {
  it('runs nothing, lists no skill, and says what to set', async () => {
    const page = await host.load({})
    page.source.start('check')
    const view = await idle(page)
    expect(view.account).toEqual({ state: 'no-site' })
    expect(host.subprocess.processes).toEqual([])
    expect(shown(page).buttons).toEqual([])
    expect(shown(page).detail).toEqual({ en: en['detail.no-site'], zh: zh['detail.no-site'] })
    expect(await skills()).toEqual([])
  })

  it.each(['http://api.infra.example', 'api.infra.example', 'ftp://api.infra.example'])('refuses %s', async (serverUrl) => {
    await expect(host.load({ serverUrl })).rejects.toThrow('https://')
  })

  it('refuses half a tunnel', async () => {
    await expect(host.load({ serverUrl: SERVER, tunnelPort: 8443 })).rejects.toThrow('together')
  })
})

describe('installation', () => {
  it('refuses to repair a damaged bundled command using a personal environment', async () => {
    const python = join(host.home, 'python')
    mkdirSync(join(python, 'dist'), { recursive: true })
    mkdirSync(join(python, 'studio'))
    writeFileSync(join(python, 'dist', 'cli.whl'), '')
    const cli = new EidolonCli(host.home, undefined, host.subprocess, host.ctx.logger, python)
    expect(cli.installed()).toBe(false)
    await expect(cli.install(new AbortController().signal)).rejects.toThrow('Reinstall')
    expect(host.subprocess.processes).toEqual([])
  })

  it('starts with the plugin, writes the site, and then lists the skill', async () => {
    const before = host.ctx.skills.list()
    const page = await host.load({ serverUrl: `${SERVER}/`, caFile: '/ca.pem', tunnelDomain: 'infra.example', tunnelPort: 8443 })
    await before
    expect((await idle(page)).account).toEqual({ state: 'signed-out' })
    expect(host.site()).toEqual({ server_url: SERVER, ca_file: '/ca.pem', tunnel_domain: 'infra.example', tunnel_port: 8443 })
    const [version, venv, locked, wheel, status] = host.subprocess.commands()
    expect(version).toContain('python3 -I')
    expect(venv).toBe(`python3 -m venv --clear ${join(host.home, 'cli')}`)
    expect(locked).toContain('--require-hashes -r')
    expect(wheel).toMatch(/--no-deps --no-index .*eidolon_cli-.*\.whl$/u)
    expect(status).toBe('eidolon auth status --host')
    expect(await skills()).toEqual(['eidolon-infra'])
  })

  it('keeps the settings readable by the user only', async () => {
    await host.load()
    expect(statSync(join(host.home, 'site.json')).mode & 0o077).toBe(0)
  })

  it('is not repeated while the packaged command is unchanged, and is when it changed', async () => {
    const page = await host.load()
    await idle(page)
    const first = host.subprocess.processes.length
    page.source.start('check')
    await vi.waitFor(() => { expect(host.subprocess.processes).toHaveLength(first + 1) })
    await idle(page)
    writeFileSync(join(host.home, 'cli', 'installed'), 'older')
    page.source.start('check')
    await vi.waitFor(() => { expect(host.subprocess.commands().filter(line => line.includes('venv'))).toHaveLength(2) })
    await idle(page)
  })

  it('skips Python versions the client does not support', async () => {
    host.subprocess.pythons = { 'python3.13': '3 10', 'python3.11': '3 11', python3: '3 9' }
    await idle(await host.load())
    expect(host.subprocess.commands().find(line => line.includes('venv'))).toMatch(/^python3\.11 /u)
  })

  it.each([
    ['no suitable Python', () => { host.subprocess.pythons = { python3: '3 9' } }],
    ['a failed download', () => { host.subprocess.pip = (process) => { process.reply({ stderr: 'no network', exitCode: 1 }) } }],
  ])('reports %s and can be retried', async (_reason, breakIt) => {
    breakIt()
    const page = await host.load()
    expect((await idle(page)).account).toEqual({ state: 'not-installed' })
    expect(shown(page).buttons.map(button => button.command)).toEqual([{ kind: 'start', operation: 'check' }])
    expect(await skills()).toEqual([])
    host.subprocess.pythons = { python3: '3 12' }
    host.subprocess.pip = (process) => { process.reply({}) }
    page.source.start('check')
    await vi.waitFor(() => { expect(page.source.snapshot().account).toEqual({ state: 'signed-out' }) })
    expect(await skills()).toEqual(['eidolon-infra'])
  })
})

describe('account', () => {
  const link = (url: string, opened = false) => `${JSON.stringify({ event: 'link', url, code: 'ABCD-EFGH', opened })}\n`

  it('signs in: offers the page and the code, then shows who is connected', async () => {
    const page = await host.load()
    await idle(page)
    let login!: { reply(reply: { stdout: string }): void }
    host.subprocess.auth = (process) => {
      if (process.args[1] === 'status') { process.reply({ stdout: CONNECTED }); return }
      login = process
      process.write('stdout', link('https://console.infra.example/approve?port=5'))
    }
    page.source.start('sign-in')
    await vi.waitFor(() => { expect(page.source.snapshot().operation?.authorizationUrl).toBe('https://console.infra.example/approve?port=5') })
    expect(shown(page).detail).toMatchObject({ en: expect.stringContaining('ABCD-EFGH') })
    expect(shown(page).buttons.map(button => button.command.kind)).toEqual(['open', 'cancel'])
    login.reply({ stdout: '{"event": "complete", "workspace": "team"}\n' })
    await vi.waitFor(() => { expect(page.source.snapshot().account.state).toBe('connected') })
    await idle(page)
    expect(page.source.snapshot().account).toEqual({ state: 'connected', workspace: 'team', user: 'lin', expiresAt: 1893456000 })
    expect(shown(page).detail).toMatchObject({ zh: 'lin，工作空间：team' })
  })

  it.each([
    'https://modal.com/token-flow/tf-1', 'https://console.other.example/approve', 'http://console.infra.example/approve',
  ])('never offers %s', async (url) => {
    const page = await host.load()
    await idle(page)
    host.subprocess.auth = (process) => { process.write('stdout', link(url)) }
    page.source.start('sign-in')
    await vi.waitFor(() => { expect(page.source.snapshot().result).toMatchObject({ kind: 'sign-in', outcome: 'failed' }) })
    expect(page.source.snapshot().account).toEqual({ state: 'signed-out' })
    expect(host.subprocess.processes.at(-1)!.terminated).toBe(true)
  })

  it('waits without a link when the command opened a console on this computer itself', async () => {
    const page = await host.load()
    await idle(page)
    host.subprocess.auth = (process) => { process.write('stdout', link('http://localhost:3000/approve', true)) }
    page.source.start('sign-in')
    await vi.waitFor(() => { expect(page.source.snapshot().account.state).toBe('authorizing') })
    expect(shown(page).buttons.map(button => button.command.kind)).toEqual(['cancel'])
  })

  it('returns to signed-out when the sign-in is cancelled, and stops the command', async () => {
    const page = await host.load()
    await idle(page)
    host.subprocess.auth = (process) => { process.write('stdout', link('https://console.infra.example/approve')) }
    page.source.start('sign-in')
    await vi.waitFor(() => { expect(page.source.snapshot().account.state).toBe('authorizing') })
    page.source.cancel(page.source.snapshot().operation!.id)
    await vi.waitFor(() => { expect(page.source.snapshot().operation).toBeUndefined() })
    expect(page.source.snapshot().account).toEqual({ state: 'signed-out' })
    expect(host.subprocess.processes.at(-1)!.terminated).toBe(true)
  })

  it('keeps the account when the site cannot be reached', async () => {
    host.subprocess.auth = (process) => { process.reply({ stdout: '{"state": "unreachable", "error": "TimeoutError"}\n', exitCode: 4 }) }
    const page = await host.load()
    expect((await idle(page)).account).toEqual({ state: 'unreachable' })
    expect(shown(page).detail).toMatchObject({ en: expect.stringContaining('still signed in') })
  })

  it.each([[true, { state: 'signed-out' }], [false, { state: 'signed-out', reason: 'not-revoked' }]])(
    'signs out (revoked on the site: %s)', async (revoked, account) => {
      host.subprocess.auth = (process) => {
        process.reply({ stdout: process.args[1] === 'logout' ? `${JSON.stringify({ state: 'signed-out', revoked })}\n` : CONNECTED })
      }
      const page = await host.load()
      await idle(page)
      expect(shown(page).buttons.map(button => button.command)).toEqual([
        { kind: 'start', operation: 'sign-in' }, { kind: 'start', operation: 'sign-out' },
      ])
      expect(shown(page).buttons[1]?.confirm).toBeDefined()
      page.source.start('sign-out')
      await vi.waitFor(() => { expect(page.source.snapshot().account).toEqual(account) })
    })

  it('is checked again when a command of the agent reports a refused sign-in, and only then', async () => {
    let status = CONNECTED
    host.subprocess.auth = (process) => { process.reply({ stdout: status }) }
    const page = await host.load()
    await idle(page)
    const checks = () => host.subprocess.commands().filter(line => line === 'eidolon auth status --host').length
    const before = checks()
    const finish = (command: string, text: string) => {
      const exec = { arguments: { command } } as Partial<ToolExecution> as ToolExecution
      host.ctx.emit('tools/result', exec, { isError: false, value: null, content: [{ type: 'text', text }] })
    }
    const refused = `eidolon: Eidolon Infra refused the saved sign-in; it expired or was revoked. ${SIGN_IN_MESSAGE}`

    finish('/bin/eidolon app list', 'Apps')
    finish('cat notes.txt', refused)
    expect(checks()).toBe(before)

    status = '{"state": "signed-out", "rejected": true}\n'
    finish('/bin/eidolon app list', refused)
    await vi.waitFor(() => { expect(page.source.snapshot().account).toEqual({ state: 'signed-out', reason: 'rejected' }) })
    expect(shown(page).connect).toBeDefined()
  })

  it('recognizes the text the command prints', () => {
    expect(readFileSync(join(import.meta.dirname, '../python/eidolon_cli/main.py'), 'utf8')).toContain(`SIGN_IN = "${SIGN_IN_MESSAGE}"`)
  })

  it('reports output it does not understand as a failure', async () => {
    host.subprocess.auth = (process) => { process.reply({ stdout: 'Traceback' , exitCode: 1 }) }
    const page = await host.load()
    expect((await idle(page)).result?.outcome).toBe('failed')
    expect(shown(page).phase).toBe('unavailable')
  })
})

describe('approval', () => {
  const PATH = '/home/me/.dsh/eidolon-infra/cli/bin/eidolon'

  it('names only the reviewed commands to the client of that shell execution', async () => {
    await host.ctx.plugin(shellEnv)
    await host.load()
    const check = async (command: string) => {
      const exec = { name: 'bash', arguments: { command }, token: {} } as ToolExecution
      const decision = await host.ctx.waterfall('tools/pre-execute', exec, async () => ({ kind: 'allow' as const }))
      return [decision.kind, host.ctx.shellEnv.collect(exec).DSH_EIDOLON_COMMANDS]
    }
    expect(await check(`"${PATH}" run --detach job.py`)).toEqual(['ask', 'run'])
    expect(await check('./run.sh')).toEqual(['allow', undefined])
    expect(await check(`${PATH} run --help`)).toEqual(['allow', undefined])
    expect(await check(`${PATH} deploy job.py && ${PATH} volume rm data x`)).toEqual(['ask', 'deploy,volume rm'])
  })

  it.each([
    `${PATH} run job.py`, `"${PATH}" run --detach job.py`, `cd work && ${PATH} deploy job.py`, `${PATH}  shell`,
    `C:\\eidolon.exe run job.py`, `${PATH} python call.py`, `${PATH} endpoint create x`, `${PATH} run --help; ${PATH} run job.py`,
    `${PATH} deploy job.py # --help`, `${PATH} run job.py --help`, `${PATH} run --help job.py`, `${PATH} container exec x sh`,
  ])('is asked for compute: %s', (command) => { expect(approvalReason(command)).toBe('gate.compute') })

  it.each([`${PATH} volume rm data x`, `${PATH} secret delete key`, `${PATH} queue clear q`])(
    'is asked for a deletion: %s', (command) => { expect(approvalReason(command)).toBe('gate.delete') })

  it.each([
    `${PATH} auth status`, `${PATH} app list`, `${PATH} app logs run`, `${PATH} app stop x`, `${PATH} run --help`, `${PATH} run -h`,
    `${PATH} volume rm --help | head`, `${PATH} deploy --help 2>&1`, `(${PATH} run --help)`,
    `${PATH} volume put data a b`, `${PATH} volume list`, `"${PATH}" volume get experiment-results /run results`, 'npm run build', 'ls eidolon-runs', 'cat eidolon/run.py',
  ])('is not asked for: %s', (command) => { expect(approvalReason(command)).toBeUndefined() })

  it('guards the same commands in the client, which also sees calls hidden in a script', () => {
    const source = readFileSync(join(import.meta.dirname, '../python/eidolon_cli/main.py'), 'utf8')
    const guarded = /^GUARDED = \{(.*?)^\}/msu.exec(source)?.[1]?.match(/(?<=")[a-z -]+(?=")/gu)?.filter(name => /[a-z]/u.test(name))
    expect(guarded?.sort()).toEqual(Object.values(GUARDED).flat().sort())
  })
})

describe('text', () => {
  it('names only Eidolon Infra to the user', () => {
    for (const text of [...Object.values(en), ...Object.values(zh)]) expect(text).not.toMatch(/modal/iu)
  })
})
