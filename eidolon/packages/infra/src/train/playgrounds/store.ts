/** One writer per open domain. Only published entries reach a view. */
import { createHash, randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { StorageError } from '@deepseek-ai/dsh-storage'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { TrainingError } from '../error.ts'
import { trialHistory, type Entry } from '../history.ts'
import { PlaygroundStoreError } from './error.ts'
import type { Commit, CommitId, TrialDomain } from './schema.ts'

/** A detached view of one conversation's record, oldest entry first. */
export interface StoredRecord {
  readonly sessionId: SessionId
  readonly workspaceId: WorkspaceId | null
  readonly revision: number
  readonly entries: readonly Entry[]
}

interface Publication {
  readonly workspaceId: WorkspaceId | null
  readonly sessionId: SessionId
  /** Revision that the caller has seen. */
  readonly revision: number
  readonly operationId: string
  readonly entries: readonly Entry[]
}
interface Access { checkAccess(): void }

function conflict(): never { throw new PlaygroundStoreError('PLAYGROUND_CONFLICT') }
function damaged(cause?: unknown): never { throw new PlaygroundStoreError('PLAYGROUND_DAMAGED', { cause }) }

function digest(input: unknown): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex')
}

/** Record storage used by the authorized Host tools and the Remote. */
export class PlaygroundStore {
  private tail: Promise<void> = Promise.resolve()
  private stopping = false
  private quarantine?: PlaygroundStoreError

  /** @param trials - open domain, closed by its owner after {@link close}. */
  constructor(private readonly trials: TrialDomain) {}

  private get domain(): TrialDomain {
    if (this.quarantine) throw this.quarantine
    if (this.stopping) throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
    return this.trials
  }

  /** Finish all accepted operations before the Host releases the domain and its writer lock. */
  async close(): Promise<void> {
    this.stopping = true
    await this.tail
  }

  /** @param workspaceId - verified owner. @returns conversations of this Workspace that have a record. */
  sessions(workspaceId: WorkspaceId): SessionId[] {
    return [...this.domain.table('heads').entries()].filter(([, row]) => row.workspaceId === workspaceId).map(([id]) => id)
  }

  /** @param sessionId - main Session. @returns its record, or nothing before the first publication. */
  get(sessionId: SessionId): StoredRecord | undefined {
    const { domain } = this
    const row = domain.table('heads').get(sessionId)
    if (!row) return
    const entries = this.commits(domain, sessionId, row.headCommitId, row.revision).flatMap(commit => commit.entries)
    try { trialHistory(entries) } catch (cause) { damaged(cause) }
    return { sessionId, workspaceId: row.workspaceId, revision: row.revision, entries: structuredClone(entries) }
  }

  /** @returns every commit of a conversation, oldest first. */
  private commits(domain: TrialDomain, sessionId: SessionId, head: CommitId, revision: number): Commit[] {
    const found: Commit[] = []
    for (let cursor: CommitId | null = head; cursor !== null;) {
      const commit: Commit | undefined = domain.table('commits').get(cursor)
      if (commit?.sessionId !== sessionId || found.length === revision) damaged()
      found.push(commit)
      cursor = commit.parentCommitId
    }
    if (found.length !== revision) damaged()
    return found.reverse()
  }

  /** @param request - entries of one tool call, based on the revision it has seen. @returns the published record. */
  publish(request: Publication & Access): Promise<StoredRecord> {
    return this.commit(request, () => { request.checkAccess() })
  }

  /** @param request - how approved runs ended. It applies to any later revision. @returns the published record. */
  async publishReceipt(request: Publication): Promise<StoredRecord> {
    if (!request.entries.every(entry => entry.kind === 'end')) conflict()
    return this.commit(request)
  }

  /** @param checkAccess - repeated before and after the write. Absent for a receipt, which needs no open conversation. */
  private commit(request: Publication, checkAccess?: () => void): Promise<StoredRecord> {
    const { sessionId, workspaceId, operationId, revision } = request
    const entries = structuredClone([...request.entries])
    return this.serial(async () => {
      checkAccess?.()
      const { domain } = this
      const heads = domain.table('heads')
      const row = heads.get(sessionId)
      if ((row && row.workspaceId !== workspaceId) || (!row && !checkAccess) || !entries.length) conflict()
      const prior = row ? this.commits(domain, sessionId, row.headCommitId, row.revision) : []
      const fingerprint = digest([sessionId, !checkAccess, entries.map(({ at: _at, ...facts }) => facts)])
      const repeated = prior.find(commit => commit.operationId === operationId)
      if (repeated && repeated.digest !== fingerprint) conflict()
      if (!repeated) {
        if (checkAccess && revision !== prior.length) conflict()
        try { trialHistory([...prior.flatMap(commit => commit.entries), ...entries]) } catch (_contradiction) { conflict() }
        const id = brandString<CommitId>(randomUUID())
        await domain.table('commits').put(id, {
          sessionId, parentCommitId: row?.headCommitId ?? null, created: new Date().toISOString(), operationId, digest: fingerprint, entries,
        })
        checkAccess?.()
        await heads.put(sessionId, { workspaceId, revision: prior.length + 1, headCommitId: id })
      }
      checkAccess?.()
      return this.get(sessionId) ?? damaged()
    })
  }

  private serial<T>(perform: () => Promise<T>): Promise<T> {
    if (this.stopping) return Promise.reject(new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE'))
    const result = this.tail.then(perform).catch((cause: unknown) => {
      // In an installed profile, tool failures inherit the Host peer's error class.
      if (cause instanceof TrainingError || cause instanceof HarnessError) throw cause
      const error = new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE', { cause })
      // After a failed SQLite rollback neither the file nor the cached rows can be trusted.
      if (cause instanceof StorageError && cause.code === 'unknown-state') this.quarantine = error
      throw error
    })
    this.tail = result.then(() => {}, () => {})
    return result
  }
}
