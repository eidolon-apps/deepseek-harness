/**
 * A model attached to the current user turn may be tried once. The receiver owns the request
 * and receipts. The source is a read-only snapshot, including when both runs are named run-1.
 */
import { createHash } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { assetBody, assetMentions } from '../shared/assets.ts'
import { playgroundStore } from './access.ts'
import type { ArtifactLocations } from './artifacts.ts'
import { reusableAssets } from './assets.ts'
import { TrainingError } from './error.ts'
import type { Delivery } from './learning.ts'
import { TrainingRecord } from './record.ts'

function refuse(reason: string): never {
  throw new TrainingError(reason + ' Attach one accessible model from this workspace to the current question. Stop here. Ask the user to select the model and send the inputs again. Do not look up files, tools or databases.', 'BRIEF_NOT_READY')
}

/** @param exec - root tool call. @returns the latest human request, excluding injected user-role context. */
export function humanRequest(exec: ToolExecution) {
  const prompt = exec.agent?.session.deriveMessages().findLast(row => row.role === 'user' && row.source.kind === 'user')
  if (prompt) return { id: prompt.id, text: extractTextContent(prompt.content, { separator: '\n' }) }
}

/** @param ctx - local Host. @param exec - root tool call. @param receiver - current main Session.
 * @param locations - verified positions in the main Session. @param run - requested run in the source.
 * @returns a scoped trial for a single selected publication or undefined for a local operation.
 */
export function selectedModel(ctx: Context, exec: ToolExecution, receiver: TrainingRecord,
  locations: Pick<ArtifactLocations, 'references'> | undefined, run: string) {
  const session = exec.agent?.session
  const prompt = humanRequest(exec)
  if (!prompt) return
  const { text } = prompt
  if (!text.includes('[eidolon-asset:')) return
  const selected = [...assetMentions(text)].filter(entry => entry.body.startsWith('{"kind":"model",'))
  if (!session || session.id !== receiver.sessionId || exec.callId !== exec.rootCallId) refuse('Use the main conversation directly.')
  if (selected.length !== 1) refuse('Expected exactly one model selection.')
  if (!locations) refuse('The reference index is unavailable.')
  const { id, history, body } = selected[0]!
  if (history) refuse('Historical versions are read-only.')
  const digest = createHash('sha256').update(body).digest('hex')
  const turn = ctx.get('agents')?.turnBoundaryOf(session).openTurnStartSeq
  if (turn == null) refuse('No open conversation turn.')
  if (!locations.references(session).some(row => row.id === id && row.digest === digest
    && !row.history && row.messageId === prompt.id && row.turnSeq === turn)) refuse('The reference does not match the current message and turn.')
  const workspace = ctx.get('workspaceRegistry')?.resolveBySession(session.id)
  if (!workspace) refuse('The current workspace is unavailable.')
  const store = playgroundStore(ctx)
  const canRead = (source: typeof session.id) => {
    const registry = ctx.get('workspaceRegistry')
    if (!registry || registry.resolveBySession(session.id)?.id !== workspace.id || registry.archivedSessionIds.includes(session.id)
      || source === session.id || registry.archivedSessionIds.includes(source)
      || registry.resolveBySession(source)?.id !== workspace.id) return false
    const peer = ctx.invocation?.peer
    if (!peer) return true
    const access = ctx.get('remoteAccess')
    return peer.principal.kind === 'owner' && !peer.signal.aborted && access?.allows({ kind: 'session', id: source })
      && access.allows({ kind: 'session', id: session.id }) && access.allows({ kind: 'workspace', id: workspace.id })
  }
  for (const source of store.sessions(workspace.id)) {
    if (!canRead(source)) continue
    const snapshot = store.get(source)
    if (!snapshot || snapshot.workspaceId !== workspace.id) continue
    const model = reusableAssets(snapshot).find(item => item.id === id && item.kind === 'model' && item.run === run)
    if (!model || assetBody(model) !== body) continue
    const check = () => {
      receiver.checkDispatch()
      if (!canRead(source)) refuse('Access to this model changed during confirmation.')
      const current = store.get(source)
      if (current?.workspaceId !== workspace.id || current.commitId !== snapshot.commitId) refuse('The model changed during confirmation.')
    }
    const readOnly = () => refuse('Selected models are read-only.')
    const record = new TrainingRecord(undefined, { ...snapshot, publish: readOnly, reopen: readOnly })
    const previous = store.latestTrial(session.id, id)
    if (previous?.state === 'unknown') throw new TrainingError('Check the previous temporary app before starting another trial: ' + previous.name, 'INFRA_FAILED')
    const save = async (entry: Omit<Delivery, 'at'>) => {
      const access = entry.state === 'unknown' ? { checkAccess: check } : {}
      await store.saveTrial(session.id, id, { ...entry, at: new Date().toISOString() }, access)
    }
    return { record, model, check, save, previous }
  }
  refuse('No accessible publication matches that exact model and run.')
}
