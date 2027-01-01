/** A disposable DSH home with a copy of the installed plugin. It holds no site address and no credential. */
import assert from 'node:assert/strict'
import { cpSync, mkdirSync } from 'node:fs'
import { join, resolve } from 'node:path'

/** Id of the replayed conversation. */
export const SESSION = 'eidolon-replay'

/**
 * @param home - empty folder for this home.
 * @returns SDK options for the scripted model and site, the working directory and the site's folder.
 */
export function profileFor(home) {
  assert(process.env.EIDOLON_LIVE_SDK, 'Set EIDOLON_LIVE_SDK to a separate DSH home whose sdk profile has the packed plugin')
  const installed = resolve(process.env.EIDOLON_LIVE_SDK, 'profiles/sdk')
  const profile = join(home, 'profiles/sdk')
  for (const name of ['package.json', 'node_modules']) cpSync(join(installed, name), join(profile, name), { recursive: true })
  const [cwd, site] = ['inputs', 'site'].map(name => join(home, name))
  for (const folder of [cwd, site]) mkdirSync(folder)
  const options = {
    profile: 'sdk', dshHome: home, cwd, processCwd: cwd, patches: [join(import.meta.dirname, 'patch.yml')],
    provider: 'scripted', model: 'script', approvalRequests: true, initializeTimeoutMs: 60_000,
    env: {
      PATH: process.env.PATH, HOME: home, TZ: 'UTC', DSH_AGENTS_HOME: join(home, '.agents'), DSH_TELEMETRY_DISABLED: '1',
      EIDOLON_REPLAY_SITE: site, EIDOLON_REPLAY_STEP: join(home, 'step.json'), EIDOLON_REPLAY_SESSION: SESSION,
    },
  }
  return { options, cwd, site }
}
