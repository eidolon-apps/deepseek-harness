/** TrainingRecord metadata and immutable decisions stored in the isolated DSH domain. */
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { z } from 'zod'
import { deliverySchema } from '../learning.ts'
import type { ReusableAsset } from '../../shared/assets.ts'
import { briefSchema } from '../brief.ts'
import { item, workEntries } from '../plan.ts'
import { entry, type Entry } from '../record.ts'

const key = <T extends Branded<string>>() => z.uuid().transform(brandString<T>)
const identity = <T extends Branded<string>>() => z.string().min(1).transform(brandString<T>)
const commitId = key<Branded<'EidolonCommitId'>>()
const planId = key<Branded<'EidolonPlanVersionId'>>()
const taskId = key<Branded<'EidolonTaskVersionId'>>()
const experimentId = key<Branded<'EidolonExperimentVersionId'>>()
const runId = key<Branded<'EidolonRunId'>>()
const eventId = key<Branded<'EidolonRunEventId'>>()
const assetId = key<Branded<'EidolonAssetVersionId'>>()
const sessionId = identity<SessionId>()
const owner = { sessionId }
const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const at = z.iso.datetime()
const positive = z.int().positive()
const goal = workEntries[0].shape.goal

function facts<K extends Entry['kind']>(...kinds: K[]) {
  return entry.transform((value, context): Extract<Entry, { kind: K }> => {
    if (kinds.some(kind => kind === value.kind)) return value as Extract<Entry, { kind: K }>
    context.addIssue({ code: 'custom', message: 'Unexpected kind of training record' })
    return z.NEVER
  })
}

const head = z.strictObject({
  workspaceId: identity<WorkspaceId>().nullable(), revision: positive, headCommitId: commitId,
})
const change = z.discriminatedUnion('table', [
  z.strictObject({ table: z.literal('plan_versions'), id: planId }),
  z.strictObject({ table: z.literal('task_versions'), id: taskId }),
  z.strictObject({ table: z.literal('runs'), id: runId }),
  z.strictObject({ table: z.literal('run_events'), id: eventId }),
  z.strictObject({ table: z.literal('asset_versions'), id: assetId }),
])
const commit = z.strictObject({
  ...owner, parentCommitId: commitId.nullable(), created: at,
  operationId: z.string().min(1), digest, changes: z.array(change).min(1),
})
const plan = z.strictObject({
  ...owner, at, revision: positive, goal, changed: z.array(taskId), selected: z.array(taskId),
})
const task = z.discriminatedUnion('kind', [
  z.strictObject({ ...owner, kind: z.literal('work'), parent: taskId.nullable(), goal, item }),
  z.strictObject({ ...owner, kind: z.literal('brief'), parent: taskId.nullable(), at, brief: briefSchema }),
])
const experiment = z.strictObject({
  ...owner, experimentId: key<Branded<'EidolonExperimentId'>>(), parent: experimentId.nullable(),
  taskVersionId: taskId, baselineId: assetId.nullable(), implementation: digest.nullable(),
  inputDigests: z.array(digest), method: z.string().nullable(),
})
const run = z.strictObject({
  ...owner, operationId: z.string().min(1), taskVersionId: taskId,
  experimentVersionId: experimentId, request: facts('report', 'run'),
})
const event = z.strictObject({
  ...owner, runId, previous: eventId.nullable(), receipt: facts('submitted', 'end', 'report-end'),
  assetVersionId: assetId.nullable(),
})
const asset = z.discriminatedUnion('kind', [
  z.strictObject({ ...owner, kind: z.literal('observation'), decision: facts('observation') }),
  z.strictObject({ ...owner, kind: z.literal('baseline'), decision: facts('baseline') }),
  z.strictObject({ ...owner, kind: z.literal('standard'), taskVersionId: taskId, decision: facts('standard') }),
  z.strictObject({ ...owner, kind: z.literal('report-check'), taskVersionId: taskId, decision: facts('report-check') }),
  z.strictObject({ ...owner, kind: z.literal('review'), taskVersionId: taskId, decision: facts('review') }),
  z.strictObject({ ...owner, kind: z.literal('evaluation'), runId, decision: facts('evaluation') }),
  z.strictObject({ ...owner, kind: z.literal('delivery'), runId, decision: facts('delivery') }),
  z.strictObject({ ...owner, kind: z.literal('model'), runId, volume: z.string(), path: z.string() }),
  z.strictObject({ ...owner, kind: z.literal('report'), runId, digest }),
  z.strictObject({ ...owner, kind: z.literal('experiment'), runId, digest }),
])

const trials = z.array(z.strictObject({
  model: digest.transform(brandString<ReusableAsset['id']>),
  receipt: deliverySchema.refine(item => item.action === 'trial'),
}))
/** Temporary inference has its own recipient journal. It never creates or updates a training run. */
export const trialDomain = defineDomain({
  name: 'eidolon_model_trials', version: 1,
  tables: { trials: domainTable<SessionId, z.infer<typeof trials>>(trials) },
})
export type TrialDomain = Domain<typeof trialDomain>

/** Published heads point to immutable training facts. */
export const trainingDomain = defineDomain({
  name: 'eidolon_playgrounds', version: 8, tables: {
    heads: domainTable<SessionId, z.infer<typeof head>>(head),
    commits: domainTable<z.infer<typeof commitId>, z.infer<typeof commit>>(commit),
    plan_versions: domainTable<z.infer<typeof planId>, z.infer<typeof plan>>(plan),
    task_versions: domainTable<z.infer<typeof taskId>, z.infer<typeof task>>(task),
    experiment_versions: domainTable<z.infer<typeof experimentId>, z.infer<typeof experiment>>(experiment),
    runs: domainTable<z.infer<typeof runId>, z.infer<typeof run>>(run),
    run_events: domainTable<z.infer<typeof eventId>, z.infer<typeof event>>(event),
    asset_versions: domainTable<z.infer<typeof assetId>, z.infer<typeof asset>>(asset),
  },
})
/** The domain handle owns the sole local view of the SQLite rows. */
export type TrainingDomain = Domain<typeof trainingDomain>
/** Latest publication in one Session. */
export type TrainingRow = z.infer<typeof head>
/** Stable immutable publication key. */
export type CommitId = z.infer<typeof commitId>
/** An immutable record decision. */
export type Commit = z.infer<typeof commit>
/** One reference within a record decision. */
export type Change = z.infer<typeof change>
/** A task version fixed by an evaluation or training request. */
export type TaskId = z.infer<typeof taskId>
/** One immutable configuration of an experiment. */
export type ExperimentVersionId = z.infer<typeof experimentId>
/** One attempt, unique across all playgrounds. */
export type RunId = z.infer<typeof runId>
/** One observed transition of a run. */
export type EventId = z.infer<typeof eventId>
/** One scored model, report or user decision. */
export type AssetId = z.infer<typeof assetId>
