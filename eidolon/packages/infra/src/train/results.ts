/** What a run left behind: its output and samples on this Host, and saved files on the site. Nothing here starts a run. */

import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { mediaType, type MediaType, type TrialMedia } from '../shared/media.ts'
import { sizeText } from './approval.ts'
import { TrainingError } from './error.ts'
import type { TrialVersion } from './history.ts'
import { destination, type ComputeInfra } from './identity.ts'
import { readLocalBytes, readLocalFile } from './local-files.ts'
import { attempts, sameSite, SCRIPTS, sha256, type RunSettings } from './order.ts'
import type { TrainingRecord } from './record.ts'
import type { Retrieved, TrialFiles, TrialSource } from './trials.ts'

/** Starts, follows, stops and reads runs with the site's own client. */
export const LAUNCHER = join(SCRIPTS, 'launch.py')

const fetched = z.object({ stage: z.enum(['missing', 'finished']) })
const sampleRow = z.strictObject({
  input: z.string(), inputFile: z.string().optional(), reference: z.string().optional(), referenceFile: z.string().optional(),
  outputs: z.array(z.strictObject({ name: z.string(), text: z.string(), file: z.string().optional() })).min(1),
})

/** @param text - one line that should hold JSON. @returns its value, or nothing. */
export function parseLine(text: string): unknown {
  try { return JSON.parse(text) } catch (_notJson) { return undefined }
}

/** Reads private files of one exact attempt. A copy of another attempt never stands in for it. */
export class Results implements TrialFiles, TrialSource {
  /**
   * @param infra - the plugin's connected CLI.
   * @param settings - limits and the private folder.
   */
  constructor(private readonly infra: ComputeInfra, private readonly settings: RunSettings) {}

  async evidence(record: TrainingRecord, value: TrialVersion, run: string, page: { offset: number; limit: number }): ReturnType<TrialSource['evidence']> {
    if (value.start?.run !== run && !value.previous?.some(prior => prior.start.run === run)) return
    const log = this.output(record, run)
    const lines = this.read(this.stored(record, run, '.samples.jsonl'), this.settings.maxViewBytes)?.split('\n').filter(Boolean) ?? []
    const rows = z.array(sampleRow).safeParse(lines.slice(page.offset, page.offset + page.limit).map(parseLine)).data
    const show = (path: string | undefined) => path === undefined ? undefined : this.shown(record, value, run, path)?.media
    const samples = lines.length && rows ? { total: lines.length, offset: page.offset, rows: rows.map(({ inputFile, referenceFile, outputs, ...row }) => {
      const [inputMedia, referenceMedia] = [show(inputFile), show(referenceFile)]
      return { ...row, ...inputMedia && { inputMedia }, ...referenceMedia && { referenceMedia }, outputs: outputs.map(({ file, ...answer }) => {
        const media = show(file)
        return { ...answer, ...media && { media } }
      }) }
    }) } : undefined
    if (log === undefined && !samples) return
    return { ...log !== undefined && { log }, ...samples && { samples } }
  }

  media(record: TrainingRecord, value: TrialVersion, run: string, path: string): { readonly type: MediaType; readonly data: Uint8Array } | undefined {
    const { file, copy, media } = this.shown(record, value, run, path) ?? {}
    if (!file || !copy || !media) return
    const data = readLocalBytes(copy, file.bytes)
    return sha256(data) === file.digest ? { type: media.type, data } : undefined
  }

  /** A file that a sample shows, as its receipt describes it, and its copy on this Host. */
  private shown(record: TrainingRecord, value: TrialVersion, run: string, path: string) {
    const attempt = attempts(value).find(row => row.start.run === run)
    const file = attempt && 'result' in attempt.outcome ? attempt.outcome.result.files.find(row => row.path === path) : undefined
    const type = mediaType(path)
    if (!file || !type) return
    const copy = this.stored(record, run, '.media', file.digest)
    return { file, copy, media: { path, type, stored: copy !== undefined } satisfies TrialMedia }
  }

  async retrieve(record: TrainingRecord, value: TrialVersion, run: string, paths: readonly string[], signal: AbortSignal): Promise<Retrieved> {
    const source = attempts(value).find(row => row.start.run === run)
    const receipt = source && 'result' in source.outcome ? source.outcome.result.files : []
    const files = paths.map(path => receipt.find(file => file.path === path)).filter(file => !!file)
    if (!source || !files.length || files.length !== paths.length) {
      throw new TrainingError('This run saved no file with that name. Read the trial and copy a path from its files.', 'RUN_NOT_FOUND')
    }
    const { maxFetchBytes, home, reconnectSeconds } = this.settings
    if (files.reduce((sum, { bytes }) => sum + bytes, 0) > maxFetchBytes) {
      throw new TrainingError(`One request copies at most ${sizeText(maxFetchBytes)}. Name fewer or smaller files.`, 'TRIAL_INVALID')
    }
    const account = await destination(this.infra, signal, reconnectSeconds)
    if (!sameSite(record, source.start, account)) {
      throw new TrainingError('These results were saved in another Eidolon Infra workspace. Reconnect to it or produce them again.', 'TRIAL_NOT_READY')
    }
    mkdirSync(home, { recursive: true, mode: 0o700 })
    // The Host keeps agents out of this folder, which also holds orders and private output.
    const folder = mkdtempSync(join(realpathSync.native(home), 'fetch-'))
    const clear = () => rm(folder, { recursive: true, force: true })
    try {
      const request = join(folder, 'request.json')
      writeFileSync(request, JSON.stringify({ run, identity: account, volume: record.volume, files }), { mode: 0o600 })
      let state: string | undefined
      const { exitCode } = await this.infra.python([LAUNCHER, 'fetch', request], {
        signal, onLine: line => { state = fetched.safeParse(parseLine(line)).data?.stage ?? state },
      })
      signal.throwIfAborted()
      if (state === 'missing') throw new TrainingError('The site no longer holds these files, or they changed after the run. Run the trial again to produce them.', 'RUN_NOT_FOUND')
      if (exitCode !== 0 || state !== 'finished') throw new TrainingError('Could not copy the results from Eidolon Infra. Nothing was saved. Check the connection and try again.', 'INFRA_FAILED')
    } catch (failure) {
      await clear()
      throw failure
    }
    return { files: files.map(({ path }, index) => ({ path, local: join(folder, String(index)) })), [Symbol.asyncDispose]: clear }
  }

  /** @param record - conversation that owns the run. @param run - attempt. @returns the end of what its program printed, when this Host holds it. */
  output(record: TrainingRecord, run: string): string | undefined {
    // A replaced byte can take three, and the worker adds its own notes.
    return this.read(this.stored(record, run, '.log'), this.settings.maxLogBytes * 4)
  }

  /** @param record - conversation that owns the run. @param run - attempt. @returns whether its output is on this Host. */
  hasOutput(record: TrainingRecord, run: string): boolean { return this.stored(record, run, '.log') !== undefined }

  private stored(record: TrainingRecord, run: string, suffix: '.log' | '.samples.jsonl' | '.media', file = ''): string | undefined {
    const name = join(record.key, run + suffix, file)
    return existsSync(join(this.settings.home, name)) ? join(realpathSync.native(this.settings.home), name) : undefined
  }

  private read(path: string | undefined, limit: number): string | undefined {
    if (path === undefined) return
    try { return readLocalFile(path, limit) } catch (failure) {
      // A linked, replaced or oversized file is not this attempt's output.
      if (!(failure instanceof TrainingError)) throw failure
    }
  }
}
