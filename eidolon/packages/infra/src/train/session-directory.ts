/** Authoritative Session folder for training sample and self-test reads. */
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-persistence'
import type { ProjectionSnapshot } from '@deepseek-ai/dsh-session-projection'
import type {} from '@deepseek-ai/dsh-working-directory'

const DIRECTORY_KEYS = ['workingDirectory', 'workingDirectoryHost'] as const

/** Only a current directory and execution host can authorize a local record read. */
function directory(snapshot: ProjectionSnapshot | undefined): string | undefined {
  if (snapshot === undefined || 'error' in snapshot || snapshot.values.workingDirectoryHost !== null) return undefined
  const folder = snapshot.values.workingDirectory
  if (typeof folder !== 'string' || !isAbsolute(folder)) return undefined
  return folder
}

async function storedDirectory(ctx: Context, sessionId: SessionId, signal: AbortSignal): Promise<ProjectionSnapshot | undefined> {
  const stored = await ctx.get('sessionPersistence')?.stat(sessionId, { signal })
  if (stored?.header.id !== sessionId || stored.formatStatus === 'migration-required' || stored.eventCount === undefined) return
  const cached = ctx.sessionProjections.getProjectionsFromCache(stored.header, DIRECTORY_KEYS)
  if (cached === undefined || cached.asOfSeq !== stored.eventCount - 1) return
  if (DIRECTORY_KEYS.some(key => cached.meta[key]?.seq !== cached.asOfSeq)) return
  return cached
}

/** @param ctx - authorized Host. @param sessionId - Session whose directory was requested.
 * @param signal - invocation lifetime. @returns the current local folder and a publication guard.
 */
export async function localDirectory(ctx: Context, sessionId: SessionId, signal: AbortSignal) {
  const live = () => ctx.sessions.get(sessionId)
  const stored = live() ? undefined : await storedDirectory(ctx, sessionId, signal)
  const read = () => {
    const session = live()
    return directory(session ? ctx.sessionProjections.getProjections(session, DIRECTORY_KEYS) : stored)
  }
  const folder = read()
  if (!folder || signal.aborted) return
  return { folder, current: () => read() === folder && !signal.aborted }
}
