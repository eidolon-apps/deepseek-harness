/** Versioned proposals, scope decisions and independently reviewable reports in one project history. */

import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import type { EidolonPlan, EidolonTrainingProjectId, EidolonWorkId, EidolonWorkItem } from '../shared/training.ts'
import { TrainingError } from './error.ts'

const text = z.string().trim().min(1).max(1000).regex(/^[^\p{Cc}\p{Cf}]+$/u)
const column = text.max(120)
const count = z.int().nonnegative()
const positive = z.int().positive()
const unique = <T>(values: T[]): boolean => new Set(values).size === values.length
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u).transform(value => value as EidolonWorkId)
const ids = z.array(id).refine(unique)
const file = text.refine(path => !path.includes('\\') && !path.includes(':')
  && path.split('/').every(part => part.length > 0 && !part.startsWith('.')))
const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const run = z.string().regex(/^report-[a-f0-9-]{36}$/u)
const fields = z.strictObject({
  id, title: text.max(160), question: text, unit: text, criteria: text, why: text.optional(),
  method: text.optional(), model: text.optional(), deliverable: z.enum(['standard', 'data', 'baseline']),
  files: z.array(file).refine(unique), missing: z.array(text), dependsOn: ids,
  input: z.array(column).refine(unique), answer: column.optional(), current: column.optional(),
})
/** Stored work item, including its immutable version number. */
export const item = fields.extend({ version: positive }).refine(value =>
  (!value.answer || !value.input.includes(value.answer))
  && (!value.current || (value.current !== value.answer && !value.input.includes(value.current))))
const amend = fields.partial().required({ id: true }).extend({
  answer: column.or(z.literal('')).optional(), current: column.or(z.literal('')).optional(),
  method: text.or(z.literal('')).optional(), model: text.or(z.literal('')).optional(), why: text.or(z.literal('')).optional(),
  renew: z.boolean().optional(),
})
const proposal = z.strictObject({
  revision: count, goal: text.optional(), selectedIds: ids.optional(), items: z.array(amend).optional(),
})
const at = z.iso.datetime()
const target = { at, id, version: positive }
const plan = z.strictObject({ kind: z.literal('plan'), at, revision: positive, goal: text, items: z.array(item), selectedIds: ids })
const standard = z.strictObject({ kind: z.literal('standard'), ...target })
/** Approval facts bound to the exact order and initiating Session. */
export const authorization = z.strictObject({
  sessionId: z.string().min(1), callId: z.string().min(1), site: z.string().min(1), workspace: z.string().min(1), scopeDigest: digest,
})
const start = z.strictObject({
  authorization: authorization.optional(),
  kind: z.literal('report'), ...target, run, local: digest, orderHash: digest, implementation: digest,
  digests: z.array(digest).min(1), seconds: positive, cpu: z.number().positive(), memory: positive,
})

/** Only validated counts and a reloaded artifact digest can become a successful report. */
export const reportScores = z.strictObject({
  rows: count, kept: count, duplicates: count, conflicts: count, missing: count, digest, reloaded: z.literal(true),
  compared: count.optional(), correct: count.optional(), wrong: count.optional(),
}).refine(scores => scores.rows === scores.kept + scores.duplicates + scores.conflicts + scores.missing
  && (scores.compared === undefined
    ? scores.correct === undefined && scores.wrong === undefined
    : scores.compared === scores.kept && scores.correct !== undefined && scores.wrong !== undefined
      && scores.correct + scores.wrong === scores.compared))

const finish = z.strictObject({
  kind: z.literal('report-end'), ...target, run, releaseDigest: digest.optional(),
  outcome: z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('done'), seconds: z.number().nonnegative(), scores: reportScores }),
    z.strictObject({ status: z.enum(['failed', 'stopped']) }),
  ]),
})

/** Additional project record kinds. Classifier briefs and their training runs retain their own numbering. */
export const workEntries = [plan, standard, start, finish] as const
type WorkEntry = z.infer<typeof plan | typeof standard | typeof start | typeof finish>
/** A remote submission and the local evidence needed to identify it after a restart. */
export type ReportStart = Omit<z.infer<typeof start>, 'at'>
/** Terminal report facts, written once for the matching submission. */
export type ReportOutcome = z.infer<typeof finish>['outcome']
/** Approved input columns refer to recorded predictions, never to a model invoked by the report. */
export type WorkItem = z.infer<typeof item>

/** A version has at most one submission. A further attempt requires a new version. */
export interface WorkVersion {
  readonly item: WorkItem
  readonly goal: string
  start?: ReportStart
  outcome?: ReportOutcome
  standard?: true
}

/** Project-wide selection with a separate history per item, oldest first. */
export interface WorkHistory {
  readonly revision: number
  readonly goal: string
  readonly selectedIds: readonly EidolonWorkId[]
  readonly versions: readonly WorkVersion[]
  readonly latest: ReadonlyMap<string, WorkVersion>
  readonly open: ReadonlyMap<string, number>
}

function damaged(): never { throw new TrainingError('The work history is inconsistent. Check the project record.', 'RECORD_DAMAGED') }

function validGraph(items: ReadonlyMap<string, WorkVersion>, selected: readonly string[]): boolean {
  const visited = new Set<string>()
  const checking = new Set<string>()
  const visit = (key: string): boolean => {
    if (visited.has(key)) return true
    const work = items.get(key)
    if (!work || checking.has(key)) return false
    checking.add(key)
    if (!work.item.dependsOn.every(visit)) return false
    checking.delete(key)
    visited.add(key)
    return true
  }
  return selected.every(key => items.has(key)) && [...items.keys()].every(visit)
}

/**
 * @param entries - validated records in append order.
 * @returns latest proposals and all previous versions. Rejects ambiguous versions or unmatched receipts.
 */
export function workHistory(entries: readonly WorkEntry[]): WorkHistory {
  let revision = 0
  let goal = ''
  let selectedIds: EidolonWorkId[] = []
  const latest = new Map<string, WorkVersion>()
  const versions = new Map<string, WorkVersion>()
  const runs = new Set<string>()
  const open = new Map<string, number>()
  for (const event of entries) {
    if (event.kind === 'plan') {
      if (event.revision !== revision + 1 || !unique(event.items.map(value => value.id))) damaged()
      const changed = new Set(event.items.map(value => value.id))
      for (const { item } of latest.values()) {
        if (!changed.has(item.id) && (goal !== event.goal || item.dependsOn.some(key => changed.has(key)))) damaged()
      }
      revision = event.revision
      goal = event.goal
      selectedIds = event.selectedIds
      for (const value of event.items) {
        if (value.version !== (latest.get(value.id)?.item.version ?? 0) + 1) damaged()
        const version = { goal, item: value }
        latest.set(value.id, version)
        versions.set(`${value.id}@${String(value.version)}`, version)
      }
      if (!latest.size || !validGraph(latest, selectedIds)) damaged()
      continue
    }
    const version = versions.get(`${event.id}@${String(event.version)}`)
    if (!version || version.outcome || version.standard) damaged()
    if (event.kind === 'report-end') {
      if (version.start?.run !== event.run) damaged()
      if (event.outcome.status === 'done' && (version.item.deliverable === 'baseline') !== (event.outcome.scores.compared !== undefined)) damaged()
      version.outcome = event.outcome
      open.delete(event.id)
      continue
    }
    if (version.start || open.has(event.id) || version !== latest.get(event.id) || !selectedIds.includes(event.id) || gaps(version.item, latest).length) damaged()
    if (event.kind === 'standard') {
      if (version.item.deliverable !== 'standard') damaged()
      version.standard = true
    } else {
      if (version.item.deliverable === 'standard' || runs.has(event.run) || event.digests.length !== version.item.files.length) damaged()
      runs.add(event.run)
      open.set(event.id, event.version)
      version.start = event
    }
  }
  return { revision, goal, selectedIds, latest, open, versions: [...versions.values()] }
}

function invalid(message: string): never { throw new TrainingError(message, 'BRIEF_INVALID') }

/**
 * Preserve omitted fields and refresh every dependent version whose evidence would change.
 * @param history - project at dispatch.
 * @param args - validated tool arguments with an expected revision.
 * @returns a single append, including all affected versions and the new selection.
 */
export function revisePlan(history: WorkHistory, args: unknown): Omit<z.infer<typeof plan>, 'at'> {
  const parsed = proposal.safeParse(args)
  if (!parsed.success) invalid('Check revision, item ids, unique columns and relative project files.')
  const { revision, goal = history.goal, items = [], selectedIds = [...history.selectedIds] } = parsed.data
  if (revision !== history.revision) throw new TrainingError(`The plan is at revision ${String(history.revision)}. Read it again before editing.`, 'BRIEF_OUTDATED')
  if (!goal || !unique(items.map(value => value.id))) invalid('Give one goal and distinct item ids.')
  const next = new Map(history.latest)
  const changed = new Set<string>()
  for (const { renew, ...change } of items) {
    const previous = history.latest.get(change.id)
    const version = previous?.item.version ?? 1
    const draft = { files: [], missing: [], dependsOn: [], input: [], ...previous?.item, ...change, version }
    for (const field of ['answer', 'current', 'method', 'model', 'why'] as const) {
      if (draft[field] === '') delete draft[field]
    }
    const value = item.safeParse(draft)
    if (!value.success) invalid(`Check ${change.id}: supply title, question, unit, criteria and deliverable. Input, answer and current must be distinct.`)
    if (renew || !isDeepStrictEqual(previous?.item, value.data)) {
      next.set(change.id, { item: value.data, goal })
      changed.add(change.id)
    }
  }
  if (!next.size || !validGraph(next, selectedIds)) invalid('Provide at least one item, select existing ids and remove unknown or circular dependencies.')
  const visited = new Set<string>()
  const visit = (entry: WorkVersion): void => {
    const { item: value } = entry
    if (visited.has(value.id)) return
    visited.add(value.id)
    for (const dependency of value.dependsOn) visit(next.get(dependency)!)
    if (goal !== history.goal || value.dependsOn.some(key => changed.has(key))) changed.add(value.id)
  }
  for (const entry of next.values()) visit(entry)
  const updates: WorkItem[] = []
  for (const { item: value } of next.values()) {
    if (changed.has(value.id)) updates.push({ ...value, version: (history.latest.get(value.id)?.item.version ?? 0) + 1 })
  }
  if (!updates.length && isDeepStrictEqual(selectedIds, history.selectedIds)) invalid('The plan has no changes.')
  return { kind: 'plan', revision: revision + 1, goal, items: updates, selectedIds }
}

function complete(work: WorkVersion): boolean { return !!work.standard || work.outcome?.status === 'done' }

function gaps(value: WorkItem, latest: WorkHistory['latest']): string[] {
  const missing = [...value.missing]
  for (const key of value.dependsOn) if (!complete(latest.get(key)!)) missing.push(key)
  if (value.deliverable !== 'standard' && !value.files.length) missing.push('files')
  if (value.deliverable === 'baseline') {
    if (!value.answer) missing.push('answer')
    if (!value.current) missing.push('current')
  } else if (value.current) missing.push('deliverable')
  return missing
}

/**
 * @param history - latest scope and all saved versions.
 * @param key - exact item requested.
 * @param version - version that the user selected.
 * @returns an unstarted, selected version with complete prerequisites.
 */
export function readyItem(history: WorkHistory, key: string, version: number): WorkItem {
  const current = history.latest.get(key)
  if (!current || current.item.version !== version) throw new TrainingError('Read the latest plan and select the current version.', 'BRIEF_OUTDATED')
  const { item } = current
  if (current.start || current.standard) throw new TrainingError('This version already has a report or an open call. Read or follow it.', 'RUN_ACTIVE')
  const pending = history.open.get(key)
  if (pending !== undefined) {
    throw new TrainingError(`Version ${String(pending)} may still be running. Follow it or confirm its release first.`, 'RUN_ACTIVE')
  }
  if (!history.selectedIds.includes(item.id) || gaps(item, history.latest).length) {
    throw new TrainingError('Select this item and supply its missing evidence before starting it.', 'BRIEF_NOT_READY')
  }
  return item
}

/**
 * @param history - validated proposals and outcomes.
 * @param projectId - directory-bound identifier for history navigation.
 * @param volume - project volume for cleaned tables.
 * @param following - calls observed on this Host.
 * @returns read-only scope and aggregate reports, without rows, credentials or local directories.
 */
export function planView(
  history: WorkHistory, projectId: EidolonTrainingProjectId, volume: string, following?: Pick<ReadonlySet<string>, 'has'>,
): EidolonPlan | undefined {
  if (!history.revision) return
  const past = history.versions.filter(entry => history.latest.get(entry.item.id) !== entry)
  const items = [...history.latest.values(), ...past.reverse()].map((entry): EidolonWorkItem => {
    const { item, outcome, start } = entry
    const latest = history.latest.get(item.id) === entry
    const selected = latest && history.selectedIds.includes(item.id)
    const missing = latest ? gaps(item, history.latest) : item.missing
    const previous = history.open.get(item.id)
    if (latest && previous !== undefined && previous !== item.version) missing.push(`${item.id} v${String(previous)}`)
    const { id, version, title, question, unit, criteria, why, method, model, dependsOn, deliverable } = item
    let status: EidolonWorkItem['status'] = 'proposed'
    if (selected) status = missing.length ? 'blocked' : 'ready'
    if (start) status = following?.has(start.run) ? 'running' : 'pending'
    if (entry.standard) status = 'done'
    if (outcome) status = outcome.status
    const summary: EidolonWorkItem = {
      id, version, title, question, unit, criteria, files: item.files.map(path => basename(path)), dependsOn, deliverable, selected, missing, status,
      input: item.input, ...item.answer ? { answer: item.answer } : {}, ...item.current ? { current: item.current } : {},
      ...start ? { run: start.run } : {},
      ...why ? { why } : {}, ...method ? { method } : {}, ...model ? { model } : {},
    }
    if (!start || outcome?.status !== 'done') return summary
    const { compared, correct, wrong, ...counts } = outcome.scores
    return {
      ...summary, report: {
        run: start.run, volume, path: `${start.run}/data.jsonl`, indexPath: `${start.run}/index.jsonl`, ...counts,
        inputs: start.digests, implementation: start.implementation, seconds: outcome.seconds,
        ...compared === undefined ? {} : { compared, correct: correct!, wrong: wrong! },
      },
    }
  })
  return { projectId, revision: history.revision, goal: history.goal, items }
}
