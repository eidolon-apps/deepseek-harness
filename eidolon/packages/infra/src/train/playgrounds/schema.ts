/** Rows of the trial record in the isolated DSH domain. */
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { z } from 'zod'
import { entry } from '../history.ts'

const commitId = z.uuid().transform(brandString<Branded<'EidolonCommitId'>>)
const head = z.strictObject({
  workspaceId: z.string().min(1).transform(brandString<WorkspaceId>).nullable(), revision: z.int().positive(), headCommitId: commitId,
})
const commit = z.strictObject({
  sessionId: z.string().min(1).transform(brandString<SessionId>), parentCommitId: commitId.nullable(), created: z.iso.datetime(),
  /** One operation publishes once, even when its caller repeats it after a lost reply. */
  operationId: z.string().min(1), digest: z.string().regex(/^[a-f0-9]{64}$/u), entries: z.array(entry).min(1),
})

/** Each conversation has one head that points to its newest commit. Commits never change. */
export const trialDomain = defineDomain({
  name: 'eidolon_trials', version: 1, tables: {
    heads: domainTable<SessionId, z.infer<typeof head>>(head),
    commits: domainTable<z.infer<typeof commitId>, z.infer<typeof commit>>(commit),
  },
})
/** The domain handle owns the sole local view of the SQLite rows. */
export type TrialDomain = Domain<typeof trialDomain>
/** Key of one immutable publication. */
export type CommitId = z.infer<typeof commitId>
/** One immutable publication. */
export type Commit = z.infer<typeof commit>
