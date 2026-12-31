/** Versioned proposals, scope decisions and independently reviewable reports in one record history. */

import { basename } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { brandNumber, brandString } from '@deepseek-ai/dsh-brand'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { z } from 'zod'
import type { EidolonFact, EidolonPlan, EidolonPrerequisite, EidolonWorkId, EidolonWorkItem, ResearchObservation } from '../shared/training.ts'
import { experimentSpec, inputIssue, manifest, manifestDigest, matchesOutputs, validPaths } from './experiment.ts'
import { TrainingError } from './error.ts'

const text = z.string().trim().min(1).max(1000).regex(/^[^\p{Cc}\p{Cf}]+$/u)
/** Maximum length of one written standard, including examples and line breaks. */
export const criteriaLimit = 4000
const criteria = z.string().trim().min(1).max(criteriaLimit).regex(/^(?:[^\p{Cc}\p{Cf}]|\r?\n)+$/u)
const column = text.max(120)
const count = z.int().nonnegative()
const positive = z.int().positive()
const unique = <T>(values: T[]): boolean => new Set(values).size === values.length
const id = z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/u).transform(value => value as EidolonWorkId)
const ids = z.array(id).refine(unique)
const run = z.string().regex(/^report-[a-f0-9-]{36}$/u)
const reference = z.strictObject({ id, version: positive, run: run.optional() })
const branch = z.strictObject({ intent: z.enum(['alternative', 'continue']), from: reference })
const source = reference.extend({
  role: column, relation: z.enum(['use', 'replace', 'revise', 'compare']),
})
const seq = count.transform(brandNumber<SessionSeq>)
const fact = z.strictObject({
  field: z.enum(['question', 'criteria', 'why', 'method', 'decision.conclusion', 'decision.uncertainty']),
  message: z.strictObject({
    turnSeq: seq, messageSeq: seq, messageId: z.string().min(1).transform(brandString<MessageId>),
  }).refine(message => message.turnSeq < message.messageSeq),
})
const facts = z.array(fact).refine(entries => unique(entries.map(({ field, message }) => field + '@' + String(message.messageSeq))))

function versionKey(value: { id: string; version: number }): string {
  return `${value.id}@${String(value.version)}`
}
function sourceKey(value: { id: string; version: number; run?: string | undefined }): string {
  return value.run ? versionKey(value) + '/' + value.run : versionKey(value)
}
const sources = z.array(source).refine(entries => {
  const comparisons = entries.filter(entry => entry.relation === 'compare')
  const changes = entries.filter(entry => entry.relation === 'replace' || entry.relation === 'revise')
  return changes.length <= 1 && comparisons.length !== 1
    && unique(entries.map(entry => JSON.stringify([sourceKey(entry), entry.role])))
    && unique(comparisons.map(sourceKey))
    && !changes.some(change => change.relation === 'replace'
      && entries.some(other => other !== change && versionKey(other) === versionKey(change)))
})
const file = text.refine(path => !path.includes('\\') && !path.includes(':')
  && path.split('/').every(part => part.length > 0 && !part.startsWith('.')))
const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const decision = z.strictObject({
  verdict: z.enum(['supported', 'refuted', 'unresolved']).optional(),
  conclusion: text, uncertainty: text, action: z.enum(['continue', 'revise', 'wait', 'stop']), next: text.optional(),
}).refine(value => value.action === 'stop' ? !value.next : !!value.next)
const fields = z.strictObject({
  id, title: text.max(160), question: text, unit: text.optional(), criteria: criteria.optional(), why: text.optional(),
  method: text.optional(), model: text.optional(), experiment: experimentSpec.optional(), deliverable: z.enum(['proposal', 'experiment', 'standard', 'data', 'baseline']),
  sources: sources.optional(), decision: decision.optional(),
  files: z.array(file).refine(unique), missing: z.array(text), dependsOn: ids,
  input: z.array(column).refine(unique), answer: column.optional(), current: column.optional(),
  branch: branch.optional(), facts: facts.optional(),
})

function factText(value: z.infer<typeof amend>, field: EidolonFact['field']): string | undefined {
  if (field === 'decision.conclusion') return value.decision?.conclusion
  if (field === 'decision.uncertainty') return value.decision?.uncertainty
  return value[field]
}

function conclusionMessages(value: z.infer<typeof amend>): Set<SessionSeq> {
  return new Set(value.facts?.filter(binding => binding.field === 'decision.conclusion').map(binding => binding.message.messageSeq))
}

function hasEvidence(value: z.infer<typeof amend>): boolean {
  return !!value.sources?.length || conclusionMessages(value).size > 0
}

/** Stored work item, including its immutable version number. */
export const item = fields.extend({ version: positive })
  .refine(value => !value.facts || (value.facts.length > 0 && value.facts.every(binding => !!factText(value, binding.field))))
  .refine(value => !value.decision || (value.deliverable === 'proposal' && hasEvidence(value) && (!value.decision.verdict || !!value.why)))
  .refine(value => value.deliverable === 'experiment'
  ? !!value.experiment && !inputIssue(value.experiment.entry, value.files) && validPaths(value.files)
    && !value.answer && !value.current && !value.input.length
  : value.deliverable === 'proposal'
  ? !value.experiment && !value.dependsOn.length && validPaths(value.files) && !value.input.length && !value.answer && !value.current
  : !value.experiment && !!value.unit && !!value.criteria
    && (!value.answer || !value.input.includes(value.answer))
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
const observation = z.strictObject({
  kind: z.literal('observation'), at, scope: digest,
  check: z.strictObject({
    id: id.refine(key => key.startsWith('check-')), version: positive, title: text, digest,
    inspection: z.discriminatedUnion('on', [
      z.strictObject({ on: z.literal('source'), filters: count }),
      z.strictObject({ on: z.literal('training'), filters: count, briefVersion: positive, trainingDigest: digest }),
    ]).optional(),
    measurements: z.array(z.strictObject({ name: column, value: z.number().finite() })).min(1)
      .refine(rows => unique(rows.map(row => row.name))),
  }),
})
const standard = z.strictObject({ kind: z.literal('standard'), ...target })
const reportCheck = z.strictObject({
  kind: z.literal('report-check'), ...target, retryOf: run.optional(), digests: z.array(digest).min(1),
  block: z.strictObject({ reason: z.enum(['reserved', 'unverified']), fileIndex: count }).nullable(),
})
/** Approval facts bound to the exact order and initiating Session. */
export const authorization = z.strictObject({
  sessionId: z.string().min(1), callId: z.string().min(1), site: z.string().min(1), workspace: z.string().min(1), scopeDigest: digest,
})
const start = z.strictObject({
  authorization,
  kind: z.literal('report'), ...target, run, retryOf: run.optional(), local: digest, orderHash: digest, implementation: digest,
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
  outcome: z.union([
    z.strictObject({ status: z.enum(['done', 'failed']), seconds: z.number().nonnegative(), experiment: manifest }),
    z.strictObject({ status: z.literal('done'), seconds: z.number().nonnegative(), scores: reportScores }),
    z.strictObject({ status: z.enum(['failed', 'stopped']) }),
  ]),
})

/** Additional training record kinds. Classifier briefs and their training runs retain their own numbering. */
export const workEntries = [plan, standard, start, finish, observation, reportCheck] as const
type WorkEntry = z.infer<typeof workEntries[number]>
/** A remote submission and the local evidence needed to identify it after a restart. */
export type ReportStart = Omit<z.infer<typeof start>, 'at'>
/** Terminal report facts, written once for the matching submission. */
export type ReportOutcome = z.infer<typeof finish>['outcome']
/** Approved input columns refer to recorded predictions, never to a model invoked by the report. */
export type WorkItem = z.infer<typeof item>

/** An explicit retry preserves the failed attempt and rechecks authorization for identical inputs. */
export interface WorkVersion {
  readonly revision: number
  readonly item: WorkItem
  readonly goal: string
  /** Direct dependencies at publication. Derived here to keep them out of the stored item and report digest. */
  readonly prerequisites?: readonly EidolonPrerequisite[]
  /** Last blocked input set for this version. A successful recheck clears it before asking for approval. */
  blockedCheck?: { digests: string[]; block: NonNullable<EidolonWorkItem['inputBlock']> }
  previous?: { start: ReportStart; outcome: ReportOutcome }[]
  start?: ReportStart
  outcome?: ReportOutcome
  standard?: true
}

/** TrainingRecord-wide selection with a separate history per item, oldest first. */
export interface WorkHistory {
  readonly revision: number
  readonly goal: string
  readonly changedIds: readonly EidolonWorkId[]
  readonly selectedIds: readonly EidolonWorkId[]
  readonly versions: readonly WorkVersion[]
  readonly latest: ReadonlyMap<string, WorkVersion>
  readonly published: ReadonlySet<string>
  readonly observations: readonly { scope: string; check: ResearchObservation }[]
  readonly open: ReadonlyMap<string, number>
}

function damaged(): never { throw new TrainingError('The work history is inconsistent. Check the training record.', 'RECORD_DAMAGED') }

/** Navigation and evidence must predate the whole edit. Only execution prerequisites may refer to its siblings. */
function originIssue(value: WorkItem, previous: WorkVersion | undefined, published: ReadonlySet<string>): string | undefined {
  const prior = previous?.item
  if (prior && !isDeepStrictEqual(prior.branch, value.branch)) {
    return 'Keep the original branch and intent when revising an item. Use a new id for a different starting point or alternative.'
  }
  const from = value.branch?.from
  if (from && !published.has(sourceKey(from))) {
    return 'Choose an earlier published branch origin in this plan. A run must have a final receipt for that exact item and version.'
  }
  if (from && value.sources?.some(ref => ref.relation === 'replace' && versionKey(ref) === versionKey(from))) {
    return 'A replaced input cannot be the branch origin. Use a new item with a shared starting point or omit branch on the new item.'
  }
  if (value.sources?.some(ref => ref.run && !published.has(sourceKey(ref)))) {
    return 'A cited run must have a final receipt for that exact id and version. Read train_plan lookup and check the attempt. Omit run only to cite the design.'
  }
  if (value.sources?.some(ref => !published.has(sourceKey(ref)) || (ref.relation === 'replace' && ref.id === value.id))) {
    return 'Read train_plan with {} and verify the exact source in lookup. Use an earlier version from this plan. Give replacements their own ids. Keep proposals separate from report items.'
  }
  if (!prior) return
  if (prior.decision || value.decision || (prior.deliverable === 'experiment') !== (value.deliverable === 'experiment')
    || (prior.deliverable === 'proposal') !== (value.deliverable === 'proposal')) {
    return 'Keep proposals, judgments, experiments and reports separate. Give each its own id.'
  }
  if (prior.sources?.length) {
    const candidates = comparisonInputs(prior)
    if (candidates.size && !isDeepStrictEqual(candidates, comparisonInputs(value))) {
      return 'Comparison inputs are pinned. For review use train_plan lookup with the original id and version. Only an explicit request to change the compared set calls for a separate comparison with a new id.'
    }
  }
  if (prior.deliverable === 'proposal' && (prior.method !== value.method || prior.model !== value.model
    || !isDeepStrictEqual(prior.files, value.files))
    && !value.sources?.some(ref => ref.relation === 'revise' && ref.id === prior.id && ref.version === prior.version)) {
    return `Keep the shared design ${versionKey(prior)} intact when choosing a new input or alternative. Give the choice a new id and use the design in sources. For replacement also replace the discarded choice. To correct this same decision, explicitly include revise for ${versionKey(prior)} and retain shared inputs.`
  }
}

function validGraph(items: ReadonlyMap<string, WorkVersion>, selected: readonly string[]): boolean {
  const visited = new Set<string>()
  const checking = new Set<string>()
  const visit = (key: string): boolean => {
    if (visited.has(key)) return true
    const work = items.get(key)
    if (!work || checking.has(key) || work.item.deliverable === 'proposal') return false
    checking.add(key)
    if (!work.item.dependsOn.every(visit)) return false
    checking.delete(key)
    visited.add(key)
    return true
  }
  return selected.every(visit) && [...items.values()].every(({ item }) => item.deliverable === 'proposal' || visit(item.id))
}

/**
 * @param entries - validated records in append order.
 * @returns latest proposals and all previous versions. Rejects ambiguous versions or unmatched receipts.
 */
export function workHistory(entries: readonly WorkEntry[]): WorkHistory {
  let revision = 0
  let goal = ''
  let selectedIds: EidolonWorkId[] = []
  let changedIds: EidolonWorkId[] = []
  const latest = new Map<string, WorkVersion>()
  const versions = new Map<string, WorkVersion>()
  const observations: { scope: string; check: ResearchObservation }[] = []
  const lastCheck = new Map<string, ResearchObservation>()
  const checkIds = new Set<string>()
  const published = new Set<string>()
  const runs = new Set<string>()
  const open = new Map<string, number>()
  for (const event of entries) {
    if (event.kind === 'observation') {
      const { scope, check } = event
      const prior = lastCheck.get(scope)
      if (latest.has(check.id) || check.version !== (prior?.version ?? 0) + 1
        || (prior ? prior.id !== check.id || (prior.digest === check.digest && isDeepStrictEqual(prior.measurements, check.measurements)) : checkIds.has(check.id))) damaged()
      observations.push({ scope, check })
      lastCheck.set(scope, check)
      checkIds.add(check.id)
      published.add(versionKey(check))
      continue
    }
    if (event.kind === 'plan') {
      if (event.revision !== revision + 1 || !unique(event.items.map(value => value.id))) damaged()
      if (event.items.some(value => checkIds.has(value.id) || originIssue(value, latest.get(value.id), published))) damaged()
      changedIds = event.items.map(value => value.id)
      const changed = new Map(event.items.map(value => [value.id, value]))
      for (const { item } of latest.values()) {
        if (!changed.has(item.id) && ((!item.decision && goal !== event.goal) || item.dependsOn.some(key => changed.has(key)))) damaged()
      }
      revision = event.revision
      goal = event.goal
      selectedIds = event.selectedIds
      for (const value of event.items) {
        if (value.version !== (latest.get(value.id)?.item.version ?? 0) + 1) damaged()
        const prerequisites = value.dependsOn.map(id => {
          const dependency = changed.get(id) ?? latest.get(id)?.item
          if (!dependency) damaged()
          return { id, version: dependency.version }
        })
        const version = { revision, goal, item: value, ...prerequisites.length && { prerequisites } }
        latest.set(value.id, version)
        versions.set(versionKey(value), version)
        published.add(versionKey(value))
      }
      if (!latest.size || !validGraph(latest, selectedIds)) damaged()
      continue
    }
    const version = versions.get(versionKey(event))
    if (!version || version.item.deliverable === 'proposal' || version.standard) damaged()
    if (event.kind === 'report-check') {
      if (version !== latest.get(event.id) || version.item.deliverable === 'standard' || !selectedIds.includes(event.id)
        || open.has(event.id) || gaps(version.item, latest).length || event.digests.length !== version.item.files.length
        || event.retryOf !== version.start?.run) damaged()
      if (version.start && (!version.item.experiment || !version.outcome || version.outcome.status === 'done'
        || !isDeepStrictEqual(version.start.digests, event.digests))) damaged()
      if (event.block) {
        if (event.block.fileIndex >= event.digests.length) damaged()
        version.blockedCheck = { digests: event.digests, block: event.block }
      } else {
        if (!version.blockedCheck) damaged()
        delete version.blockedCheck
      }
      continue
    }
    if (event.kind === 'report' && event.retryOf) {
      const { start, outcome } = version
      if (!version.item.experiment || !start || !outcome || outcome.status === 'done' || event.retryOf !== start.run
        || event.implementation !== start.implementation || !isDeepStrictEqual(event.digests, start.digests)
        || event.cpu !== start.cpu || event.memory !== start.memory || event.seconds !== start.seconds) damaged()
      version.previous ??= []
      version.previous.push({ start, outcome })
      delete version.start
      delete version.outcome
    }
    if (version.outcome) damaged()
    if (event.kind === 'report-end') {
      if (version.start?.run !== event.run) damaged()
      const { outcome } = event
      if ('experiment' in outcome) {
        const spec = version.item.experiment
        if (!spec || !event.releaseDigest || !matchesOutputs(spec, outcome.experiment)
          || (outcome.status === 'done') !== !outcome.experiment.missing.length) damaged()
      } else if (outcome.status === 'done' && (version.item.experiment
        || (version.item.deliverable === 'baseline') !== (outcome.scores.compared !== undefined))) damaged()
      published.add(sourceKey(event))
      version.outcome = event.outcome
      open.delete(event.id)
      continue
    }
    if (version.start || open.has(event.id) || version !== latest.get(event.id) || !selectedIds.includes(event.id) || gaps(version.item, latest).length) damaged()
    if (event.kind === 'standard') {
      if (version.item.deliverable !== 'standard') damaged()
      version.standard = true
    } else {
      if (version.item.deliverable === 'standard' || version.blockedCheck || runs.has(event.run) || event.digests.length !== version.item.files.length) damaged()
      if (version.item.experiment && version.item.experiment.seconds !== event.seconds) damaged()
      runs.add(event.run)
      open.set(event.id, event.version)
      version.start = event
    }
  }
  return { revision, goal, changedIds, selectedIds, latest, open, observations, published, versions: [...versions.values()] }
}

function invalid(message: string): never { throw new TrainingError('No change saved. ' + message, 'BRIEF_INVALID') }

function comparisonInputs(decision: WorkItem): Set<string> {
  return new Set(decision.sources?.filter(ref => ref.relation === 'compare').map(sourceKey))
}

/**
 * Preserve omitted fields and refresh every dependent version whose evidence would change.
 * An explicit facts list replaces all bindings. Omission retains only bindings for unchanged fields.
 * @param history - record at dispatch.
 * @param args - validated tool arguments with an expected revision.
 * @returns a single append, including all affected versions and the new selection.
 */
export function revisePlan(history: WorkHistory, args: unknown): Omit<z.infer<typeof plan>, 'at'> {
  const parsed = proposal.safeParse(args)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!
    const field = issue.path.join('.') || 'plan'
    if (issue.path.includes('branch')) invalid(`Check ${field}. Set branch.intent to alternative or continue. Use only an earlier id, version and optional run in branch.from.`)
    if (issue.path.includes('facts')) invalid(`Check ${field}. Bind each field and message only once. Use a unique exact quote or a message with turnSeq, a later messageSeq and messageId from train_plan locate in this conversation.`)
    if (issue.code === 'unrecognized_keys') {
      if (issue.keys.includes('prerequisites')) invalid('Set dependsOn with item ids only. The plan records the exact prerequisite versions.')
      const keys = issue.keys.map(key => /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/u.test(key) ? key : '<unknown>')
      const hint = field === 'plan'
        ? 'Edit with revision, goal, items and selectedIds only. Put sources and decision inside the corresponding items entry.'
        : 'Use only declared fields. Put comparison rules in criteria and supporting facts in why.'
      invalid(`Remove unsupported fields at ${field}: ${keys.join(', ')}. ${hint}`)
    }
    if (field === 'revision') invalid('Every edit requires revision. Read train_plan with {} and include its numeric revision, even 0.')
    if (issue.path.at(-1) === 'entry') invalid(`Check ${field}. Use a workspace-relative .py file outside outputs/ and include its exact path in files.`)
    if (issue.path.includes('files')) invalid(`Check ${field}. List distinct workspace-relative files. For experiments, keep inputs outside outputs/.`)
    if (issue.path.at(-1) === 'sources') {
      invalid(`Check ${field}. Use compare for two or more distinct items or attempts, use for shared inputs, and at most one replace or revise. Do not reuse a replaced input.`)
    }
    if (issue.path.at(-1) === 'decision') invalid('Give the conclusion, uncertainty and action. Supply next for continue, revise or wait. Omit next for stop.')
    if (issue.path.at(-1) === 'criteria') {
      invalid(`Check ${field}: provide 1–${criteriaLimit} characters. Line breaks are allowed. Remove other control or formatting characters.`)
    }
    if (issue.code === 'too_big') invalid(`Shorten ${field} to at most ${String(issue.maximum)} characters.`)
    if (issue.path.at(-1) === 'id') invalid(`Check ${field}: start with a lowercase letter and use up to 64 lowercase letters, digits, hyphens or underscores.`)
    invalid(`Check ${field}. Use single-line text outside criteria, unique ids and columns, and relative record files.`)
  }
  const { revision, goal = history.goal, items = [], selectedIds = [...history.selectedIds] } = parsed.data
  if (revision !== history.revision) throw new TrainingError(`No change saved. The plan is at revision ${String(history.revision)}. Read it again before editing.`, 'BRIEF_OUTDATED')
  if (!goal) invalid('Include the overall goal at the top level of the first edit.')
  if (!unique(items.map(value => value.id))) invalid('Give every item in this edit a distinct id.')
  const next = new Map(history.latest)
  const { published } = history
  const changed = new Set<string>()
  for (const { renew, ...change } of items) {
    if (history.observations.some(row => row.check.id === change.id)) invalid('A source check is immutable. Use a new id and cite the check in sources.')
    const previous = history.latest.get(change.id)
    if (previous && change.decision && !previous.item.decision) {
      invalid(`Keep ${versionKey(previous.item)} intact. Read it with lookup. A judgment requires a separate proposal citing the evidence.`)
    }
    if (previous?.item.decision) {
      invalid(`Read ${versionKey(previous.item)} with lookup. Stop if it already answers the request. Only a correction calls for a separate judgment citing the original with revise.`)
    }
    if (change.decision && (change.deliverable !== 'proposal' || !hasEvidence(change))) {
      invalid('Record a decision as a separate proposal. Cite earlier evidence in sources or bind a human message to decision.conclusion in facts. Never select it for execution.')
    }
    if (change.decision?.verdict && !change.why) invalid('Explain the value or cost of the recommended next action in this item’s why field, independently of the verdict.')
    const version = previous?.item.version ?? 1
    const draft = { files: [], missing: [], dependsOn: [], input: [], ...previous?.item, ...change, version }
    for (const field of ['answer', 'current', 'method', 'model', 'why'] as const) {
      if (draft[field] === '') delete draft[field]
    }
    if (!change.facts && previous?.item.facts) {
      draft.facts = previous.item.facts.filter(({ field }) => factText(previous.item, field) === factText(draft, field))
    }
    if (!draft.facts?.length) delete draft.facts
    const missingField = draft.facts?.find(({ field }) => !factText(draft, field))
    if (missingField) invalid(`Supply ${missingField.field} on ${change.id} or remove its message binding from facts.`)
    if (!draft.title || !draft.question || !draft.deliverable) invalid(`Check ${change.id}: new decisions require title, question and deliverable.`)
    if (draft.deliverable !== 'proposal' && draft.deliverable !== 'experiment' && (!draft.unit || !draft.criteria)) {
      invalid(`Check ${change.id}: add ${!draft.unit ? 'unit (what counts as one example)' : 'criteria (the rule to apply)'}. Reports and standards require both.`)
    }
    const value = item.safeParse(draft)
    if (!value.success && draft.deliverable === 'experiment') {
      if (!draft.experiment) invalid(`Check ${change.id}. Provide experiment with entry, outputs, seconds and gpus.`)
      const issue = inputIssue(draft.experiment.entry, draft.files ?? [])
      if (issue) invalid(`Check ${change.id}. ${issue}`)
      if (draft.input?.length || draft.answer || draft.current) invalid('Remove input, answer and current. An experiment receives all of its inputs through files.')
      invalid('Provide a Python entry listed in files, relative paths, seconds, gpus and declared outputs.')
    }
    if (!value.success) invalid(draft.deliverable === 'proposal'
      ? `Check ${change.id}: name materials only in files. Remove input, answer, current, dependsOn and experiment. Pin earlier decisions with sources.`
      : `Check ${change.id}: supply title, question, unit, criteria and deliverable. Input, answer and current must be distinct.`)
    const issue = originIssue(value.data, previous, published)
    if (issue) invalid(issue)
    if (change.decision) {
      const messages = conclusionMessages(change)
      const match = [...next.values()].find(({ item }) =>
        item.question === change.question && isDeepStrictEqual(item.decision, change.decision) && item.why === change.why
        && isDeepStrictEqual(item.sources ?? [], change.sources ?? []) && isDeepStrictEqual(conclusionMessages(item), messages))
      if (match) invalid(`This judgment already exists at ${versionKey(match.item)}. Read it with lookup and stop.`)
    }
    if (renew || !isDeepStrictEqual(previous?.item, value.data)) {
      next.set(change.id, { item: value.data, goal, revision: revision + 1 })
      changed.add(change.id)
    }
  }
  if (selectedIds.some(key => next.get(key)?.item.deliverable === 'proposal')) {
    invalid('Remove proposals from selectedIds. Omit selectedIds to keep the existing execution scope. Use sources to refer to a design.')
  }
  if (!next.size || !validGraph(next, selectedIds)) invalid('Provide at least one item. Select only report items or experiments. Remove unknown, circular or proposal dependencies.')
  const visited = new Set<string>()
  const visit = (entry: WorkVersion): void => {
    const { item: value } = entry
    if (visited.has(value.id)) return
    visited.add(value.id)
    for (const dependency of value.dependsOn) visit(next.get(dependency)!)
    if ((!value.decision && goal !== history.goal) || value.dependsOn.some(key => changed.has(key))) changed.add(value.id)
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
  if (value.deliverable === 'proposal') return missing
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
 * @param retryOf - exact failed or stopped attempt the user asked to repeat.
 * @returns an unstarted, selected version with complete prerequisites.
 */
export function readyItem(history: WorkHistory, key: string, version: number, retryOf?: string): WorkItem {
  const current = history.latest.get(key)
  if (!current || current.item.version !== version) throw new TrainingError('Read the latest plan and select the current version.', 'BRIEF_OUTDATED')
  const { item } = current
  if (item.deliverable === 'proposal') throw new TrainingError('A proposal is for discussion only. Read it with train_plan.', 'BRIEF_NOT_READY')
  if (retryOf !== undefined && (!item.experiment || current.start?.run !== retryOf || !current.outcome || current.outcome.status === 'done')) {
    throw new TrainingError('Retry requires the latest failed or stopped experiment attempt.', 'BRIEF_OUTDATED')
  }
  if ((!retryOf && current.start) || current.standard) throw new TrainingError('This version already has a report or an open call. Read or follow it.', 'RUN_ACTIVE')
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
 * @param ownerId - directory-bound identifier for history navigation.
 * @param volume - record volume for cleaned tables.
 * @param following - calls observed on this Host.
 * @returns read-only scope and aggregate reports, without rows, credentials or local directories.
 */
export function planView(
  history: WorkHistory, ownerId: SessionId, volume: string, following?: Pick<ReadonlySet<string>, 'has'> & { get?(id: string): { progress: string } | undefined },
): EidolonPlan | undefined {
  if (!history.revision && !history.observations.length) return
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
    const inputBlock = entry.blockedCheck?.block
    if (selected) status = missing.length || inputBlock ? 'blocked' : 'ready'
    if (start) status = following?.has(start.run) ? 'running' : 'pending'
    if (entry.standard) status = 'done'
    if (outcome) status = outcome.status
    const resultOf = (run: string, receipt: ReportOutcome) => 'experiment' in receipt
      ? { result: { ...receipt.experiment, run, volume, seconds: receipt.seconds, digest: manifestDigest(receipt.experiment) } } : {}
    const stage = start && !outcome && item.experiment && following?.get?.(start.run)?.progress
    const summary: EidolonWorkItem = {
      ...item.experiment && { experiment: item.experiment },
      ...item.experiment && start && { approvedInputs: start.digests },
      ...inputBlock && { inputBlock },
      ...stage && { stage },
      ...entry.previous && { attempts: entry.previous.map(({ start: prior, outcome: receipt }) => ({
        run: prior.run, status: receipt.status === 'stopped' ? 'stopped' as const : 'failed' as const,
        approvedInputs: prior.digests,
        ...resultOf(prior.run, receipt),
      })) },
      ...start && outcome && resultOf(start.run, outcome),
      id, version, title, question, ...unit ? { unit } : {}, ...criteria ? { criteria } : {},
      ...item.sources ? { sources: item.sources } : {},
      ...item.branch && { branch: item.branch },
      ...item.facts && { facts: item.facts },
      ...entry.prerequisites && { prerequisites: entry.prerequisites },
      ...item.decision && { decision: item.decision },
      files: item.files.map(path => basename(path)), dependsOn, deliverable, selected, missing, status,
      input: item.input, ...item.answer ? { answer: item.answer } : {}, ...item.current ? { current: item.current } : {},
      ...start ? { run: start.run } : {},
      ...why ? { why } : {}, ...method ? { method } : {}, ...model ? { model } : {},
    }
    if (!start || !outcome || !('scores' in outcome)) return summary
    const { compared, correct, wrong, ...counts } = outcome.scores
    return {
      ...summary, report: {
        run: start.run, volume, path: `${start.run}/data.jsonl`, indexPath: `${start.run}/index.jsonl`, ...counts,
        inputs: start.digests, implementation: start.implementation, seconds: outcome.seconds,
        ...compared === undefined ? {} : { compared, correct: correct!, wrong: wrong! },
      },
    }
  })
  return { ownerId, revision: history.revision, goal: history.goal, items,
    origins: history.versions.map(({ item, revision, goal }) => ({
      id: item.id, version: item.version, revision, ...goal !== history.goal && { originalGoal: goal },
    })),
    ...history.observations.length && { observations: history.observations.map(row => row.check).reverse() },
    ...items.some(entry => entry.deliverable === 'proposal') && { changedIds: history.changedIds } }
}
