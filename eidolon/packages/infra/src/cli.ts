/** The managed `eidolon` command: its location and its installation into a Python environment of its own. */

import { createHash } from 'node:crypto'
import { accessSync, constants, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Context } from '@deepseek-ai/cordis'
import type { SubprocessOutputReader, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'

/** The name the skill runs the command by. */
export const PROGRAM = 'eidolon'

const PACKAGE_PYTHON = fileURLToPath(new URL('../python/', import.meta.url))
const OUTPUT_BYTES = 16384
const TERMINATE_GRACE_MS = 2_000
/** Python versions the client supports. */
const MINORS = [11, 12, 13, 14, 15]
const WINDOWS = process.platform === 'win32'
const VERSION_SCRIPT = 'import sys; print(*sys.version_info[:2])'

/** The `eidolon` command under one folder. */
export class EidolonCli {
  /** Absolute path of the command; the file is there while {@link installed} returns true. */
  readonly executable: string
  private readonly bundled: boolean
  private readonly environment: string
  private readonly python: string
  private readonly marker: string
  private readonly wheel: string

  /**
   * @param home - folder that holds the command's environment.
   * @param configuredPython - absolute path of the Python to use instead of searching for one.
   * @param subprocess - runs Python and pip.
   * @param logger - receives the reason of a failed installation.
   * @param packaged - folder with the packaged wheel and the locked requirements.
   */
  constructor(
    home: string,
    private readonly configuredPython: string | undefined,
    private readonly subprocess: SubprocessRuntime,
    private readonly logger: Context['logger'],
    private readonly packaged: string = PACKAGE_PYTHON,
  ) {
    const bundled = join(packaged, 'studio')
    this.bundled = existsSync(bundled)
    this.environment = this.bundled ? bundled : join(home, 'cli')
    const bin = join(this.environment, WINDOWS ? 'Scripts' : 'bin')
    this.executable = join(bin, WINDOWS ? `${PROGRAM}.exe` : PROGRAM)
    this.python = join(bin, WINDOWS ? 'python.exe' : 'python')
    this.marker = join(this.environment, 'installed')
    const wheel = readdirSync(join(packaged, 'dist')).find(file => file.endsWith('.whl'))
    if (wheel === undefined) throw new Error(`eidolon-infra: no wheel in ${join(packaged, 'dist')}; build the plugin first`)
    this.wheel = join(packaged, 'dist', wheel)
  }

  /**
   * Check whether the packaged version of the command is in place.
   * @returns false for a missing, unfinished, or outdated installation.
   */
  installed(): boolean {
    try {
      accessSync(this.executable, constants.X_OK)
      return readFileSync(this.marker, 'utf8') === this.identity()
    } catch (_missing) { return false }
  }

  /**
   * Verify a read-only bundled command, or install the locked packages in the managed environment.
   * A failure other than an abort is logged, because the account operation that installs discards what it throws.
   * @param signal - aborts the installation.
   * @returns once {@link installed} returns true.
   */
  async install(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    if (this.bundled) {
      if (!this.installed()) throw new Error('Bundled Eidolon CLI is damaged. Reinstall the application.')
      return
    }
    try {
      const python = await this.findPython(signal)
      await this.run([python, '-m', 'venv', '--clear', this.environment], signal)
      const pip = [this.python, '-m', 'pip', 'install', '--quiet', '--disable-pip-version-check', '--no-input'] as const
      await this.run([...pip, '--require-hashes', '-r', join(this.packaged, 'requirements.lock')], signal)
      await this.run([...pip, '--no-deps', '--no-index', this.wheel], signal)
      // Written last: an interrupted installation is not taken for a finished one.
      writeFileSync(this.marker, this.identity())
    } catch (error) {
      if (!signal.aborted) this.logger.warn('eidolon-infra: could not install the eidolon command', error)
      throw error
    }
  }

  /** What an up-to-date installation was made from. */
  private identity(): string {
    return createHash('sha256').update(readFileSync(this.wheel)).update(readFileSync(join(this.packaged, 'requirements.lock'))).digest('hex')
  }

  private async findPython(signal: AbortSignal): Promise<string> {
    if (this.configuredPython !== undefined) {
      if (await this.suitable(this.configuredPython, signal)) return this.configuredPython
      throw new Error(`eidolon-infra: ${this.configuredPython} is not Python 3.${String(MINORS[0])} to 3.${String(MINORS.at(-1))}`)
    }
    const bundled = process.env.DSH_PRIMARY_RUNTIME
    const candidates = [
      ...bundled === undefined || bundled === '' ? [] : [join(bundled, 'dependencies', 'python', ...WINDOWS ? ['python.exe'] : ['bin', 'python3'])],
      ...WINDOWS ? ['python'] : ['python3.13', 'python3.12', 'python3.11', 'python3'],
    ]
    for (const candidate of candidates) if (await this.suitable(candidate, signal)) return candidate
    throw new Error(`eidolon-infra: no Python 3.${String(MINORS[0])} or newer among ${candidates.join(', ')}; set python in the plugin's configuration`)
  }

  private async suitable(python: string, signal: AbortSignal): Promise<boolean> {
    try {
      const [major, minor] = (await this.run([python, '-I', '-c', VERSION_SCRIPT], signal)).trim().split(' ').map(Number)
      return major === 3 && minor !== undefined && MINORS.includes(minor)
    } catch (error) {
      signal.throwIfAborted()
      this.logger.debug(`eidolon-infra: ${python} is not usable`, error)
      return false
    }
  }

  /** @param url - validated SDK origin. @param signal - bounded request lifetime.
   * @returns the anonymous gRPC check output.
   */
  async probe(url: string, signal: AbortSignal): Promise<string> {
    return this.run([this.executable, 'auth', 'probe', url], signal, 4)
  }

  private async run(argv: readonly [string, ...string[]], signal: AbortSignal, acceptedExitCode = 0): Promise<string> {
    const program = await this.subprocess.resolveExecutable(argv[0], undefined, signal)
    signal.throwIfAborted()
    const handle = this.subprocess.spawn({
      argv: [program, ...argv.slice(1)], cwd: homedir(),
      stdio: { stdin: 'ignore', stdout: { maxBytes: OUTPUT_BYTES }, stderr: { maxBytes: OUTPUT_BYTES } },
      graceMs: TERMINATE_GRACE_MS, signal,
    })
    try {
      const outcome = await handle.done
      signal.throwIfAborted()
      const text = (stream: 'stdout' | 'stderr'): string => (handle.collected[stream] as SubprocessOutputReader).readFrom(0).text
      if (outcome.exitCode !== 0 && outcome.exitCode !== acceptedExitCode) {
        throw new Error(`eidolon-infra: ${argv.slice(0, 4).join(' ')} exited with ${String(outcome.exitCode ?? outcome.signal)}\n${text('stderr')}`.trimEnd())
      }
      return text('stdout')
    } finally {
      handle.terminate()
      await handle.waitForExit()
    }
  }
}
