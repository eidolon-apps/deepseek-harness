/** Inspect first-request sizes with the isolated script adapter. Never emit prompt contents. */
import { mkdtempDisposableSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DeepSeekHarness } from '../../../packages/sdk/client/lib/index.js'
import { profileFor } from './profile.mjs'

using box = mkdtempDisposableSync(join(tmpdir(), 'eidolon-prompt-size-'))
const { options, step } = profileFor(box.path, undefined, true)
writeFileSync(step, JSON.stringify({ id: 'measure', playground: { action: 'prompt-size' } }))
await using harness = new DeepSeekHarness(options)
const result = await harness.session('profile').run('measure')
const size = JSON.parse(result.finalResponse)
console.log(JSON.stringify(size))
