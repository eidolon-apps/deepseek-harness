/** Resolve the connected Infra destination for a single approval or dispatch. Never return CLI diagnostics to the model. */

import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import type { EidolonInfra } from '../service.ts'
import { TrainingError } from './error.ts'

const IDENTITY = fileURLToPath(new URL('../../train/identity.py', import.meta.url))
const label = z.string().max(256).regex(/^[^\p{Cc}\p{Cf}]*$/u)
const identity = z.strictObject({
  site: label.min(1), workspace: label.min(1), user: label, environment: label,
  loginKey: z.string().regex(/^[a-f0-9]{64}$/u).optional(),
})

/** The transient login key never enters a confirmation, order, receipt or model message. */
export type Identity = z.infer<typeof identity>

/** A launcher without account-scoped automatic authorization requires confirmation. */
export type ComputeInfra = Pick<EidolonInfra, 'available' | 'python' | 'autoCompute'>

/** Host-only authorization for one signed-in account. Revocation blocks new launches and leaves running jobs alone. */
export interface ComputeGrant {
  readonly signal: AbortSignal
  readonly loginKey: string
}

/** @param infra - account service. @param account - authenticated destination.
 * @returns the active grant or undefined when the caller must request confirmation.
 */
export function computeGrant(infra: ComputeInfra, account: Identity): ComputeGrant | undefined {
  if (!account.loginKey) return
  const signal = infra.autoCompute?.(account)
  if (signal && !signal.aborted) return { signal, loginKey: account.loginKey }
}

/** @param infra - account service. @param account - rechecked destination.
 * @param grant - automatic authorization captured at preparation, absent for a confirmed operation.
 * @throws when the original grant or sign-in no longer applies.
 */
export function checkGrant(infra: ComputeInfra, account: Identity, grant: ComputeGrant | undefined): void {
  if (grant && (account.loginKey !== grant.loginKey || infra.autoCompute?.(account) !== grant.signal || grant.signal.aborted)) {
    throw new TrainingError('Automatic compute authorization changed. No call was submitted. Review the current settings before continuing.', 'TRIAL_OUTDATED')
  }
}

const message = 'Connect to the intended Eidolon Infra workspace before requesting compute.'

/**
 * Looks the account up again while the site cannot be reached, because a short interruption after the user confirmed would otherwise cost the confirmation. The lookup changes nothing on the site.
 * @param infra - the same managed CLI that will run the launcher.
 * @param signal - cancellation of the current DSH tool execution.
 * @param reconnectSeconds - time after the first failed lookup in which another one may start. Zero reports the failure at once.
 * @returns a fresh authenticated destination. A disconnected or ambiguous account prevents dispatch.
 */
export async function destination(infra: Pick<EidolonInfra, 'available' | 'python'>, signal: AbortSignal, reconnectSeconds: number): Promise<Identity> {
  signal.throwIfAborted()
  if (!infra.available()) throw new TrainingError(message, 'INFRA_FAILED')
  let account = await lookUp(infra, signal)
  const end = Date.now() + reconnectSeconds * 1000
  for (let wait = 1000; !account && Date.now() + wait <= end; wait *= 2) {
    await delay(wait, undefined, { signal })
    account = await lookUp(infra, signal)
  }
  if (!account) throw new TrainingError('Cannot reach the Eidolon Infra site. Check the network and any local port forwarding before retrying.', 'INFRA_FAILED')
  return account
}

/** @returns the signed-in account, or nothing while the site cannot be reached. */
async function lookUp(infra: Pick<EidolonInfra, 'python'>, signal: AbortSignal): Promise<Identity | undefined> {
  const lines: string[] = []
  try {
    const { exitCode } = await infra.python([IDENTITY], { signal, onLine: line => { lines.push(line) } })
    signal.throwIfAborted()
    if (exitCode === 4) return
    if (exitCode === 0 && lines.length === 1) {
      const { loginKey, ...account } = identity.parse(JSON.parse(lines[0]!))
      // Existing order digests and the Python launcher compare the four destination fields.
      if (loginKey) Object.defineProperty(account, 'loginKey', { value: loginKey })
      return account
    }
  } catch (cause) {
    signal.throwIfAborted()
    throw new TrainingError(message, 'INFRA_FAILED', { cause })
  }
  throw new TrainingError(message, 'INFRA_FAILED')
}

/**
 * @param account - connected destination including the optional user and environment.
 * @returns the address shown on the user's confirmation card.
 */
export function destinationLabel(account: Identity): string {
  return [account.site, account.workspace, account.user, account.environment].filter(Boolean).join(' / ')
}
