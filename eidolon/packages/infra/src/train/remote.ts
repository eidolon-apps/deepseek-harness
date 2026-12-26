/** Owner-only Remote access to training records in a Session's local working directory. */

import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { ProjectionSnapshot } from '@deepseek-ai/dsh-session-projection'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-working-directory'
import type { EidolonTrainingSnapshot, EidolonTrainingSnapshotInput } from '../shared/training.ts'
import type { Runs } from './runs.ts'
import { readTrainingView } from './view.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Read-only training workspace for the Session owner. */
    eidolonTraining: EidolonTraining
  }
}

const DIRECTORY_KEYS = ['workingDirectory', 'workingDirectoryHost'] as const

/** Only a current directory and execution host can authorize a local project read. */
function directory(snapshot: ProjectionSnapshot | undefined): string | undefined {
  if (snapshot === undefined || 'error' in snapshot || snapshot.values.workingDirectoryHost !== null) return undefined
  const folder = snapshot.values.workingDirectory
  if (typeof folder !== 'string' || !isAbsolute(folder)) return undefined
  return folder
}

/** Reads the committed Session directory without opening a Session or creating an Agent. */
export class EidolonTraining extends TypertRemoteService {
  /**
   * @param ctx - Session projections and Remote access for this Host.
   * @param runs - the training plugin's live progress reader.
   * @param maxViewBytes - maximum bytes to read from a single project record.
   */
  constructor(ctx: Context, private readonly runs: Pick<Runs, 'progress'>, private readonly maxViewBytes: number) {
    super(ctx, 'eidolonTraining')
  }

  /**
   * Read the current brief and the requested run. Omit the run id to select the newest one.
   * @param input - Session and optional project-local run id.
   * @param signal - cancelled when the client releases this request.
   * @returns a read-only summary, or a state with no project data on denial, absence or read failure.
   */
  @Remote({ resources: { session: input => input.sessionId } })
  async snapshot(input: EidolonTrainingSnapshotInput, signal: AbortSignal): Promise<EidolonTrainingSnapshot> {
    const { sessionId, runId } = input
    const invocation = this.ctx.invocation
    if (invocation?.peer.principal.kind !== 'owner' || sessionId.trim() === ''
      || !this.ctx.remoteAccess.allows({ kind: 'session', id: sessionId })) return { state: 'forbidden' }

    try {
      if (signal.aborted || invocation.peer.signal.aborted) return { state: 'unavailable' }
      let live = this.ctx.sessions.get(sessionId)
      let stored: ProjectionSnapshot | undefined
      if (live === undefined) {
        stored = await this.storedDirectory(sessionId, signal)
        live = this.ctx.sessions.get(sessionId)
      }
      if (signal.aborted || invocation.peer.signal.aborted) return { state: 'unavailable' }
      const projection = live === undefined ? stored : this.ctx.sessionProjections.getProjections(live, DIRECTORY_KEYS)
      const folder = directory(projection)
      if (folder === undefined) return { state: 'unavailable' }
      return readTrainingView(folder, this.runs, this.maxViewBytes, runId)
    } catch (_readFailure) {
      // Session, filesystem and record diagnostics can contain local paths and private training data.
      return { state: 'unavailable' }
    }
  }

  private async storedDirectory(sessionId: SessionId, signal: AbortSignal): Promise<ProjectionSnapshot | undefined> {
    const stored = await this.ctx.get('sessionPersistence')?.stat(sessionId, { signal })
    if (stored?.header.id !== sessionId || stored.formatStatus === 'migration-required' || stored.eventCount === undefined) return
    const cached = this.ctx.sessionProjections.getProjectionsFromCache(stored.header, DIRECTORY_KEYS)
    if (cached === undefined || cached.asOfSeq !== stored.eventCount - 1) return
    if (DIRECTORY_KEYS.some(key => cached.meta[key]?.seq !== cached.asOfSeq)) return
    return cached
  }
}
