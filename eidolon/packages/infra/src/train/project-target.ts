/** Pin tools to a target actually sent in the calling Session, independently of UI focus. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { extractTextContent, type UserMessage } from '@deepseek-ai/dsh-llm/message'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { TrainingError } from './error.ts'
import { proposalMention } from '../shared/artifacts.ts'
import { isProjectId, parseProjectTarget } from '../shared/project-target.ts'
import { projectStore } from './project-access.ts'
import type { ProjectSnapshot, ProjectStore } from './projects/index.ts'
import { Project } from './record.ts'

/** The plan's own revision and the project concurrency check are independent. */
export const projectParameters = {
  projectId: { type: 'string', description: 'Exact projectId in the current user message. Never infer it from a path, a tool result or an older message.' },
  projectRevision: { type: 'integer', description: 'Exact projectRevision in that message. Required with projectId, separate from the plan revision.' },
} as const

function stale(): never {
  throw new TrainingError('Select or refresh the project above the chat input and send the request again. Never ask the user to type identifiers.', 'BRIEF_OUTDATED')
}

// Continue only immediately successive writes by this Agent under the same explicit selection.
// A concurrent change, even a link change or a receipt, breaks the chain.
const advances = new WeakMap<Agent, {
  store: ProjectStore
  projectId: ProjectSnapshot['projectId']
  message: UserMessage['id']
  turn: number
  sentRevision: number
  revision: number
}>()

function sent(agent: Agent) {
  if (!agent.session?.id) return
  const prompt = agent.session.deriveMessages().findLast(message => message.role === 'user' && message.source.kind === 'user')
  if (!prompt) return
  const text = extractTextContent(prompt.content, { separator: '\n' })
  if (proposalMention(text)?.revise) throw new TrainingError('A proposal revision is for review only. Do not use project tools.', 'BRIEF_NOT_READY')
  const target = parseProjectTarget(text)
  if (target === null) stale()
  return target && { ...target, message: prompt.id }
}

/** Directory-only C1 remains explicit outside Workspace ownership. */
export function usesPlayground(ctx: Context, agent: Agent): boolean {
  return !!agent.session?.id && (!!ctx.get('workspaceRegistry')?.resolveBySession(agent.session.id) || sent(agent) !== undefined)
}

/**
 * @param ctx - Host operating this training tool.
 * @param exec - actual tool execution and initiating user message.
 * @param folder - live local working directory for authorized materials.
 * @param legacy - standalone C1 access when no Workspace or Playground target is present.
 * @returns one authorized working copy, never a directory fallback for a failed target.
 */
export function toolProject<T extends Project | undefined>(
  ctx: Context, exec: ToolExecution, folder: string, legacy: () => T,
): Project | T {
  const { projectId, projectRevision } = (exec.arguments ?? {}) as { projectId?: string; projectRevision?: number }
  const agent = exec.agent
  if (!agent) stale()
  if (projectId === undefined && projectRevision === undefined && !usesPlayground(ctx, agent)) {
    const local = legacy()
    if (local && ctx.get('eidolonProjects')?.legacyFrozen(local.id)) stale()
    return local
  }
  if (!projectId || !isProjectId(projectId) || !Number.isSafeInteger(projectRevision) || !agent.session?.id) stale()
  const sessionId = agent.session.id
  const owner = ctx.get('workspaceRegistry')?.resolveBySession(sessionId)
  if (!owner) stale()
  const message = sent(agent)?.message
  const turnOf = () => ctx.get('agents')?.turnBoundaryOf(agent.session).openTurnStartSeq
  const turn = turnOf()
  const checkAccess = () => {
    exec.signal.throwIfAborted()
    const registry = ctx.get('workspaceRegistry')
    const target = sent(agent)
    const peer = ctx.invocation?.peer
    if ((peer && (peer.principal.kind !== 'owner' || peer.signal.aborted))
      || !registry || registry.resolveBySession(sessionId)?.id !== owner.id || registry.archivedSessionIds.includes(sessionId)
      || target?.id !== projectId || target.revision !== projectRevision || target.message !== message || turnOf() !== turn
      || ctx.workingDirectory.host(agent.session) !== undefined || ctx.workingDirectory.get(agent.session) !== folder) stale()
  }
  checkAccess()
  const store = projectStore(ctx)
  const read = (): ProjectSnapshot => {
    const value = store.get(projectId)
    if (!value || value.workspaceId !== owner.id) stale()
    return value
  }
  const snapshot = read()
  if (snapshot.archived || !snapshot.linkedSessionIds.includes(sessionId)) stale()
  if (snapshot.revision !== projectRevision) {
    const prior = advances.get(agent)
    if (prior?.store !== store || prior.projectId !== projectId || prior.message !== message || prior.turn !== turn
      || prior.sentRevision !== projectRevision || prior.revision !== snapshot.revision) stale()
  }

  const copy = (base: ProjectSnapshot): Project => Project.fromSnapshot(folder, {
    ...base, sessionId, names: { workspace: owner.title, project: base.name },
    reopen: () => copy(read()),
    checkDispatch(revision) {
      checkAccess()
      const current = read()
      if (current.archived || current.revision !== revision || !current.linkedSessionIds.includes(sessionId)) stale()
    },
    async publish(entries) {
      const { revision } = base
      const source = { projectId, revision, sessionId, entries }
      const single = entries[0]
      if (entries.length === 1 && single?.kind === 'delivery' && single.state !== 'unknown') {
        const committed = await store.publishReceipt({ ...source, operationId: JSON.stringify(['delivery', single.request]) })
        const previous = advances.get(agent)
        if (previous?.message === message && previous?.turn === turn && previous?.projectId === projectId
          && previous.revision === revision + 1 && committed.revision === revision + 2) {
          advances.set(agent, { ...previous, revision: committed.revision })
        }
        return committed
      }
      if (entries.every(entry => ['submitted', 'end', 'report-end'].includes(entry.kind))) {
        const operationId = JSON.stringify(entries.map(item => [item.kind, 'run' in item ? item.run : 'id' in item ? item.id : '']))
        return store.publishReceipt({ ...source, operationId })
      }
      checkAccess()
      const operationId = JSON.stringify([sessionId, exec.callId, revision])
      const committed = await store.publish({ ...source, operationId, checkAccess })
      checkAccess()
      if (turn != null && message && projectRevision !== undefined && committed.revision === revision + 1) {
        advances.set(agent, { store, projectId, message, turn, sentRevision: projectRevision, revision: committed.revision })
      }
      return committed
    },
  })
  return copy(snapshot)
}
