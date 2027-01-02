/** Studio Infra feed format. Only bytes covered by the pinned Ed25519 key can supply plugin files. */
import { createHash, createPublicKey, verify } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Script } from 'node:vm'
import semver from 'semver'

/** The sole package the Studio feed is authorized to replace. */
export const PLUGIN = '@eidolon-apps/dsh-infra'
/** Maximum decoded HTTP response body for a portable release, in bytes. */
export const MAX_PACKAGE = 16 * 1024 * 1024
/** Maximum manifest envelope size in bytes, including the signature. */
export const MAX_MANIFEST = 16 * 1024
const domain = 'eidolon.studio.infra/v1\n'
const required = ['lib/index.js', 'lib/client.js', 'lib/train/index.js', 'lib/train/playgrounds/index.js',
  'skills/eidolon-infra/SKILL.md', 'skills/eidolon-training/SKILL.md']
const read = path => JSON.parse(readFileSync(path, 'utf8'))

/** Stable diagnostic codes keep remote text and local paths out of the update log. */
export class ReleaseError extends Error {
  constructor(code) {
    super('Studio Infra update: ' + code)
    this.code = code
  }
}

/** Stop the dependent update operation when a requirement fails.
 * @param {unknown} condition Required condition.
 * @param {string} code Local diagnostic identifier.
 */
export function check(condition, code) {
  if (!condition) throw new ReleaseError(code)
}

/** Hash exactly the bytes of the published file or ABI descriptor.
 * @param {Buffer|string} bytes Input bytes or UTF-8 text.
 * @returns {string} Lowercase SHA-256.
 */
export function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** Bind the signature to the Studio Infra feed format.
 * @param {string} body Exact serialized release metadata.
 * @returns {Buffer} Domain-prefixed UTF-8 bytes.
 */
export function signedBytes(body) {
  return Buffer.from(domain + body)
}

/** Only a private, disposable Preview test build may contact an HTTP loopback feed.
 * @param {object} input Build-time public settings.
 * @param {object} product Studio identity from the app.
 * @param {boolean} lab Whether the test packager owns this build.
 * @returns {object} Validated public settings.
 */
export function policy(input, product, lab = false) {
  check(input && Object.keys(input).sort().join() === 'channel,manifestUrl,publicKey,schema', 'invalid-policy')
  check(input.schema === 1 && input.channel === product.channel, 'wrong-channel')
  const url = new URL(input.manifestUrl)
  check(!url.username && !url.password && !url.hash && !url.search && url.pathname.endsWith('/manifest.json'), 'invalid-url')
  check(lab ? product.channel === 'preview' && url.protocol === 'http:' && url.hostname === '127.0.0.1'
    : url.protocol === 'https:', 'invalid-origin')
  check(typeof input.publicKey === 'string' && /^-----BEGIN PUBLIC KEY-----\n[\w+/=\n]+\n-----END PUBLIC KEY-----\s*$/.test(input.publicKey)
    && createPublicKey(input.publicKey).asymmetricKeyType === 'ed25519', 'invalid-public-key')
  return Object.freeze({ ...input })
}

/** Resolve the runtime and ABI from the installed app. The feed cannot select a CLI or new dependencies.
 * @param {string} resources Signed application Resources directory.
 * @param {object} product Channel and Studio version.
 * @returns {object} Host facts used to authorize a release.
 */
export function hostFacts(resources, product) {
  const runtime = read(join(resources, 'runtime/primary-runtime/runtime.json'))
  const components = read(join(resources, 'studio-components.json'))
  const modules = join(resources, 'dsh/node_modules')
  const infra = join(modules, PLUGIN)
  const pkg = read(join(infra, 'package.json'))
  const cli = readFileSync(join(infra, 'python/studio/installed'), 'utf8').trim()
  check(pkg.name === PLUGIN && /^[a-f0-9]{64}$/.test(cli), 'invalid-baseline')
  const abi = digest(JSON.stringify([pkg.dependencies, pkg.peerDependencies, pkg.exports, pkg.dsh, cli,
    ...['cordis.patch.yml', 'lib/cli.js'].map(file => digest(readFileSync(join(infra, file))))]))
  return {
    channel: product.channel, studio: product.version, engine: components.engine, bundled: pkg.version,
    platform: runtime.platform, arch: runtime.arch, node: runtime.node, python: runtime.python, abi,
  }
}

/** Accept only canonical three-part release versions.
 * @param {unknown} value Candidate version.
 * @returns {boolean} Whether the version can participate in rollback protection.
 */
export function version(value) {
  return typeof value === 'string' && semver.valid(value) === value && !semver.prerelease(value)
}

/** Check signed metadata before any artifact fetch. Expiry controls admission, not offline use of a confirmed install.
 * @param {object} envelope Signed manifest.
 * @param {object} settings Pinned public policy.
 * @param {object} facts Installed app facts.
 * @param {boolean} offline Whether this release already passed trial.
 * @returns {object} Verified release metadata.
 */
export function verifyManifest(envelope, settings, facts, offline = false) {
  check(typeof envelope?.body === 'string' && Buffer.byteLength(envelope.body) <= MAX_MANIFEST
    && typeof envelope.signature === 'string' && /^[A-Za-z0-9+/]{86}==$/.test(envelope.signature)
    && verify(null, signedBytes(envelope.body), settings.publicKey, Buffer.from(envelope.signature, 'base64')), 'bad-signature')
  const release = JSON.parse(envelope.body)
  check(release?.schema === 1 && release.plugin === PLUGIN && version(release.version)
    && Number.isSafeInteger(release.sequence) && release.sequence > 0
    && Number.isSafeInteger(release.expires) && Number.isSafeInteger(release.size)
    && release.size > 0 && release.size <= MAX_PACKAGE && typeof release.sha256 === 'string'
    && /^[a-f0-9]{64}$/.test(release.sha256), 'invalid-manifest')
  check(release.channel === facts.channel && settings.channel === facts.channel, 'wrong-channel')
  check(offline || release.expires > Date.now(), 'expired')
  check(semver.gt(release.version, facts.bundled), 'not-newer')
  const compat = release.compatibility
  for (const name of ['studio', 'engine']) {
    check(typeof compat?.[name] === 'string' && compat[name].trim() && semver.satisfies(facts[name], compat[name]), 'incompatible-' + name)
  }
  for (const name of ['platform', 'arch', 'node', 'python', 'abi']) {
    check(compat[name] === facts[name], 'incompatible-' + name)
  }
  return release
}

/** Limit downloads to text modules, training resources and the skills that describe them. Native files, links, npm hooks and CLI replacements are excluded.
 * @param {unknown} path Portable archive entry.
 * @returns {boolean} Whether this path is eligible for extraction.
 */
export function allowedPath(path) {
  return typeof path === 'string' && path.length <= 240 && path === path.normalize('NFC')
    && /^(?:lib\/(?:[a-zA-Z0-9_-]+\/)*[\w.-]+\.js|lib\/client-notices\.txt|train\/[\w-]+\.py|locale\/(?:[\w-]+\/)*[\w.-]+\.json|skills\/(?:[\w-]+\/)+[\w.-]+\.md)$/.test(path)
    && !path.split('/').some(part => part.startsWith('.') || part.toLowerCase() === 'node_modules')
    && path.toLowerCase() !== 'lib/cli.js'
}

/** Validate the entire archive in memory before writing any file.
 * @param {Buffer} bytes Bounded JSON artifact.
 * @param {object} release Checked manifest.
 * @returns {Array} Checked UTF-8 filename and content pairs.
 */
export function decode(bytes, release) {
  check(bytes.length === release.size && digest(bytes) === release.sha256, 'corrupt-artifact')
  const pkg = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  check(pkg.schema === 1 && pkg.plugin === PLUGIN && pkg.version === release.version
    && Array.isArray(pkg.files) && pkg.files.length <= 2048, 'wrong-artifact')
  const seen = new Set()
  for (const row of pkg.files) {
    check(Array.isArray(row) && row.length === 2 && allowedPath(row[0]) && typeof row[1] === 'string'
      && !seen.has(row[0].toLowerCase()), 'invalid-file')
    seen.add(row[0].toLowerCase())
    if (row[0] === 'lib/client.js') new Script(row[1], { filename: 'client.js' })
    if (row[0].endsWith('.json')) JSON.parse(row[1])
  }
  check(required.every(key => pkg.files.some(([path, text]) => path === key && text.trim())), 'missing-entry')
  return pkg.files
}
