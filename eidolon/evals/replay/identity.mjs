/** Synthetic site identity for the real approval card. No process or network access. */
import { appendFileSync, writeFileSync } from 'node:fs'
import { basename } from 'node:path'

/** @param ctx - SDK profile context with the account plugin disabled. */
export function apply(ctx) {
  if (process.env.EIDOLON_REOPEN) {
    ctx.inject(['eidolonPlaygrounds'], scope => {
      const snapshot = scope.eidolonPlaygrounds.get(process.env.EIDOLON_REOPEN)
      writeFileSync(process.env.EIDOLON_OBSERVED, snapshot.entries.map(entry => JSON.stringify(entry)).join('\n') + '\n')
    })
  } else if (process.env.EIDOLON_OBSERVED) {
    ctx.on('eidolon/training-changed', async sessionId => {
      const store = ctx.get('eidolonPlaygrounds')
      const snapshot = store.get(sessionId)
      writeFileSync(process.env.EIDOLON_OBSERVED, snapshot.entries.map(entry => JSON.stringify(entry)).join('\n') + '\n')
      if (process.env.EIDOLON_SCRIPTED_SCORES && snapshot.entries.at(-1).kind === 'brief') {
        const { finish } = await import('./iteration.mjs')
        await finish(store, snapshot)
      }
    })
  }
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
