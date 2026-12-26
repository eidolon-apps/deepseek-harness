/** Synthetic site identity for the real approval card. No process or network access. */
import { appendFileSync } from 'node:fs'
import { basename } from 'node:path'

/** @param ctx - SDK profile context with the account plugin disabled. */
export function apply(ctx) {
  ctx.provide('eidolonInfra', {
    available: () => true,
    async python([program], { onLine }) {
      appendFileSync(process.env.EIDOLON_CALLS, basename(program) + '\n')
      if (basename(program) !== 'identity.py') throw new Error('Unexpected compute request')
      onLine(JSON.stringify({ site: 'example.invalid', workspace: 'synthetic', user: 'fixture', environment: 'test' }))
      return { exitCode: 0, stderr: '' }
    },
  })
}
