/** Training reads under the current DSH invocation. */

import { isAbsolute, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from './playgrounds/index.ts'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { PlaygroundFailure, TrainingState, ReviewExamples, ReviewExamplesInput } from '../shared/training.ts'
import { TrainingRecord, readLocalBytes } from './record.ts'
import { verifiedSample } from './review-sample.ts'
import { localDirectory } from './session-directory.ts'
import { supportsTraining } from './capabilities.ts'
import { parseTable } from './table.ts'

/** A live record service is required for every Playground access. */
export function playgroundStore(ctx: Context): Context['eidolonPlaygrounds'] {
  const store = ctx.get('eidolonPlaygrounds')
  if (!store) throw new AccessFailure('unavailable')
  return store
}

export class AccessFailure extends HarnessError {
  constructor(readonly state: PlaygroundFailure['state']) { super('Cannot access this record.', 'PLAYGROUND_ACCESS_FAILED') }
}

/** @param error - a failed request, possibly carrying local diagnostic details.
 * @returns the sanitized state visible to the client.
 */
export function failure(error: unknown): PlaygroundFailure {
  if (error instanceof AccessFailure) return { state: error.state }
  if (error instanceof HarnessError) {
    if (error.code === 'PLAYGROUND_CONFLICT') return { state: 'conflict' }
    if (error.code === 'PLAYGROUND_NOT_FOUND' || error.code === 'PLAYGROUND_FORBIDDEN') return { state: 'mismatch' }
  }
  // Foreign diagnostics may contain database paths, account data or private materials.
  return { state: 'unavailable' }
}

/** Recheck identity and current Workspace ownership before writes and before returning any content. */
function workspace(ctx: Context, sessionId: SessionId, signal: AbortSignal, expected?: WorkspaceId | null, write = false): WorkspaceId | null {
  const peer = ctx.invocation?.peer
  if (peer?.principal.kind !== 'owner' || !sessionId.trim() || !ctx.remoteAccess.allows({ kind: 'session', id: sessionId })) {
    throw new AccessFailure('forbidden')
  }
  if (peer.signal.aborted || signal.aborted) throw new AccessFailure('unavailable')
  const registry = ctx.get('workspaceRegistry')
  const current = registry?.resolveBySession(sessionId)
  if (!registry) throw new AccessFailure('unavailable')
  if (current && !ctx.remoteAccess.allows({ kind: 'workspace', id: current.id })) throw new AccessFailure('forbidden')
  if (expected !== undefined && (current?.id ?? null) !== expected) throw new AccessFailure('mismatch')
  if (write && registry.archivedSessionIds.includes(sessionId)) throw new AccessFailure('archived')
  return current?.id ?? null
}

async function sessionHeader(ctx: Context, id: SessionId, signal: AbortSignal) {
  const session = ctx.sessions.get(id)
  if (session?.id === id) return session.header
  const stored = await ctx.get('sessionPersistence')?.stat(id, { signal })
  if (stored?.header.id !== id || stored.formatStatus === 'migration-required') throw new AccessFailure('unavailable')
  return stored.header
}

/** @param ctx - invoking owner. @param id - requested main Session. @param signal - request lifetime.
 * @param write - reject archived Sessions on writes, retain read access otherwise.
 * @returns the verified store and checks to repeat within and after its write queue.
 */
export async function boardAccess(ctx: Context, id: SessionId, signal: AbortSignal, write = false) {
  const current = workspace(ctx, id, signal, undefined, write)
  const header = await sessionHeader(ctx, id, signal)
  if (!header || header.origin === 'subagent' || header.origin === 'side') throw new AccessFailure('forbidden')
  const store = playgroundStore(ctx)
  const checkAccess = () => {
    workspace(ctx, id, signal, current, write)
    if (playgroundStore(ctx) !== store) throw new AccessFailure('unavailable')
  }
  checkAccess()
  return { store, workspaceId: current, checkAccess }
}

export async function trainingState(ctx: Context, sessionId: SessionId, signal: AbortSignal): Promise<TrainingState> {
  try {
    const { store, workspaceId } = await boardAccess(ctx, sessionId, signal)
    const record = store.get(sessionId)
    if (record && record.workspaceId !== workspaceId) return { state: 'mismatch' }
    const title = record?.entries.findLast(item => item.kind === 'brief' || item.kind === 'plan')
    const goal = title?.kind === 'brief' ? title.brief.draft.goal : title?.goal
    const inspection = record?.entries.findLast(item => item.kind === 'observation')
    const agent = ctx.get('agents')?.get(sessionId)
    return {
      state: 'ready', head: { ownerId: sessionId, title: goal ?? inspection?.check.title ?? '', revision: record?.revision ?? 0 },
      canTrain: !agent || supportsTraining(ctx, agent),
      hasContent: !!record || store.hasProposal(sessionId),
    }
  } catch (error) { return failure(error) }
}

/** @returns a read-only copy, limited to the caller's accessible Session and optional local directory. */
export async function preview(ctx: Context, sessionId: SessionId, signal: AbortSignal, commitId?: string, folder?: string) {
  const { store, workspaceId } = await boardAccess(ctx, sessionId, signal, folder !== undefined)
  const snapshot = store.get(sessionId, commitId)
  if (!snapshot && commitId === undefined) return
  if (!snapshot || snapshot.workspaceId !== workspaceId) throw new AccessFailure('mismatch')
  const refuse = (): never => { throw new AccessFailure('forbidden') }
  return new TrainingRecord(folder, { ...snapshot, publish: refuse, reopen: refuse })
}

/**
 * @param ctx - Host serving the owner.
 * @param input - latest training record revision and task version, never a client-supplied path.
 * @param signal - lifetime of the visible preview.
 * @param maxBytes - local workspace read limit.
 * @returns the same training excerpts used for approval, or a data-free state after any failed check.
 */
export async function reviewExamples(
  ctx: Context, input: ReviewExamplesInput, signal: AbortSignal, maxBytes: number,
): Promise<ReviewExamples> {
  const { sessionId, version, revision } = input
  try {
    await boardAccess(ctx, sessionId, signal, true)
    const source = await localDirectory(ctx, sessionId, signal)
    if (!source) return { state: 'unavailable' }
    const record = await preview(ctx, sessionId, signal, undefined, source.folder)
    if (!source.current() || record?.revision !== revision) return { state: 'mismatch' }
    const brief = record.brief
    if (!brief?.draft.teacher || brief.version !== version) return { state: 'mismatch' }
    const { file } = brief.draft.data
    const path = resolve(source.folder, file)
    if (isAbsolute(file) || !path.startsWith(source.folder + sep)) return { state: 'unavailable' }
    const table = parseTable(path, readLocalBytes(path, maxBytes))
    const { rows } = verifiedSample(record, brief, table)
    const prior = record.review(version)
    if (prior && (prior.sample.length !== rows.length || prior.sample.some((id, i) => id !== rows[i]?.id))) {
      return { state: 'mismatch' }
    }
    return { state: 'ready', rows }
  } catch (error) {
    if (error instanceof AccessFailure && (error.state === 'forbidden' || error.state === 'mismatch')) return { state: error.state }
    return { state: 'unavailable' }
  }
}
