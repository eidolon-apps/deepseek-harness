/** Exercise the assembled Preview across real Electron process lifetimes. No account, remote endpoint or paid job. */
import { createPrivateKey } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync, realpathSync, unlinkSync } from 'node:fs'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { readProduct } from '../product.mjs'
import { hostFacts, PLUGIN } from './release.mjs'
import { buildRelease, portableFiles } from './publish.mjs'

const work = realpathSync(process.argv[2] ?? process.env.STUDIO_WORK)
const root = join(work, 'source')
const app = readFileSync(join(work, 'app-path'), 'utf8').trim()
const resources = join(app, 'Contents/Resources')
const product = readProduct(root)
const lab = join(work, 'lab-profile')
assert.ok(app.startsWith(work + '/out/') && existsSync(join(work, 'local-update-test')) && product.channel === 'preview')
const require = createRequire(import.meta.url)
const { _electron } = require(join(root, 'node_modules/.pnpm/node_modules/playwright'))
const settings = JSON.parse(readFileSync(join(work, 'lab-policy.json')))
const url = new URL(settings.manifestUrl)
const keyPath = join(work, 'lab-private.pem')
const privateKey = createPrivateKey(readFileSync(keyPath))
const facts = hostFacts(resources, product)
const base = join(resources, 'dsh/node_modules', PLUGIN)
const files = portableFiles(base)
const statusPath = join(lab, product.appId, 'infra-updates/status.json')
const statePath = join(lab, product.appId, 'infra-updates/state.json')
const journal = join(lab, product.home, 'lab-activation.log')
const skill = 'skills/eidolon-training/SKILL.md'
/** Last line of the training guidance in every installation view of the running app. */
const guidance = () => readdirSync(join(statePath, '..')).filter(name => name.startsWith('runtime-'))
  .map(name => readFileSync(join(statePath, '..', name, 'node_modules', PLUGIN, skill), 'utf8').trim().split('\n').at(-1))
const log = () => existsSync(journal) ? readFileSync(journal, 'utf8').trim().split('\n') : []
const out = join(work, 'update-evidence')
mkdirSync(out, { recursive: true })
const results = []
let current
let requested = []
const server = createServer((req, res) => {
  requested.push(req.url)
  if (req.url === url.pathname) res.end(JSON.stringify(current.envelope))
  else if (req.url === new URL('./' + current.release.sha256 + '.json', url).pathname) res.end(current.artifact)
  else { res.statusCode = 404; res.end() }
})

function release(sequence, mode = 'healthy') {
  const next = '0.1.' + sequence
  const patch = files.map(([file, content]) => {
    if (file === 'lib/index.js') {
      const marker = "import { appendFileSync as markActivation } from 'node:fs';\n" +
        "markActivation(process.env.DSH_HOME + '/lab-activation.log', '" + next + "\\n');\n"
      const failure = mode === 'broken' ? "throw new Error('Simulated Infra startup failure');\n" : ''
      return [file, marker + failure + content]
    }
    if (file === 'lib/client.js') {
      return [file, content + "\ndocument.documentElement.dataset.infraLab = '" + next + "';\n"]
    }
    if (file === skill) return [file, content + '\nLab guidance ' + next + '\n']
    return [file, content]
  })
  const signed = buildRelease({ facts, files: patch, privateKey, next, sequence,
    studio: mode === 'incompatible' ? '>=99.0.0' : product.version, expires: Date.now() + 3600_000 })
  if (mode === 'corrupt') signed.artifact[20] ^= 1
  if (mode === 'forged') signed.envelope.body = signed.envelope.body.replace('"sequence":' + sequence, '"sequence":99')
  return signed
}

async function launch(name, expected, event, code) {
  requested = []
  const before = log().length
  const binary = join(app, 'Contents/MacOS', basename(app, '.app'))
  const env = { HOME: lab, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LANG: 'en_US.UTF-8', TMPDIR: lab }
  const started = Date.now()
  const electron = await _electron.launch({ executablePath: binary, args: ['--lang=zh-CN'], env, timeout: 45_000 })
  const errors = []
  electron.process().stderr?.on('data', data => {
    const text = String(data)
    if (/Studio Infra|Studio required|startup failed|Error:/.test(text)) errors.push(text.slice(0, 700))
  })
  try {
    let status, page
    while (Date.now() - started < 75_000) {
      page = electron.windows().find(w => w.url().startsWith('dsh-app:') && !w.url().endsWith('/welcome.html'))
      status = existsSync(statusPath) ? JSON.parse(readFileSync(statusPath)) : undefined
      if (page && status?.at >= started && ['staged','rejected','unchanged'].includes(status.event)
        && await page.locator('[data-studio-name]').count()) break
      await sleep(150)
    }
    assert.ok(page && status && status.at >= started, 'Desktop startup did not finish')
    const welcome = page.locator('dialog[data-studio-welcome]')
    if (!existsSync(join(lab, product.appId, 'studio-onboarding-v1'))) {
      await welcome.locator('#skip-key').click({ timeout: 18_000 })
      await welcome.waitFor({ state:'detached' })
    }
    await page.getByRole('button', { name: /打开训练场|Open Playground/i }).first().waitFor({ timeout: 18_000 })
    const state = JSON.parse(readFileSync(statePath))
    const version = await page.evaluate(() => document.documentElement.dataset.infraLab)
    const activated = log().slice(before)
    const observed = activated.at(-1) ?? facts.bundled
    const acknowledged = await page.evaluate(() => document.documentElement.dataset.studioInfraReady)
    const row = { name, ...status, observed, client: version ?? facts.bundled, acknowledged, activated,
      highest: state.highest, requested: requested.length }
    console.log(JSON.stringify(row))
    assert.equal(status.event, event)
    assert.equal(status.code, code)
    assert.equal(status.running, expected)
    assert.equal(observed, expected)
    assert.equal(state.trial, null)
    assert.equal(row.client, expected)
    if (expected !== facts.bundled) {
      assert.ok(activated.includes(expected))
      assert.equal(acknowledged, expected)
      assert.ok(guidance().includes('Lab guidance ' + expected))
    }
    if (name === 'rollback') {
      assert.equal(status.lastFailure, 'host-startup')
      assert.ok(activated.includes('0.1.5') && activated.at(-1) === expected)
    }
    if (['incompatible','forged','rollback'].includes(name)) assert.deepEqual(requested, [url.pathname])
    if (name.startsWith('offline')) assert.deepEqual(requested, [])
    if (['rollback','offline-recovery'].includes(name)) {
      const tab = page.getByText(/^(训练场|Playground)$/).first()
      if (!await tab.isVisible()) await page.getByRole('button', { name: /打开训练场|Open Playground/i }).first().click()
      await tab.waitFor({ timeout: 12000 })
      row.playground = 'visible'
    }
    await page.screenshot({ path: join(out, name + '.png'), scale: 'css', animations: 'disabled' })
    results.push(row)
    writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2) + '\n')
  } catch (error) {
    console.error(errors.slice(-4))
    if (existsSync(statusPath)) console.error(readFileSync(statusPath, 'utf8'))
    throw error
  } finally {
    await electron.close()
  }
}

server.listen(Number(url.port), '127.0.0.1')
await once(server, 'listening')
try {
  current = release(1)
  await launch('stage', facts.bundled, 'staged')
  current = release(2, 'incompatible')
  await launch('incompatible', '0.1.1', 'rejected', 'incompatible-studio')
  current = release(3, 'forged')
  await launch('forged', '0.1.1', 'rejected', 'bad-signature')
  current = release(4, 'corrupt')
  await launch('corrupt', '0.1.1', 'rejected', 'corrupt-artifact')
  current = release(5, 'broken')
  await launch('stage-broken', '0.1.1', 'staged')
  await launch('rollback', '0.1.1', 'unchanged')
  current = release(6)
  await launch('recovery', '0.1.1', 'staged')
  server.close()
  await once(server, 'close')
  await launch('offline-upgrade', '0.1.6', 'rejected', 'unavailable')
  const archive = join(lab, product.appId, 'infra-updates', current.release.sha256 + '.json')
  writeFileSync(archive, 'simulated corruption')
  await launch('offline-recovery', '0.1.1', 'rejected', 'unavailable')
  assert.equal(results.at(-1).lastFailure, 'corrupt-artifact')
  assert.equal(log().filter(version => version === '0.1.5').length, 1)
  assert.equal(JSON.parse(readFileSync(join(base, 'package.json'))).version, facts.bundled)
  unlinkSync(keyPath)
  console.log('Verified upgrade, rejection, rollback and offline restart')
} finally {
  server.close()
}
