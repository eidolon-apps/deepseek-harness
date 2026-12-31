/** Infra settings on the Plugins page and the optional training sidebar. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-remote-access/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-plugin-manager/types'
import type { ConnectionHandle } from '@deepseek-ai/dsh-client-connection/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { IconThinkOutlineRegular, IconLayersOutlineRegular, isMobileDevice } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import trainingRemote from '@eidolon-apps/dsh-infra/remote'
import { assetActions, assetProvider, assetSource, materialReader } from './Assets.tsx'
import { errorSource } from './ErrorReference.ts'
import { ErrorPages, feedbackFor } from './feedback.ts'
import { draftFor } from './draft.ts'
import { ExplorationDrafts } from './exploration-draft.ts'
import { currentBinding } from './binding.ts'
import { GuidanceDock, type GuidanceActions } from './GuidanceDock.tsx'
import {
  HomeFrame, HomeOptions, ComposerOverlay, PlaygroundButton,
  type ComposerCommand, type ExploreActions, type OverlayActions, type PlaygroundNavigation,
} from './Playground.tsx'
import type { EvidenceTarget } from './target.ts'
import { approvalAudit, trainingTurn } from './training-turn.ts'
import { APPROVAL_NODE, ApprovalResult, approvalAction, ArtifactAction, artifactAction, type ArtifactActionInjected } from './ArtifactAction.tsx'
import { RESULT_NODE } from './artifact-navigation.ts'
import { referenceRule, SENT, SentArtifact, type SentArtifactInjected } from './SentArtifact.tsx'
import { canvasFor, openArtifact, openProposal, registerCanvas } from './canvas.ts'
import { ProposalSuggestion, REVISION_NODE, revisionAction, type RevisionActions } from './ProposalSuggestion.tsx'
import { researchSource } from './ResearchReference.ts'
import { proposalSource } from './ProposalReference.ts'
import { TrainingTab, TrainingTitle, type TrainingInjected } from './TrainingTab.tsx'
import { en, NS, zh } from './locales.ts'
import { stateAddress, TrainingFeed, HistoryReader, ReviewSamples } from './training-state.ts'
import { TrainingResources } from './resource.ts'
import { registerSettings } from './Settings.tsx'

// Optional command service, also used by the built-in file picker.
interface CommandRegistry {
  register(entry: {
    name: string
    label(): string
    description?(): string
    icon: typeof IconThinkOutlineRegular
    available(session: { sessionId: SessionId }): boolean
    ui: { kind: 'action'; run(session: { sessionId: SessionId }): void }
  }): () => void
}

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
      'remote', 'remote:eidolonTraining', 'remote:eidolonBoard', 'resources', 'slots', 'locale', 'uiSession', 'sessions', 'sidebarRightTabs', 'sidebarRight', 'inputTriggers', 'uiConversation',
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
  const command = createSnapshotStore<ComposerCommand | undefined>(undefined)
  const chooseAsset = (sessionId: SessionId) => {
    if (currentBinding(ctx, sessionId)) command.set({ sessionId, action: 'assets' })
  }
  const board = registerCanvas(ctx, connection)
  const source = new TrainingResources(ctx.remote.eidolonTraining, connection.generation)
  const exploration = new ExplorationDrafts(ctx, connection.generation)
  const directory = new TrainingFeed(ctx.remote.eidolonTraining, connection.generation)
  ctx.effect(() => ctx.resources.register(directory), 'eidolon: record directory')
  ctx.effect(() => ctx.resources.register(new HistoryReader(ctx.remote.eidolonTraining)), 'eidolon: record history')
  ctx.effect(() => ctx.resources.register(new ReviewSamples(ctx.remote.eidolonTraining)), 'eidolon: training review examples')
  ctx.effect(() => ctx.resources.register(assetProvider(ctx)), 'eidolon: reusable assets')
  const pages = new ErrorPages(ctx.remote.eidolonTraining)
  ctx.effect(() => ctx.resources.register(pages), 'eidolon: self-test errors')
  ctx.effect(() => ctx.resources.register(source), 'eidolon: training snapshots')
  ctx.inject(['jobs'], scope => { scope.effect(() => source.watch(scope.jobs), 'eidolon: training job updates') })
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'eidolon: training dictionaries')
  const t = ctx.locale.bind(NS)
  const title = () => t('title')
  ctx.effect(() => ctx.sidebarRightTabs.register({
    id: ID, kind: KIND, title,
    guide: [{ id: KIND, order: 50, title, description: () => t('description'), icon: IconThinkOutlineRegular }],
  }), 'eidolon: training tab')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab', key: ID, locale: NS,
    inject: (sessionId): TrainingInjected => ({
      chooseAsset: () => { chooseAsset(sessionId) },
      ...assetActions(ctx, sessionId, connection.generation),
      refreshTraining: () => { directory.refresh(sessionId) },
      ...canvasFor(ctx, sessionId, board),
      refresh: address => { source.refresh(address) },
      retryPage: address => { pages.retry(address) },
      appendFeedback: feedbackFor(ctx, sessionId, connection.generation),
      beginExploration: () => exploration.open(sessionId),
      prepareDraft: draftFor(ctx, sessionId, connection.generation),
    }),
  }, TrainingTab)), 'eidolon: training workspace')
  ctx.effect(() => ctx.slots.inject('sidebar.right.pane.tab.title', () => ctx.slots.register({
    name: 'sidebar.right.pane.tab.title', key: ID, locale: NS,
  }, TrainingTitle)), 'eidolon: training title')
  ctx.inject(['uiConversation', 'sidebarRight', 'slots'], scope => {
    const sidebar = scope.sidebarRight
    const evidence = (sessionId: SessionId) => (target: EvidenceTarget) => {
      if (currentBinding(scope, sessionId)) sidebar.openTab(KIND, { params: { sessionId, evidence: target } })
    }
    scope.effect(() => scope.inputTriggers.registerSource(assetSource(scope, connection.generation, board.board)), 'eidolon: asset references')
    scope.effect(() => scope.inputTriggers.registerSource(errorSource(scope, connection.generation)), 'eidolon: self-test reference serializer')
    scope.effect(() => scope.inputTriggers.registerSource(researchSource(scope, connection.generation, directory)), 'eidolon: research reference serializer')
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
        openEvidence: evidence(sessionId),
        openResearch: (research, citation) => {
          if (currentBinding(scope, sessionId)) sidebar.openTab(KIND, { params: { sessionId, research, citation } })
        },
        openArtifact: (record, kind, error) => { openArtifact(scope, sessionId, record, kind, error) },
        openProposal: (version, citation) => { openProposal(scope, sessionId, version, citation) },
      }),
    }, SentArtifact)), 'eidolon: sent board reference controls')
    const inputs = (sessionId: SessionId): ExploreActions => ({
      beginExploration: () => exploration.open(sessionId),
      prepareDraft: draftFor(scope, sessionId, connection.generation),
    })
    const open = (sessionId: SessionId) => {
      if (!currentBinding(scope, sessionId)) return
      source.refreshFromChat(sessionId)
      sidebar.openTab(KIND)
    }
    scope.effect(() => sidebar.mounted.subscribe(() => { command.set(undefined) }), 'eidolon: clear pending composer actions')
    scope.inject(['commandUi'], client => {
      const registry = client.get('commandUi') as CommandRegistry
      const available = ({ sessionId }: { sessionId: SessionId }) => {
        if (!currentBinding(scope, sessionId)) return false
        const { status, value } = scope.resources.source(stateAddress(sessionId)).getSnapshot()
        return status === 'live' && !!value && typeof value === 'object' && 'canTrain' in value && value.canTrain === true
      }
      client.effect(() => registry.register({
        name: 'reuse', label: () => t('reuse'), description: () => t('reuseDescription'),
        icon: IconLayersOutlineRegular,
        available: session => available(session) && !scope.sessions.binding(session.sessionId)?.session.getSnapshot().blank,
        ui: { kind: 'action', run: ({ sessionId }) => { chooseAsset(sessionId) } },
      }), 'eidolon: reference a dataset, model or evaluation')
      client.effect(() => registry.register({
        name: 'explore', label: () => t('exploreTitle'), icon: IconThinkOutlineRegular,
        available: session => available(session) && !scope.sessions.binding(session.sessionId)?.session.getSnapshot().blank,
        ui: { kind: 'action', run: ({ sessionId }) => { command.set({ sessionId, action: 'explore' }) } },
      }), 'eidolon: explore during a conversation')
    })
    scope.effect(() => scope.slots.inject('conversation.hero.frame', () => scope.slots.register({
      name: 'conversation.hero.frame', id: ID,
    }, HomeFrame)), 'eidolon: use the sidebar for workspace navigation')
    scope.effect(() => scope.slots.inject('conversation.hero.options', () => scope.slots.register({
      name: 'conversation.hero.options', id: ID, locale: NS,
      inject: (sessionId): ExploreActions & PlaygroundNavigation => ({
        ...inputs(sessionId), openPlayground: () => { open(sessionId) }, chooseAsset: () => { chooseAsset(sessionId) },
      }),
    }, HomeOptions)), 'eidolon: explore from the main composer')
    scope.effect(() => scope.slots.inject('conversation.session.header.utilities', () => scope.slots.register({
      name: 'conversation.session.header.utilities', id: ID, locale: NS,
      inject: (sessionId): Pick<PlaygroundNavigation, 'openPlayground'> => ({ openPlayground: () => { open(sessionId) } }),
    }, PlaygroundButton)), 'eidolon: reopen Playground')
    scope.effect(() => scope.slots.inject('conversation.input.dock', () => scope.slots.register({
      name: 'conversation.input.dock', id: ID, locale: NS,
      inject: (sessionId): GuidanceActions => ({
        hooks: { mounted: sidebar.mounted, pending: scope.uiSession.pendingInteractions },
        readMaterial: materialReader(scope, sessionId, connection.generation),
        prepareDraft: draftFor(scope, sessionId, connection.generation),
        openExample: topic => {
          if (currentBinding(scope, sessionId)) command.set({ sessionId, action: 'explore', topic })
        },
      }),
    }, GuidanceDock)), 'eidolon: optional questions in the main composer')
    scope.effect(() => scope.slots.inject('conversation.input.overlay', () => scope.slots.register({
      name: 'conversation.input.overlay', id: ID, locale: NS,
      inject: (sessionId): OverlayActions => ({
        ...inputs(sessionId), ...assetActions(scope, sessionId, connection.generation),
        hooks: { trainingCommand: command },
        dismiss: request => { if (request === command.getSnapshot()) command.set(undefined) },
        revealFirstResult: () => {
          if (!sidebar.isExpanded() && !isMobileDevice() && window.matchMedia('(min-width: 768px)').matches) open(sessionId)
        },
      }),
    }, ComposerOverlay)), 'eidolon: draft dialogs and first publication')
    scope.effect(() => scope.uiConversation.events.register(trainingTurn), 'eidolon: training calls')
    scope.effect(() => scope.uiConversation.events.register(approvalAudit), 'eidolon: approval decisions')
    scope.effect(() => scope.uiConversation.events.register(approvalAction), 'eidolon: failed requests')
    scope.effect(() => scope.slots.inject('conversation.chat.node', () => scope.slots.register({
      name: 'conversation.chat.node', key: APPROVAL_NODE, locale: NS,
    }, ApprovalResult)), 'eidolon: show approval outcomes at their original Chat positions')
    scope.effect(() => scope.uiConversation.events.register(artifactAction), 'eidolon: published tool results')
    scope.effect(() => scope.slots.inject('conversation.chat.node', () => scope.slots.register({
      name: 'conversation.chat.node', key: RESULT_NODE, locale: NS,
      inject: (sessionId): ArtifactActionInjected => ({
        openEvidence: evidence(sessionId),
        openArtifact: (record, kind) => { openArtifact(scope, sessionId, record, kind) },
      }),
    }, ArtifactAction)), 'eidolon: open results at their original Chat positions')
  })
}
