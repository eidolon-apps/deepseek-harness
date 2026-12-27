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
import { errorSource } from './ErrorReference.ts'
import { ErrorPages, feedbackFor } from './feedback.ts'
import { draftFor } from './draft.ts'
import { ExplorationDrafts } from './exploration-draft.ts'
import { ProjectDefaults } from './defaults.ts'
import { TrainingHero, type HeroActions } from './Playground.tsx'
import { TrainingAction, trainingTurn, type TrainingActionInjected } from './TrainingAction.tsx'
import { ArtifactAction, artifactAction, type ArtifactActionInjected } from './ArtifactAction.tsx'
import { RESULT_NODE } from './artifact-navigation.ts'
import { referenceRule, SENT, SentArtifact, type SentArtifactInjected } from './SentArtifact.tsx'
import { canvasFor, openArtifact, openProposal, registerCanvas } from './canvas.ts'
import { ProposalSuggestion, REVISION_NODE, revisionAction, type RevisionActions } from './ProposalSuggestion.tsx'
import { proposalSource } from './ProposalReference.ts'
import { TrainingTab, TrainingTitle, type TrainingInjected } from './TrainingTab.tsx'
import { en, NS, zh } from './locales.ts'
import { projectRule, projectSource, SentProject, SOURCE } from './ProjectReference.tsx'
import { ProjectDock } from './ProjectDock.tsx'
import { ProjectDirectory, ProjectHistory, ReviewSamples, projectsFor } from './projects.ts'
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
      'remote', 'remote:eidolonTraining', 'remote:eidolonBoard', 'resources', 'slots', 'locale', 'uiSession', 'sessions', 'sidebarRightTabs', 'sidebarRight', 'uiWorkspace', 'inputTriggers', 'uiConversation',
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
  const board = registerCanvas(ctx, connection)
  const source = new TrainingResources(ctx.remote.eidolonTraining, connection.generation)
  const defaults = new ProjectDefaults(ctx, connection.generation)
  const exploration = new ExplorationDrafts(ctx, connection.generation)
  ctx.effect(() => defaults.register(), 'eidolon: single linked project')
  const directory = new ProjectDirectory(ctx.remote.eidolonTraining, connection.generation)
  ctx.effect(() => ctx.resources.register(directory), 'eidolon: project directory')
  ctx.effect(() => ctx.resources.register(new ProjectHistory(ctx.remote.eidolonTraining)), 'eidolon: project history')
  ctx.effect(() => ctx.resources.register(new ReviewSamples(ctx.remote.eidolonTraining)), 'eidolon: training review examples')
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
      ...projectsFor(ctx, sessionId, directory),
      ...canvasFor(ctx, sessionId, connection, board),
      refresh: address => { source.refresh(address) },
      retryPage: address => { pages.retry(address) },
      autoTarget: defaults.available,
      appendFeedback: feedbackFor(ctx, sessionId, connection.generation, () => defaults.target(sessionId)),
      beginExploration: () => exploration.open(sessionId),
      prepareDraft: draftFor(ctx, sessionId, connection.generation, () => defaults.target(sessionId)),
    }),
  }, TrainingTab)), 'eidolon: training workspace')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: ID, locale: NS,
  }, TrainingTitle)), 'eidolon: training title')
  ctx.inject(['uiConversation', 'sidebarRight', 'slots'], scope => {
    const sidebar = scope.sidebarRight
    scope.effect(() => scope.inputTriggers.registerSource(errorSource(scope, connection.generation)), 'eidolon: self-test reference serializer')
    scope.effect(() => scope.inputTriggers.registerSource(projectSource(scope, connection.generation)), 'eidolon: project reference serializer')
    scope.effect(() => scope.inputTriggers.registerSource(proposalSource(scope, connection.generation)), 'eidolon: proposal reference serializer')
    scope.effect(() => scope.uiConversation.events.register(revisionAction), 'eidolon: suggested revisions')
    scope.effect(() => scope.slots.inject('conversation.chat.node', () => scope.slots.register({
      name: 'conversation.chat.node', key: REVISION_NODE, locale: NS,
      inject: (sessionId): RevisionActions => ({
        beginExploration: () => exploration.open(sessionId),
        openProposal: (version, citation) => { openProposal(scope, sessionId, version.versionId, citation) },
      }),
    }, ProposalSuggestion)), 'eidolon: review suggested revisions')
    scope.effect(() => scope.uiConversation.userText.register(referenceRule), 'eidolon: sent board references')
    scope.effect(() => scope.slots.inject('conversation.user.text.node', () => scope.slots.register({
      name: 'conversation.user.text.node', key: SENT, locale: NS,
      inject: (sessionId): SentArtifactInjected => ({
        openArtifact: (record, kind, error) => { openArtifact(scope, sessionId, record, kind, error) },
        openProposal: (version, citation) => { openProposal(scope, sessionId, version, citation) },
      }),
    }, SentArtifact)), 'eidolon: sent board reference controls')
    scope.effect(() => scope.uiConversation.userText.register(projectRule), 'eidolon: project references in sent messages')
    scope.effect(() => scope.slots.inject('conversation.user.text.node', () => scope.slots.register({
      name: 'conversation.user.text.node', key: SOURCE, locale: NS,
    }, SentProject)), 'eidolon: sent project chip')
    scope.effect(() => scope.slots.inject('conversation.input.dock', () => scope.slots.register({
      name: 'conversation.input.dock', id: ID, locale: NS,
      inject: sessionId => ({ prepareDraft: draftFor(scope, sessionId, connection.generation), ...defaults.dock(sessionId) }),
    }, ProjectDock)), 'eidolon: draft project target')
    scope.effect(() => scope.slots.inject('conversation.hero.options', () => scope.slots.register({
      name: 'conversation.hero.options', id: ID, locale: NS,
      inject: (sessionId): HeroActions => ({
        beginExploration: () => exploration.open(sessionId),
        prepareDraft: draftFor(scope, sessionId, connection.generation),
        openWorkspace: () => {
          if (sidebar.mounted.getSnapshot() !== sessionId) return
          source.refreshFromChat(sessionId)
          sidebar.openTab(KIND)
        },
      }),
    }, TrainingHero)), 'eidolon: training and evaluation starters')
    scope.effect(() => scope.uiConversation.events.register(trainingTurn), 'eidolon: successful training calls')
    scope.effect(() => scope.uiConversation.events.register(artifactAction), 'eidolon: published tool results')
    scope.effect(() => scope.slots.inject('conversation.chat.node', () => scope.slots.register({
      name: 'conversation.chat.node', key: RESULT_NODE, locale: NS,
      inject: (sessionId): ArtifactActionInjected => ({
        openArtifact: (record, kind) => { openArtifact(scope, sessionId, record, kind) },
      }),
    }, ArtifactAction)), 'eidolon: open results at their original Chat positions')
    scope.effect(() => scope.slots.inject('conversation.chat.turnTail', () => scope.slots.register({
      name: 'conversation.chat.turnTail', id: ID, locale: NS,
      inject: (sessionId): TrainingActionInjected => ({
        openTraining: training => {
          if (sidebar.mounted.getSnapshot() !== sessionId) return
          source.refreshFromChat(sessionId, training)
          if (training) sidebar.openTab(KIND, { params: { sessionId, training } })
          else sidebar.openTab(KIND)
        },
      }),
    }, TrainingAction)), 'eidolon: open training from chat')
  })
}
