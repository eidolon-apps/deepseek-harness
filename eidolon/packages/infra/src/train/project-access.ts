/** Project reads and explicit Session link operations under the current DSH invocation. */

import { isAbsolute, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import { HarnessError } from '@deepseek-ai/dsh-error'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type {} from '@deepseek-ai/dsh-workspace'
import type { Workspace, WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { z } from 'zod'
import type {
  LegacyPreview, LegacySelection, PlaygroundFailure, PlaygroundHistory, PlaygroundManagement, PlaygroundProjectId, PlaygroundProjects, PlaygroundSelection,
  ReviewExamples, ReviewExamplesInput,
} from '../shared/training.ts'
import { isProjectId } from '../shared/project-target.ts'
import type { ProjectSnapshot } from './projects/index.ts'
import { Project, readLocalBytes } from './record.ts'
import { verifiedSample } from './review-sample.ts'
import { localDirectory } from './session-directory.ts'
import { parseTable } from './table.ts'
import { inspectLegacy } from './legacy.ts'

/** A live project service is required for every Playground access. */
export function projectStore(ctx: Context): Context['eidolonProjects'] {
  const store = ctx.get('eidolonProjects')
  if (!store) throw new AccessFailure('unavailable')
  return store
}

class AccessFailure extends HarnessError {
  constructor(readonly state: PlaygroundFailure['state']) { super('Cannot access this project.', 'PROJECT_ACCESS_FAILED') }
}

/** @param error - a failed request, possibly carrying local diagnostic details.
 * @returns the sanitized state visible to the client.
 */
export function failure(error: unknown): PlaygroundFailure {
  if (error instanceof AccessFailure) return { state: error.state }
  if (error instanceof HarnessError) {
    if (error.code === 'PROJECT_CONFLICT') return { state: 'conflict' }
    if (error.code === 'PROJECT_NOT_FOUND' || error.code === 'PROJECT_UNLINKED') return { state: 'mismatch' }
  }
  // Foreign diagnostics may contain database paths, account data or private materials.
  return { state: 'unavailable' }
}

/** Recheck identity and current Workspace ownership before writes and before returning any content. */
function workspace(ctx: Context, sessionId: SessionId, signal: AbortSignal, expected?: WorkspaceId, write = false): Workspace {
  const peer = ctx.invocation?.peer
  if (peer?.principal.kind !== 'owner' || !sessionId.trim() || !ctx.remoteAccess.allows({ kind: 'session', id: sessionId })) {
    throw new AccessFailure('forbidden')
  }
  if (peer.signal.aborted || signal.aborted) throw new AccessFailure('unavailable')
  const registry = ctx.get('workspaceRegistry')
  const current = registry?.resolveBySession(sessionId)
  if (!registry || !current) throw new AccessFailure('unassigned')
  if (!ctx.remoteAccess.allows({ kind: 'workspace', id: current.id })) throw new AccessFailure('forbidden')
  if (expected !== undefined && current.id !== expected) throw new AccessFailure('mismatch')
  if (write && registry.archivedSessionIds.includes(sessionId)) throw new AccessFailure('archived')
  return current
}

async function sessionHeader(ctx: Context, id: SessionId, signal: AbortSignal) {
  const session = ctx.sessions.get(id)
  if (session?.id === id) return session.header
  const stored = await ctx.get('sessionPersistence')?.stat(id, { signal })
  if (stored?.header.id !== id || stored.formatStatus === 'migration-required') throw new AccessFailure('unavailable')
  return stored.header
}

async function verified(ctx: Context, id: SessionId, signal: AbortSignal, write = false): Promise<Workspace> {
  const current = workspace(ctx, id, signal, undefined, write)
  await sessionHeader(ctx, id, signal)
  return workspace(ctx, id, signal, current.id, write)
}

/** @param ctx - invoking owner. @param id - requested main Session. @param signal - request lifetime.
 * @param write - reject archived Sessions on writes, retain read access otherwise.
 * @returns the verified store and checks to repeat within and after its write queue.
 */
export async function boardAccess(ctx: Context, id: SessionId, signal: AbortSignal, write = false) {
  const current = workspace(ctx, id, signal, undefined, write)
  const header = await sessionHeader(ctx, id, signal)
  if (!header || header.origin === 'subagent' || header.origin === 'side') throw new AccessFailure('forbidden')
  const store = projectStore(ctx)
  const checkAccess = () => {
    workspace(ctx, id, signal, current.id, write)
    if (projectStore(ctx) !== store) throw new AccessFailure('unavailable')
  }
  checkAccess()
  return { store, workspaceId: current.id, checkAccess }
}

function selected(ctx: Context, owner: Workspace, id: PlaygroundProjectId, commitId?: string): ProjectSnapshot {
  if (!isProjectId(id) || (commitId !== undefined && !z.uuid().safeParse(commitId).success)) throw new AccessFailure('mismatch')
  const value = projectStore(ctx).get(id, commitId)
  if (value?.workspaceId !== owner.id || (commitId !== undefined && value.commitId !== commitId)) throw new AccessFailure('mismatch')
  return value
}

/** Owner-initiated inventory, derived only from the current Session's local folder. */
export async function legacyProject(ctx: Context, input: LegacySelection, signal: AbortSignal, maxViewBytes: number): Promise<LegacyPreview> {
  try {
    const { sessionId, workspaceId } = input
    const owner = await verified(ctx, sessionId, signal)
    if (owner.id !== workspaceId) return { state: 'mismatch' }
    const result = await inspectLegacy(ctx, sessionId, owner.id, projectStore(ctx), maxViewBytes, signal)
    workspace(ctx, sessionId, signal, owner.id)
    return result?.summary ?? { state: 'missing' }
  } catch (error) {
    if (error instanceof HarnessError && (error.code === 'RECORD_DAMAGED' || error.code === 'PROJECT_DAMAGED')) return { state: 'damaged' }
    return failure(error)
  }
}

/** Owner-only Workspace directory and optional explicit management command for the current Session. */
export async function directoryFor(
  ctx: Context, sessionId: SessionId, signal: AbortSignal, mutation?: { command: PlaygroundManagement; maxViewBytes: number },
): Promise<PlaygroundProjects> {
  try {
    const command = mutation?.command
    const owner = await verified(ctx, sessionId, signal, command !== undefined)
    if (command && command.workspaceId !== owner.id) return { state: 'mismatch' }
    const store = projectStore(ctx)
    const checkAccess = () => {
      workspace(ctx, sessionId, signal, owner.id, true)
      if (projectStore(ctx) !== store) throw new AccessFailure('unavailable')
    }
    let acted: PlaygroundProjectId | undefined
    if (command?.action === 'create' || command?.action === 'import') {
      const name = command.title.trim()
      if (!name || name.length > 160 || /[\p{Cc}\p{Cf}]/u.test(name)) return { state: 'mismatch' }
      if (command.action === 'create') {
        if (!z.uuid().safeParse(command.operationId).success) return { state: 'mismatch' }
        acted = (await store.create({ workspaceId: owner.id, sessionId, name, operationId: command.operationId, checkAccess })).projectId
      } else {
        if (!mutation || command.mode !== 'decisions') return { state: 'mismatch' }
        const candidate = await inspectLegacy(ctx, sessionId, owner.id, store, mutation.maxViewBytes, signal)
        checkAccess()
        if (!candidate || candidate.summary.block || candidate.source.sourceId !== command.source.sourceId
          || candidate.source.digest !== command.source.digest) return { state: 'conflict' }
        acted = (await store.importLegacy({
          workspaceId: owner.id, sessionId, name, source: candidate.source, entries: candidate.entries,
          checkAccess: () => { checkAccess(); candidate.recheck() },
        })).projectId
      }
    } else if (command) {
      const { projectId, revision } = command
      if (!Number.isSafeInteger(revision) || revision <= 0) return { state: 'mismatch' }
      if (selected(ctx, owner, projectId).archived) return { state: 'archived' }
      const target = { projectId, revision, sessionId, checkAccess }
      if (command.action === 'reference') {
        const { reference, sourceRevision } = command
        if (!Number.isSafeInteger(sourceRevision) || sourceRevision <= 0 || !z.uuid().safeParse(reference.sourceCommit).success
          || reference.sourceId === projectId) return { state: 'mismatch' }
        selected(ctx, owner, reference.sourceId, reference.sourceCommit)
        acted = (await store.cite({ ...target, reference, sourceRevision })).projectId
      } else acted = (await store.link({ ...target, linked: command.action === 'link' })).projectId
    }
    const current = workspace(ctx, sessionId, signal, owner.id, command !== undefined)
    const projects = store.list(current.id).map(row => ({
      projectId: row.projectId, title: row.name, revision: row.revision, archived: row.archived,
      linkedSessionIds: row.linkedSessionIds.filter(id =>
        ctx.remoteAccess.allows({ kind: 'session', id }) && ctx.get('workspaceRegistry')?.resolveBySession(id)?.id === current.id),
    }))
    return {
      state: 'ready', workspaceId: current.id, workspaceName: current.title, projects,
      ...acted === undefined ? {} : { projectId: acted },
    }
  } catch (error) { return failure(error) }
}

/** Read only published decisions of one project owned by the authorized Workspace. */
export async function projectHistory(ctx: Context, input: PlaygroundSelection, signal: AbortSignal): Promise<PlaygroundHistory> {
  try {
    const owner = await verified(ctx, input.sessionId, signal)
    selected(ctx, owner, input.projectId)
    const versions = projectStore(ctx).history(input.projectId, input.sessionId).map(({ name, ...fields }) => ({ ...fields, title: name }))
    return { state: 'ready', versions }
  } catch (error) { return failure(error) }
}

function readOnly(snapshot: ProjectSnapshot, folder?: string) {
  const refuse = (): never => { throw new AccessFailure('forbidden') }
  return Project.fromSnapshot(folder, { ...snapshot, publish: refuse, reopen: refuse })
}

/**
 * @param ctx - Host serving the owner.
 * @param input - latest linked project revision and task version, never a client-supplied path.
 * @param signal - lifetime of the visible preview.
 * @param maxBytes - local workspace read limit.
 * @returns the same training excerpts used for approval, or a data-free state after any failed check.
 */
export async function reviewExamples(
  ctx: Context, input: ReviewExamplesInput, signal: AbortSignal, maxBytes: number,
): Promise<ReviewExamples> {
  const { sessionId, projectId, version, revision } = input
  try {
    const owner = await verified(ctx, sessionId, signal, true)
    const source = await localDirectory(ctx, sessionId, signal)
    const current = workspace(ctx, sessionId, signal, owner.id, true)
    const snapshot = selected(ctx, current, projectId)
    if (snapshot.archived || !snapshot.linkedSessionIds.includes(sessionId)) return { state: 'forbidden' }
    if (snapshot.revision !== revision) return { state: 'mismatch' }
    if (!source?.current()) return { state: 'unavailable' }
    const project = readOnly(snapshot, source.folder)
    const brief = project.brief
    if (!brief?.draft.teacher || brief.version !== version) return { state: 'mismatch' }
    const { file } = brief.draft.data
    const path = resolve(source.folder, file)
    if (isAbsolute(file) || !path.startsWith(source.folder + sep)) return { state: 'unavailable' }
    const table = parseTable(path, readLocalBytes(path, maxBytes))
    const { rows } = verifiedSample(project, brief, table)
    const prior = project.review(version)
    if (prior && (prior.sample.length !== rows.length || prior.sample.some((id, i) => id !== rows[i]?.id))) {
      return { state: 'mismatch' }
    }
    return { state: 'ready', rows }
  } catch (error) {
    if (error instanceof AccessFailure && (error.state === 'forbidden' || error.state === 'mismatch')) return { state: error.state }
    return { state: 'unavailable' }
  }
}

/** Workspace owners may preview decisions. Row data also requires a live link to a non-archived project. */
export async function preview(
  ctx: Context, sessionId: SessionId, projectId: PlaygroundProjectId, signal: AbortSignal,
  commitId?: string, folder?: string,
): Promise<Project | PlaygroundFailure> {
  try {
    const owner = await verified(ctx, sessionId, signal, folder !== undefined)
    if (folder !== undefined) {
      const current = projectStore(ctx).list(owner.id, sessionId).find(row => row.projectId === projectId)
      if (!current || current.archived) return { state: 'forbidden' }
    }
    const snapshot = selected(ctx, owner, projectId, commitId)
    return readOnly(snapshot, folder)
  } catch (error) { return failure(error) }
}
