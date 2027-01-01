/** Recheck access after each publication or workspace change. No private data travels in a notification. */
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'

/**
 * @param ctx - invocation scope.
 * @param lifetime - combined caller, peer and plugin lifetime.
 * @param read - read the current authorized state on demand.
 * @param sessionId - the only Session whose changes invalidate this view.
 * @returns coalesced authorized changes, ending after a denial.
 */
export async function* watchRecord<T extends { state: string }>(
  ctx: Context, lifetime: AbortSignal, read: () => Promise<T>, sessionId: SessionId,
): AsyncIterable<T> {
  let wake = Promise.withResolvers<void>()
  const changed = () => { wake.resolve() }
  const invalidate = (id: SessionId) => { if (id === sessionId) changed() }
  const subscriptions = [
    ctx.on('session/created', session => { invalidate(session.id) }),
    ctx.on('eidolon/training-changed', invalidate),
    ctx.on('eidolon/availability-changed', invalidate),
    ctx.on('domain/changed', event => {
      if (event.domain === 'workspace' && (event.table === 'workspaces' || event.table === '')) changed()
    }),
  ]
  lifetime.addEventListener('abort', changed, { once: true })
  try {
    let previous: T | undefined
    while (!lifetime.aborted) {
      const next = await read()
      if (lifetime.aborted) return
      if (!isDeepStrictEqual(next, previous)) yield next
      if (next.state === 'forbidden') return
      previous = next
      await wake.promise
      wake = Promise.withResolvers<void>()
    }
  } finally {
    lifetime.removeEventListener('abort', changed)
    for (const release of subscriptions) release()
  }
}
