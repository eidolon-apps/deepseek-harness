/** Owner-only Playground operations. Reads and manual saves never start tools or modify a Session. */
import { createHash } from 'node:crypto'
import { assetBody } from '../../shared/assets.ts'
import { listAssets } from '../assets.ts'
import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { ArtifactPage } from '../../shared/artifacts.ts'
import type {
  BoardSnapshot, ExplorationPreview, ExplorationResult, LayoutInput, LayoutResult, ProposalInput, ProposalResult, SourceFacts,
} from '../../shared/board.ts'
import { explorationSchema } from '../../shared/exploration.ts'
import type { PlaygroundFailure, PlaygroundSession } from '../../shared/training.ts'
import type { ArtifactLocations } from '../artifacts.ts'
import { resolveExploration, sourceEvidence, sourceFacts } from '../exploration.ts'
import { boardAccess, failure } from '../access.ts'
import { proposalSource } from './board.ts'
import { watchWorkspace } from './watch.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Local proposals, placements and real Session locations for the owner. */
    eidolonBoard: EidolonBoard
  }
}

/** The Host derives the caller, source permissions and execution evidence. */
export class EidolonBoard extends TypertRemoteService {
  private readonly lifetime = new AbortController()

  /** @param ctx - invoking Host. @param locations - registered Session projection reader. */
  constructor(ctx: Context, private readonly locations?: ArtifactLocations) {
    super(ctx, 'eidolonBoard')
    ctx.effect(() => () => this.lifetime.abort())
  }

  /** Inspect requirements without sending any draft to a model or trusting client-supplied observations. */
  @Remote({ resources: { session: input => input.sessionId } })
  async preview(input: ExplorationPreview, signal: AbortSignal): Promise<ExplorationResult> {
    try {
      const { store, workspaceId } = await boardAccess(this.ctx, input.sessionId, signal)
      const parsed = explorationSchema.safeParse(input.choices)
      const source = proposalSource.optional().safeParse(input.source)
      if (!parsed.success || !source.success) return { state: 'mismatch' }
      let facts: SourceFacts | undefined
      if (source.data) {
        const { ownerId, commitId } = source.data
        if (ownerId !== input.sessionId) return { state: 'forbidden' }
        const snapshot = store.get(input.sessionId, commitId)
        if (snapshot?.workspaceId !== workspaceId) return { state: 'mismatch' }
        facts = sourceFacts(snapshot, source.data.target)
        if (!facts) return { state: 'mismatch' }
      }
      const choices = parsed.data
      const evidence = sourceEvidence(choices, facts)
      return {
        state: 'ready', assessment: resolveExploration(choices, evidence),
        clientReady: this.ctx.get('eidolonInfra')?.available() === true, ...facts ? { facts } : {},
      }
    } catch (error) { return failure(error) }
  }

  /** Read only versions reachable in this main Session. A null layout signals a damaged layout domain. */
  @Remote({ resources: { session: input => input.sessionId } })
  async board(input: PlaygroundSession, signal: AbortSignal): Promise<BoardSnapshot> {
    try {
      const access = await boardAccess(this.ctx, input.sessionId, signal)
      const board = access.store.readBoard(input.sessionId, access.workspaceId)
      const session = this.ctx.sessions.get(input.sessionId)
      if (board.state !== 'ready' || !this.locations || session?.id !== input.sessionId) return board
      const archive = this.locations.archive(session)
      const mentions = this.locations.references(session)
      const keys = new Set(mentions.flatMap(row => row.history ? [row.history] : []))
      const inventory = mentions.length ? await listAssets(this.ctx, input.sessionId, signal, this.locations, keys.size ? keys : undefined) : undefined
      access.checkAccess()
      if (mentions.length && this.ctx.sessions.get(input.sessionId) !== session) return { state: 'unavailable' }
      const visible = new Map(inventory?.state === 'ready' ? inventory.assets.map(row => [row.id, row]) : [])
      const references = mentions.map(({ id, digest, history, ...citation }) => {
        const asset = visible.get(id)
        const verified = asset && asset.history === history && createHash('sha256').update(assetBody(asset)).digest('hex') === digest
        return { id, citation, ...verified && { asset } }
      })
      const citations = this.locations.proposalCitations(session)
      const artifactSeq = this.locations.latest(session)
      const versions = board.versions.map(version => {
        const citation = citations.get(version.versionId)
        return citation ? { ...version, citation } : version
      })
      return {
        ...board, versions,
        ...archive.length > 0 && { archive },
        ...references.length > 0 && { references },
        ...session.inheritedEventCount > 0 && { inheritedEventCount: session.inheritedEventCount },
        ...artifactSeq === undefined ? {} : { artifactSeq },
      }
    } catch (error) { return failure(error) }
  }

  /** Save one user-confirmed, local revision without writing to any record or the model's context. */
  @Remote({ resources: { session: input => input.sessionId } })
  async saveProposal(input: ProposalInput, signal: AbortSignal): Promise<ProposalResult> {
    try {
      const access = await boardAccess(this.ctx, input.sessionId, signal, true)
      const version = await access.store.saveProposal(input, access)
      access.checkAccess()
      return { state: 'ready', version }
    } catch (error) { return failure(error) }
  }

  /** Commit touched cards only, checking each prior placement against concurrent changes. */
  @Remote({ resources: { session: input => input.sessionId } })
  async saveLayout(input: LayoutInput, signal: AbortSignal): Promise<LayoutResult> {
    try {
      const access = await boardAccess(this.ctx, input.sessionId, signal, true)
      const revision = await access.store.saveLayout(input, {
        ...access,
        hasCard: address => {
          const session = this.ctx.sessions.get(input.sessionId)
          if (!this.locations || session?.id !== input.sessionId) return false
          return this.locations.hasCard(session, address.ownerId, address.commitId, address.kind, address)
        },
      })
      access.checkAccess()
      return { state: 'ready', revision }
    } catch (error) { return failure(error) }
  }

  /** Refresh published proposals and layouts after owner-visible changes, including revoked record links. */
  @Remote({ mode: 'stream', resources: { session: input => input.sessionId } })
  async *followBoard(input: PlaygroundSession, signal: AbortSignal): AsyncIterable<BoardSnapshot> {
    const peer = this.ctx.invocation?.peer
    if (peer?.principal.kind !== 'owner') { yield { state: 'forbidden' }; return }
    const lifetime = AbortSignal.any([signal, peer.signal, this.lifetime.signal])
    yield* watchWorkspace(this.ctx, lifetime, () => this.board(input, lifetime), input.sessionId, 'board')
  }

  /** Read one page of occurrences for an authorized, training record in the active main Session. */
  @Remote({ resources: { session: input => input.sessionId } })
  async artifacts(input: PlaygroundSession & { beforeSeq?: number }, signal: AbortSignal): Promise<PlaygroundFailure | { state: 'ready'; page: ArtifactPage }> {
    try {
      const { sessionId, beforeSeq } = input
      const access = await boardAccess(this.ctx, sessionId, signal)
      if (beforeSeq !== undefined && (!Number.isSafeInteger(beforeSeq) || beforeSeq < 0)) return { state: 'mismatch' }
      const record = access.store.get(sessionId)
      if (record && record.workspaceId !== access.workspaceId) return { state: 'forbidden' }
      const session = this.ctx.sessions.get(sessionId)
      if (!this.locations || session?.id !== sessionId) return { state: 'unavailable' }
      const page = this.locations.page(session, sessionId, beforeSeq)
      const published = new Set(access.store.history(sessionId).map(version => version.commitId))
      const entries = page.entries.filter(entry => published.has(entry.commitId))
      return { state: 'ready', page: { ...page, entries } }
    } catch (error) { return failure(error) }
  }
}
