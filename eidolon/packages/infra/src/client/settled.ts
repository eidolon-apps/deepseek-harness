/** Keeps the last readable content on screen while its replacement loads. */
import { useState } from 'react'
import type { ResourceProtocol, UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots/client'

/**
 * Both addresses stay subscribed during a change, so the earlier content remains live until the new one arrives.
 * An explicit denial or mismatch replaces it at once.
 * @param useResource - subscription hook of the current slot.
 * @param address - requested content.
 * @param readable - whether a value has content to show.
 * @param shown - whether the caller can display that content yet. Content that was never on screen is not kept.
 * @returns the requested resource, or the last readable one while the request is pending or has failed.
 */
export function useSettled<K extends ResourceProtocol>(
  useResource: UseResource, address: string, readable: (value: ResourceProtocolMap[K]) => boolean, shown = true,
) {
  const [settled, settle] = useState<string>()
  const next = useResource<K>(address)
  const last = useResource<K>(settled ?? address)
  const arrived = next.status === 'live' && next.value !== undefined && readable(next.value)
  const kept = last.status === 'live' && last.value !== undefined && readable(last.value)
  const failed = next.status === 'failed' || (next.status === 'live' && !arrived && unavailable(next.value))
  const hold = settled !== undefined && address !== settled && kept && (next.status === 'loading' || failed)
  const current = arrived && shown ? address : undefined
  if (!hold && next.status !== 'loading' && settled !== current) settle(current)
  return { ...hold ? last : next, pending: hold && !failed, failed }
}

function unavailable(value: unknown): boolean {
  return typeof value === 'object' && value !== null && 'state' in value && value.state === 'unavailable'
}
