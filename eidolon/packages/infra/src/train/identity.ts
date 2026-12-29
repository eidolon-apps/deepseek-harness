/** Resolve the connected Infra destination for a single approval or dispatch. Never return CLI diagnostics to the model. */

import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { EidolonInfra } from '../service.ts'
import { TrainingError } from './error.ts'

const IDENTITY = fileURLToPath(new URL('../../train/identity.py', import.meta.url))
const label = z.string().max(256).regex(/^[^\p{Cc}\p{Cf}]*$/u)
const identity = z.strictObject({ site: label.min(1), workspace: label.min(1), user: label, environment: label })

/** Destination recorded only on the confirmation card and the Host's private order. */
export type Identity = z.infer<typeof identity>

/**
 * @param infra - the same managed CLI that will run the launcher.
 * @param signal - cancellation of the current DSH tool execution.
 * @returns a fresh authenticated destination. A disconnected or ambiguous account prevents dispatch.
 */
export async function destination(infra: Pick<EidolonInfra, 'available' | 'python'>, signal: AbortSignal): Promise<Identity> {
  const message = 'Connect to the intended Eidolon Infra workspace before requesting compute.'
  signal.throwIfAborted()
  if (!infra.available()) throw new TrainingError(message, 'INFRA_FAILED')
  const lines: string[] = []
  let unreachable = false
  try {
    const { exitCode } = await infra.python([IDENTITY], { signal, onLine: line => { lines.push(line) } })
    signal.throwIfAborted()
    unreachable = exitCode === 4
    if (exitCode === 0 && lines.length === 1) return identity.parse(JSON.parse(lines[0]!))
  } catch (cause) {
    signal.throwIfAborted()
    throw new TrainingError(message, 'INFRA_FAILED', { cause })
  }
  if (unreachable) throw new TrainingError('Cannot reach the Eidolon Infra site. Check the network and any local port forwarding before retrying.', 'INFRA_FAILED')
  throw new TrainingError(message, 'INFRA_FAILED')
}

/**
 * @param account - connected destination including the optional user and environment.
 * @returns the address shown on the user's confirmation card.
 */
export function destinationLabel(account: Identity): string {
  return [account.site, account.workspace, account.user, account.environment].filter(Boolean).join(' / ')
}
