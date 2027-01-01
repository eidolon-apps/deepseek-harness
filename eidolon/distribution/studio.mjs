/** Electron entry. Pin paths before loading any shell module or taking the instance lock. */
import { app, BrowserWindow } from 'electron'
import { setTimeout as sleep } from 'node:timers/promises'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { join } from 'node:path'
import { verifyReceipt } from './receipt.mjs'
import { createUpdates } from './updates/manager.mjs'

const manifest = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8'))
const identity = manifest.studio
verifyReceipt(join(process.resourcesPath,'dsh'),JSON.parse(readFileSync(join(process.resourcesPath,'studio-components.json'),'utf8')))
if (identity.updates !== 'manual' || manifest.dshMandatoryUpdatePolicy !== undefined ||
    existsSync(join(process.resourcesPath, 'app-update.yml'))) throw new Error('Unexpected Studio update configuration')
const lab = manifest.studioLab
// Only a new, non-selectable temporary directory is accepted for isolated Preview checks.
const isolated = !lab && identity.channel === 'preview' && process.argv.includes('--studio-isolated-preview')
  ? mkdtempSync(join(app.getPath('temp'), 'studio-preview-')) : undefined
const root = realpathSync(lab ?? isolated ?? app.getPath('home'))
function owned(parent, leaf) {
  const path = join(realpathSync(parent), leaf)
  mkdirSync(path, { recursive: true, mode: 0o700 })
  if (realpathSync(path) !== path) throw new Error('Studio requires a private directory at ' + path)
  return path
}
const userData = owned(lab ?? isolated ?? app.getPath('appData'), identity.appId)
const home = owned(root, identity.home)
app.setPath('userData', userData)
app.setPath('sessionData', owned(userData, 'browser'))
app.setPath('crashDumps', owned(userData, 'crashes'))
app.setAppLogsPath(owned(userData, 'logs'))
process.env.DSH_HOME = home
process.env.DSH_AGENTS_HOME = owned(home, 'agents')
/** Infra command directory pinned before the login shell contributes its environment. */
export const infraHome = owned(home, 'eidolon-infra')
process.env.EIDOLON_HOME = infraHome
process.env.DSH_TELEMETRY_DISABLED = '1'
for (const key of Object.keys(process.env)) {
  if (key.startsWith('DSH_DESKTOP_') || key === 'DSH_PRIMARY_RUNTIME') delete process.env[key]
}
export const updates = createUpdates({
  resources: process.resourcesPath, product: identity, settings: manifest.infraUpdates,
  data: userData, lab: lab !== undefined,
  async confirmClient(version, signal) {
    while (!signal.aborted) {
      const window = BrowserWindow.getAllWindows().find(w => w.webContents.getURL().startsWith('dsh-app://app/'))
      if (window) {
        const actual = await window.webContents.executeJavaScript('document.documentElement.dataset.studioInfraReady')
        if (actual === version) return
      }
      await sleep(200, undefined, { signal })
    }
    signal.throwIfAborted()
  },
})
app.once('quit', () => updates.close())

/** Let the Desktop controller own cancellation and cleanup across a failed Infra trial.
 * @param backend - upstream Desktop backend controller.
 * @param isQuitting - whether the shell is shutting down.
 * @param prepare - upstream profile and environment preparation, shared by both attempts.
 * @returns when the backend starts or startup is cancelled. Client confirmation runs separately.
 */
export async function startBackend(backend, isQuitting, prepare) {
  try {
    await backend.start(async () => {
      await prepare()
      updates.begin()
    })
  } catch (error) {
    if (!updates.trial || isQuitting()) throw error
    await backend.start(async () => { updates.rollback() })
  }
  if (backend.host !== undefined && !isQuitting()) updates.ready()
}

/** Keep the first-run decision in the existing application profile, across engine upgrades.
 * @param ipc - Electron main-process IPC.
 * @param assertOwner - verify the sender is the trusted product document.
 * @param reset - whether credential recovery still needs a visible notice.
 * @param acknowledged - clear the notice after a successful choice.
 */
export function registerWelcome(ipc, assertOwner, reset, acknowledged) {
  const marker = join(userData,'studio-onboarding-v1')
  ipc.handle('studio:welcome', event => {
    assertOwner(event)
    if (reset()) return 'reset'
    try { return readFileSync(marker,'utf8') === 'done' ? 'done' : 'new' }
    catch (error) {
      if (error.code === 'ENOENT') return 'new'
      throw error
    }
  })
  ipc.handle('studio:continue', async event => {
    assertOwner(event)
    const { writeFile } = await import('node:fs/promises')
    await writeFile(marker, 'done', { mode:0o600 })
    acknowledged()
  })
}
