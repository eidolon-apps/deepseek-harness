/** Build a local feed directory. Publication and private key custody stay with the release operator. */
import { createPrivateKey, sign, randomUUID } from 'node:crypto'
import { readFileSync, readdirSync, mkdirSync, renameSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { strict as assert } from 'node:assert'
import semver from 'semver'
import { PLUGIN, MAX_MANIFEST, MAX_PACKAGE, check, digest, signedBytes, hostFacts, decode, allowedPath, version } from './release.mjs'

/** Collect portable runtime files, retaining the app's CLI, manifests and dependency graph.
 * A skill can name any file beside it, so a skill file that cannot be delivered stops the release.
 * @param {string} dir Compiled Infra package.
 * @returns {Array} Portable entries in deterministic order.
 */
export function portableFiles(dir) {
  const files = []
  for (const folder of ['lib', 'locale', 'train', 'skills']) {
    for (const entry of readdirSync(join(dir, folder), { recursive: true }).sort()) {
      const file = folder + '/' + entry
      if (allowedPath(file)) files.push([file, readFileSync(join(dir, file), 'utf8')])
      else check(folder !== 'skills' || statSync(join(dir, file)).isDirectory(), 'unsupported-skill-file')
    }
  }
  return files
}

/** Identify the `eidolon` command of a package as the installed app records it: its wheel, then its locked requirements.
 * @param {string} dir Compiled Infra package.
 * @returns {string} Lowercase SHA-256.
 */
export function commandIdentity(dir) {
  const wheels = readdirSync(join(dir, 'python/dist')).filter(file => file.endsWith('.whl'))
  check(wheels.length === 1, 'invalid-command')
  return digest(Buffer.concat(['dist/' + wheels[0], 'requirements.lock'].map(file => readFileSync(join(dir, 'python', file)))))
}

/** Generate an immutable artifact and its signed index without performing any network I/O.
 * @param {object} spec Host facts, exact version, ranges, increasing sequence, expiry, files and signing key.
 * @returns {object} Release metadata, artifact bytes and signed envelope.
 */
export function buildRelease({ facts, files, privateKey, next, sequence, expires,
  studio = facts.studio, engine = facts.engine }) {
  check(privateKey.type === 'private' && privateKey.asymmetricKeyType === 'ed25519', 'invalid-signing-key')
  check(version(next) && semver.gt(next, facts.bundled) && Number.isSafeInteger(sequence) && sequence > 0
    && Number.isSafeInteger(expires) && expires > Date.now(), 'invalid-version')
  check(semver.validRange(studio) && semver.validRange(engine), 'invalid-range')
  // Include the activation acknowledgement in the signed bytes, without modifying the installed client.
  const packaged = files.map(([path, content]) => {
    if (path !== 'lib/client.js') return [path, content]
    const anchor = '    return module.exports\n  },'
    check(content.split(anchor).length === 2, 'unsupported-client')
    const wrapper = `    const original = module.exports
    return { ...original, async apply(...args) {
      const dispose = await original.apply(...args)
      document.documentElement.dataset.studioInfraReady = ${JSON.stringify(next)}
      return dispose
    } }
  },`
    return [path, content.replace(anchor, () => wrapper)]
  })
  const artifact = Buffer.from(JSON.stringify({ schema: 1, plugin: PLUGIN, version: next, files: packaged }))
  check(artifact.length <= MAX_PACKAGE, 'oversize')
  const { platform, arch, node, python, abi } = facts
  const release = { schema: 1, plugin: PLUGIN, version: next, sequence, expires, channel: facts.channel,
    compatibility: { studio, engine, platform, arch, node, python, abi },
    sha256: digest(artifact), size: artifact.length }
  decode(artifact, release)
  const body = JSON.stringify(release)
  const envelope = { body, signature: sign(null, signedBytes(body), privateKey).toString('base64') }
  check(Buffer.byteLength(JSON.stringify(envelope)) <= MAX_MANIFEST, 'oversize')
  return { artifact, release, envelope }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = ['resources','package','key','out','sequence','expires','studio','engine']
  const { values } = parseArgs({ options: Object.fromEntries(args.map(name => [name, { type: 'string' }])) })
  for (const key of args.slice(0,6)) check(values[key], 'missing-' + key)
  const read = path => JSON.parse(readFileSync(path, 'utf8'))
  const base = join(values.resources, 'dsh/node_modules', PLUGIN)
  const pkg = read(join(values.package, 'package.json'))
  const baseline = read(join(base, 'package.json'))
  const product = read(join(values.resources, 'dsh/node_modules/@eidolon-apps/dsh-brand/product.json'))
  assert.equal(pkg.name, PLUGIN)
  for (const key of ['dependencies','peerDependencies','optionalDependencies','engines','exports','dsh']) {
    assert.deepEqual(pkg[key], baseline[key], 'Requires a Studio update: ' + key)
  }
  const loader = 'cordis.patch.yml'
  assert.deepEqual(readFileSync(join(values.package, loader)), readFileSync(join(base, loader)), 'Requires a Studio update: ' + loader)
  assert.equal(commandIdentity(values.package), readFileSync(join(base, 'python/studio/installed'), 'utf8').trim(),
    'Requires a Studio update: eidolon command')
  const facts = hostFacts(values.resources, product)
  const { release, envelope, artifact } = buildRelease({
    facts, privateKey: createPrivateKey(readFileSync(values.key)), files: portableFiles(values.package),
    next: pkg.version, sequence: Number(values.sequence), expires: Date.parse(values.expires),
    studio: values.studio, engine: values.engine,
  })
  mkdirSync(values.out, { recursive: true })
  const image = join(values.out, release.sha256 + '.json')
  if (existsSync(image)) assert.equal(digest(readFileSync(image)), release.sha256)
  else writeFileSync(image, artifact, { flag: 'wx', flush: true })
  const temp = join(values.out, randomUUID())
  writeFileSync(temp, JSON.stringify(envelope) + '\n', { flag: 'wx', flush: true })
  renameSync(temp, join(values.out, 'manifest.json'))
  console.log('Created local signed release', release.version, release.sha256)
}
