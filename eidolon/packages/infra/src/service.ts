/** `ctx.eidolonInfra`: runs a Python program with the client and the sign-in of the `eidolon` command. */

import { homedir } from 'node:os'
import { createInterface } from 'node:readline'
import type { SubprocessOutputReader, SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type { EidolonCli } from './cli.ts'

const STDERR_BYTES = 16384
const TERMINATE_GRACE_MS = 5_000

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Runs programs that use Eidolon Infra. */
    eidolonInfra: EidolonInfra
  }
}

/** How a program ended. */
export interface ProgramOutcome {
  /** Null when a signal ended it. 3 means that nobody is signed in or the sign-in was refused. */
  readonly exitCode: number | null
  /** The last 16 KiB of standard error. */
  readonly stderr: string
}

/** Access to Eidolon Infra for other plugins on this Host. */
export class EidolonInfra {
  /**
   * @param cli - the command.
   * @param ready - whether a site is set and the command is installed.
   * @param subprocess - runs the command.
   */
  constructor(private readonly cli: EidolonCli, private readonly ready: () => boolean, private readonly subprocess: SubprocessRuntime) {}

  /** Whether {@link python} can run now. It does not tell whether somebody is signed in. */
  available(): boolean { return this.ready() }

  /**
   * Run a Python program to its end. It starts no approval; the caller asks the user first when it starts compute.
   * @param argv - absolute path of the program, then its arguments.
   * @param options - `onLine` receives each line of standard output; `signal` ends the program. Optional `stdin` passes a private batch to fd 0 instead of exposing it in process arguments.
   * @returns how it ended, also after an abort.
   */
  async python(argv: readonly [string, ...string[]], options: { stdin?: string; onLine: (line: string) => void; signal: AbortSignal }): Promise<ProgramOutcome> {
    const handle = this.subprocess.spawn({
      argv: [this.cli.executable, 'python', ...argv], cwd: homedir(),
      stdio: { stdin: options.stdin === undefined ? 'ignore' : { data: options.stdin }, stdout: 'pipe', stderr: { maxBytes: STDERR_BYTES } },
      graceMs: TERMINATE_GRACE_MS, signal: options.signal,
    })
    try {
      const lines = handle.stdout === undefined ? undefined : createInterface({ input: handle.stdout })
      lines?.on('line', options.onLine)
      const read = lines === undefined ? undefined : new Promise<void>((resolve) => { lines.once('close', resolve) })
      const { exitCode } = await handle.done
      await read
      return { exitCode, stderr: (handle.collected.stderr as SubprocessOutputReader).readFrom(0).text }
    } finally {
      handle.terminate()
      await handle.waitForExit()
    }
  }
}
