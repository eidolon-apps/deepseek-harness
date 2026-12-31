/** A Host for the plugin's specs: scripted processes, a temporary home, and a recording Plugins page registry. */

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { Context } from '@deepseek-ai/cordis'
import CliAccounts from '@deepseek-ai/dsh-cli-account'
import type { ConnectorAccountRegistration } from '@deepseek-ai/dsh-client-ui-connector-account/types'
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted'
import SessionProjectionRegistry from '@deepseek-ai/dsh-session-projection'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type {
  SubprocessCollectedOutputs, SubprocessHandle, SubprocessOutcome, SubprocessOutputReader, SubprocessSpawnSpec,
  SubprocessTerminalEnvironment,
} from '@deepseek-ai/dsh-subprocess'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import * as plugin from '../src/index.ts'
import type { InfraState } from '../src/types.ts'

type Stream = 'stdout' | 'stderr'

/** A process whose managed range exits on termination; a stream the spec collects is read through `collected`. */
export class ScriptedProcess implements SubprocessHandle {
  readonly stdin = undefined
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly control = undefined
  readonly collected: SubprocessCollectedOutputs
  readonly done: Promise<SubprocessOutcome>
  terminated = false
  private readonly written: Record<Stream, string> = { stdout: '', stderr: '' }
  private readonly outcome = Promise.withResolvers<SubprocessOutcome>()
  private readonly exit = Promise.withResolvers<boolean>()

  constructor(readonly spec: SubprocessSpawnSpec) {
    this.done = this.outcome.promise
    this.collected = {
      ...typeof spec.stdio.stdout === 'object' ? { stdout: this.reader('stdout') } : {},
      ...typeof spec.stdio.stderr === 'object' ? { stderr: this.reader('stderr') } : {},
    }
    spec.signal?.addEventListener('abort', () => { this.terminate() }, { once: true })
  }

  /** The arguments after the program. */
  get args(): readonly string[] { return this.spec.argv.slice(1) }

  write(stream: Stream, text: string): void {
    this.written[stream] += text
    this[stream].write(text)
  }

  reply(reply: { stdout?: string; stderr?: string; exitCode?: number }): void {
    if (reply.stdout !== undefined) this.write('stdout', reply.stdout)
    if (reply.stderr !== undefined) this.write('stderr', reply.stderr)
    this.close()
    this.outcome.resolve({ exitCode: reply.exitCode ?? 0, signal: null })
  }

  terminate(): void {
    this.terminated = true
    this.close()
    this.outcome.resolve({ exitCode: null, signal: 'SIGTERM' })
    this.exit.resolve(true)
  }

  waitForExit(): Promise<boolean> { return this.exit.promise }

  private reader(stream: Stream): SubprocessOutputReader {
    return {
      readFrom: (fromByte) => {
        const bytes = Buffer.from(this.written[stream])
        return { text: bytes.subarray(fromByte).toString(), nextOffset: bytes.length, lossy: false }
      },
    }
  }

  private close(): void {
    if (!this.stdout.writableEnded) this.stdout.end()
    if (!this.stderr.writableEnded) this.stderr.end()
  }
}

/** A Python installation and an Infra site, as the plugin's commands see them. */
export class ScriptedSubprocess extends SubprocessRuntime {
  readonly processes: ScriptedProcess[] = []
  /** Version each Python reports; a program that is absent cannot be found. */
  pythons: Record<string, string> = { python3: '3 12' }
  /** Answers `eidolon auth …`. */
  auth: (process: ScriptedProcess) => void = (process) => { process.reply({ stdout: '{"state": "signed-out"}\n' }) }
  /** Answers `pip install …`. */
  pip: (process: ScriptedProcess) => void = (process) => { process.reply({}) }

  override resolveExecutable(command: string): Promise<string> {
    const known = command.includes('/') || command in this.pythons
    return known ? Promise.resolve(command) : Promise.reject(new Error(`${command} not found`))
  }

  override terminalEnvironment(): Promise<SubprocessTerminalEnvironment> { return Promise.resolve({ platform: 'posix' }) }

  override spawn(spec: SubprocessSpawnSpec): ScriptedProcess {
    spec.signal?.throwIfAborted()
    const process = new ScriptedProcess(spec)
    this.processes.push(process)
    queueMicrotask(() => { this.respond(process) })
    return process
  }

  override spawnTerminal(): Promise<never> { throw new Error('the plugin never allocates a terminal') }

  /** Command lines so far, without the program's folder. */
  commands(): string[] {
    return this.processes.map(({ spec }) => [spec.argv[0]!.split('/').at(-1), ...spec.argv.slice(1)].join(' '))
  }

  private respond(process: ScriptedProcess): void {
    const [program, ...args] = process.spec.argv
    if (args[0] === 'auth') this.auth(process)
    else if (args[0] === '-I') process.reply({ stdout: `${this.pythons[program!] ?? '2 7'}\n` })
    else if (args[1] === 'venv') process.reply({})
    else if (args[1] === 'pip') {
      // pip puts the console script beside the Python it runs in.
      if (args.includes('--no-index')) putCommand(join(dirname(program!), '..', '..'))
      this.pip(process)
    }
  }
}

function putCommand(home: string): void {
  const bin = join(home, 'cli', 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'eidolon'), '')
  chmodSync(join(bin, 'eidolon'), 0o755)
}

/** What the plugin registers for the Plugins page. */
export type InfraPage = ConnectorAccountRegistration<InfraState>

/** A running Host with a home of its own. */
export interface InfraHost {
  readonly ctx: Context
  readonly home: string
  readonly subprocess: ScriptedSubprocess
  readonly pages: InfraPage[]
  load(config?: plugin.Config): Promise<InfraPage>
  site(): unknown
  dispose(): Promise<void>
}

/** The site every spec connects to unless it says otherwise. */
export const SERVER = 'https://api.infra.example'

/**
 * Start the services the plugin runs on.
 * @returns the Host; the caller loads the plugin and disposes the Host.
 */
export async function createHost(): Promise<InfraHost> {
  const ctx = new Context()
  await ctx.plugin(SkillRegistry)
  await ctx.plugin(ScriptedSubprocess)
  await ctx.plugin(PersistedSessionDataService)
  await ctx.plugin(SessionProjectionRegistry)
  await ctx.plugin(SystemPrompt)
  const pages: InfraPage[] = []
  ctx.provide('connectorAccounts', {
    register: (page: InfraPage) => { pages.push(page); return () => {} },
    start: (key: string, action: 'sign-in') => pages.find(page => page.key === key)!.source.start(action),
  })
  await ctx.plugin(CliAccounts, { commandTimeoutMs: 5_000 })
  const home = mkdtempSync(join(tmpdir(), 'eidolon-infra-'))
  return {
    ctx, home, pages, subprocess: ctx.subprocess as ScriptedSubprocess,
    load: async (config = { serverUrl: SERVER }) => {
      await ctx.plugin(plugin, { home, ...config })
      return pages.at(-1)!
    },
    site: () => {
      const written: unknown = JSON.parse(readFileSync(join(home, 'site.json'), 'utf8'))
      return written
    },
    dispose: async () => {
      await ctx.fiber.dispose()
      rmSync(home, { recursive: true, force: true })
    },
  }
}
