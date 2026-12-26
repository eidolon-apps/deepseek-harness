/** One writer per open domain. Unpublished facts are never a source for a project view. */
import { createHash, randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { PlaygroundProjectId } from '../../shared/training.ts'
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
  readonly kind: Exclude<Entry['kind'], 'project'> | 'created'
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

  constructor(private readonly domain: ProjectDomain) {}

  /** Drain all accepted operations before the Host releases the domain and its writer lock. */
  async close(): Promise<void> {
    this.stopping = true
    await this.tail
    await this.domain.close()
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

  /** @param projectId - project identity. @returns published decisions, newest first. */
  history(projectId: PlaygroundProjectId): (Version & Decision)[] {
    const row = this.current(projectId)
    const history = new ProjectHistory(this.domain, projectId)
    history.read(row.headCommitId)
    // Each ordered change projects one fact. A batch is labeled by its final decision.
    let end = history.entries.length
    return [...history.commits].map(([id, commit]) => {
      const last = commit.changes.length ? history.entries[end - 1] : undefined
      end -= commit.changes.length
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

  private write(access: Access, perform: () => Promise<PlaygroundProjectId>): Promise<ProjectSnapshot> {
    if (this.stopping) return Promise.reject(new ProjectStoreError('PROJECT_UNAVAILABLE'))
    const result = this.tail.then(async () => {
      access.checkAccess?.()
      const id = await perform()
      access.checkAccess?.()
      const current = this.get(id)
      if (!current) throw new ProjectStoreError('PROJECT_DAMAGED')
      return current
    }).catch((cause: unknown) => {
      if (cause instanceof HarnessError) throw cause
      throw new ProjectStoreError('PROJECT_UNAVAILABLE', { cause })
    })
    this.tail = result.then(() => {}, () => {})
    return result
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
