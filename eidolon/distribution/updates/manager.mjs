/** One Studio main process owns admission, activation and rollback, after Electron takes its instance lock. */
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import semver from 'semver'
import { materialize } from './layout.mjs'
import { MAX_MANIFEST, MAX_PACKAGE, ReleaseError, check, decode, hostFacts, policy, verifyManifest, version } from './release.mjs'

const empty = () => ({ schema: 1, highest: 0, floor: '0.0.0', active: null, previous: null, pending: null, trial: null })
const reason = error => error instanceof ReleaseError ? error.code : 'unavailable'
function read(file, limit) {
  const stat = lstatSync(file)
  check(stat.isFile() && stat.size <= limit, 'invalid-cache')
  return readFileSync(file)
}

function store(file, data) {
  const temp = file + '.' + randomUUID()
  try {
    writeFileSync(temp, Buffer.isBuffer(data) ? data : JSON.stringify(data) + '\n', { flag: 'wx', mode: 0o600, flush: true })
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}

async function download(url, limit, signal) {
  const response = await fetch(url, { redirect: 'error', credentials: 'omit', cache: 'no-store', signal })
  check(response.status === 200 && response.body, 'feed-unavailable')
  const chunks = []
  let length = 0
  for await (const chunk of response.body) {
    length += chunk.byteLength
    check(length <= limit, 'oversize')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

/** Create a single-launch controller. Downloads run after startup. Only a later process may consume a staged release.
 * @param {object} options Signed inputs and application-owned data directory.
 * @returns {object} Main-process startup, health, polling and teardown operations.
 */
export function createUpdates({ resources, product, settings, data, confirmClient, lab = false }) {
  if (!settings) return {
    runtime: '', trial: false, begin() {}, ready() {}, close() {}, wait: value => value,
    rollback() { throw new ReleaseError('no-trial') },
  }
  const pinned = policy(settings, product, lab)
  const facts = hostFacts(resources, product)
  const home = join(realpathSync(data), 'infra-updates')
  const statePath = join(home, 'state.json')
  const archive = release => join(home, release.sha256 + '.json')
  const verify = (envelope, installed = false) => verifyManifest(envelope, pinned, facts, installed)
  const stop = new AbortController()
  const views = []
  let state = empty()
  let runtime = ''
  let running = facts.bundled
  let started = false
  let enabled = true
  let polling
  let backendReady = false
  let lastFailure
  function report(event, code, candidate) {
    const entry = { event, running, code, candidate, lastFailure, at: Date.now() }
    if (code) console.warn('Studio Infra:', event, code)
    try { store(join(home, 'status.json'), entry) }
    catch (error) { console.warn('Studio Infra: cannot save update status', reason(error)) }
  }
  function commit(change) {
    const updated = { ...state, ...change }
    store(statePath, updated)
    state = updated
  }
  function prune() {
    const keep = new Set()
    for (const item of [state.active, state.previous, state.pending]) {
      if (item) keep.add(archive(verify(item, true)))
    }
    for (const file of readdirSync(home)) {
      const path = join(home, file)
      if (/^[a-f0-9]{64}\.json$/.test(file) && !keep.has(path)) rmSync(path, { force: true })
      if (/^runtime-[A-Za-z0-9]{6}$/.test(file) && !views.includes(path)) rmSync(path, { recursive: true, force: true })
    }
  }
  function load() {
    mkdirSync(home, { recursive: true, mode: 0o700 })
    check(realpathSync(home) === home && lstatSync(home).uid === process.getuid(), 'invalid-data-directory')
    if (!existsSync(statePath)) return
    const saved = JSON.parse(read(statePath, 8 * MAX_MANIFEST))
    check(saved?.schema === 1 && Number.isSafeInteger(saved.highest) && saved.highest >= 0 && version(saved.floor)
      && ['active','previous','pending','trial'].every(key => saved[key] === null || typeof saved[key]?.body === 'string')
      && !(saved.pending && saved.trial), 'invalid-state')
    state = saved
  }
  function select(envelope, installed) {
    const release = verify(envelope, installed)
    const files = decode(read(archive(release), release.size), release)
    runtime = materialize(home, resources, release, files)
    views.push(runtime)
    running = release.version
  }
  function selectHealthy() {
    runtime = ''
    running = facts.bundled
    while (state.active) {
      try {
        select(state.active, true)
        return
      } catch (error) {
        lastFailure = reason(error)
        commit({ active: state.previous, previous: null })
        report('cached-release-rejected', lastFailure)
      }
    }
  }
  function begin() {
    if (started) return
    started = true
    try {
      load()
      if (state.trial) {
        lastFailure = 'interrupted'
        commit({ trial: null })
      }
      if (state.pending) {
        try {
          const release = verify(state.pending)
          check(release.sequence === state.highest && release.version === state.floor, 'invalid-state')
          commit({ trial: state.pending, pending: null })
          select(state.trial, false)
          report('trial')
          return
        } catch (error) {
          lastFailure = reason(error)
          commit({ trial: null, pending: null })
        }
      }
      selectHealthy()
      report(lastFailure ? 'rolled-back' : 'starting', lastFailure)
    } catch (error) {
      // A damaged state must not erase the replay floor or authorize a download.
      enabled = false
      runtime = ''
      running = facts.bundled
      state = empty()
      console.warn('Studio Infra: using bundled plugin, updates disabled', reason(error))
    }
  }
  async function poll() {
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(12_000)])
    const envelope = JSON.parse(await download(pinned.manifestUrl, MAX_MANIFEST, signal))
    const release = verify(envelope)
    if (release.sequence <= state.highest || !semver.gt(release.version, state.floor)) {
      report('unchanged', undefined, release.version)
      return
    }
    const url = new URL('./' + release.sha256 + '.json', pinned.manifestUrl)
    const bytes = await download(url, release.size, signal)
    decode(bytes, release)
    signal.throwIfAborted()
    store(archive(release), bytes)
    commit({ highest: release.sequence, floor: release.version, pending: envelope })
    report('staged', undefined, release.version)
  }
  return {
    get runtime() { return runtime },
    get trial() { return !!state.trial && !backendReady },
    get version() { return running },
    begin,
    async wait(start) {
      if (!state.trial) return start
      let timer
      try {
        return await Promise.race([start, new Promise((_, reject) => {
          timer = setTimeout(() => reject(new ReleaseError('startup-timeout')), 45_000)
        })])
      } finally { clearTimeout(timer) }
    },
    rollback() {
      check(state.trial, 'no-trial')
      lastFailure = 'host-startup'
      commit({ trial: null })
      selectHealthy()
      report('rolled-back', lastFailure)
    },
    ready() {
      check(started, 'not-started')
      if (!enabled || polling) return polling
      backendReady = true
      polling = (async () => {
        // Desktop boot IPC waits for the startup promise. Await the client only after returning to the shell.
        if (state.trial) {
          const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(45_000)])
          await Promise.race([
            confirmClient(running, signal),
            new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
          ])
          signal.throwIfAborted()
          commit({ previous: state.active, active: state.trial, trial: null })
        }
        report('healthy')
        try { prune() } catch (error) { console.warn('Studio Infra: cache cleanup failed', reason(error)) }
        await poll()
      })().catch(error => {
        if (stop.signal.aborted) return
        if (state.trial) {
          // The old active pointer still owns the next launch. No live session is restarted.
          report('restart-required', 'client-unconfirmed')
        } else report('rejected', reason(error))
      })
      return polling
    },
    close() {
      stop.abort()
      for (const dir of views) rmSync(dir, { recursive: true, force: true })
    },
  }
}
