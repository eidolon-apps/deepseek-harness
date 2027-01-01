/** Verify Infra's terminal application receipt against the local order before accepting its result. */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { z } from 'zod'
import type { EidolonInfra } from '../service.ts'
import { TrainingError } from './error.ts'
import { readLocalFile } from './local-files.ts'

/** Time for one stop request, including the wait until the site reports no containers. */
export const STOP_TIMEOUT_MS = 180_000

/** @param path - the original order file. @returns whether submitting or deploying may have reached the site. */
export function hasSubmission(path: string): boolean {
  return ['.app', '.submitting', '.call'].some(suffix => existsSync(path.replace(/\.json$/u, suffix)))
}

/** @param infra - the authenticated launcher service.
 * @param launcher - bundled entry point.
 * @param path - original approved order checked by the caller.
 * @param timeout - cancellation deadline for this request.
 * @param limit - maximum release receipt size.
 * @returns verified release digest, absent only for a stop before deployment.
 */
export async function stopOrder(infra: Pick<EidolonInfra, 'python'>, launcher: string, path: string, timeout: number, limit?: number) {
  let stopped = false
  const { exitCode } = await infra.python([launcher, 'stop', path], {
    signal: AbortSignal.timeout(timeout),
    onLine(line) {
      let message: unknown
      try { message = JSON.parse(line) } catch (_notJson) { return }
      if (z.object({ stage: z.literal('stopped') }).safeParse(message).success) stopped = true
    },
  })
  if (exitCode !== 0 || !stopped) throw new TrainingError('Missing stop confirmation.', 'INFRA_FAILED')
  return confirmedRelease(path, limit, false)
}

/** @param path - original order. @param limit - maximum receipt bytes.
 * @param requireCall - true when a result requires an admitted call.
 * @returns release facts after checking all available markers, or no facts before deployment.
 */
export function confirmedRelease(path: string, limit: number | undefined, requireCall: boolean): { releaseDigest?: string } {
  if (!requireCall && !hasSubmission(path)) return {}
  const digest = limit && releaseDigest(path, limit, requireCall)
  if (!digest) throw new TrainingError('No verified release receipt. Check the original job before retrying.', 'INFRA_FAILED')
  return { releaseDigest: digest }
}

const release = z.object({
  app: z.string().min(1), call: z.string().min(1).nullable(), state: z.literal('STOPPED'), tasks: z.literal(0),
})

/**
 * @param path - private order on the originating Host.
 * @param maxBytes - bounded local file read limit.
 * @param requireCall - whether the operation must have an admitted call.
 * @returns digest of the verified receipt, or undefined when release cannot be established.
 */
export function releaseDigest(path: string, maxBytes: number, requireCall: boolean): string | undefined {
  const file = (suffix: string) => path.replace(/\.json$/u, suffix)
  try {
    const text = readLocalFile(file('.release.json'), maxBytes)
    const receipt = release.parse(JSON.parse(text))
    if (existsSync(file('.app')) && receipt.app !== readLocalFile(file('.app'), maxBytes)) return
    if (requireCall || existsSync(file('.call'))) {
      if (receipt.call !== readLocalFile(file('.call'), maxBytes)) return
    } else if (receipt.call !== null) return
    return createHash('sha256').update(text).digest('hex')
  } catch (_unverified) {
    // Partial, inaccessible or malformed receipts leave the order unconfirmed.
    return
  }
}
