/** A scripted Eidolon Infra. It answers the launcher as a test prescribes and keeps every command and order it got. */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { vi } from 'vitest'
import type { EidolonInfra } from '../../src/service.ts'
import type { Identity } from '../../src/train/identity.ts'

/** What the site answers to one order. Without any field the run ends with an empty receipt. */
export interface Script {
  /** Fields of the receipt beside the run and its binding. */
  readonly result?: object
  /** Fields of the release receipt that differ from a confirmed one. */
  readonly release?: object
  readonly log?: string
  readonly samples?: string
  /** Shown files that the launcher copied, by digest. */
  readonly media?: Readonly<Record<string, string>>
  /** Lines printed after the site acknowledged the call. */
  readonly progress?: readonly ({ readonly stage: string } & Readonly<Record<string, unknown>>)[]
  /** The site refused before anything was submitted. */
  readonly refused?: boolean
  /** The launcher ends by itself before it contacts the site. */
  readonly ended?: boolean
  /** The launcher loses the site after this stage. */
  readonly lost?: 'preparing' | 'uploading' | 'deployed' | 'submitting' | 'submitted'
  /** The run ends after this, or when nobody follows it any more. */
  readonly hold?: Promise<void>
}

export const digest = (letter: string): string => letter.repeat(64)
/** @returns a file as a receipt lists it. */
export const saved = (path: string, letter = 'a') => ({ path, bytes: 10, digest: digest(letter) })

/** A program that wrote its measurement. */
export const success = (more: object = {}): Script => ({
  result: { seconds: 3, result: { files: [saved('metrics.json')], missing: [], metrics: [{ name: 'score', value: 0.5 }], reloaded: true, ...more } },
})
/** A run that ended without its result. */
export const failed = (reason: string): Script => ({ result: { seconds: 2, failure: { reason, ...reason === 'program' && { exitCode: 1 } } } })
/** A run that goes on until it is stopped or nobody follows it. */
export const endless: Script = { hold: new Promise<void>(() => {}) }
/** A program that wrote exactly these texts. */
export const wrote = (contents: Readonly<Record<string, string>>, more: object = {}): Script => success({
  files: Object.entries(contents).map(([path, text]) => ({ path, bytes: Buffer.byteLength(text), digest: createHash('sha256').update(text).digest('hex') })), metrics: [], ...more,
})

interface FetchRequest { readonly files: readonly { readonly path: string }[] }

/** The site with one signed-in account. */
export class Site {
  /** Answer to the next orders. */
  script: Script = success()
  account: Identity = { site: 'https://test.invalid', workspace: 'lab', user: '', environment: '' }
  /** Whether the command that reaches the site is installed. */
  available = true
  /** How a stop ends: with a receipt, with an error, without a word, or with a word but no receipt. */
  stop: 'confirmed' | 'failed' | 'silent' | 'unreleased' = 'confirmed'
  /** Texts of the saved results that the site still holds, by path. */
  held: Readonly<Record<string, string>> = {}
  readonly commands: string[] = []
  readonly orders: Record<string, unknown>[] = []
  /** Login that each command was bound to. */
  readonly loginKeys: (string | undefined)[] = []
  /** Permission of the signed-in account to run without a card. */
  readonly autoCompute = vi.fn<() => AbortSignal | undefined>()
  readonly infra = {
    available: () => this.available, autoCompute: this.autoCompute,
    python: (...call: Parameters<EidolonInfra['python']>) => this.python(...call),
  }

  /** Answers who is signed in. */
  identify: () => { exitCode: number; answer?: object } = () => ({ exitCode: 0, answer: this.account })

  /** Copies saved results into a folder, each under its position in the request. */
  fetch: (request: FetchRequest, folder: string, signal: AbortSignal) => Promise<string> = async ({ files }, folder) => {
    if (files.some(({ path }) => this.held[path] === undefined)) return 'missing'
    files.forEach(({ path }, index) => { writeFileSync(join(folder, String(index)), this.held[path]!) })
    return 'finished'
  }

  private readonly python: EidolonInfra['python'] = async ([program, command, path], { onLine, signal, loginKey }) => {
    const end = (exitCode: number | null) => ({ exitCode, stderr: 'private-diagnostics' })
    if (program.endsWith('identity.py')) {
      const { exitCode, answer } = this.identify()
      if (answer) onLine(JSON.stringify(answer))
      return end(exitCode)
    }
    this.commands.push(command!)
    this.loginKeys.push(loginKey)
    const order = JSON.parse(readFileSync(path!, 'utf8')) as { run: string; local: string } & FetchRequest
    const { script } = this
    const at = (suffix: string) => path!.replace(/\.json$/u, suffix)
    const write = (suffix: string, text: string) => { writeFileSync(at(suffix), text) }
    const say = (stage: string, more: object = {}) => { onLine(JSON.stringify({ stage, line: 'private-line', ...more })) }
    const progress = () => { for (const { stage, ...more } of script.progress ?? []) say(stage, more) }
    const release = () => {
      write('.release.json', JSON.stringify({ app: 'ap-1', call: existsSync(at('.call')) ? 'fc-1' : null, state: 'STOPPED', tasks: 0, ...script.release }))
    }
    if (command === 'fetch') {
      const stage = await this.fetch(order, dirname(path!), signal)
      say(stage)
      return end(stage === 'lost' ? 1 : 0)
    }
    if (command === 'stop') {
      if (this.stop === 'confirmed') release()
      if (this.stop === 'confirmed' || this.stop === 'unreleased') say('stopped')
      return end(this.stop === 'failed' ? 1 : 0)
    }
    if (command === 'start') {
      this.orders.push({ ...order })
      if (script.ended) return end(1)
    }
    if (!script.refused) {
      const steps = { preparing: '.submitting', uploading: undefined, deployed: '.app', submitting: undefined, submitted: '.call' } as const
      const marks = { '.submitting': 'request', '.app': 'ap-1', '.call': 'fc-1' } as const
      for (const stage of ['preparing', 'uploading', 'deployed', 'submitting', 'submitted'] as const) {
        const mark = steps[stage]
        if (mark) write(mark, marks[mark])
        if (command === 'start' || stage === 'submitted') say(stage)
        if (script.lost === stage) {
          progress()
          say('unreachable')
          return end(1)
        }
      }
      progress()
      const aborted = new Promise<void>(resolve => { signal.addEventListener('abort', () => { resolve() }, { once: true }) })
      if (script.hold) await Promise.race([script.hold, aborted])
      if (signal.aborted) return end(null)
      release()
    }
    if (script.log !== undefined) write('.log', script.log)
    if (script.samples !== undefined) write('.samples.jsonl', script.samples)
    if (script.media) {
      mkdirSync(at('.media'))
      for (const [name, text] of Object.entries(script.media)) write(`.media/${name}`, text)
    }
    write('.result.json', JSON.stringify({ run: order.run, local: order.local, ...script.result }))
    say('finished')
    return end(0)
  }
}
