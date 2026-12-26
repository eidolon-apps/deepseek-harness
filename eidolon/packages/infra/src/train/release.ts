/** Verify Infra's terminal application receipt against the local order before accepting its result. */
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { z } from 'zod'
import { readLocalFile } from './record.ts'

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
