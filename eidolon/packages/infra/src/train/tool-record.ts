/** Resolve training operations from the invoking main Session. */
import type { Context } from '@deepseek-ai/cordis'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { TrainingError } from './error.ts'
import { proposalMention } from '../shared/artifacts.ts'
import { playgroundStore } from './access.ts'
import type { ArtifactLocations } from './artifacts.ts'
import { checkFactMessages } from './fact-view.ts'
import { TrainingRecord } from './record.ts'

// DSH calls the approval hook and the tool separately with the same execution token.
// Check the original Session, directory and turn again on every subsequent lookup.
const originChecks = new WeakMap<ToolExecution['token'], () => void>()

function stale(): never {
  throw new TrainingError('The Session or its training record changed. Reopen Playground and review the latest version.', 'BRIEF_OUTDATED')
}

/** @param ctx - Host providing the current Session.
 * @param exec - invoking tool call.
 * @param folder - verified local directory for inputs.
 * @param locations - read the current Session projection owner when publishing a plan with message links.
 * @returns a working copy bound to the Session, its Workspace and this execution.
 */
export function toolRecord(ctx: Context, exec: ToolExecution, folder: string, locations?: () => ArtifactLocations | undefined): TrainingRecord {
  originChecks.get(exec.token)?.()
  const agent = exec.agent
  const session = agent?.session
  if (!agent || !session?.id || session.header.origin === 'subagent' || session.header.origin === 'side') stale()
  const sessionId = session.id
  const owner = ctx.get('workspaceRegistry')?.resolveBySession(sessionId)
  const workspaceId = owner?.id ?? null
  const prompt = session.deriveMessages().findLast(message => message.role === 'user' && message.source.kind === 'user')
  if (prompt && proposalMention(extractTextContent(prompt.content, { separator: '\n' }))?.revise) {
    throw new TrainingError('A proposal revision is for review only.', 'BRIEF_NOT_READY')
  }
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
      ...base && { commitId: base.commitId },
      reopen: read,
      checkDispatch(expected) {
        checkAccess()
        if ((store.get(sessionId)?.revision ?? 0) !== expected) stale()
      },
      async publish(entries) {
        const source = { workspaceId, revision, sessionId, entries }
        const single = entries[0]
        if (entries.length === 1 && single?.kind === 'delivery' && single.state !== 'unknown') {
          return store.publishReceipt({ ...source, operationId: JSON.stringify(['delivery', single.request]) })
        }
        if (entries.every(entry => ['submitted', 'end', 'report-end'].includes(entry.kind))) {
          const operationId = JSON.stringify(entries.map(item => [item.kind, 'run' in item ? item.run : 'id' in item ? item.id : '']))
          return store.publishReceipt({ ...source, operationId })
        }
        const result = await store.publish({
          ...source, operationId: JSON.stringify([exec.callId, revision]),
          checkAccess() {
            checkAccess()
            checkFactMessages(session, entries, locations?.())
          },
        })
        revision = result.revision
        return result
      },
    })
  }
  checkAccess()
  originChecks.set(exec.token, checkAccess)
  return read()
}
