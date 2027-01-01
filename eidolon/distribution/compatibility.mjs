/** Reviewed upstream inputs for Studio's build. No build rewrites the review list. */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

const policy = JSON.parse(readFileSync(new URL('./upstream.json', import.meta.url), 'utf8'))
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex')
const paths = (...args) => execFileSync('git',args,{encoding:'utf8',maxBuffer:16777216}).split('\0').filter(Boolean)

/** Compare paths and contents together. Even unique substitutions can change meaning after an upstream edit.
 * @param {object} expected - inputs approved for this version.
 * @param {object} found - actual inputs by path.
 */
export function compareInputs(expected, found) {
  const names = new Set([...Object.keys(expected),...Object.keys(found)])
  const drift = [...names].filter(path => expected[path] !== found[path])
  assert.equal(drift.length,0,'Studio upstream review required for '+drift.join(', '))
}

/** @param {Array} changes - ordered digest records from the disposable build.
 * @returns {object} upstream exposure by category.
 */
export function verifyOverlay(changes) {
  const inputs = new Map()
  for (const change of changes) {
    if (change.path.startsWith('eidolon/')) continue
    if (!inputs.has(change.path)) inputs.set(change.path,change.before)
  }
  compareInputs(policy.overlay,Object.fromEntries(inputs))
  return { version:policy.version, inherited:0, overlay:inputs.size,
    modelAdapters: [...inputs.keys()].filter(p=>p.startsWith('packages/llm/')).length }
}

function verifySource() {
  const version = JSON.parse(readFileSync('package.json','utf8')).version
  assert.equal(version,policy.version,'Review Studio against the new engine version')
  const areas = ['apps', 'packages', 'scripts', 'vendor', 'native', 'python']
  const changed = paths('diff', '--name-only', '--no-renames', '-z', policy.base, '--', ...areas)
  assert.equal(changed.length, 0, 'Studio requires unmodified upstream inputs: ' + changed.join(', '))
  compareInputs(policy.overlay,Object.fromEntries(Object.keys(policy.overlay).map(path=>[path,hash(path)])))
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  verifySource()
  if (process.argv[2] === '--list') {
    const deleted = new Set(paths('ls-files','--deleted','-z','--',':!eidolon'))
    for (const file of paths('ls-files','-z','--',':!eidolon')) {
      if (!deleted.has(file)) process.stdout.write(file+'\0')
    }
  } else {
    console.log('Studio upstream check passed','with zero source changes and',Object.keys(policy.overlay).length,'overlays')
  }
}
