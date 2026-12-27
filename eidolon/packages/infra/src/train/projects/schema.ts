/** Project metadata and immutable decisions stored in the isolated DSH domain. */
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { z } from 'zod'
import type { PlaygroundProjectId } from '../../shared/training.ts'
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
const owner = { projectId: key<PlaygroundProjectId>() }
const digest = z.string().regex(/^[a-f0-9]{64}$/u)
const title = z.string().trim().min(1).regex(/^[^\p{Cc}\p{Cf}]+$/u)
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

const project = z.strictObject({
  workspaceId: identity<WorkspaceId>(), revision: positive, headCommitId: commitId,
  linkedSessionIds: z.array(sessionId).refine(ids => new Set(ids).size === ids.length),
  creationId: z.string().min(1), creationDigest: digest,
  legacy: z.strictObject({ uuid: z.uuid(), sourceId: digest, digest }).optional(),
})
const change = z.discriminatedUnion('table', [
  z.strictObject({ table: z.literal('plan_versions'), id: planId }),
  z.strictObject({ table: z.literal('task_versions'), id: taskId }),
  z.strictObject({ table: z.literal('runs'), id: runId }),
  z.strictObject({ table: z.literal('run_events'), id: eventId }),
  z.strictObject({ table: z.literal('asset_versions'), id: assetId }),
])
const commit = z.strictObject({
  ...owner, parentCommitId: commitId.nullable(), name: title, archived: z.boolean(), created: at,
  sessionId: sessionId.nullable(), operationId: z.string().min(1), digest, changes: z.array(change),
  reference: z.strictObject({
    sourceId: owner.projectId, sourceCommit: commitId, assetVersionId: assetId,
    sourceDigest: digest, purpose: z.enum(['compare', 'review']),
  }).optional(),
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
  ...owner, sessionId, operationId: z.string().min(1), taskVersionId: taskId,
  experimentVersionId: experimentId, request: facts('report', 'run'),
})
const event = z.strictObject({
  ...owner, runId, previous: eventId.nullable(), receipt: facts('submitted', 'end', 'report-end'),
  assetVersionId: assetId.nullable(),
})
const asset = z.discriminatedUnion('kind', [
  z.strictObject({ ...owner, kind: z.literal('baseline'), decision: facts('baseline') }),
  z.strictObject({ ...owner, kind: z.literal('standard'), taskVersionId: taskId, decision: facts('standard') }),
  z.strictObject({ ...owner, kind: z.literal('review'), taskVersionId: taskId, decision: facts('review') }),
  z.strictObject({ ...owner, kind: z.literal('evaluation'), runId, decision: facts('evaluation') }),
  z.strictObject({ ...owner, kind: z.literal('delivery'), runId, decision: facts('delivery') }),
  z.strictObject({ ...owner, kind: z.literal('model'), runId, volume: z.string(), path: z.string() }),
  z.strictObject({ ...owner, kind: z.literal('report'), runId, digest }),
])

/** Only the projects table contains mutable rows. */
export const projectDomain = defineDomain({
  name: 'eidolon_projects', version: 1, tables: {
    projects: domainTable<PlaygroundProjectId, z.infer<typeof project>>(project),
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
export type ProjectDomain = Domain<typeof projectDomain>
/** Current membership and published commit. */
export type ProjectRow = z.infer<typeof project>
/** Stable immutable publication key. */
export type CommitId = z.infer<typeof commitId>
/** An immutable project decision. */
export type Commit = z.infer<typeof commit>
/** One reference within a project decision. */
export type Change = z.infer<typeof change>
/** A task version fixed by an evaluation or training request. */
export type TaskId = z.infer<typeof taskId>
/** One immutable configuration of an experiment. */
export type ExperimentVersionId = z.infer<typeof experimentId>
/** One attempt, unique across all projects. */
export type RunId = z.infer<typeof runId>
/** One observed transition of a run. */
export type EventId = z.infer<typeof eventId>
/** One scored model, report or user decision. */
export type AssetId = z.infer<typeof assetId>
