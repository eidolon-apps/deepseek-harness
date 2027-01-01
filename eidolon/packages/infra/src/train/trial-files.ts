/** Copies saved results of a trial from the site into the working directory, under the Session's own write permission. */

import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { TrainingError } from './error.ts'
import type { TrialVersion } from './history.ts'
import { readLocalBytes } from './local-files.ts'
import type { TrainingRecord } from './record.ts'
import type { TrialFiles } from './trials.ts'

/** Folder in the working directory that receives the copies. */
const FOLDER = 'results'
/** Without names only files up to this size are copied, so that a look at a table never moves a model. */
export const SMALL_BYTES = 10 * 1024 * 1024
/** Bounds on what the copies add to the conversation. */
const PREVIEW = { files: 5, lines: 20, characters: 2000, bytes: 1024 * 1024 } as const
const LISTED = 30

/** Write permission of one call, as DSH's `sandboxPolicy` service resolves it. */
export interface WritePolicy { readonly mode: 'read-only' | 'workspace-write' | 'danger-full-access'; readonly workspaceRoot: string }
interface Target { readonly targetKey: string; readonly displayPath: string }
/** The methods used of DSH's `fs` service. The service is optional, so its package is not a dependency of this plugin. */
export interface HostFiles<T extends Target = Target> {
  readonly sandboxMode: WritePolicy['mode'] | undefined
  resolve(path: string, options: { cwd: string; signal: AbortSignal }): Promise<T>
  stat(target: T, signal: AbortSignal): Promise<{ readonly type: 'file' | 'directory' | 'other'; readonly size?: number } | undefined>
  readBytes(target: T, signal: AbortSignal, maxBytes: number): Promise<Uint8Array>
  writeBytes(target: T, data: Uint8Array, expected: { kind: 'createIfAbsent' }, signal: AbortSignal, policy: WritePolicy | undefined): Promise<object>
}
/** The method used of DSH's `sandboxPolicy` service, present whenever the filesystem restricts writes. */
export interface HostPolicy { resolve(request: { session?: Agent['session']; parent?: symbol }): WritePolicy }

interface SavedFile { readonly path: string; readonly bytes: number; readonly digest: string }
/** One finished attempt, preferred first. */
export interface Attempt { readonly value: TrialVersion; readonly run: string; readonly outcome: NonNullable<TrialVersion['outcome']> }

/** @param attempt - finished attempt. @returns the files its receipt lists on the site. */
export function savedFiles({ outcome }: Pick<Attempt, 'outcome'>): readonly SavedFile[] { return 'result' in outcome ? outcome.result.files : [] }

const size = (bytes: number): string => bytes < 1024 ? `${String(bytes)} B`
  : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KiB` : `${(bytes / 1024 ** 2).toFixed(1)} MiB`
const total = (files: readonly SavedFile[]): number => files.reduce((sum, file) => sum + file.bytes, 0)
const listed = (files: readonly SavedFile[]): string => files.slice(0, LISTED).map(file => `${file.path} (${size(file.bytes)})`).join(', ')
  + (files.length > LISTED ? ` and ${String(files.length - LISTED)} more` : '')

/** @returns the files a name selects. A folder is accepted with or without its trailing slash. */
function named(files: readonly SavedFile[], name: string): readonly SavedFile[] {
  const exact = files.filter(file => file.path === name)
  if (exact.length) return exact
  const folder = name.endsWith('/') ? name : name + '/'
  return files.filter(file => file.path.startsWith(folder))
}

/**
 * Select the attempt and its files before anything is downloaded.
 * @param id - trial, for messages.
 * @param attempts - finished attempts, preferred first.
 * @param names - paths below outputs/, or nothing for every small file.
 * @param limit - most bytes one request may copy.
 * @returns the first attempt that saved every named file, the chosen files, and the larger ones left on the site.
 * @throws {TrainingError} naming the available files and sizes.
 */
export function chooseFiles<T extends Pick<Attempt, 'outcome'>>(id: string, attempts: readonly T[], names: readonly string[] | undefined, limit: number) {
  const attempt = attempts.find(row => names?.length ? names.every(name => named(savedFiles(row), name).length) : savedFiles(row).length)
  if (!attempt) {
    const available = attempts.map(savedFiles).find(files => files.length)
    throw new TrainingError(available ? `"${id}" has not saved ${names!.join(', ')}. It saved ${listed(available)}.`
      : `"${id}" has no saved results. Name the files to keep in outputs, then run it.`, 'RUN_NOT_FOUND')
  }
  const saved = savedFiles(attempt)
  const chosen = names?.length ? [...new Set(names.flatMap(name => named(saved, name)))] : saved.filter(file => file.bytes <= SMALL_BYTES)
  const left = saved.filter(file => !chosen.includes(file))
  if (!chosen.length) throw new TrainingError(`Every saved file is larger than ${size(SMALL_BYTES)}. Name the ones to copy in paths: ${listed(saved)}.`, 'TRIAL_INVALID')
  if (total(chosen) > limit) {
    throw new TrainingError(`These files have ${size(total(chosen))} together. One request copies at most ${size(limit)}. Name fewer in paths: ${listed(chosen)}.`, 'TRIAL_INVALID')
  }
  return { attempt, chosen, left }
}

/** @returns the start of a small text file, and whether it is all of it. */
function preview(data: Uint8Array): { text: string; complete: boolean } | undefined {
  if (data.length > PREVIEW.bytes || data.includes(0)) return
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(data) } catch (_binary) { return }
  const start = text.split('\n').slice(0, PREVIEW.lines).join('\n').slice(0, PREVIEW.characters)
  return { text: start, complete: start.length >= text.trimEnd().length }
}

/**
 * Copy the chosen files. An existing file is never overwritten: when one differs, the whole set goes to a numbered folder,
 * because files such as those of a model belong together.
 * @param ctx - plugin context with the Host's filesystem.
 * @param exec - calling tool execution, whose Session decides the write permission.
 * @param record - authorized record in its working directory.
 * @param source - access to the site.
 * @param selection - result of {@link chooseFiles}.
 * @returns the folder and each written or unchanged file, with the start of small text files.
 */
export async function copyFiles(
  ctx: Context, exec: ToolExecution, record: TrainingRecord, source: TrialFiles, { attempt: { value, run }, chosen }: ReturnType<typeof chooseFiles<Attempt>>,
) {
  const files: HostFiles | undefined = ctx.get('fs')
  if (!files) throw new TrainingError('This Host has no file access for tools. Open the Session in an app that can write files.', 'TRIAL_NOT_READY')
  const session = exec.agent?.session
  const policies: HostPolicy | undefined = ctx.get('sandboxPolicy')
  const policy = files.sandboxMode === undefined ? undefined
    : policies?.resolve({ ...session && { session }, ...exec.parent && { parent: exec.parent.token } })
  if (policy?.mode === 'read-only') {
    throw new TrainingError('This Session is read-only, so results cannot be copied into the working directory. Ask the user to allow workspace writes.', 'TRIAL_NOT_READY')
  }
  const { signal } = exec
  const digest = (data: Uint8Array) => createHash('sha256').update(data).digest('hex')

  /** @returns every target below the folder, or nothing when a different file is in the way. */
  async function targets(folder: string) {
    const rows = []
    for (const file of chosen) {
      const target = await files!.resolve(`${folder}/${file.path}`, { cwd: record.folder, signal })
      const info = await files!.stat(target, signal)
      const same = info?.type === 'file' && info.size === file.bytes && digest(await files!.readBytes(target, signal, file.bytes)) === file.digest
      if (info && !same) return
      rows.push({ ...file, target, name: `${folder}/${file.path}`, same })
    }
    return rows
  }

  // Trial ids have no dot, so a numbered folder never belongs to another trial.
  const own = `${FOLDER}/${value.trial.id}`
  let folder = own
  let rows = await targets(folder)
  for (let number = 2; !rows; number++) rows = await targets(folder = `${own}.${String(number)}`)

  const absent = rows.filter(row => !row.same)
  if (absent.length) {
    await using copies = await source.retrieve(record, value, run, absent.map(row => row.path), signal)
    const local = new Map(copies.files.map(copy => [copy.path, copy.local]))
    for (const row of absent) {
      const data = readLocalBytes(local.get(row.path)!, row.bytes)
      if (data.length !== row.bytes || digest(data) !== row.digest) throw new TrainingError(`"${row.path}" differs from the recorded result. Nothing further was copied.`, 'INFRA_FAILED')
      await files.writeBytes(row.target, data, { kind: 'createIfAbsent' }, signal, policy)
    }
  }
  const shown: { path: string; bytes: number; unchanged?: true; text?: string; complete?: boolean }[] = []
  let previews = 0
  for (const { name, bytes, same, target } of rows.slice(0, LISTED)) {
    const start = previews < PREVIEW.files && bytes <= PREVIEW.bytes ? preview(await files.readBytes(target, signal, bytes)) : undefined
    if (start) previews += 1
    shown.push({ path: name, bytes, ...same && { unchanged: true }, ...start })
  }
  return { folder, renamed: folder !== own, files: shown, ...rows.length > LISTED && { moreFiles: rows.length - LISTED } }
}
