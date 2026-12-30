/** One writer per open domain. Unpublished facts are never a source for a record view. */
import { createHash } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { StorageError } from '@deepseek-ai/dsh-storage'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { BoardSnapshot, LayoutInput, ProposalInput, SavedProposal } from '../../shared/board.ts'
import { BoardStore, type BoardAccess, type LayoutAccess } from './board.ts'
import type { ReusableAsset } from '../../shared/assets.ts'
import { TrainingError } from '../error.ts'
import { DeliveryHistory, type Delivery } from '../learning.ts'
import type { TrialDomain } from './schema.ts'
import type { PlaygroundVersion } from '../../shared/training.ts'
import type { Entry } from '../record.ts'
import { PlaygroundStoreError } from './error.ts'
import { TrainingHistory } from './history.ts'
import { type CommitId, type TrainingDomain } from './schema.ts'

interface Version {
  readonly commitId: CommitId
  readonly created: string
}

type Decision = Omit<PlaygroundVersion, 'commitId' | 'created'>

/** A detached view of one published Session, oldest training fact first. */
export interface TrainingSnapshot extends Version {
  readonly sessionId: SessionId
  readonly workspaceId: WorkspaceId | null
  readonly revision: number
  readonly entries: Entry[]
}

interface Access { readonly checkAccess?: () => void }
interface Publication extends Access {
  readonly workspaceId: WorkspaceId | null
  readonly sessionId: SessionId
  readonly revision: number
  readonly operationId: string
  readonly entries: readonly Entry[]
}

function digest(input: unknown): string {
  return createHash('sha256').update(JSON.stringify(input)).digest('hex')
}

function describe(fact: Entry): Decision {
  const { kind } = fact
  switch (kind) {
    case 'observation': return { kind, taskId: fact.check.id, version: fact.check.version }
    case 'plan': return { kind, version: fact.revision }
    case 'brief': return { kind, version: fact.brief.version }
    case 'baseline': return { kind }
    case 'review': return { kind, version: fact.version }
    case 'delivery':
    case 'evaluation': return { kind, version: fact.version, runId: fact.run }
    case 'report-check':
    case 'standard': return { kind, taskId: fact.id, version: fact.version }
    case 'run': return { kind, runId: fact.id, version: fact.version }
    case 'submitted': return { kind, runId: fact.id }
    case 'end': return { kind, runId: fact.id, status: fact.status }
    case 'report': return { kind, taskId: fact.id, version: fact.version, runId: fact.run }
    case 'report-end': return { kind, taskId: fact.id, version: fact.version, runId: fact.run, status: fact.outcome.status }
  }
}

function conflict(): never { throw new PlaygroundStoreError('PLAYGROUND_CONFLICT') }

/** Session persistence used by the authorized Host tools and Remote. */
export class PlaygroundStore {
  private tail: Promise<void> = Promise.resolve()
  private stopping = false
  private quarantine?: PlaygroundStoreError

  constructor(
    private readonly playgrounds: TrainingDomain, private readonly board: BoardStore, private readonly handles: AsyncDisposableStack,
    private readonly trials: TrialDomain | undefined,
  ) {}

  private get domain(): TrainingDomain {
    if (this.quarantine) throw this.quarantine
    return this.playgrounds
  }

  /** @param session - authorized main Session. @returns whether it has saved proposal heads. */
  hasProposal(session: SessionId): boolean {
    if (this.quarantine) throw this.quarantine
    if (this.stopping) throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
    return this.board.hasProposal(session)
  }

  /** @param session - authorized main Session. @param workspace - verified Workspace.
   * @returns currently visible proposals and manual positions.
   */
  readBoard(session: SessionId, workspace: WorkspaceId | null): BoardSnapshot {
    if (this.quarantine) throw this.quarantine
    if (this.stopping) throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
    return this.board.read(session, workspace)
  }

  /** @param request - reviewed proposal. @param access - living owner and Workspace checks.
   * @returns the published version, after pending record changes.
   */
  saveProposal(request: ProposalInput, access: BoardAccess): Promise<SavedProposal> {
    const copy = structuredClone(request)
    return this.serial(access, () => this.board.save(copy, access))
  }

  /** @param request - touched placements. @param access - living owner and Workspace checks.
   * @returns layout revision independent of record and proposal revisions.
   */
  saveLayout(request: LayoutInput, access: LayoutAccess): Promise<number> {
    const copy = structuredClone(request)
    return this.serial(access, () => this.board.arrange(copy, access))
  }

  /** @param sessionId - receiving Session. @param model - selected version. @returns the last local trial receipt. */
  latestTrial(sessionId: SessionId, model: ReusableAsset['id']): Delivery | undefined {
    if (this.quarantine) throw this.quarantine
    if (this.stopping || !this.trials) throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
    return this.trials.table('trials').get(sessionId)?.findLast(row => row.model === model)?.receipt
  }

  /** @param sessionId - receiving Session. @param model - authorized version. @param receipt - intent or outcome.
   * @param access - recheck before accepting the intent. @returns completion after the receipt is durable.
   */
  saveTrial(sessionId: SessionId, model: ReusableAsset['id'], receipt: Delivery, access: Access): Promise<void> {
    return this.serial(access, async () => {
      if (!this.trials) throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
      const table = this.trials.table('trials')
      const prior = table.get(sessionId) ?? []
      const history = new DeliveryHistory()
      for (const row of prior) {
        if (row.model !== model) continue
        if (row.receipt.weights !== receipt.weights || row.receipt.run !== receipt.run || row.receipt.version !== receipt.version
          || !history.accept(row.receipt)) throw new PlaygroundStoreError('PLAYGROUND_DAMAGED')
      }
      if (receipt.action !== 'trial' || !history.accept(receipt)) throw new PlaygroundStoreError('PLAYGROUND_CONFLICT')
      await table.put(sessionId, [...prior, { model, receipt }])
    })
  }

  /** Drain all accepted operations before the Host releases the domain and its writer lock. */
  async close(): Promise<void> {
    this.stopping = true
    await this.tail
    await this.handles.disposeAsync()
  }

  /** @param workspaceId - verified owner. @returns candidate Sessions for separately authorized asset reads. */
  sessions(workspaceId: WorkspaceId): SessionId[] {
    const ids: SessionId[] = []
    for (const [id, row] of this.domain.table('heads').entries()) if (row.workspaceId === workspaceId) ids.push(id)
    return ids
  }

  /** @param sessionId - authorized Session. @returns reachable publications, newest first. */
  history(sessionId: SessionId): (Version & Decision)[] {
    if (this.stopping) throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
    const row = this.domain.table('heads').get(sessionId)
    if (!row) return []
    const history = new TrainingHistory(this.domain, sessionId)
    history.read(row.headCommitId)
    let end = history.entries.length
    const publications = [...history.commits].map(([commitId, commit]) => {
      const last = history.entries[end - 1]
      if (!last) throw new PlaygroundStoreError('PLAYGROUND_DAMAGED')
      end -= commit.changes.length
      return { commitId, created: commit.created, last }
    })
    type Input = { brief: Extract<Entry, { kind: 'brief' }>['brief']; commitId: CommitId; input: CommitId }
    const briefs = new Map<number, Input>()
    const runs = new Map<string, Input>()
    return publications.reverse().map(({ commitId, created, last }) => {
      const row = { commitId, created, ...describe(last) }
      if (last.kind === 'brief') {
        const { brief } = last
        const origin = brief.sourceRun && runs.get(brief.sourceRun)
        const keep = origin && origin.brief.version === brief.basedOn
          && origin.brief.standardVersion === brief.standardVersion
          && origin.brief.facts.file === brief.facts.file
          && (['train', 'dev', 'test'] as const).every(part => origin.brief.facts.digests[part] === brief.facts.digests[part])
        const input = origin && keep ? origin.input : commitId
        briefs.set(brief.version, { brief, commitId, input })
        if (input !== commitId && brief.sourceRun) return { ...row, inputCommitId: input, sourceRun: brief.sourceRun }
      }
      if (last.kind === 'run') {
        const source = briefs.get(last.version)
        if (source) {
          runs.set(last.id, source)
          return { ...row, briefCommitId: source.commitId }
        }
      }
      return row
    }).reverse()
  }

  /** @param sessionId - main Session. @param commitId - optional pinned publication.
   * @returns a detached snapshot, or undefined before the first write.
   */
  get(sessionId: SessionId, commitId?: string): TrainingSnapshot | undefined {
    if (this.stopping) throw new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE')
    const row = this.domain.table('heads').get(sessionId)
    if (!row) return
    const history = new TrainingHistory(this.domain, sessionId)
    history.read(row.headCommitId, commitId)
    const id = commitId === undefined ? row.headCommitId : brandString<CommitId>(commitId)
    const commit = history.commits.get(id)
    if (!commit) throw new PlaygroundStoreError('PLAYGROUND_DAMAGED')
    if (history.commits.size !== row.revision) throw new PlaygroundStoreError('PLAYGROUND_DAMAGED')
    const revision = commitId === undefined ? row.revision : row.revision - [...history.commits.keys()].indexOf(id)
    return { sessionId, workspaceId: row.workspaceId, revision, commitId: id,
      created: commit.created, entries: structuredClone(history.entries) }
  }

  private serial<T>(access: Access, perform: () => Promise<T>): Promise<T> {
    if (this.stopping) return Promise.reject(new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE'))
    const result = this.tail.then(async () => {
      if (this.quarantine) throw this.quarantine
      access.checkAccess?.()
      return perform()
    }).catch((cause: unknown) => {
      // In an installed profile, tool failures inherit the Host peer's error class.
      if (cause instanceof TrainingError || cause instanceof HarnessError) throw cause
      const error = new PlaygroundStoreError('PLAYGROUND_UNAVAILABLE', { cause })
      // A failed SQLite rollback makes every domain sharing that backend unreliable, including cached reads.
      if (cause instanceof StorageError && cause.code === 'unknown-state') this.quarantine = error
      throw error
    })
    this.tail = result.then(() => {}, () => {})
    return result
  }

  /** @param request - authorized edits against the observed revision. @returns the published snapshot. */
  publish(request: Publication & Required<Access>): Promise<TrainingSnapshot> { return this.commit(request, false) }

  /** @param request - evidence for an already approved run. @returns the updated originating Session. */
  publishReceipt(request: Publication): Promise<TrainingSnapshot> { return this.commit(request, true) }

  private commit(request: Publication, receiptOnly: boolean): Promise<TrainingSnapshot> {
    const { sessionId, workspaceId, operationId, revision } = request
    const entries = structuredClone(request.entries)
    return this.serial(request, async () => {
      const heads = this.domain.table('heads')
      const row = heads.get(sessionId)
      if ((row && row.workspaceId !== workspaceId) || (!row && receiptOnly) || !entries.length) conflict()
      const history = new TrainingHistory(this.domain, sessionId)
      if (row) history.read(row.headCommitId)
      const snapshot = () => {
        request.checkAccess?.()
        const current = this.get(sessionId)
        if (!current) throw new PlaygroundStoreError('PLAYGROUND_DAMAGED')
        return current
      }
      const fingerprint = digest([sessionId, receiptOnly, entries.map(({ at: _at, ...facts }) => facts)])
      for (const prior of history.commits.values()) {
        if (prior.operationId !== operationId) continue
        if (prior.digest !== fingerprint) conflict()
        return snapshot()
      }
      const expected = row?.revision ?? 0
      if (!receiptOnly && revision !== expected) conflict()
      const changes = await history.stage(entries, operationId, receiptOnly)
      if (!changes.length) return snapshot()
      const headCommitId = await history.insert('commits', {
        parentCommitId: row?.headCommitId ?? null, created: new Date().toISOString(), sessionId,
        operationId, digest: fingerprint, changes,
      })
      request.checkAccess?.()
      await heads.put(sessionId, { workspaceId, revision: expected + 1, headCommitId })
      return snapshot()
    })
  }
}
