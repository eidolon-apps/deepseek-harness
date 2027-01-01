/** Resolve training operations from the invoking main Session. */
import type { Context } from '@deepseek-ai/cordis'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { TrainingError } from './error.ts'
import { playgroundStore } from './access.ts'
import { receiptId, TrainingRecord } from './record.ts'

// DSH calls the approval hook and the tool separately with the same execution token.
// Check the original Session, directory and turn again on every subsequent lookup.
const originChecks = new WeakMap<ToolExecution['token'], () => void>()

function stale(): never {
  throw new TrainingError('The conversation or its record changed. Read the trial again before continuing.', 'TRIAL_OUTDATED')
}

/** @param ctx - Host providing the current Session.
 * @param exec - invoking tool call.
 * @param folder - verified local directory for inputs.
 * @returns a working copy bound to the Session, its Workspace and this execution.
 */
export function toolRecord(ctx: Context, exec: ToolExecution, folder: string): TrainingRecord {
  originChecks.get(exec.token)?.()
  const agent = exec.agent
  const session = agent?.session
  if (!agent || !session?.id || session.header.origin === 'subagent' || session.header.origin === 'side') stale()
  const sessionId = session.id
  const owner = ctx.get('workspaceRegistry')?.resolveBySession(sessionId)
  const workspaceId = owner?.id ?? null
  const store = playgroundStore(ctx)
  const turnOf = () => ctx.get('agents')?.turnBoundaryOf(session).openTurnStartSeq
  const turn = turnOf()
  const checkAccess = () => {
    exec.signal.throwIfAborted()
    const registry = ctx.get('workspaceRegistry')
    const peer = ctx.invocation?.peer
    const access = ctx.get('remoteAccess')
    if ((peer && (peer.principal.kind !== 'owner' || peer.signal.aborted))
      || (access && (!access.allows({ kind: 'session', id: sessionId })
        || (workspaceId && !access.allows({ kind: 'workspace', id: workspaceId }))))
      || !registry || (registry.resolveBySession(sessionId)?.id ?? null) !== workspaceId || registry.archivedSessionIds.includes(sessionId)
      || playgroundStore(ctx) !== store || agent.session !== session || turnOf() !== turn
      || ctx.workingDirectory.host(session) !== undefined || ctx.workingDirectory.get(session) !== folder) stale()
  }
  const read = (): TrainingRecord => {
    const base = store.get(sessionId)
    if (base && base.workspaceId !== workspaceId) stale()
    let revision = base?.revision ?? 0
    return new TrainingRecord(folder, {
      sessionId, ...owner && { workspace: owner.title }, revision, entries: base?.entries ?? [],
      reopen: read,
      checkDispatch(expected) {
        checkAccess()
        if ((store.get(sessionId)?.revision ?? 0) !== expected) stale()
      },
      async publish(entries) {
        const source = { workspaceId, revision, sessionId, entries }
        // How a run ended is recorded even after the conversation moved on.
        const published = await (entries.every(entry => entry.kind === 'end')
          ? store.publishReceipt({ ...source, operationId: receiptId(entries) })
          : store.publish({ ...source, operationId: JSON.stringify([exec.callId, revision]), checkAccess }))
        ;({ revision } = published)
        return revision
      },
    })
  }
  checkAccess()
  originChecks.set(exec.token, checkAccess)
  return read()
}

/** Publications from other jobs can land between reading and writing. Applying the same change to the new head is always safe. */
const ATTEMPTS = 5

/**
 * Change the record and publish it, on the newest head.
 * @param ctx - Host providing the current Session.
 * @param exec - invoking tool call.
 * @param folder - verified local directory for inputs.
 * @param change - stages entries. It runs again when a receipt was published in the meantime.
 * @returns the published record and what the last run of `change` returned.
 */
export async function publishChange<T>(ctx: Context, exec: ToolExecution, folder: string, change: (record: TrainingRecord) => T): Promise<{ record: TrainingRecord; value: T }> {
  for (let attempt = 1; ; attempt++) {
    const record = toolRecord(ctx, exec, folder)
    const value = change(record)
    exec.signal.throwIfAborted()
    try {
      await record.commit()
      return { record, value }
    } catch (error) {
      if (!(error instanceof HarnessError) || error.code !== 'PLAYGROUND_CONFLICT' || attempt === ATTEMPTS) throw error
    }
  }
}
