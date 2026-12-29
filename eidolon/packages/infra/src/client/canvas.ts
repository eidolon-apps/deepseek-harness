/** Session-bound board, page reads and explicit card navigation. */
import type { Context } from '@deepseek-ai/cordis'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type { ResourceOpenContext, ResourceProvider } from '@deepseek-ai/dsh-client-resources/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import type { MarkedRow } from './feedback.ts'
import type { ArtifactCitation, ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import type { BoardSnapshot, ProposalVersionId } from '../shared/board.ts'
import type { PlaygroundFailure } from '../shared/training.ts'
import { currentBinding } from './binding.ts'
import { returnToCitation, returnToMessage, type ResultPart } from './artifact-navigation.ts'
import { type FeedStatus, SessionFeed } from './training-state.ts'

const BOARD = 'dsh-resource://eidolon-board/session/'
const ARTIFACTS = 'dsh-resource://eidolon-artifacts/session/'
type Board = BoardSnapshot | FeedStatus
type Listing = PlaygroundFailure | {
  state: 'ready'
  occurrences: readonly ArtifactOccurrence[]
  more: boolean
}

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface ResourceProtocolMap {
    'eidolon-board': Board
    'eidolon-artifacts': Listing
  }
}

/** @param sessionId - active main Session. @returns its owner-visible board address. */
export function boardAddress(sessionId: SessionId): string {
  return BOARD + encodeURIComponent(sessionId)
}

/**
 * @param sessionId - active main Session.
 * @param depth - pages requested per record.
 * @param focus - older message to include without fetching all intervening pages.
 * @param stamp - newest published occurrence or citation.
 * @returns a read key containing identifiers only.
 */
export function artifactAddress(
  sessionId: SessionId, depth = 1, focus?: number, stamp?: number,
): string {
  return ARTIFACTS + [encodeURIComponent(sessionId), depth, focus ?? '', stamp ?? ''].join('/')
}

class BoardFeed extends SessionFeed<BoardSnapshot> implements ResourceProvider<'eidolon-board'> {
  readonly protocol = 'eidolon-board'
  constructor(ctx: Context, connection: ConnectionHandle) {
    super(BOARD, connection.generation, (sessionId, signal) => ctx.remote.eidolonBoard.followBoard({ sessionId }, signal))
  }
}

class Artifacts implements ResourceProvider<'eidolon-artifacts'> {
  readonly protocol = 'eidolon-artifacts'
  private readonly retries = new EventTarget()

  constructor(private readonly remote: Pick<Context['remote']['eidolonBoard'], 'artifacts'>) {}

  /** @param address - failed listing still held by the canvas. */
  retry(address: string): void {
    this.retries.dispatchEvent(new Event(address))
  }

  async *open(address: string, { signal }: ResourceOpenContext): AsyncIterable<RemoteResult<Listing>> {
    while (!signal.aborted) {
      const result = await this.read(address, signal)
      if (signal.aborted || !result) return
      if (result.ok && result.value.state === 'ready') {
        yield result
        return
      }
      // Listen only after a failed read. Clicks during a pending read cannot queue another attempt.
      const wake = Promise.withResolvers<void>()
      const retry = () => { wake.resolve() }
      this.retries.addEventListener(address, retry)
      signal.addEventListener('abort', retry)
      try {
        yield result
        await wake.promise
      } finally {
        this.retries.removeEventListener(address, retry)
        signal.removeEventListener('abort', retry)
      }
    }
  }

  private async read(address: string, signal: AbortSignal): Promise<RemoteResult<Listing> | undefined> {
    const [session, depth, focus, stamp, extra] = address.slice(ARTIFACTS.length).split('/')
    const valid = (s: string | undefined) => !!s && /^\d+$/u.test(s) && Number.isSafeInteger(Number(s))
    if (!address.startsWith(ARTIFACTS) || !session || extra !== undefined || !valid(depth) || !Number(depth)
      || (focus !== '' && !valid(focus)) || (stamp !== '' && !valid(stamp))) {
      return { ok: true, value: { state: 'unavailable' } }
    }
    try {
      const sessionId = decodeURIComponent(session) as SessionId
      // A board without an artifact sequence has no result messages to index yet.
      if (!stamp && !focus) return { ok: true, value: { state: 'ready', occurrences: [], more: false } }
      const occurrences: ArtifactOccurrence[] = []
      let beforeSeq: number | undefined
      for (let page = 0; page < Number(depth); page++) {
        if (signal.aborted) return
        const result = await this.remote.artifacts({ sessionId, ...beforeSeq === undefined ? {} : { beforeSeq } }, signal)
        if (signal.aborted) return
        if (!result.ok) return result
        if (result.value.state !== 'ready') return { ok: true, value: result.value }
        occurrences.push(...result.value.page.entries)
        beforeSeq = result.value.page.beforeSeq
        if (beforeSeq === undefined) break
      }
      const more = beforeSeq !== undefined
      if (beforeSeq !== undefined && focus !== '' && Number(focus) < beforeSeq) {
        const result = await this.remote.artifacts({ sessionId, beforeSeq: Number(focus) + 1 }, signal)
        if (signal.aborted) return
        if (!result.ok) return result
        if (result.value.state !== 'ready') return { ok: true, value: result.value }
        occurrences.push(...result.value.page.entries.filter(entry => (entry.citation?.messageSeq ?? entry.resultSeq) === Number(focus)))
      }
      return { ok: true, value: { state: 'ready', occurrences, more } }
    } catch (_unavailable) {
      return { ok: true, value: { state: 'unavailable' } }
    }
  }
}

/** @param ctx - active client plugin. @param connection - generation owner. @returns the retry handle. */
export function registerCanvas(ctx: Context, connection: ConnectionHandle) {
  const board = new BoardFeed(ctx, connection)
  const artifacts = new Artifacts(ctx.remote.eidolonBoard)
  ctx.effect(() => ctx.resources.register(board), 'eidolon: session board')
  ctx.effect(() => ctx.resources.register(artifacts), 'eidolon: session artifacts')
  return { board, artifacts }
}

/**
 * @param ctx - current plugin scope.
 * @param sessionId - originating main Session.
 * @param occurrence - exact published call or later citation.
 * @param kind - part of the record to reveal.
 * @param error - an optional self-test row to validate and focus.
 */
export function openArtifact(ctx: Context, sessionId: SessionId, occurrence: ArtifactOccurrence, kind: ArtifactKind, error?: MarkedRow): void {
  if (currentBinding(ctx, sessionId)) ctx.sidebarRight.openTab('eidolon-training', { params: { sessionId, occurrence, kind, ...error && { error } } })
}

/**
 * @param ctx - current plugin scope.
 * @param sessionId - originating main Session.
 * @param versionId - exact saved proposal.
 * @param citation - sent message being navigated from.
 */
export function openProposal(ctx: Context, sessionId: SessionId, versionId: ProposalVersionId, citation?: ArtifactCitation): void {
  if (currentBinding(ctx, sessionId)) ctx.sidebarRight.openTab('eidolon-training', { params: { sessionId, versionId, ...citation ? { citation } : {} } })
}

/** Sidebar actions do not submit messages or execute training. */
export interface CanvasActions {
  /** @param failedListing - retry just this listing, or omit to refresh the board stream. */
  refreshBoard(failedListing?: string): void
  revealResult(occurrence: Parameters<typeof returnToMessage>[2], part: ResultPart, signal: AbortSignal): ReturnType<typeof returnToMessage>
  revealCitation(citation: ArtifactCitation, signal: AbortSignal): ReturnType<typeof returnToCitation>
}

/**
 * @param ctx - current plugin scope.
 * @param sessionId - originating main Session.
 * @param feeds - shared board and listing retry handles.
 * @returns actions restricted to the retained main Session.
 */
export function canvasFor(ctx: Context, sessionId: SessionId, feeds: ReturnType<typeof registerCanvas>): CanvasActions {
  const refreshBoard = (failedListing?: string) => {
    if (failedListing === undefined) feeds.board.refresh(sessionId)
    else if (failedListing.startsWith(ARTIFACTS + encodeURIComponent(sessionId) + '/')) feeds.artifacts.retry(failedListing)
  }
  return {
    refreshBoard,
    revealResult: (occurrence, part, signal) => returnToMessage(ctx, sessionId, occurrence, part, signal),
    revealCitation: (citation, signal) => returnToCitation(ctx, sessionId, citation, signal),
  }
}
