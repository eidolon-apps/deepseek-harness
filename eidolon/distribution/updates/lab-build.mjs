/** Prepare a temporary loopback-only build. The signing key stays outside the application in the private build directory. */
import { generateKeyPairSync } from 'node:crypto'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { mkdirSync, writeFileSync, realpathSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'

const work = dirname(process.cwd())
assert.equal(realpathSync(process.env.STUDIO_WORK), work)
const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const server = createServer()
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const port = server.address().port
server.close()
mkdirSync(join(work, 'lab-profile'), { mode: 0o700 })
writeFileSync(join(work, 'lab-private.pem'), privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
writeFileSync(join(work, 'lab-policy.json'), JSON.stringify({
  schema: 1, channel: 'preview', publicKey: publicKey.export({ type: 'spki', format: 'pem' }),
  manifestUrl: 'http://127.0.0.1:' + port + '/infra/preview/manifest.json',
}), { flag: 'wx' })
execFileSync(process.execPath, ['eidolon/distribution/bundle.mjs', '--lab'], { stdio: 'inherit' })
