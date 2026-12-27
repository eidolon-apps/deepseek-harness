/** One writer per open domain. Unpublished facts are never a source for a project view. */
import { createHash, randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { StorageError } from '@deepseek-ai/dsh-storage'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { PlaygroundProjectId, PlaygroundReference } from '../../shared/training.ts'
import type { BoardSnapshot, LayoutInput, ProposalInput, SavedProposal } from '../../shared/board.ts'
import { BoardStore, type BoardAccess, type LayoutAccess } from './board.ts'
import type { Entry } from '../record.ts'
import { ProjectStoreError } from './error.ts'
import { ProjectHistory } from './history.ts'
import { projectDomain, type Commit, type CommitId, type ProjectDomain, type ProjectRow } from './schema.ts'

interface Version {
  readonly commitId: CommitId
  readonly created: string
  readonly name: string
  readonly archived: boolean
}

type Decision = {
  readonly kind: Exclude<Entry['kind'], 'project'> | 'created' | 'reference' | 'imported'
  readonly reference?: PlaygroundReference
  readonly taskId?: string
  readonly runId?: string
  readonly version?: number
  readonly status?: 'done' | 'failed' | 'stopped'
}

/** Host-side project directory entry. Membership is current even on a historical read. */
export interface ProjectSummary extends Version {
  readonly projectId: PlaygroundProjectId
  readonly workspaceId: WorkspaceId
  readonly linkedSessionIds: readonly SessionId[]
  readonly revision: number
}

/** Detached working copy of a published decision, oldest training fact first. */
export interface ProjectSnapshot extends ProjectSummary {
  readonly entries: Entry[]
}

/** Authorization depends on live invocation and Workspace state. Recheck after the write queue and before publication. */
interface Access { readonly checkAccess?: () => void }

interface Creation extends Access {
  readonly workspaceId: WorkspaceId
  readonly sessionId?: SessionId
  readonly name: string
  readonly operationId: string
}

/** A verified local directory, rechecked before publication. */
export interface LegacyImport extends Required<Access> {
  readonly workspaceId: WorkspaceId
  readonly sessionId: SessionId
  readonly name: string
  readonly source: NonNullable<ProjectRow['legacy']>
  readonly entries: readonly Entry[]
}

interface Mutation extends Access {
  readonly projectId: PlaygroundProjectId
  readonly revision: number
  readonly sessionId: SessionId
}

interface Publication extends Mutation {
  readonly operationId: string
  readonly entries: readonly Entry[]
}

function digest(input: unknown): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex')
}

function version(commitId: CommitId, { created, name, archived }: Commit): Version {
  return { commitId, created, name, archived }
}

function describe(fact: Entry | undefined): Decision {
  if (!fact || fact.kind === 'project') return { kind: 'created' }
  const { kind } = fact
  switch (kind) {
    case 'plan': return { kind, version: fact.revision }
    case 'brief': return { kind, version: fact.brief.version }
    case 'baseline': return { kind }
    case 'review': return { kind, version: fact.version }
    case 'delivery':
    case 'evaluation': return { kind, version: fact.version, runId: fact.run }
    case 'standard': return { kind, taskId: fact.id, version: fact.version }
    case 'run': return { kind, runId: fact.id, version: fact.version }
    case 'submitted': return { kind, runId: fact.id }
    case 'end': return { kind, runId: fact.id, status: fact.status }
    case 'report': return { kind, taskId: fact.id, version: fact.version, runId: fact.run }
    case 'report-end': return { kind, taskId: fact.id, version: fact.version, runId: fact.run, status: fact.outcome.status }
  }
}

function conflict(): never { throw new ProjectStoreError('PROJECT_CONFLICT') }

function summary(projectId: PlaygroundProjectId, row: ProjectRow, id: CommitId, commit: Commit | undefined): ProjectSummary {
  if (!commit || commit.projectId !== projectId) throw new ProjectStoreError('PROJECT_DAMAGED')
  return {
    projectId, workspaceId: row.workspaceId, linkedSessionIds: [...row.linkedSessionIds],
    revision: row.revision, ...version(id, commit),
  }
}

/** Project persistence used by the authorized Host tools and Remote. */
export class ProjectStore {
  private tail: Promise<void> = Promise.resolve()
  private stopping = false
  private quarantine?: ProjectStoreError
  private readonly importing = new Set<string>()

  constructor(
    private readonly projects: ProjectDomain, private readonly board: BoardStore, private readonly handles: AsyncDisposableStack,
  ) {}

  private get domain(): ProjectDomain {
    if (this.quarantine) throw this.quarantine
    return this.projects
  }

  /** @param session - authorized main Session. @param workspace - verified Workspace.
   * @returns currently visible proposals and manual positions.
   */
  readBoard(session: SessionId, workspace: WorkspaceId): BoardSnapshot {
    if (this.quarantine) throw this.quarantine
    if (this.stopping) throw new ProjectStoreError('PROJECT_UNAVAILABLE')
    return this.board.read(session, workspace)
  }

  /** @param request - reviewed proposal. @param access - living owner and Workspace checks.
   * @returns the published version, after pending project changes.
   */
  saveProposal(request: ProposalInput, access: BoardAccess): Promise<SavedProposal> {
    const copy = structuredClone(request)
    return this.serial(access, () => this.board.save(copy, access))
  }

  /** @param request - touched placements. @param access - living owner and Workspace checks.
   * @returns layout revision independent of project and proposal revisions.
   */
  saveLayout(request: LayoutInput, access: LayoutAccess): Promise<number> {
    const copy = structuredClone(request)
    return this.serial(access, () => this.board.arrange(copy, access))
  }

  /** Drain all accepted operations before the Host releases the domain and its writer lock. */
  async close(): Promise<void> {
    this.stopping = true
    await this.tail
    await this.handles.disposeAsync()
  }

  /** @param workspaceId - current Workspace. @param sessionId - optional membership filter.
   * @returns current project summaries, reconstructed without accessing Sessions.
   */
  list(workspaceId: WorkspaceId, sessionId?: SessionId): ProjectSummary[] {
    const results: ProjectSummary[] = []
    for (const [id, row] of this.domain.table('projects').entries()) {
      if (workspaceId !== row.workspaceId || (sessionId !== undefined && !row.linkedSessionIds.includes(sessionId))) continue
      results.push(summary(id, row, row.headCommitId, this.domain.table('commits').get(row.headCommitId)))
    }
    return results
  }

  /** @param projectId - project identity. @param sessionId - requesting Session for resolving references.
   * @returns published decisions, newest first.
   */
  history(projectId: PlaygroundProjectId, sessionId?: SessionId): (Version & Decision)[] {
    const row = this.current(projectId)
    const history = new ProjectHistory(this.domain, projectId)
    history.read(row.headCommitId)
    // Each ordered change projects one fact. A batch is labeled by its final decision.
    let end = history.entries.length
    const sources = new Map<PlaygroundProjectId, ProjectHistory>()
    return [...history.commits].map(([id, commit]) => {
      const last = commit.changes.length ? history.entries[end - 1] : undefined
      end -= commit.changes.length
      if (commit.reference) {
        const { sourceId, sourceCommit, purpose } = commit.reference
        const hidden = { ...version(id, commit), kind: 'reference' as const }
        const source = this.domain.table('projects').get(sourceId)
        if (!sessionId || !row.linkedSessionIds.includes(sessionId) || source?.workspaceId !== row.workspaceId
          || !source.linkedSessionIds.includes(sessionId)) return hidden
        const published = this.sourceHistory(sourceId, source, sources)
        if (published.commits.get(source.headCommitId)?.archived) return hidden
        const evidence = this.evidence(published, sourceId, sourceCommit)
        if (evidence.assetVersionId !== commit.reference.assetVersionId || evidence.sourceDigest !== commit.reference.sourceDigest) {
          throw new ProjectStoreError('PROJECT_DAMAGED')
        }
        return { ...hidden, reference: { sourceId, sourceCommit, purpose } }
      }
      if (row.legacy && !commit.parentCommitId) return { ...version(id, commit), kind: 'imported' }
      return { ...version(id, commit), ...describe(last) }
    })
  }

  /** @param projectId - project identity. @param commitId - optional published decision.
   * @returns a detached snapshot, or undefined when the project is absent.
   */
  get(projectId: PlaygroundProjectId, commitId?: string): ProjectSnapshot | undefined {
    const row = this.domain.table('projects').get(projectId)
    if (!row) return
    const history = new ProjectHistory(this.domain, projectId)
    history.read(row.headCommitId, commitId)
    const id = commitId === undefined ? row.headCommitId : brandString<CommitId>(commitId)
    return { ...summary(projectId, row, id, history.commits.get(id)), entries: structuredClone(history.entries) }
  }

  private current(id: PlaygroundProjectId): ProjectRow {
    const row = this.domain.table('projects').get(id)
    if (!row) throw new ProjectStoreError('PROJECT_NOT_FOUND')
    return row
  }

  private sourceHistory(id: PlaygroundProjectId, row: ProjectRow, cache = new Map<PlaygroundProjectId, ProjectHistory>()): ProjectHistory {
    const existing = cache.get(id)
    if (existing) return existing
    const history = new ProjectHistory(this.domain, id)
    history.read(row.headCommitId)
    cache.set(id, history)
    return history
  }

  private evidence(history: ProjectHistory, sourceId: PlaygroundProjectId, sourceCommit: CommitId) {
    const commit = history.commits.get(sourceCommit)
    const change = commit?.changes.at(-1)
    if (!commit || !change) conflict()
    const assetVersionId = change.table === 'run_events'
      ? this.domain.table('run_events').get(change.id)?.assetVersionId
      : change.table === 'asset_versions' ? change.id : undefined
    if (!assetVersionId) conflict()
    const asset = this.domain.table('asset_versions').get(assetVersionId)
    if (asset?.projectId !== sourceId || (asset.kind !== 'standard' && asset.kind !== 'report')) conflict()
    return { assetVersionId, sourceDigest: digest([commit.digest, asset]) }
  }

  /** @param request - two linked projects and a published source version for review or comparison.
   * @returns the target after adding the reference without importing material or prior authorizations.
   */
  cite(request: Mutation & { readonly reference: PlaygroundReference; readonly sourceRevision: number }): Promise<ProjectSnapshot> {
    const { projectId, sessionId, revision, reference } = request
    const { sourceId, purpose } = reference
    const sourceCommit = brandString<CommitId>(reference.sourceCommit)
    return this.write(request, async () => {
      const row = this.current(projectId)
      const source = this.current(sourceId)
      if (projectId === sourceId || source.workspaceId !== row.workspaceId || !source.linkedSessionIds.includes(sessionId)
        || !row.linkedSessionIds.includes(sessionId)) throw new ProjectStoreError('PROJECT_UNLINKED')
      const published = this.sourceHistory(sourceId, source)
      const target = this.sourceHistory(projectId, row)
      const head = target.commits.get(row.headCommitId)
      if (!head || head.archived || published.commits.get(source.headCommitId)?.archived) conflict()
      const evidence = { sourceId, sourceCommit, purpose, ...this.evidence(published, sourceId, sourceCommit) }
      const fingerprint = digest([projectId, evidence])
      const operationId = 'reference-' + fingerprint
      for (const prior of target.commits.values()) if (prior.operationId === operationId) return projectId
      if (row.revision !== revision || request.sourceRevision !== source.revision) conflict()
      const headCommitId = await target.insert('commits', {
        projectId, parentCommitId: row.headCommitId, name: head.name, archived: false, created: new Date().toISOString(),
        sessionId, operationId, digest: fingerprint, changes: [], reference: evidence,
      })
      await this.advance(request, row, revision, { headCommitId })
      return projectId
    })
  }

  private write(access: Access, perform: () => Promise<PlaygroundProjectId>): Promise<ProjectSnapshot> {
    return this.serial(access, async () => {
      const id = await perform()
      access.checkAccess?.()
      const current = this.get(id)
      if (!current) throw new ProjectStoreError('PROJECT_DAMAGED')
      return current
    })
  }

  private serial<T>(access: Access, perform: () => Promise<T>): Promise<T> {
    if (this.stopping) return Promise.reject(new ProjectStoreError('PROJECT_UNAVAILABLE'))
    const result = this.tail.then(async () => {
      if (this.quarantine) throw this.quarantine
      access.checkAccess?.()
      return perform()
    }).catch((cause: unknown) => {
      if (cause instanceof HarnessError) throw cause
      const error = new ProjectStoreError('PROJECT_UNAVAILABLE', { cause })
      // A failed SQLite rollback makes every domain sharing that backend unreliable, including cached reads.
      if (cause instanceof StorageError && cause.code === 'unknown-state') this.quarantine = error
      throw error
    })
    this.tail = result.then(() => {}, () => {})
    return result
  }

  /** @param uuid - original C1 identity. @returns whether this Host has reserved or imported that record. */
  legacyFrozen(uuid: string): boolean {
    return this.importing.has(uuid) || this.legacyOwner(uuid) !== undefined
  }

  private legacyOwner(uuid: string) {
    for (const [id, row] of this.domain.table('projects').entries()) {
      if (row.legacy?.uuid === uuid) return { id, row, source: row.legacy }
    }
  }

  /** @param workspaceId - authorized Workspace. @param source - original directory and full record fingerprint.
   * @returns the project created from this source. A different directory or later edit is a conflict.
   */
  imported(workspaceId: WorkspaceId, source: LegacyImport['source']): PlaygroundProjectId | undefined {
    const existing = this.legacyOwner(source.uuid)
    if (!existing) return
    if (existing.row.workspaceId !== workspaceId || existing.source.sourceId !== source.sourceId
      || existing.source.digest !== source.digest) conflict()
    return existing.id
  }

  /** @param request - local decisions inspected by the owner. No execution authority is transferred.
   * @returns the single published project, including on a same-source retry.
   */
  importLegacy(request: LegacyImport): Promise<ProjectSnapshot> {
    const { workspaceId, sessionId, name, source, entries } = request
    return this.write(request, async () => {
      const previous = this.imported(workspaceId, source)
      if (previous) return previous
      if (!entries.length || entries.some(item => !['plan', 'brief', 'standard', 'baseline'].includes(item.kind))) conflict()
      const projectId = brandString<PlaygroundProjectId>(randomUUID())
      const projects = this.domain.table('projects')
      if (projects.get(projectId)) conflict()
      const creationId = 'import-' + source.uuid
      const creationDigest = digest([workspaceId, source, name])
      const history = new ProjectHistory(this.domain, projectId)
      this.importing.add(source.uuid)
      try {
        const initial = await history.insert('commits', {
          projectId, parentCommitId: null, name, archived: false, created: new Date().toISOString(),
          sessionId, operationId: creationId, digest: creationDigest, changes: [],
        })
        let headCommitId = initial
        const changes = await history.stage(entries, sessionId, creationId, false)
        if (changes.length !== entries.length) conflict()
        for (const [index, item] of entries.entries()) {
          const change = changes[index]
          if (!change) conflict()
          const operationId = creationId + '-' + String(index + 1)
          headCommitId = await history.insert('commits', {
            projectId, parentCommitId: headCommitId, name, archived: false, created: item.at,
            sessionId, operationId, digest: digest([source.digest, operationId, item]), changes: [change],
          })
        }
        const verified = new ProjectHistory(this.domain, projectId)
        verified.read(headCommitId)
        if (digest(verified.entries) !== digest(entries)) throw new ProjectStoreError('PROJECT_DAMAGED')
        const row = projectDomain.tables.projects.valueSchema.parse({
          workspaceId, revision: 1, linkedSessionIds: [sessionId], headCommitId,
          creationId, creationDigest, legacy: source,
        })
        request.checkAccess()
        await projects.put(projectId, row)
        return projectId
      } finally { this.importing.delete(source.uuid) }
    })
  }

  /** @param request - authorized creation request. @returns the published project or its idempotent replay. */
  create(request: Creation): Promise<ProjectSnapshot> {
    const { workspaceId, name, operationId, sessionId } = request
    return this.write(request, async () => {
      const creationDigest = digest([workspaceId, name, sessionId])
      const projects = this.domain.table('projects')
      for (const [id, row] of projects.entries()) {
        if (row.workspaceId !== workspaceId || row.creationId !== operationId) continue
        if (row.creationDigest !== creationDigest) conflict()
        return id
      }
      const projectId = brandString<PlaygroundProjectId>(randomUUID())
      if (projects.get(projectId)) conflict()
      const history = new ProjectHistory(this.domain, projectId)
      const headCommitId = await history.insert('commits', {
        projectId, parentCommitId: null, name, archived: false, created: new Date().toISOString(),
        sessionId: sessionId ?? null, operationId, digest: creationDigest, changes: [],
      })
      const row = projectDomain.tables.projects.valueSchema.parse({
        workspaceId, revision: 1, linkedSessionIds: sessionId ? [sessionId] : [], headCommitId,
        creationId: operationId, creationDigest,
      })
      request.checkAccess?.()
      await projects.put(projectId, row)
      return projectId
    })
  }

  /** @param request - one desired membership change. @returns the project without altering business history. */
  link(request: Mutation & { readonly linked: boolean }): Promise<ProjectSnapshot> {
    const { projectId, sessionId, linked, revision } = request
    return this.write(request, async () => {
      const row = this.current(projectId)
      if (linked === row.linkedSessionIds.includes(sessionId)) return projectId
      const linkedSessionIds = linked ? [...row.linkedSessionIds, sessionId] : row.linkedSessionIds.filter(id => id !== sessionId)
      await this.advance(request, row, revision, { linkedSessionIds })
      return projectId
    })
  }

  private async advance(request: Mutation, row: ProjectRow, expected: number, next: Pick<ProjectRow, 'linkedSessionIds'> | Pick<ProjectRow, 'headCommitId'>): Promise<void> {
    request.checkAccess?.()
    await this.domain.table('projects').update(request.projectId, current => {
      if (current.revision !== expected || current.headCommitId !== row.headCommitId) conflict()
      return { ...current, ...next, revision: expected + 1 }
    })
  }

  /** @param request - decisions from a currently linked Session. @returns the new project snapshot. */
  publish(request: Publication): Promise<ProjectSnapshot> { return this.commit(request, false) }

  /** @param request - evidence of a previously authorized run. @returns the current project with that run updated. */
  publishReceipt(request: Publication): Promise<ProjectSnapshot> { return this.commit(request, true) }

  private commit(request: Publication, receiptOnly: boolean): Promise<ProjectSnapshot> {
    const { projectId, sessionId, operationId, revision } = request
    const entries = structuredClone(request.entries)
    return this.write(request, async () => {
      const row = this.current(projectId)
      if (!receiptOnly && !row.linkedSessionIds.includes(sessionId)) throw new ProjectStoreError('PROJECT_UNLINKED')
      const history = new ProjectHistory(this.domain, projectId)
      history.read(row.headCommitId)
      // A retry reconstructs the timestamp locally. All business fields, including the execution binding, must match.
      const fingerprint = digest([projectId, sessionId, receiptOnly, entries.map(({ at: _at, ...facts }) => facts)])
      for (const prior of history.commits.values()) {
        if (prior.operationId !== operationId) continue
        if (prior.digest !== fingerprint) conflict()
        return projectId
      }
      const head = history.commits.get(row.headCommitId)
      if (!head) throw new ProjectStoreError('PROJECT_DAMAGED')
      if (!receiptOnly && (head.archived || revision !== row.revision)) conflict()
      const changes = await history.stage(entries, sessionId, operationId, receiptOnly)
      if (!changes.length) return projectId
      const headCommitId = await history.insert('commits', {
        projectId, parentCommitId: row.headCommitId, name: head.name, archived: head.archived,
        created: new Date().toISOString(), sessionId, operationId, digest: fingerprint, changes,
      })
      await this.advance(request, row, row.revision, { headCommitId })
      return projectId
    })
  }
}
