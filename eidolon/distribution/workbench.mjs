/** Studio-only changes to the private desktop build. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

/** @param {Function} edit - apply unique substitutions.
 * @param {Function} read - read the staged file.
 */
export function workbench(edit, read) {
  const panel = readFileSync(new URL('./connect/panel.js', import.meta.url), 'utf8')
  edit('eidolon/brand/client.js', ['    const paths = ', panel + '\n    const paths = '],
    ['apply(ctx) {', `apply(ctx) {
        ctx.inject(['slots','locale','remote','remote:eidolonSettings'], scope => registerConnections(scope, require))`])
  edit('eidolon/brand/cordis.patch.yml', ['# Studio desktop policy', read('eidolon/distribution/connect/desktop.yml').trimEnd()])
  edit('eidolon/packages/infra/src/locales.ts',
    ["'section.title': 'Eidolon Infra 账号'", "'section.title': 'Eidolon Infra CLI 账号'"],
    ["'section.title': 'Eidolon Infra account'", "'section.title': 'Eidolon Infra CLI account'"],
    ['登录保存在这台电脑上，请妥善保管。拿到这份登录的人可以使用你的算力。', '此处单独签发工作空间 SDK 令牌，权限与设置中的 Connect 授权不同。请妥善保管。'],
    ['The sign-in is kept on this computer. Keep it safe: whoever has it can use your compute.', 'This separate sign-in issues a workspace SDK token with its own permissions. Protect the token.'])
  const desktop = 'apps/desktop/src/'
  const client = 'packages/client/'
  const welcome = desktop + 'client/WelcomePage.tsx'
  const upstream = read(welcome)
  assert.ok(upstream.includes('export function Welcome({ api }') && upstream.includes('id="skip-key"'))
  edit(welcome, [upstream, readFileSync(new URL('./connect/WelcomePage.tsx.in', import.meta.url), 'utf8')])
  edit('apps/desktop/renderer/welcome.css',
    ['padding: 24px 48px 76px;', 'padding: 34px 48px 110px;'],
    ['gap: 16px;\n  width: 240px;', 'gap: 16px;\n  width: 288px;'],
    ['font-size: 24px;', 'font-size: 18px;'],
    ['font-size: 26px;', 'font-size: 30px;'],
    ['background: var(--dsw-alias-brand-primary);', 'background: #6746df;'],
    ['color: var(--dsw-alias-label-primary-inverted);', 'color: white;'],
    ['background: var(--dsw-alias-button-primary-hover);', 'background: #5636c6;'])
  edit(desktop + 'welcome-api.ts', ['skip(): Promise<void>', "skip(destination?: 'local' | 'connections' | 'models'): Promise<void>"])
  edit(desktop + 'preload-welcome.ts', ['skip: () => ipcRenderer.invoke(WELCOME_IPC.skip)', 'skip: destination => ipcRenderer.invoke(WELCOME_IPC.skip, destination)'])
  edit(desktop + 'welcome-window.ts',
    ['WELCOME_IPC.skip, async (event) => {', 'WELCOME_IPC.skip, async (event, destination: unknown) => {'],
    ['await operations.skip()', `if (destination !== 'local' && destination !== 'models' && destination !== 'connections') throw new Error('Unknown Studio destination')
    await operations.skip(destination)`])
  edit(desktop + 'main.ts',
    ['let enteredWorkspace = false', `let enteredWorkspace = false
  const studioChoice = join(app.getPath('userData'), 'studio-onboarding-v1')
  let destination: 'models' | 'connections' | 'local' = 'local'
  const onboardingDone = async () => {
    try { return (await readFile(studioChoice, 'utf8')) === 'done' }
    catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false
      throw error
    }
  }`],
    ['skip: enterWorkspace,', `skip: async (choice = 'local') => {
          destination = choice
          await writeFile(studioChoice, 'done', { mode: 0o600 })
          await enterWorkspace()
        },`],
    ['window.webContents.send(DESKTOP_IPC.enterWorkspace)', 'window.webContents.send(DESKTOP_IPC.enterWorkspace, destination)'],
    ['if (!enteredWorkspace && needsWelcome({ loggedIn: state.loggedIn, hasApiKey: state.hasApiKey }))', "if (!enteredWorkspace && (pendingWelcomeNotice === 'credentials-reset' || (!state.hasApiKey && !(await onboardingDone()))))"],
    ['if (needsWelcome(value) && !quitting)', 'if (!enteredWorkspace && needsWelcome(value) && !quitting)'],
    ['if (!needsWelcome(value) || quitting) return', 'if (enteredWorkspace || !needsWelcome(value) || quitting) return'])
  edit(desktop + 'welcome-backend.ts',
    ['hasApiKey: Object.values(states).some', `hasApiKey: namespaces.some(item => record(item) && item.ns === 'llm-pi-ai' && record(item.value)
        && record(item.value.providers) && Object.keys(item.value.providers).length > 0) || Object.values(states).some`],
    ["loggedIn: (await account.state()).status === 'credential-stored'", 'loggedIn: false'])
  edit(desktop + 'preload-app.ts', ['ipcRenderer.on(DESKTOP_IPC.enterWorkspace, () => {', `let target: string | undefined
  contextBridge.exposeInMainWorld('studioEntry', {
    take(id: string) {
      if (!target || id !== target) return false
      target = undefined
      return true
    },
  })
  ipcRenderer.on(DESKTOP_IPC.enterWorkspace, (_event, destination: unknown) => {
    if (destination === 'connections' || destination === 'models') {
      target = destination
      window.dispatchEvent(new Event('studio-entry'))
    }`])
  edit(client + 'ui-settings-general/src/client/SettingsRoot.tsx',
    ['const rows = useSections(s => s)', `const rows = useSections(s => s)
  useEffect(() => {
    function route() {
      const entry = (window as Window & { studioEntry?: { take(id: string): boolean } }).studioEntry
      const section = rows.find(row => entry?.take(row.id))
      if (section) openSection(section.id)
    }
    const models = () => openSection('models')
    route()
    window.addEventListener('studio-entry', route)
    window.addEventListener('studio-models', models)
    return () => {
      window.removeEventListener('studio-entry', route)
      window.removeEventListener('studio-models', models)
    }
  }, [rows, openSection])`])
  const selection = client + 'ui-model-selection/src/client/'
  edit(selection + 'provider-order.ts', [`function priority(id: string): number {
  if (id === 'deepseek-account') return 0
  if (id === 'deepseek-official') return 1
  return 2
}`, ''], [`return groups.toSorted((a, b) => priority(a.id) - priority(b.id))
    .map(group => group.id === 'deepseek-account' ? { ...group, name: accountName } : group)`,
    `void accountName
  return groups.toSorted((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))`])
  edit(selection + 'ModelSelect.tsx', ["new Set(['deepseek-account', 'deepseek-official'])", 'new Set()'])
  const settings = client + 'ui-settings-models/src/client/'
  edit(settings + 'index.ts', ["ctx.slots.inject('settings.onboarding', () => ctx.slots.register({\n    name: 'settings.onboarding',\n    id: 'deepseek-official',",
    "if (!nativeShell) ctx.slots.inject('settings.onboarding', () => ctx.slots.register({\n    name: 'settings.onboarding',\n    id: 'deepseek-official',"])
  edit(settings + 'store.ts', [`(left.provider === 'deepseek-account' ? 0 : left.provider === 'deepseek-official' ? 1 : 2)
      - (right.provider === 'deepseek-account' ? 0 : right.provider === 'deepseek-official' ? 1 : 2)`,
    'left.displayName.localeCompare(right.displayName) || left.provider.localeCompare(right.provider)'])
  edit(settings + 'locales.ts',
    ["addCatalog: 'Third-party model provider'", "addCatalog: 'Provider catalog'"],
    ["addCatalog: '第三方模型提供商'", "addCatalog: '提供商目录'"],
    ['Enter your API keys to use models from the following providers.', 'Add a provider or connect shared models from your workspace.'],
    ['填入各提供商的 API 密钥即可使用其模型。', '添加模型提供商，或连接工作空间中的共享模型。'])
  edit(settings + 'ModelsSection.tsx', [`const state = { ...snapshot, rows: snapshot.rows.map(row => row.entry.provider === 'deepseek-account'
    ? { ...row, entry: { ...row.entry, displayName: t('deepSeekAccount') } } : row) }`,
    `const state = { ...snapshot, rows: snapshot.rows.filter(row => row.entry.provider !== 'deepseek-official'
    || (row.credential?.configured && !snapshot.rows.some(item => item.entry.provider === 'deepseek' && item.configured))) }`])
  edit('packages/llm/llm-deepseek-api-key/src/index.ts',
    ['discoverModels: async (provider) => {', `discoverModels: async (provider) => {
      if (ctx.llm.listProviders().some(item => item.id === 'deepseek')) return []`])
  edit('packages/llm/llm-pi-ai/src/index.ts',
    ['if (provider === undefined) return undefined', "if (provider === undefined || provider.startsWith('eidolon-shared-')) return undefined"],
    ['const ref = profile.apiKeyEnv', `if (provider.startsWith('eidolon-shared-')) {
      const service = (globalThis as typeof globalThis & { studioModels?: { credential(id: string, profile: object): Promise<string> } }).studioModels
      if (!service) throw new LlmError('Reconnect Eidolon Infra in Settings.', INVALID_CREDENTIAL_CODE)
      return service.credential(provider, profile)
    }
    const ref = profile.apiKeyEnv`])
}
