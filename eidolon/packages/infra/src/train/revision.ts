/** Resolve a suggestion against this turn's sent proposal, without a project write or execution. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import { extractTextContent } from '@deepseek-ai/dsh-llm/message'
import { defineTool, ToolContextUnavailableError, type ToolExecution } from '@deepseek-ai/dsh-tools'
import type { JsonValue } from '@deepseek-ai/dsh-util-values'
import { proposalMention } from '../shared/artifacts.ts'
import { latestProposal, revisedChoices, revisionPatch, REVISION_TOOL } from '../shared/revision.ts'
import type { ArtifactLocations } from './artifacts.ts'
import { TrainingError } from './error.ts'
import { json } from './output.ts'
import { projectStore } from './project-access.ts'

function stale(): never {
  throw new TrainingError('Ask the user to request changes from the latest plan in Playground. Do not look up identifiers or use other tools.', 'BRIEF_OUTDATED')
}

/** @param ctx - training Host. @param locations - registered Session reference reader.
 * @param exec - actual root call in the currently active turn.
 * @returns an authorized local version and its user message, without consulting a previous turn.
 */
export function currentProposal(ctx: Context, locations: Pick<ArtifactLocations, 'proposalCitations'>, exec: ToolExecution) {
  const session = exec.agent?.session
  if (!session) throw new ToolContextUnavailableError('Open a Playground Session to request a revision.')
  exec.signal.throwIfAborted()
  const peer = ctx.invocation?.peer
  if (exec.callId !== exec.rootCallId || session.header.origin === 'subagent' || session.header.origin === 'side'
    || (peer && (peer.principal.kind !== 'owner' || peer.signal.aborted))) stale()
  const registry = ctx.get('workspaceRegistry')
  const owner = registry?.resolveBySession(session.id)
  if (!registry || !owner || registry.archivedSessionIds.includes(session.id)) stale()
  const message = session.deriveMessages().findLast(row => row.role === 'user')
  if (!message || message.source.kind !== 'user') stale()
  const marker = proposalMention(extractTextContent(message.content, { separator: '\n' }))
  if (!marker?.revise) stale()
  const citation = locations.proposalCitations(session).get(marker.versionId)
  const turn = ctx.get('agents')?.turnBoundaryOf(session).openTurnStartSeq
  if (!citation || citation.turnSeq !== turn || citation.messageId !== message.id) stale()
  const board = projectStore(ctx).readBoard(session.id, owner.id)
  if (board.state !== 'ready') stale()
  const base = board.versions.find(row => row.versionId === marker.versionId)
  if (!base || latestProposal(board.versions, base) !== base) stale()
  return { base, citation }
}

/** @param ctx - active training scope. @param locations - main Session's verified citations. */
export function registerRevision(ctx: Context, locations: Pick<ArtifactLocations, 'proposalCitations'>): void {
  ctx.tools.register(defineTool({
    name: REVISION_TOOL,
    description: 'Suggest edits for the current [revise-proposal] request in Playground. Include changed fields only. Empty text clears a field. The user reviews and saves. Never starts training.',
    parameters: {
      scenario: { type: 'string' },
      method: { type: 'string', description: 'Learning objective or approach, e.g. sft or dpo.' },
      updates: { type: 'string', description: 'Weight update method, e.g. lora.' },
      baseModel: { type: 'string' },
      materials: { type: 'string', description: 'Material requirements, without samples or secrets.' },
      goal: { type: 'string' },
      stage: { type: 'string', enum: ['define', 'prepare', 'compare', 'improve', 'reproduce', 'deliver', ''] },
    },
    presentCall: () => ({ card: 'generic', kind: 'read', title: 'Suggest plan changes' }),
    output: {
      schema: { type: 'json' },
      render: () => [{ type: 'text', text: 'Changes suggested for review in chat. Nothing saved or executed.' }],
      presentationMeta: (_args, value: JsonValue) => ({ eidolonRevision: value }),
    },
    execute: (args, exec) => {
      const { base, citation } = currentProposal(ctx, locations, exec)
      const patch = revisionPatch.safeParse(args)
      if (!patch.success || !revisedChoices(base.choices, patch.data)) {
        throw new TrainingError('Specify a change to at least one choice and keep a nonempty plan. Do not set locks or permissions.', 'BRIEF_INVALID')
      }
      return json({ versionId: base.versionId, patch: patch.data, citation, operationId: randomUUID() })
    },
  }))
}
