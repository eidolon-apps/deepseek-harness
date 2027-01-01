/** Who may read the record of a conversation from the page. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-workspace'
import type {} from './playgrounds/index.ts'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type { PlaygroundFailure, TrainingState } from '../shared/training.ts'
import { supportsTraining } from './capabilities.ts'
import { TrainingRecord } from './record.ts'

/** @param ctx - Host context. @returns the open record storage. @throws {AccessFailure} while it is unavailable. */
export function playgroundStore(ctx: Context): Context['eidolonPlaygrounds'] {
  const store = ctx.get('eidolonPlaygrounds')
  if (!store) throw new AccessFailure('unavailable')
  return store
}

/** A refused request. Its state is all that the page learns. */
export class AccessFailure extends HarnessError {
  constructor(readonly state: PlaygroundFailure['state']) { super('Cannot access this record.', 'PLAYGROUND_ACCESS_FAILED') }
}

/** @param error - a failed request, possibly carrying local diagnostic details.
 * @returns the sanitized state visible to the client.
 */
export function failure(error: unknown): PlaygroundFailure {
  if (error instanceof AccessFailure) return { state: error.state }
  // Foreign diagnostics may contain database paths, account data or private materials.
  return { state: 'unavailable' }
}

/** Recheck identity and current Workspace ownership before returning any content. */
function workspace(ctx: Context, sessionId: SessionId, signal: AbortSignal, expected?: WorkspaceId | null): WorkspaceId | null {
  const peer = ctx.invocation?.peer
  if (peer?.principal.kind !== 'owner' || !sessionId.trim() || !ctx.remoteAccess.allows({ kind: 'session', id: sessionId })) {
    throw new AccessFailure('forbidden')
  }
  const registry = ctx.get('workspaceRegistry')
  if (peer.signal.aborted || signal.aborted || !registry) throw new AccessFailure('unavailable')
  const current = registry.resolveBySession(sessionId)
  if (current && !ctx.remoteAccess.allows({ kind: 'workspace', id: current.id })) throw new AccessFailure('forbidden')
  if (expected !== undefined && (current?.id ?? null) !== expected) throw new AccessFailure('mismatch')
  return current?.id ?? null
}

async function sessionHeader(ctx: Context, id: SessionId, signal: AbortSignal) {
  const session = ctx.sessions.get(id)
  if (session?.id === id) return session.header
  const stored = await ctx.get('sessionPersistence')?.stat(id, { signal })
  if (stored?.header.id !== id || stored.formatStatus === 'migration-required') throw new AccessFailure('unavailable')
  return stored.header
}

/**
 * @param ctx - invoking owner.
 * @param id - requested main conversation.
 * @param signal - request lifetime.
 * @returns its published record, if any, and a check to repeat before returning content.
 * @throws {AccessFailure} for anyone else, a subordinate conversation and a record of another Workspace.
 */
async function open(ctx: Context, id: SessionId, signal: AbortSignal) {
  const workspaceId = workspace(ctx, id, signal)
  const header = await sessionHeader(ctx, id, signal)
  if (!header || header.origin === 'subagent' || header.origin === 'side') throw new AccessFailure('forbidden')
  const store = playgroundStore(ctx)
  const checkAccess = () => {
    workspace(ctx, id, signal, workspaceId)
    if (playgroundStore(ctx) !== store) throw new AccessFailure('unavailable')
  }
  checkAccess()
  const stored = store.get(id)
  if (stored && stored.workspaceId !== workspaceId) throw new AccessFailure('mismatch')
  return { stored, checkAccess }
}

/**
 * @param ctx - invoking owner.
 * @param sessionId - requested main conversation.
 * @param signal - request lifetime.
 * @returns what decides whether the page offers the Playground.
 */
export async function trainingState(ctx: Context, sessionId: SessionId, signal: AbortSignal): Promise<TrainingState> {
  try {
    const { stored } = await open(ctx, sessionId, signal)
    const agent = ctx.get('agents')?.get(sessionId)
    return { state: 'ready', revision: stored?.revision ?? 0, canTrain: !agent || supportsTraining(ctx, agent) }
  } catch (error) { return failure(error) }
}

/**
 * @param ctx - invoking owner.
 * @param sessionId - requested main conversation.
 * @param signal - request lifetime.
 * @returns a copy of its record that cannot publish or start anything, and a check to repeat before returning content.
 */
export async function readRecord(ctx: Context, sessionId: SessionId, signal: AbortSignal) {
  const { stored, checkAccess } = await open(ctx, sessionId, signal)
  const refuse = (): never => { throw new AccessFailure('forbidden') }
  const record = new TrainingRecord(undefined, { sessionId, revision: stored?.revision ?? 0, entries: stored?.entries ?? [], publish: refuse, reopen: refuse })
  return { record, checkAccess }
}
