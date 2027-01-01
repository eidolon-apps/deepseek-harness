/** Connection and store stand-ins for the readers of one Session. */
import type { ConnectionGeneration } from '@deepseek-ai/dsh-client-connection/client'

/** @param value - first value. @returns a store whose listeners the test can count. */
export function observable<T>(value: T) {
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    set(next: T) { value = next; for (const fn of listeners) fn() },
    listeners,
  }
}

/** @returns a connected Host that the test can replace. */
export function connection() {
  return observable<ConnectionGeneration | undefined>({ id: 1, host: { home: '/home' } })
}
