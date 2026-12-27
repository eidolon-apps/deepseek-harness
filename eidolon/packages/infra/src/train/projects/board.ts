/** Publication and layout in the project service's isolated SQLite database. */
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { defineDomain, domainTable, type Domain } from '@deepseek-ai/dsh-storage-domain'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { z } from 'zod'
import type {
  BoardSnapshot, CardAddress, LayoutInput, ProjectCard, ProposalId, ProposalInput, ProposalSource, ProposalVersionId, SavedProposal, SaveOperationId,
} from '../../shared/board.ts'
import { destination } from '../../shared/artifact-metadata.ts'
import { cardKey } from '../../shared/board.ts'
import { sourceFacts } from '../exploration.ts'
import { artifactKinds, readTarget } from '../../shared/artifacts.ts'
import { explorationSchema, lockedChanges } from '../../shared/exploration.ts'
import type { EidolonWorkId, PlaygroundProjectId } from '../../shared/training.ts'
import { ProjectStoreError } from './error.ts'
import { ProjectHistory } from './history.ts'
import type { CommitId, ProjectDomain } from './schema.ts'

const sessionId = z.string().min(1).transform(brandString<SessionId>)
const proposalId = z.uuid().transform(brandString<ProposalId>)
const versionId = z.uuid().transform(brandString<ProposalVersionId>)
const decision = z.strictObject({
  projectId: z.uuid().transform(brandString<PlaygroundProjectId>),
  commitId: z.uuid().transform(brandString<CommitId>),
})
/** A requested run or plan must belong to the same project and exist at the pinned commit. */
export const proposalSource = decision.extend({ target: destination.optional() })
  .refine(value => !value.target || value.target.projectId === value.projectId)
  .transform(({ projectId, commitId, target }): ProposalSource => target ? { projectId, commitId, target } : { projectId, commitId })
const operationId = z.uuid().transform(brandString<SaveOperationId>)
const head = z.strictObject({ sessionId, revision: z.int().positive(), current: versionId })
const version = z.strictObject({
  sessionId, proposalId, operationId, revision: z.int().positive(), choices: explorationSchema, source: proposalSource.nullable(), derivedFrom: versionId.optional(),
  parent: versionId.nullable(), digest: z.string().regex(/^[0-9a-f]{64}$/u), created: z.iso.datetime(),
})
const proposalRequest = z.strictObject({
  sessionId, proposalId: proposalId.optional(), operationId, revision: z.int().nonnegative(),
  choices: explorationSchema, confirmedLocks: explorationSchema.shape.locked, source: proposalSource.optional(), derivedFrom: versionId.optional(),
}).refine(input => (input.proposalId === undefined) === (input.revision === 0) && (!input.derivedFrom || !input.proposalId))

/** Only published heads are entry points into the local history. */
export const proposalDomain = defineDomain({
  name: 'eidolon_proposals', version: 1, tables: {
    heads: domainTable<ProposalId, z.infer<typeof head>>(head),
    versions: domainTable<ProposalVersionId, z.infer<typeof version>>(version),
  },
})

const address = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('proposal'), versionId }),
  decision.extend({
    kind: z.enum(artifactKinds), version: z.int().positive(),
    assessment: z.enum(['internal', 'independent']).optional(),
    runId: z.string().optional(), itemId: z.string().transform(brandString<EidolonWorkId>).optional(),
  }).refine(value => readTarget(value) !== undefined && (!value.assessment || (value.kind === 'evaluation' && !!value.runId))),
]).transform((value): CardAddress => {
  if (value.kind === 'proposal') return value
  const { runId, itemId, assessment, ...base } = value
  if (runId) return { ...base, runId, ...assessment && { assessment } }
  if (itemId) return { ...base, itemId }
  return base
})
const placement = z.strictObject({
  x: z.number(), y: z.number(), width: z.number().positive(), height: z.number().positive(), hidden: z.boolean(),
})
function unique(items: readonly { address: CardAddress }[]) {
  return new Set(items.map(item => cardKey(item.address))).size === items.length
}
const layout = z.strictObject({
  revision: z.int().positive(), items: z.array(z.strictObject({ address, placement })).refine(unique),
})
const layoutRequest = z.strictObject({
  sessionId, revision: z.int().nonnegative(),
  changes: z.array(z.strictObject({ address, previous: placement.nullable(), next: placement.nullable() })).min(1).refine(unique),
})

/** This database has a single local owner principal. All other principal kinds are denied before access. */
export const layoutDomain = defineDomain({
  name: 'eidolon_layouts', version: 1, tables: {
    layouts: domainTable<SessionId, z.infer<typeof layout>>(layout),
  },
})

/** Live invocation check repeated in the shared write queue and before the visibility point. */
export interface BoardAccess {
  readonly workspaceId: WorkspaceId
  readonly checkAccess: () => void
}

/** Project placements must come from a confirmed occurrence in the same Session. */
export interface LayoutAccess extends BoardAccess {
  readonly hasCard: (address: ProjectCard) => boolean
}

function conflict(): never { throw new ProjectStoreError('PROJECT_CONFLICT') }
function damaged(): never { throw new ProjectStoreError('PROJECT_DAMAGED') }

function display(id: ProposalVersionId, row: z.infer<typeof version>): SavedProposal {
  const { sessionId: _session, digest: _digest, source, derivedFrom, ...facts } = row
  return { ...facts, versionId: id, ...source ? { source } : {}, ...derivedFrom ? { derivedFrom } : {} }
}

/** Mutable domain handles are private to the single project writer. */
export class BoardStore {
  constructor(
    private readonly projects: ProjectDomain,
    private readonly proposals: Domain<typeof proposalDomain> | undefined,
    private readonly layouts: Domain<typeof layoutDomain> | undefined,
  ) {}

  private history(session: SessionId) {
    if (!this.proposals) damaged()
    const records = this.proposals.table('versions')
    const versions = new Map<ProposalVersionId, z.infer<typeof version>>()
    for (const [id, row] of this.proposals.table('heads').entries()) {
      if (row.sessionId !== session) continue
      let cursor: ProposalVersionId | null = row.current
      let expected = row.revision
      while (cursor !== null) {
        const entry = records.get(cursor)
        if (!entry || entry.sessionId !== session || entry.proposalId !== id || entry.revision !== expected || versions.has(cursor)) damaged()
        versions.set(cursor, entry)
        cursor = entry.parent
        expected--
      }
      if (expected !== 0) damaged()
    }
    return versions
  }

  private visible(session: SessionId, workspace: WorkspaceId) {
    const reachable = new Map<PlaygroundProjectId, ProjectHistory>()
    return (item: ProposalSource | null) => {
      if (!item) return true
      const row = this.projects.table('projects').get(item.projectId)
      if (row?.workspaceId !== workspace || !row.linkedSessionIds.includes(session)) return false
      let history = reachable.get(item.projectId)
      if (!history) {
        history = new ProjectHistory(this.projects, item.projectId)
        history.read(row.headCommitId)
        reachable.set(item.projectId, history)
      }
      return !history.commits.get(row.headCommitId)?.archived && history.commits.has(item.commitId)
    }
  }

  /** @param session - approved main Session. @param workspace - verified current Workspace.
   * @returns detached published versions and authorized manual positions only.
   */
  read(session: SessionId, workspace: WorkspaceId): BoardSnapshot {
    const visible = this.visible(session, workspace)
    const versions: SavedProposal[] = []
    const authorized = new Set<ProposalVersionId>()
    for (const [id, entry] of this.history(session)) {
      if (!visible(entry.source)) continue
      versions.push(display(id, entry))
      authorized.add(id)
    }
    if (!this.layouts) return structuredClone({ state: 'ready' as const, versions, layout: null })
    const current = this.layouts.table('layouts').get(session) ?? { revision: 0, items: [] }
    const items = current.items.filter(({ address }) =>
      address.kind === 'proposal' ? authorized.has(address.versionId) : visible(address))
    return structuredClone({ state: 'ready' as const, versions, layout: { revision: current.revision, items } })
  }

  /** @param request - owner's reviewed proposal. @param access - authorization for this write slot.
   * @returns the exact published revision or an identical operation's previous receipt.
   */
  async save(request: ProposalInput, access: BoardAccess): Promise<SavedProposal> {
    if (!this.proposals) damaged()
    const parsed = proposalRequest.safeParse(request)
    if (!parsed.success) conflict()
    const input = parsed.data
    const { sessionId, operationId, choices, revision } = input
    const visible = this.visible(sessionId, access.workspaceId)
    const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex')
    const heads = this.proposals.table('heads')
    const records = this.proposals.table('versions')
    const versions = this.history(sessionId)
    for (const [id, entry] of versions) {
      if (entry.operationId !== operationId) continue
      if (entry.digest !== digest) conflict()
      if (!visible(entry.source)) throw new ProjectStoreError('PROJECT_UNLINKED')
      return structuredClone(display(id, entry))
    }
    const id = input.proposalId ?? brandString<ProposalId>(randomUUID())
    const current = heads.get(id)
    if ((current?.revision ?? 0) !== revision || (current && current.sessionId !== sessionId)) conflict()
    const parent = current?.current ?? null
    const base = parent ?? input.derivedFrom
    const prior = base ? versions.get(base) : undefined
    if (base && !prior) conflict()
    const origin = input.source ?? prior?.source ?? null
    if (prior && !isDeepStrictEqual(prior.source, origin)) conflict()
    if (!visible(origin)) throw new ProjectStoreError('PROJECT_UNLINKED')
    if (!prior && origin?.target) {
      const history = new ProjectHistory(this.projects, origin.projectId)
      history.read(origin.commitId)
      if (!sourceFacts({ name: '', entries: history.entries }, origin.target)) conflict()
    }
    const expected = prior ? lockedChanges(prior.choices, choices) : []
    const confirmed = input.confirmedLocks ?? []
    if (expected.length !== confirmed.length || expected.some(field => !confirmed.includes(field))) conflict()
    const next = brandString<ProposalVersionId>(randomUUID())
    if (records.get(next)) conflict()
    const row = version.parse({
      sessionId, operationId, proposalId: id, revision: revision + 1, parent, choices,
      source: origin, derivedFrom: input.derivedFrom ?? prior?.derivedFrom, digest, created: new Date().toISOString(),
    })
    await records.put(next, row)
    access.checkAccess()
    const pointer = { sessionId, current: next, revision: row.revision }
    if (!current) await heads.put(id, pointer)
    else await heads.update(id, actual => {
      if (actual.current !== parent || actual.revision !== revision || actual.sessionId !== sessionId) conflict()
      return pointer
    })
    return structuredClone(display(next, row))
  }

  /** @param request - changes with their prior positions. @param access - authorization for this write slot.
   * @returns the revision after applying disjoint changes or replaying the same placement.
   */
  async arrange(request: LayoutInput, access: LayoutAccess): Promise<number> {
    if (!this.layouts) damaged()
    const parsed = layoutRequest.safeParse(request)
    if (!parsed.success) conflict()
    const { sessionId, revision, changes } = parsed.data
    const table = this.layouts.table('layouts')
    const current = table.get(sessionId)
    const base = current?.revision ?? 0
    if (revision > base) conflict()
    const history = this.history(sessionId)
    const visible = this.visible(sessionId, access.workspaceId)
    const items = new Map(current?.items.map(item => [cardKey(item.address), item]))
    let changed = false
    for (const { address, previous, next } of changes) {
      if (address.kind === 'proposal') {
        const row = history.get(address.versionId)
        if (!row || !visible(row.source)) throw new ProjectStoreError('PROJECT_UNLINKED')
      } else if (!visible(address) || !access.hasCard(address)) throw new ProjectStoreError('PROJECT_UNLINKED')
      const id = cardKey(address)
      const original = items.get(id)?.placement ?? null
      if (isDeepStrictEqual(original, next)) continue
      if (!isDeepStrictEqual(original, previous)) conflict()
      changed = true
      if (next === null) items.delete(id)
      else items.set(id, { address, placement: next })
    }
    if (!changed) return base
    const updated = { revision: base + 1, items: [...items.values()] }
    access.checkAccess()
    if (!current) await table.put(sessionId, updated)
    else await table.update(sessionId, row => {
      if (row.revision !== base) conflict()
      return updated
    })
    return updated.revision
  }
}
