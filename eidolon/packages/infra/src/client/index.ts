/** Optional Training page for the existing right Sidebar. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-plugin-manager/types'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import { IconGaugeOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import trainingRemote from '@eidolon-apps/dsh-infra/remote'
import { ErrorPages, feedbackFor } from './feedback.ts'
import { draftFor } from './draft.ts'
import { TrainingHero, type HeroActions } from './Playground.tsx'
import { TrainingAction, trainingTurn, type TrainingActionInjected } from './TrainingAction.tsx'
import { TrainingTab, TrainingTitle, type TrainingInjected } from './TrainingTab.tsx'
import { en, NS, zh } from './locales.ts'
import { TrainingResources } from './resource.ts'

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
  const watcher = ctx.inject([
    'remote', 'remote:eidolonTraining', 'remote:pluginInventory', 'remoteAccess', 'connection',
  ], followTraining)
  const dispose = async () => {
    try { await watcher.dispose() } finally { await unmount() }
  }
  try { await watcher } catch (error) { await dispose(); throw error }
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
      'remote', 'remote:eidolonTraining', 'resources', 'slots', 'locale', 'uiSession', 'sessions', 'sidebarRightTabs', 'sidebarRight',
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
  const source = new TrainingResources(ctx.remote.eidolonTraining, connection.generation)
  const pages = new ErrorPages(ctx.remote.eidolonTraining)
  ctx.effect(() => ctx.resources.register(pages), 'eidolon: self-test errors')
  ctx.effect(() => ctx.resources.register(source), 'eidolon: training snapshots')
  ctx.inject(['jobs'], scope => { scope.effect(() => source.watch(scope.jobs), 'eidolon: training job updates') })
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'eidolon: training dictionaries')
  const t = ctx.locale.bind(NS)
  const title = () => t('title')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: ID, kind: KIND, title,
    guide: [{ id: KIND, order: 50, title, description: () => t('description'), icon: IconGaugeOutlineRegular }],
  }), 'eidolon: training tab')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: ID, locale: NS,
    inject: (sessionId): TrainingInjected => ({
      refresh: address => { source.refresh(address) },
      retryPage: address => { pages.retry(address) },
      appendFeedback: feedbackFor(ctx, sessionId, connection.generation),
      prepareDraft: draftFor(ctx, sessionId, connection.generation),
    }),
  }, TrainingTab)), 'eidolon: training workspace')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: ID, locale: NS,
  }, TrainingTitle)), 'eidolon: training title')
  ctx.inject(['uiConversation', 'sidebarRight', 'slots'], scope => {
    const sidebar = scope.sidebarRight
    scope.effect(() => scope.slots.inject('conversation.hero.options', () => scope.slots.register({
      name: 'conversation.hero.options', id: ID, locale: NS,
      inject: (sessionId): HeroActions => ({
        prepareDraft: draftFor(scope, sessionId, connection.generation),
        openWorkspace: () => {
          source.refreshFromChat(sessionId)
          sidebar.openTabIn(sessionId, KIND)
        },
      }),
    }, TrainingHero)), 'eidolon: training and evaluation starters')
    scope.effect(() => scope.uiConversation.events.register(trainingTurn), 'eidolon: successful training calls')
    scope.effect(() => scope.slots.inject('conversation.chat.turnTail', () => scope.slots.register({
      name: 'conversation.chat.turnTail', id: ID, locale: NS,
      inject: (sessionId): TrainingActionInjected => ({
        openTraining: training => {
          source.refreshFromChat(sessionId, training)
          if (training) sidebar.openTabIn(sessionId, KIND, { params: { sessionId, training } })
          else sidebar.openTabIn(sessionId, KIND)
        },
      }),
    }, TrainingAction)), 'eidolon: open training from chat')
  })
}
