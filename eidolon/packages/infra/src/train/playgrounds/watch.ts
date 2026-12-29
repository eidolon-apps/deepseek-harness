/** Recheck access after each publication or workspace change. No private data travels in a notification. */
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { layoutDomain, proposalDomain } from './board.ts'

/**
 * @param ctx - invocation scope.
 * @param lifetime - combined caller, peer and plugin lifetime.
 * @param read - read the current authorized state on demand.
 * @param sessionId - the only Session whose publications invalidate this view.
 * @param view - select which Session changes invalidate this read.
 * @returns coalesced authorized changes, ending after a denial.
 */
export async function* watchWorkspace<T extends { state: string }>(
  ctx: Context, lifetime: AbortSignal, read: () => Promise<T>, sessionId: SessionId, view: 'board' | 'training' = 'training',
): AsyncIterable<T> {
  let wake = Promise.withResolvers<void>()
  const changed = () => { wake.resolve() }
  const messages = view === 'board' && ctx.on('session/event', (session, event) => {
    if (session.id === sessionId && (event.type === 'user/message' || event.type === 'tool/result')) changed()
  })
  const invalidate = (id: SessionId) => { if (id === sessionId) changed() }
  const prepared = ctx.on('session/created', session => { invalidate(session.id) })
  const playgrounds = ctx.on('eidolon/training-changed', invalidate)
  const availability = view === 'training' && ctx.on('eidolon/availability-changed', invalidate)
  const workspace = ctx.on('domain/changed', event => {
    if (event.domain === 'workspace' && (event.table === 'workspaces' || event.table === '')) changed()
    if (event.operation !== 'put') return
    if (view === 'board' && event.domain === layoutDomain.name && event.key === sessionId) changed()
    if (event.domain === proposalDomain.name && event.table === 'heads' && event.value && typeof event.value === 'object'
      && 'sessionId' in event.value && event.value.sessionId === sessionId) changed()
  })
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
    if (messages) messages()
    if (availability) availability()
    prepared()
    playgrounds()
    workspace()
  }
}
