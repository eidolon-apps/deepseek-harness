/** Infra settings on the Plugins page, and the Playground with its entries in the conversation. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-plugin-manager/types'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { IconThinkOutlineRegular, isMobileDevice } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import trainingRemote from '@eidolon-apps/dsh-infra/remote'
import type { PlaygroundLink } from '../shared/links.ts'
import { currentBinding } from './binding.ts'
import { APPROVAL_NODE, ApprovalResult, approvalResult, linkedResult, type LinkInjected, RESULT_NODE, ResultLink } from './ChatResult.tsx'
import { approvalAudit, trainingTurn } from './chat-turn.ts'
import { composerFor } from './composer.ts'
import { FirstResult, type FirstResultInjected, HeaderLauncher, HomeLauncher, type LauncherInjected } from './Home.tsx'
import { en, NS, zh } from './locales.ts'
import { type PlaygroundInjected, PlaygroundTab, PlaygroundTitle } from './PlaygroundTab.tsx'
import { citationRule, SENT_CITATION, SentCitation } from './SentCitation.tsx'
import { registerSettings } from './Settings.tsx'
import { StarterDock, type StarterDockInjected } from './Starter.tsx'
import { TrainingSnapshots } from './training-snapshot.ts'
import { TrainingFeed } from './training-state.ts'
import { TrialEvidenceReader } from './trial-evidence.ts'
import { TrialMediaReader } from './trial-media.ts'

const ID = '@eidolon-apps/dsh-infra'
const KIND = 'eidolon-training'

/** Mount the generated Remote before waiting for its namespace. */
export const inject = ['remote']

/**
 * Wait for the Session UI independently of the Host plugin and release it before the Remote.
 * @param ctx - browser plugin context.
 * @returns the disposer for the UI and Remote.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(trainingRemote)
  const settings = ctx.inject([
    'remote', 'remote:eidolonSettings', 'remoteAccess', 'connection', 'resources', 'slots', 'locale',
  ], scope => { registerSettings(scope, ID) })
  const watcher = ctx.inject([
    'remote', 'remote:eidolonTraining', 'remote:pluginInventory', 'remoteAccess', 'connection',
  ], followTraining)
  const dispose = async () => {
    try { await watcher.dispose() } finally {
      try { await settings.dispose() } finally { await unmount() }
    }
  }
  try { await Promise.all([watcher, settings]) } catch (error) { await dispose(); throw error }
  return dispose
}

/** A mounted descriptor can outlive the Host's independently switchable training plugin. */
function followTraining(ctx: Context): void {
  const connection = ctx.get('connection') as ConnectionHandle
  let ui: ReturnType<Context['inject']> | undefined
  let retiring: Promise<void> | undefined
  let revision = 0

  const withdraw = () => {
    revision++
    if (!ui) return
    retiring = ui.dispose().catch((error: unknown) => { ctx.logger.error(error) })
    ui = undefined
  }

  const check = async () => {
    const request = ++revision
    const generation = connection.generation.getSnapshot()
    if (!generation) return
    const inventory = await ctx.remote.pluginInventory.list()
    // Let the previous registrations finish leaving before a rapid re-enable.
    await retiring
    if (request !== revision || generation.id !== connection.generation.getSnapshot()?.id) return
    if (!inventory.ok || !inventory.value.entries.some(entry =>
      entry.moduleName === `${ID}/train` && entry.enabled && entry.fiberPhase === 'active')) {
      withdraw()
      return
    }
    ui ??= ctx.inject([
      'remote', 'remote:eidolonTraining', 'resources', 'slots', 'locale', 'uiSession', 'sessions', 'sidebarRightTabs', 'sidebarRight', 'uiConversation',
    ], scope => { register(scope, connection) })
  }
  const refresh = () => { void check().catch((error: unknown) => { ctx.logger.warn(error) }) }
  ctx.remoteAccess.whenAccess('pluginInventory/list', function* () {
    yield withdraw
    yield ctx.remote.$on('plugin-manager/changed', refresh)
    yield ctx.on('connection/reset', refresh)
    refresh()
  })
}

function register(ctx: Context, connection: ConnectionHandle): void {
  const snapshots = new TrainingSnapshots(ctx.remote.eidolonTraining, connection.generation)
  const feed = new TrainingFeed(ctx.remote.eidolonTraining, connection.generation, sessionId => { snapshots.refresh(sessionId) })
  const evidence = new TrialEvidenceReader(ctx.remote.eidolonTraining)
  ctx.effect(() => ctx.resources.register(feed), 'eidolon: state of the record')
  ctx.effect(() => ctx.resources.register(snapshots), 'eidolon: recorded trials')
  ctx.effect(() => ctx.resources.register(evidence), 'eidolon: trial output and answers')
  ctx.effect(() => ctx.resources.register(new TrialMediaReader(ctx.remote.eidolonTraining)), 'eidolon: pictures, sound and video of a trial')
  ctx.inject(['jobs'], scope => { scope.effect(() => snapshots.watch(scope.jobs), 'eidolon: running trials') })
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'eidolon: training dictionaries')

  const sidebar = ctx.sidebarRight
  const open = (sessionId: SessionId, link?: PlaygroundLink) => {
    if (!currentBinding(ctx, sessionId)) return
    snapshots.refresh(sessionId)
    if (link) sidebar.openTab(KIND, { params: { sessionId, link } })
    else sidebar.openTab(KIND)
  }
  const launch = (sessionId: SessionId): LauncherInjected => ({ openPlayground: () => { open(sessionId) } })
  const follow = (sessionId: SessionId): LinkInjected => ({ openLink: link => { open(sessionId, link) } })

  // One entry per pane, because two panes can show the same conversation.
  const offered = createSnapshotStore<readonly SessionId[]>([])
  const offerStart = (sessionId: SessionId) => () => {
    offered.set([...offered.getSnapshot(), sessionId])
    return () => { offered.set(offered.getSnapshot().toSpliced(offered.getSnapshot().indexOf(sessionId), 1)) }
  }

  const t = ctx.locale.bind(NS)
  const title = () => t('title')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: ID, kind: KIND, title,
    guide: [{ id: KIND, order: 50, title, description: () => t('description'), icon: IconThinkOutlineRegular }],
  }), 'eidolon: Playground tab')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: ID, locale: NS,
    inject: (sessionId): PlaygroundInjected => ({
      hooks: { pending: ctx.uiSession.pendingInteractions },
      refreshRecord: () => {
        feed.refresh(sessionId)
        snapshots.refresh(sessionId)
      },
      refreshEvidence: address => { evidence.retry(address) },
      addRequest: composerFor(ctx, sessionId, connection.generation),
      offerStart: offerStart(sessionId),
    }),
  }, PlaygroundTab)), 'eidolon: Playground')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: ID, locale: NS,
  }, PlaygroundTitle)), 'eidolon: Playground title')

  ctx.effect(() => ctx.slots.inject('conversation.hero.options', () => ctx.slots.register({
    name: 'conversation.hero.options', id: ID, locale: NS, inject: launch,
  }, HomeLauncher)), 'eidolon: open the Playground from home')
  ctx.effect(() => ctx.slots.inject('conversation.session.header.utilities', () => ctx.slots.register({
    name: 'conversation.session.header.utilities', id: ID, locale: NS, inject: launch,
  }, HeaderLauncher)), 'eidolon: open the Playground from a conversation')
  ctx.effect(() => ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock', id: ID, locale: NS,
    inject: (sessionId): StarterDockInjected => ({
      hooks: { mounted: sidebar.mounted, pending: ctx.uiSession.pendingInteractions, offered },
      addRequest: composerFor(ctx, sessionId, connection.generation),
    }),
  }, StarterDock)), 'eidolon: ways to begin')
  ctx.effect(() => ctx.slots.inject('conversation.input.overlay', () => ctx.slots.register({
    name: 'conversation.input.overlay', id: ID,
    inject: (sessionId): FirstResultInjected => ({
      revealFirstResult: () => {
        if (!sidebar.isExpanded() && !isMobileDevice() && window.matchMedia('(min-width: 768px)').matches) open(sessionId)
      },
    }),
  }, FirstResult)), 'eidolon: show the first result')

  ctx.effect(() => ctx.uiConversation.events.register(trainingTurn), 'eidolon: training calls')
  ctx.effect(() => ctx.uiConversation.events.register(approvalAudit), 'eidolon: approval decisions')
  ctx.effect(() => ctx.uiConversation.events.register(approvalResult), 'eidolon: failed requests')
  ctx.effect(() => ctx.uiConversation.events.register(linkedResult), 'eidolon: recorded results')
  ctx.effect(() => ctx.uiConversation.userText.register(citationRule), 'eidolon: cited trials')
  ctx.effect(() => ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: APPROVAL_NODE, locale: NS,
  }, ApprovalResult)), 'eidolon: approval outcomes')
  ctx.effect(() => ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node', key: RESULT_NODE, locale: NS, inject: follow,
  }, ResultLink)), 'eidolon: open a result')
  ctx.effect(() => ctx.slots.inject('conversation.user.text.node', () => ctx.slots.register({
    name: 'conversation.user.text.node', key: SENT_CITATION, locale: NS, inject: follow,
  }, SentCitation)), 'eidolon: open a cited trial')
}
