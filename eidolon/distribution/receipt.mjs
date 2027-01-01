/** Bundled component receipts bind both plugin entry points and the CLI to this release. */
import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'

const files = {
  'dsh-brand': ['client.js','index.js','connect.js','cordis.patch.yml'],
  'dsh-infra': ['lib/index.js','lib/client.js','lib/train/index.js','lib/train/playgrounds/index.js',
    'cordis.patch.yml','python/studio/bin/eidolon','python/studio/run.py','python/studio/installed','python/requirements.lock'],
}

/** Recompute local release identities without consulting a network or a mutable profile.
 * @param {string} root Resources/dsh directory.
 * @returns {object} Pinned release and component entry digests.
 */
export function receipt(root) {
  const base = realpathSync(root)
  const packages = join(base,'node_modules')
  const load = path => JSON.parse(readFileSync(path,'utf8'))
  const engine = load(join(packages,'@deepseek-ai/dsh/package.json'))
  const plugins = Object.entries(files).map(([key, entries]) => {
    const id = '@eidolon-apps/' + key
    const dir = join(packages,id)
    const record = load(join(dir,'package.json'))
    assert.equal(record.name,id)
    assert.equal(record.version,engine.dependencies[id])
    const sha = createHash('sha256')
    for (const file of ['package.json', ...entries]) {
      const path = join(dir,file)
      assert.equal(realpathSync(path),path)
      sha.update(file).update('\0').update(createHash('sha256').update(readFileSync(path)).digest())
    }
    return {id, delivery:'bundled', version:record.version, compatibility:record.engines.dsh, sha256:sha.digest('hex')}
  })
  return {schema:1, engine:engine.version, plugins}
}

/** Reject any unreviewed entry point or partially upgraded plugin.
 * @param {string} root Resources/dsh directory.
 * @param {object} expected Immutable receipt from the application's resources.
 */
export function verifyReceipt(root,expected) {
  assert.deepEqual(receipt(root),expected,'Studio component check failed. Reinstall Eidolon Studio.')
}
