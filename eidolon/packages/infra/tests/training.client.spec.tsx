// @vitest-environment jsdom
/** Exercise the real browser controls, Session-scoped reads and native training turns. */
import { webcrypto } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context, Service } from '@deepseek-ai/cordis'
import { apply, inject } from '../src/client/index.ts'
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionGeneration } from '@deepseek-ai/dsh-client-connection/client'
import type { JobsSnapshot, JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import type { ConversationTimelineSnapshot, ConversationViewDefinition, ConversationViewNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { errorChip, errorSource, errorSummary } from '../src/client/ErrorReference.ts'
import { artifactReference, type ArtifactOccurrence } from '../src/shared/artifacts.ts'
import { ErrorPages, errorsAddress, feedbackFor, type AppendFeedback } from '../src/client/feedback.ts'
import { TrainingTab } from '../src/client/TrainingTab.tsx'
import { ReportReference } from '../src/client/ReportReference.tsx'
import { projectSource, projectRule, projectChip } from '../src/client/ProjectReference.tsx'
import { projectReference } from '../src/shared/project-target.ts'
import { ProjectDirectory, directoryAddress, type ProjectActions, type WorkspaceDirectory } from '../src/client/projects.ts'
import { draftFor, draftTarget, type PrepareDraft } from '../src/client/draft.ts'
import type { SavedProposal } from '../src/shared/board.ts'
import { proposalSource, proposalChip, proposalPrompt } from '../src/client/ProposalReference.ts'
import { ordinaryDraft } from '../src/client/defaults.ts'
import { ProposalSuggestion } from '../src/client/ProposalSuggestion.tsx'
import { ProposalControls } from '../src/client/Proposal.tsx'
import { Preferences, TrainingHero } from '../src/client/Playground.tsx'
import { ExplorationDrafts, type ExplorationEdit, type ProposalEditor } from '../src/client/exploration-draft.ts'
import { trainingTurn, TrainingAction, type TrainingActionInjected } from '../src/client/TrainingAction.tsx'
import { zh, en } from '../src/client/locales.ts'
import { TrainingResources, trainingAddress } from '../src/client/resource.ts'
import type { EidolonPlan, EidolonTrainingProjectId, EidolonTrainingRunDetail, EidolonTrainingSnapshot, EidolonWorkId, PlaygroundProject } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules('@deepseek-ai/dsh-client-ui-slots/client', '@deepseek-ai/dsh-client-ui-conversation/client',
    '@deepseek-ai/dsh-client-resources/client')
  Object.defineProperty(ui.document.defaultView!, 'localStorage', { value: window.localStorage })
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})

const SESSION = 'session/1' as SessionId
const OTHER = 'session/2' as SessionId
const projectId = 'a'.repeat(64) as EidolonTrainingProjectId
const firstTarget = { projectId, runId: 'run-1', version: 1 }
const ready = {
  state: 'ready',
  project: { id: projectId, latestVersion: 3, version: 3, standardVersion: 2, goal: 'Route support tickets', method: 'Fine-tune', train: 30, dev: 8, test: 12,
    versions: [3, 2, 1], gpus: 0, minutes: 12 },
  runs: [
    { id: 'run-2', version: 2, created: '2026-12-01T14:00:00Z', status: 'active' },
    { id: 'run-1', version: 1, created: '2026-11-30T14:00:00Z', status: 'done' },
  ],
} as const
const latest: EidolonTrainingRunDetail = { ...ready.runs[0], stage: 'training', seconds: 0, gpus: 1, minutes: 5, memoryGiB: 4 }
const historical: EidolonTrainingRunDetail = {
  ...ready.runs[1], seconds: 63, gpus: 2, minutes: 9, memoryGiB: 8,
  acceptance: { metric: 'miss', value: 0, rows: 100, errors: 0, of: 90, verdict: 'missed',
    limits: [{ isMain: false, metric: 'false_alarm', value: 8, max: 5, verdict: 'missed' }] },
  selfTest: { metric: 'miss', value: null, of: 0, errors: 0, rows: 20, verdict: 'unclear', limits: [] },
  baseline: { metric: 'manual', value: 100, of: 100, errors: 100, rows: 100, verdict: 'met', limits: [] },
  acceptanceUse: 1,
}

const previous = { ...ready, project: { ...ready.project, version: 1, goal: 'Original brief', minutes: 7 }, selected: historical }

type View = ResourceSnapshot<ResourceProtocolMap['eidolon-training']>
const live = (value: View['value']): View => ({ status: 'live', value, failure: undefined })
const translate = (dict: typeof zh) => (key: keyof typeof zh, params: Record<string, unknown> = {}) =>
  dict[key].replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name]))

let root: Root
let container: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => { root.unmount() })
  container.remove()
  vi.unstubAllGlobals()
})
afterAll(async () => { await page.current?.dispose() })

function blankExploration(): ExplorationEdit {
  return { previous: {}, append: (_choices, text, prepareDraft) => prepareDraft(text) }
}

function renderTab(read: (address: string) => View, options: {
  page?: (address: string) => ResourceSnapshot<ResourceProtocolMap['eidolon-training-errors']>; append?: AppendFeedback
  beginExploration?: () => ExplorationEdit | undefined
  prepareDraft?: PrepareDraft
  lang?: typeof zh; sessionId?: SessionId; directory?: string; revision?: number; visible?: boolean; params?: unknown
} = {}) {
  const refresh = vi.fn()
  const props = {
    sessionId: options.sessionId ?? SESSION, refresh, t: translate(options.lang ?? zh), appendFeedback: options.append, retryPage: vi.fn(),
    prepareDraft: options.prepareDraft, beginExploration: options.beginExploration ?? blankExploration,
    useResource: (address: string) => address.startsWith('dsh-resource://eidolon-projects/')
      ? { status: 'live', value: { state: 'unassigned' } }
      : address.startsWith('dsh-resource://eidolon-training-errors/') ? options.page?.(address) : read(address),
    useProjection: (key: string) => key === 'workingDirectory' ? options.directory ?? '/first' : null,
    useTabInfo: () => ({ tab: { visible: options.visible ?? true, navigation: { revision: options.revision ?? 1, params: options.params } } }),
  } as ComponentProps<typeof TrainingTab>
  act(() => { root.render(<TrainingTab {...props} />) })
  return refresh
}

function click(label: string, parent: ParentNode = container) {
  const button = [...parent.querySelectorAll('button')].find(node => node.textContent?.includes(label))
  if (!button) throw new Error('Missing button ' + label)
  act(() => { button.click() })
}

const support: PlaygroundProject = {
  projectId: 'da412e51-5b9a-4b7e-aa6d-11be67866a07' as PlaygroundProject['projectId'], revision: 2, title: '售后质检', archived: false,
  linkedSessionIds: [OTHER, SESSION],
}
const routing: PlaygroundProject = {
  ...support, title: '转人工判断', projectId: 'b907e7a7-ec64-4dc4-9346-4332c92dcc94' as PlaygroundProject['projectId'], linkedSessionIds: [SESSION],
}
const workspace: WorkspaceDirectory = {
  state: 'ready', workspaceId: 'workspace-a' as WorkspaceDirectory['workspaceId'], workspaceName: '智能客服', projects: [support, routing],
}
const commitId = '9be08649-7695-400d-b932-93ac2d7eda25'

describe('Workspace projects', () => {
  it('opens a pre-fork result at its published commit without linking, copying, following or quoting it', async () => {
    const occurrence: ArtifactOccurrence = {
      target: { ...firstTarget, projectId: support.projectId }, commitId: commitId as ArtifactOccurrence['commitId'],
      turnSeq: 1 as ArtifactOccurrence['turnSeq'], callSeq: 6 as ArtifactOccurrence['callSeq'],
      resultSeq: 7 as ArtifactOccurrence['resultSeq'], callId: 'score' as ArtifactOccurrence['callId'], kinds: ['evaluation'],
    }
    const fork = { ...support, linkedSessionIds: [OTHER] }
    const revealResult = vi.fn(async () => 'landed' as const)
    const read = vi.fn((_address: string) => live({ ...previous, project: { ...previous.project, id: fork.projectId } }))
    const show = (projects: PlaygroundProject[], revision: number, inheritedEventCount = 8) => {
      const params = { sessionId: SESSION, kind: 'evaluation', occurrence }
      const props = {
        sessionId: SESSION, t: translate(zh), revealResult, beginExploration: blankExploration,
        useProjection: () => null,
        useTabInfo: () => ({ tab: { visible: true, navigation: { revision, params } } }),
        useResource: (address: string) => {
          if (address === directoryAddress(SESSION)) return { status: 'live', value: { ...workspace, projects } }
          if (address.startsWith('dsh-resource://eidolon-board/')) return { status: 'live', value: {
            state: 'ready', inheritedEventCount, versions: [], layout: { revision: 0, items: [] },
          } }
          if (address.startsWith('dsh-resource://eidolon-artifacts/')) {
            return { status: 'live', value: { state: 'ready', occurrences: [], more: false } }
          }
          return read(address)
        },
      } as ComponentProps<typeof TrainingTab>
      act(() => { root.render(<TrainingTab {...props} />) })
    }
    show([fork], 1, 7)
    expect(container.textContent).toContain(zh.canvasMissing)
    show([{ ...fork, archived: true }], 2)
    expect(read).not.toHaveBeenCalled()
    show([fork], 3)
    expect(read).toHaveBeenCalledWith(trainingAddress(SESSION, '[null,null]', occurrence.target, { ...fork, commitId }))
    expect(container.textContent).toContain(translate(zh)('canvasInherited', { title: fork.title }))
    expect(container.textContent).toContain(zh.selfTest)
    expect(container.textContent).not.toContain(zh.showErrors)
    expect(container.textContent).not.toContain(zh.quoteReport)
    await act(async () => { click(zh.canvasReveal) })
    expect(revealResult).toHaveBeenCalledWith(occurrence, 'evaluation', expect.any(AbortSignal))
    click(zh.canvasBack)
    expect(container.textContent).toContain(zh.canvasEmpty)
    expect(container.textContent).not.toContain(zh.canvasMissing)
    show([fork], 4)
    show([], 4)
    expect(container.textContent).toContain(zh.canvasMissing)
    expect(container.textContent).not.toContain(fork.title)
    show([fork], 4)
    expect(container.textContent).not.toContain(zh.selfTest)
  })

  function show(current: WorkspaceDirectory = workspace, draft = projectReference(support), pinned?: PlaygroundProject, teaching = false, autoTarget = true) {
    const read = vi.fn((_address: string) => teaching ? live({
      ...ready, project: { ...ready.project, id: support.projectId },
      learning: { model: 'Test', callDigest: 'a'.repeat(64), sourceDigest: 'b'.repeat(64) },
    }) : live({ state: 'empty' }))
    const samples = vi.fn(() => ({ status: 'live', value: { state: 'ready', rows: [
      { id: 5, input: 'Visible on demand', answer: 'A', reference: 'B', status: 'disagree' },
    ] } }))
    const manageProject = vi.fn<ProjectActions['manageProject']>(async () => ({ state: 'conflict' }))
    const legacyProject = vi.fn<ProjectActions['legacyProject']>(async () => ({
      state: 'ready', source: { sourceId: 'a'.repeat(64), digest: 'b'.repeat(64) }, records: 1, plans: 1, briefs: 0,
      executions: [], dependent: [],
    }))
    const openSession = vi.fn()
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const sessions = { byId: { [SESSION]: { title: '复核退款承诺' }, [OTHER]: { title: '定义退款承诺' } } }
    const props = {
      sessionId: SESSION, t: translate(zh), prepareDraft, manageProject, openSession, legacyProject, autoTarget,
      useInput: (get: (snapshot: { draft: string }) => string) => get({ draft }),
      useSessions: (get: (snapshot: typeof sessions) => string) => get(sessions),
      useResource: (address: string) => {
        if (address === directoryAddress(SESSION)) return { status: 'live', value: current }
        if (address.startsWith('dsh-resource://eidolon-board/')) return { status: 'live', value: {
          state: 'ready', versions: [], layout: { revision: 0, items: [] },
        } }
        if (address.startsWith('dsh-resource://eidolon-artifacts/')) {
          return { status: 'live', value: { state: 'ready', occurrences: [], more: false } }
        }
        if (address.startsWith('dsh-resource://eidolon-review/')) return samples()
        if (address.startsWith('dsh-resource://eidolon-history/')) return { status: 'live', value: { state: 'ready', versions: [
          { commitId: 'd0438f52-8a60-4801-bd81-9201c56cd681', title: '售后质检', kind: 'report-end', taskId: 'handover',
            runId: 'report-' + commitId, version: 1, status: 'done', created: '2026-01-02T00:00:00Z', archived: false },
          { commitId, title: '售后质检', kind: 'plan', version: 2, created: '2026-01-01T00:00:00Z', archived: false },
        ] } }
        return read(address)
      },
      useProjection: () => null,
      useTabInfo: () => ({ tab: { visible: true, navigation: {
        revision: 1, params: pinned && { sessionId: SESSION, training: { projectId: pinned.projectId, plan: true, version: 1 } },
      } } }),
    } as ComponentProps<typeof TrainingTab>
    act(() => { root.render(<TrainingTab {...props} />) })
    if (!pinned && container.textContent?.includes(zh.canvasProjects)) click(zh.canvasProjects)
    return { read, openSession, prepareDraft, manageProject, legacyProject, samples }
  }

  it('opens the only active linked project without asking for another click or changing the draft', () => {
    const single = { ...workspace, projects: [{ ...routing, archived: true }, support] }
    const { prepareDraft, read } = show(single, '')
    expect(read).toHaveBeenLastCalledWith(trainingAddress(SESSION, '[null,null]', undefined, support))
    expect(container.textContent).toContain(zh.defaultHint)
    expect(container.textContent).not.toContain(zh.chooseTarget)
    expect(container.textContent).not.toContain(zh.destinationSet)
    click(support.title)
    click(zh.manageLinks)
    expect(container.textContent).toContain(zh.autoLinkHint)
    expect(prepareDraft).not.toHaveBeenCalled()
    show(workspace, '')
    expect(container.textContent).toContain(zh.chooseHint)
    expect(container.textContent).toContain(zh.chooseTarget)
    expect(container.textContent).not.toContain(zh.defaultHint)
    show(single, projectReference(routing))
    expect(container.textContent).toContain(zh.targetExpired)
    expect(container.textContent).toContain(zh.replaceTarget)
    expect(container.textContent).not.toContain(zh.defaultHint)
  })

  it('keeps manual selection available when the composer cannot apply a default project', () => {
    const { prepareDraft } = show({ ...workspace, projects: [support] }, '', undefined, false, false)
    expect(container.textContent).toContain(zh.chooseHint)
    click(zh.chooseTarget)
    expect(prepareDraft).toHaveBeenCalledWith('', undefined, support)
  })

  it('offers discussion on an empty workspace and keeps project drafts explicit', () => {
    const empty = show({ ...workspace, projects: [] }, '')
    expect(container.textContent).toContain(zh.firstProject)
    expect(container.textContent).toContain(zh.discussHint)
    expect(container.textContent).not.toContain(zh.projectRecord)
    expect(empty.read).not.toHaveBeenCalled()
    click(zh.prepare)
    expect(empty.prepareDraft).toHaveBeenCalledWith(zh.preparePrompt)
    expect(empty.manageProject).not.toHaveBeenCalled()

    const choosing = show(workspace, '')
    expect(container.textContent).toContain(zh.pickProject)
    expect(choosing.read).not.toHaveBeenCalled()
    click(support.title)
    expect(choosing.prepareDraft).not.toHaveBeenCalled()
    expect(container.textContent).toContain(zh.chooseHint)
    expect(container.textContent).not.toContain(zh.manageLinks)
    click(zh.prepare)
    expect(choosing.prepareDraft).toHaveBeenCalledWith(zh.preparePrompt, undefined, support)
    show()
    expect(container.textContent).toContain(zh.selectedHint)
    expect(container.textContent).toContain(zh.destinationSet)
    show(workspace, projectReference(routing))
    expect(container.textContent).toContain(zh.switchHint)
    expect(container.textContent).not.toContain(zh.chooseHint)
  })

  it('only opens excerpts on demand and drops them on close or revision change without composing chat', () => {
    const { samples, prepareDraft } = show(workspace, projectReference(support), undefined, true)
    expect(samples).not.toHaveBeenCalled()
    click(zh.inspectLabels)
    expect(samples).not.toHaveBeenCalled()
    click(zh.learningShow)
    expect(container.textContent).toContain('Visible on demand')
    expect(container.textContent).toContain(zh.learningDifferent)
    click(zh.learningHide)
    expect(container.textContent).not.toContain('Visible on demand')
    click(zh.learningShow)
    const updated = { ...support, revision: support.revision + 1 }
    const next = show({ ...workspace, projects: [updated] }, projectReference(updated), undefined, true)
    expect(next.samples).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain('Visible on demand')
    expect(prepareDraft).not.toHaveBeenCalled()
  })

  it('opens linked sessions only on confirmation and keeps the draft target while browsing other projects and versions', () => {
    const { read, openSession, prepareDraft } = show()
    expect(container.textContent).not.toContain('定义退款承诺')
    expect(container.textContent).not.toContain(zh.manageLinks)
    click(support.title)
    expect(container.textContent).toContain('定义退款承诺')
    click(zh.previewSession)
    expect(openSession).not.toHaveBeenCalled()
    click(zh.switchSession, page.current?.document)
    expect(openSession).toHaveBeenCalledWith(OTHER, support)
    click(routing.title)
    expect(container.textContent).not.toContain('定义退款承诺')
    expect(container.textContent).toContain('本次写入 · 售后质检')
    expect(prepareDraft).not.toHaveBeenCalled()
    click(zh.replaceTarget)
    expect(prepareDraft).toHaveBeenLastCalledWith('', undefined, routing)
    click(zh.versions)
    const report = page.current?.document.querySelector('button[title="report-' + commitId + '"]')
    expect(report?.textContent).toContain('评测结果 · handover · 第 1 版 · …2d7eda25 · 已完成')
    expect(report?.textContent).not.toContain('report-' + commitId)
    click('更新方案 · 第 2 版', page.current?.document)
    expect(read).toHaveBeenLastCalledWith(trainingAddress(SESSION, '[null,null]', undefined, { ...routing, commitId }))
    expect(container.textContent).toContain(zh.pinnedVersion)
    expect(container.textContent).not.toContain(zh.replaceTarget)
  })

  it('names the exact relationship and sends the displayed workspace and revision only after confirmation', async () => {
    const { manageProject } = show()
    click(support.title)
    click(zh.manageLinks)
    click(zh.unlink)
    expect(page.current?.document.body.textContent).toContain('售后质检')
    click(zh.cancel, page.current?.document)
    expect(manageProject).not.toHaveBeenCalled()
    click(zh.unlink)
    await act(async () => { click(zh.unlink, page.current?.document) })
    expect(manageProject).toHaveBeenCalledWith({
      action: 'unlink', sessionId: SESSION, workspaceId: workspace.workspaceId, projectId: support.projectId, revision: support.revision,
    }, expect.any(AbortSignal))
    expect(page.current?.document.body.textContent).toContain(zh.conflict)
  })

  it('inspects only on demand and transfers the reviewed decisions after explicit naming', async () => {
    const { manageProject, legacyProject, prepareDraft } = show()
    click(support.title)
    click(zh.manageLinks)
    expect(legacyProject).not.toHaveBeenCalled()
    await act(async () => { click(zh.importRecord) })
    const doc = page.current!.document
    expect(legacyProject).toHaveBeenCalledWith({ workspaceId: workspace.workspaceId, sessionId: SESSION }, expect.any(AbortSignal))
    expect(manageProject).not.toHaveBeenCalled()
    const input = doc.querySelector('[role="dialog"] input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, 'Imported')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await act(async () => { click(zh.importAction, doc) })
    expect(manageProject).toHaveBeenCalledWith({
      action: 'import', sessionId: SESSION, workspaceId: workspace.workspaceId, mode: 'decisions', title: 'Imported',
      source: { sourceId: 'a'.repeat(64), digest: 'b'.repeat(64) },
    }, expect.any(AbortSignal))
    expect(prepareDraft).not.toHaveBeenCalled()
  })

  it('compares exactly two frozen versions and cites only a published report in a different linked project', async () => {
    const { manageProject, read, prepareDraft } = show()
    click(zh.versions)
    const doc = page.current!.document
    click(zh.compareVersions, doc)
    expect(read).toHaveBeenCalledWith(expect.stringContaining('/commit/' + commitId))
    expect(read).toHaveBeenCalledWith(expect.stringContaining('/commit/d0438f52-8a60-4801-bd81-9201c56cd681'))
    expect(manageProject).not.toHaveBeenCalled()
    click(zh.compareBack, doc)
    click(zh.citeVersion, doc)
    const [source, target] = doc.querySelectorAll('select')
    expect(source!.options).toHaveLength(1)
    expect(target!.options).toHaveLength(2)
    act(() => {
      target!.value = routing.projectId
      target!.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () => { click(zh.citeSave, doc) })
    expect(manageProject).toHaveBeenCalledWith({
      action: 'reference', sessionId: SESSION, workspaceId: workspace.workspaceId, projectId: routing.projectId, revision: routing.revision,
      sourceRevision: support.revision, reference: { sourceId: support.projectId, sourceCommit: source!.value, purpose: 'review' },
    }, expect.any(AbortSignal))
    expect(prepareDraft).not.toHaveBeenCalled()
  })

  it('leaves a removed or ambiguous destination unselected and does not fall back from a missing result', () => {
    const { read } = show({ ...workspace, projects: [routing] }, projectReference(support), support)
    expect(read).not.toHaveBeenCalled()
    expect(container.textContent).toContain(zh.targetExpired)
    expect(container.textContent).toContain(zh.mismatch)
    expect(draftTarget(projectReference(routing) + '\n' + projectReference(support))).toBe('')
    expect(draftTarget('projectRevision=4')).toBe('')
    expect(draftTarget('仅讨论')).toBeUndefined()
  })

  it('retains the commit when opening a specific run inside a historical project', async () => {
    const controller = new AbortController()
    const snapshot = vi.fn(async () => empty)
    const source = new TrainingResources({ snapshot }, connection())
    const target = { ...firstTarget, projectId: support.projectId }
    const address = trainingAddress(SESSION, 'test', target, { ...support, commitId })
    const stream = source.open(address, controller)[Symbol.asyncIterator]()
    await stream.next()
    expect(snapshot).toHaveBeenCalledWith({ sessionId: SESSION, ...target, commitId }, expect.any(AbortSignal))
    for (const malformed of [address + '/extra', address.replace(commitId, 'unknown')]) {
      const rejected = source.open(malformed, controller)[Symbol.asyncIterator]()
      expect((await rejected.next()).value).toEqual({ ok: true, value: { state: 'unavailable' } })
    }
    expect(snapshot).toHaveBeenCalledOnce()
    controller.abort()
    expect((await stream.next()).done).toBe(true)
  })

  it('binds history to the exact project and the pinned commit, and releases directory observation', async () => {
    const controller = new AbortController()
    const session = { sessionId: SESSION }
    const snapshot = vi.fn(async () => empty)
    const source = new TrainingResources({ snapshot }, connection())
    const address = trainingAddress(SESSION, 'test', undefined, { ...support, commitId })
    const stream = source.open(address, controller)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toEqual(empty)
    expect(snapshot).toHaveBeenCalledWith({ ...session, projectId: support.projectId, commitId }, expect.any(AbortSignal))
    const followProjects = vi.fn(() => ({
      send() {}, end() {}, dispose() {},
      async *[Symbol.asyncIterator]() { yield workspace },
    }))
    const generation = connection()
    const directory = new ProjectDirectory({ followProjects }, generation)
    const updates = directory.open(directoryAddress(SESSION), controller)[Symbol.asyncIterator]()
    expect((await updates.next()).value).toEqual({ ok: true, value: workspace })
    generation.set({ id: 2, host: { home: '/other' } })
    expect((await updates.next()).value).toEqual({ ok: true, value: { state: 'disconnected' } })
    expect((await updates.next()).value).toEqual({ ok: true, value: workspace })
    generation.set(undefined)
    expect((await updates.next()).value).toEqual({ ok: true, value: { state: 'disconnected' } })
    controller.abort()
    expect((await updates.next()).done).toBe(true)
    expect((await stream.next()).done).toBe(true)
    expect(generation.listeners.size).toBe(0)
  })
})

describe('Training page', () => {
  it('keeps the latest reported step visible while inspecting the first loss sample', () => {
    const show = (step: number) => {
      const curve = { total: 1528, points: [{ step: 1, loss: 5.7 }, { step, loss: 0.34 }] }
      renderTab(() => live({ ...ready, selected: { ...latest, curve } }))
    }
    show(53)
    const slider = container.querySelector<HTMLInputElement>('input[type=range]')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '0')
      slider.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(container.textContent).toContain('历史采样 · 第 1 / 1528 步')
    expect(container.textContent).toContain('最新采样 · 第 53 / 1528 步')
    show(166)
    expect(container.textContent).toContain('批次损失 5.7')
    expect(container.textContent).toContain('最新采样 · 第 166 / 1528 步')
    expect(slider.getAttribute('aria-description')).toBe('最新采样 · 第 166 / 1528 步')
    click(zh.trainingLatest)
    expect(container.textContent).not.toContain('历史采样')
    expect(container.textContent).toContain('第 166 / 1528 步')
    expect(container.textContent).toContain('批次损失 0.34')
    expect(slider.hasAttribute('aria-description')).toBe(false)
  })

  it('distinguishes pending, disconnected, unreachable, empty, loading and retryable failure states', () => {
    renderTab(() => ({ status: 'loading', value: undefined, failure: undefined }))
    expect(container.querySelector('[role=status]')?.getAttribute('aria-label')).toBe(zh.loading)
    renderTab(() => live({ state: 'empty' }))
    expect(container.textContent).toContain(zh.emptyHint)
    renderTab(() => live({ state: 'ready', project: ready.project, runs: [] }))
    expect(container.textContent).toContain(zh.noRuns)
    renderTab(() => live({ state: 'forbidden' }))
    expect(container.textContent).toContain(zh.forbidden)
    expect(container.textContent).not.toContain(ready.project.goal)
    const refresh = renderTab(() => live({ state: 'unavailable' }))
    click(zh.retry)
    expect(refresh).toHaveBeenCalledOnce()
    renderTab(() => live({ state: 'disconnected' }))
    expect(container.textContent).toContain(zh.disconnected)
    expect(container.querySelector('button')?.disabled).toBe(true)
    const pending = { ...ready.runs[0], status: 'pending' as const, minutes: 6, memoryGiB: 4, gpus: 0 }
    renderTab(() => live({ ...ready, selected: pending }))
    expect(container.textContent).toContain(zh.pendingHint)
    expect(container.textContent).not.toContain(zh.queued)
    renderTab(() => live({ ...ready, selected: { ...pending, stage: 'unreachable' } }))
    expect(container.textContent).toContain(zh.unreachable)
    expect(container.textContent).not.toContain(zh.disconnected)
  })

  it('honors repeated historical navigation and refuses foreign, removed and reused run identities', () => {
    const params = { sessionId: SESSION, training: firstTarget }
    const read = vi.fn((address: string) => live(address.endsWith('/run-1') ? previous : { ...ready, selected: latest }))
    renderTab(read, { params })
    expect(container.textContent).toContain('Original brief')
    click(zh.current)
    expect(container.textContent).toContain(ready.project.goal)
    renderTab(read, { params, revision: 2 })
    expect(container.textContent).toContain('Original brief')
    read.mockClear()
    renderTab(read, { params, sessionId: OTHER })
    expect(read).not.toHaveBeenCalled()
    expect(container.textContent).toContain(zh.mismatch)
    renderTab(() => live({ ...previous, project: { ...previous.project, id: 'b'.repeat(64) as EidolonTrainingProjectId } }), { params, directory: '/moved' })
    expect(container.textContent).toContain(zh.mismatch)
    expect(container.textContent).not.toContain('Original brief')
    renderTab(() => live({ state: 'mismatch' }), { params })
    expect(container.textContent).toContain(zh.mismatch)
    renderTab(() => live({ ...ready, runs: [] }), { revision: 3, params: { sessionId: SESSION, training: { projectId, version: 3 } } })
    expect(container.textContent).toContain(zh.noVersionRun)
    expect(container.textContent).toContain(ready.project.goal)
  })

  it('opens different evidence for the same run and retains native tab keyboard navigation', () => {
    const read = vi.fn(() => live(previous))
    const open = (focus: string, revision: number) => renderTab(read, {
      revision, params: { sessionId: SESSION, training: { ...firstTarget, focus } },
    })
    const selected = () => container.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]')!
    open('experiments', 1)
    expect(selected().textContent).toBe(zh.sectionExperiments)
    expect(container.textContent).not.toContain(zh.showErrors)
    const address = read.mock.calls[0]
    open('evaluation', 2)
    expect(read.mock.calls.at(-1)).toEqual(address)
    expect(selected().textContent).toBe(zh.sectionEvaluation)
    expect(selected().getAttribute('aria-controls')).toBe(container.querySelector('[role="tabpanel"]')?.id)
    expect(container.textContent).toContain(zh.showErrors)
    expect(container.textContent).not.toContain(zh.quoteReport)
    act(() => { selected().dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })) })
    expect(document.activeElement).toBe(selected())
    expect(selected().textContent).toBe(zh.sectionOverview)
    expect(container.textContent).toContain(previous.project.goal)
    open('invalid', 3)
    expect(container.textContent).toContain(zh.mismatch)
  })

  it('keeps scores on their own brief and never attaches an older experiment to the latest result', () => {
    const read = (address: string) => live(address.endsWith('/run-1') ? previous : { ...ready, selected: historical })
    renderTab(read)
    expect(container.textContent).not.toContain('误报率 8%')
    expect(container.textContent).toContain(zh.noVersionRun)
    click(zh.openRun)
    expect(container.textContent).toContain(previous.project.goal)
    click(zh.sectionEvaluation)
    expect(container.textContent).toContain('误报率 8%')
  })

  it('pairs comparable scores and drafts an independent check only for a registered, pending assessment', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const teacher = { model: 'teacher/v1', sourceDigest: 'a'.repeat(64), callDigest: 'b'.repeat(64) }
    const learning = { ...teacher, gate: { field: 'status', falsePositive: 'paid', maxErrors: 5 } }
    const score = (errors: number, value: number, verdict: 'missed' | 'unclear') => ({
      rows: 89, of: 89, errors, value, metric: 'wrong' as const, verdict,
      limits: [{ isMain: true, metric: 'wrong' as const, max: 5, value, verdict }],
    })
    const selected = { ...historical, acceptance: score(8, 9, 'missed'), baseline: score(3, 3.4, 'unclear') }
    const record = { ...previous, project: { ...previous.project, latestVersion: 1 }, selected, learning }
    const options = { prepareDraft, params: { sessionId: SESSION, training: { ...firstTarget, focus: 'evaluation' } } }
    renderTab(() => live(record), options)
    expect(container.querySelector('section strong')?.textContent).toMatchInlineSnapshot('"错误率比基线高 5.6 个百分点"')
    expect(container.textContent).toContain('9%（8/89）')
    expect(container.textContent).toContain('3.4%（3/89）')
    expect(container.textContent).toContain('上限 5%')
    expect(container.textContent).toContain('这份记录中的内部验收只衡量与教师标注的一致性。若已复测，请在「独立复测」卡片查看结果。')
    renderTab(() => live(record), { ...options, lang: en })
    expect(container.textContent).toContain('Internal acceptance in this record measures only agreement with teacher labels.')
    expect(container.textContent).toContain('If you ran an independent evaluation, see the Independent evaluation card for results.')
    renderTab(() => live(record), options)
    expect(prepareDraft).not.toHaveBeenCalled()
    click(zh.checkVerification)
    expect(prepareDraft.mock.calls[0]?.[0]).toContain('单独授权')
    click(zh.quoteReport)
    expect(prepareDraft.mock.calls[1]?.[1]).toMatchObject({ ...firstTarget, quote: expect.stringContaining('8/89') })
    const baseline = { ...selected.baseline, of: 88 }
    renderTab(() => live({ ...record, selected: { ...selected, baseline }, learning: teacher }), options)
    expect(container.textContent).not.toContain('个百分点')
    expect(container.textContent).toContain(zh.learningUnregistered)
    expect(container.textContent).not.toContain(zh.checkVerification)
  })

  it('separates teacher review, internal agreement and a blocked independent evaluation', () => {
    const draft = vi.fn<PrepareDraft>(() => 'added')
    const teacher = { model: 'teacher/v1', sourceDigest: 'a'.repeat(64), callDigest: 'b'.repeat(64) }
    renderTab(() => live({ ...ready, learning: teacher, runs: [] }), { prepareDraft: draft })
    click(zh.inspectLabels)
    click(zh.learningAllow)
    expect(draft.mock.calls[0]?.[0]).toContain('第 3 版')
    expect(container.textContent).toContain(zh.learningReview)
    expect(container.textContent).toContain(zh.learningNoColumn)
    expect(container.textContent).not.toContain(zh.learningAccepted)
    const learning = {
      ...teacher, gate: { field: 'status', falsePositive: 'paid', maxErrors: 0 },
      review: { decision: 'accept', reason: 'Examples checked', sampleSize: 3 },
      evaluation: {
        run: 'run-1', weights: 'c'.repeat(64), inference: 'd'.repeat(64), scoring: 'e'.repeat(64),
        matched: 100, rows: 36, whole: { baseline: 21, candidate: 11 }, fields: [{ field: 'status', baseline: 21, candidate: 11 }],
        critical: { eligible: 24, baseline: 3, candidate: 5 }, verdict: 'blocked',
      },
    } as const
    const selected = { ...historical, acceptance: { ...historical.acceptance!, limits: [], verdict: 'met' as const } }
    renderTab(() => live({ ...previous, selected, learning }))
    expect(container.textContent).toContain(zh.learningAccepted)
    click(zh.sectionOverview)
    expect(container.textContent).toContain(zh.regression)
    click(zh.viewEvaluation)
    const text = container.textContent ?? ''
    for (const label of [zh.independentAssessment, zh.learningBlocked, zh.learningEvidence,
      zh.learningInternal, '内部验收 · 达标']) expect(text).toContain(label)
    expect(text).not.toContain('综合判定')
    expect(container.querySelector('table strong')?.textContent).toBe('5')
  })

  it('distinguishes missing references, matches and disagreement coverage in a rejected teacher batch', () => {
    const teacher = {
      model: 'teacher/v2', sourceDigest: 'a'.repeat(64), callDigest: 'b'.repeat(64), current: 'prior', inputSource: 'Public cases v2',
    }
    const show = (compared: number, disagreements: number) => {
      const learning = { ...teacher, comparison: { compared, disagreements } }
      renderTab(() => live({ ...ready, learning, runs: [] }))
      click(zh.sectionData)
      return container.textContent ?? ''
    }
    expect(show(0, 0)).toContain('30 条缺少对照值')
    expect(container.textContent).not.toContain('0 条分歧')
    expect(show(30, 0)).toContain('0 条分歧')
    expect(container.textContent).not.toContain(zh.learningPriority)
    expect(show(28, 14)).toContain('2 条缺少对照值')
    const learning = {
      ...teacher, comparison: { compared: 28, disagreements: 14 },
      review: { decision: 'reject', reason: 'Review needed', sampleSize: 3, sampledDisagreements: 2 },
    } as const
    renderTab(() => live({ ...previous, learning }))
    for (const value of [teacher.inputSource, teacher.model, zh.learningRejected, zh.learningPriority,
      '14 条分歧', '抽取 3 条，其中 2 条有分歧', 'Review needed']) expect(container.textContent).toContain(value)
    expect(container.textContent).not.toContain(zh.learningAccepted)
  })

  it('combines only the sole matching condition with the main measure', () => {
    const main = { metric: 'miss', value: 8, verdict: 'missed' } as const
    const limit = { ...main, max: 5, isMain: true }
    const display = (limits: NonNullable<EidolonTrainingRunDetail['acceptance']>['limits']) => {
      const acceptance = { ...main, rows: 100, errors: 8, of: 100, limits }
      renderTab(() => live({ ...ready, selected: { ...latest, version: ready.project.version, status: 'done', acceptance } }))
      return container.textContent ?? ''
    }
    const compact = display([limit])
    expect(compact.match(/漏判率/gu)).toHaveLength(1)
    expect(compact.match(/未达标/gu)).toHaveLength(1)
    expect(compact).toContain('上限 5%')
    expect(display([{ ...limit, isMain: false }])).toContain('漏判率 8% · 上限 5%')
    expect(display([{ ...limit, value: 9 }])).toContain('漏判率 9% · 上限 5%')
    expect(display([limit, { ...limit, metric: 'manual', isMain: false }])).toContain('漏判率 8% · 上限 5%')
  })

  it('selects the matching brief for a historical run and resets on directory changes', () => {
    const read = vi.fn((address: string) => live(address.endsWith('/run-1') ? previous : { ...ready, selected: latest }))
    const refresh = renderTab(read)
    expect(container.textContent).toContain('已用 0 秒')
    expect(container.textContent).toContain('最新任务书 · 第 3 版')
    expect(container.textContent).toContain('run-2 · 第 2 版')
    click('run-2')
    click('run-1', page.current?.document)
    expect(container.textContent).toContain('run-1 · 第 1 版')
    expect(container.textContent).toContain('时限 9 分钟')
    expect(container.textContent).toContain('时限 7 分钟')
    expect(container.textContent).toContain('历史任务书 · 第 1 版')
    expect(container.textContent).not.toContain(ready.project.goal)
    click(zh.sectionEvaluation)
    expect(container.textContent).toContain('0%（0/90）')
    expect(container.textContent).toContain('综合判定 · 未达标')
    expect(container.textContent).toContain('误报率 8% · 上限 5%')
    expect(container.textContent).toContain(zh.unmeasured)
    expect(container.textContent).toContain(zh.baseline)
    expect(container.textContent).not.toContain('0/0')
    click(zh.refresh)
    expect(refresh).toHaveBeenCalledWith(trainingAddress(SESSION, JSON.stringify(['/first', null]), firstTarget))
    renderTab(read, { directory: '/second', lang: en })
    expect(read).toHaveBeenLastCalledWith(trainingAddress(SESSION, JSON.stringify(['/second', null])))
    expect(container.textContent).toContain('Training')
    expect(container.textContent).not.toContain('run-1')
    renderTab(read, { sessionId: OTHER, visible: false })
    expect(container.textContent).toBe('')
    renderTab(read, { sessionId: OTHER })
    expect(read).toHaveBeenLastCalledWith(trainingAddress(OTHER, JSON.stringify(['/first', null])))
  })
})

function observable<T>(value: T) {
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => value,
    subscribe(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn) } },
    set(next: T) { value = next; for (const fn of listeners) fn() },
    listeners,
  }
}

const connection = () => observable<ConnectionGeneration | undefined>({ id: 1, host: { home: '/home' } })
const empty = { ok: true, value: { state: 'empty' } } as const

const first = 'input_check' as EidolonWorkId
const next = 'review' as EidolonWorkId
const plan: EidolonPlan = {
  revision: 3, projectId, goal: 'Compare current results',
  items: [
    {
      id: first, version: 2, title: 'Check the inputs', question: 'Which inputs changed?', why: 'Detect drift',
      unit: 'row', files: ['private.csv'], criteria: 'Check each revision', method: 'Audit', model: 'Existing model',
      deliverable: 'data', selected: false, status: 'proposed', missing: [], dependsOn: [],
    },
    {
      id: next, version: 1, title: 'Compare results', question: 'Does this match?', criteria: 'Same references',
      unit: 'example', files: [], deliverable: 'baseline', selected: true, status: 'blocked', missing: ['files'], dependsOn: [first],
    },
    {
      id: first, version: 1, title: 'Original check', question: 'What changed?', unit: 'case', files: [],
      criteria: 'Count differences', deliverable: 'baseline', selected: false, status: 'done', missing: [], dependsOn: [],
      report: {
        run: 'report-1', rows: 12_007, kept: 12_002, duplicates: 2, conflicts: 2, missing: 1, reloaded: true,
        compared: 12_002, correct: 11_402, wrong: 600, volume: 'vol', path: 'path', indexPath: 'index.jsonl', digest: 'digest',
      },
    },
  ],
}
const currentPlan = { state: 'empty', plan } as const

const localVersion: SavedProposal = {
  proposalId: '00000000-0000-4000-8000-000000000001' as SavedProposal['proposalId'],
  versionId: '00000000-0000-4000-8000-000000000002' as SavedProposal['versionId'],
  operationId: '00000000-0000-4000-8000-000000000003' as SavedProposal['operationId'],
  revision: 1, parent: null, choices: { scenario: 'replyRewrite', method: 'dpo', locked: ['method'] },
  created: '2026-12-01T14:00:00Z',
}

describe('Playground', () => {
  it('previews the exact discussion summary with evidence requirements and no inherited approvals', () => {
    const t = translate(zh) as ComponentProps<typeof Preferences>['t']
    const summary = proposalPrompt(t, localVersion)
    expect(summary).toContain('第 1 版探索方案')
    expect(summary).toContain(zh.dpoHint)
    expect(summary).toContain(zh.proposalPermissions)
    expect(summary).toContain('不要查询本机目录、SQLite、服务或环境变量')
    expect(summary).not.toMatch(/projectId=|eidolonProposal=|[a-f0-9-]{36}/u)
    expect(proposalChip(t, localVersion).ref).toBe('\n[proposal:' + localVersion.versionId + ']\n' + summary + '\n')
    const evaluation = proposalPrompt(t, { ...localVersion, choices: { ...localVersion.choices, stage: 'compare' } })
    expect(evaluation).not.toContain(zh.dpoHint)
    expect(evaluation).toContain(zh.proposalSignalevaluation)
  })

  it.each([zh.exploreScenario, zh.exploreMethod])('saves the same local version from %s after explicit review', async label => {
    const open = vi.fn()
    const save = vi.fn<ProposalEditor['save']>().mockResolvedValue({ state: 'ready', version: localVersion })
    const preview = vi.fn<ProposalEditor['preview']>().mockResolvedValue({
      state: 'ready', clientReady: true, assessment: { signal: 'preferences', issues: ['verifyMaterial', 'verifySite'], next: ['prepare'] },
    })
    const prepareDraft = vi.fn<PrepareDraft>()
    const editor = { preview, open, save, cite: vi.fn() }
    const props = { t: translate(zh), prepareDraft, beginExploration: () => ({ ...blankExploration(), proposal: editor }) } as ComponentProps<typeof Preferences>
    const dialog = () => page.current!.document.querySelector<HTMLElement>('[role=dialog]')!
    const choose = async (name: string) => act(async () => { click(name, dialog()) })
    act(() => { root.render(<Preferences {...props} />) })
    click(label)
    const scenarioFirst = label === zh.exploreScenario
    await choose(scenarioFirst ? zh.replyRewrite : zh.dpo)
    await choose(scenarioFirst ? zh.exploreAlternatives : zh.exploreUseCases)
    await choose(scenarioFirst ? zh.dpo : zh.replyRewrite)
    await act(async () => { [...dialog().querySelectorAll('label')].find(row => row.textContent === '锁定方法')!.click() })
    expect(dialog().textContent).toContain(zh.proposalIssueverifySite)
    expect(dialog().textContent).toContain(zh.proposalReady)
    await choose(zh.proposalSave)
    expect(save).not.toHaveBeenCalled()
    expect(dialog().textContent).toContain(zh.proposalScope)
    await choose(zh.proposalConfirm)
    expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ revision: 0, choices: localVersion.choices }), expect.anything())
    expect(open).toHaveBeenCalledWith(localVersion)
    expect(prepareDraft).not.toHaveBeenCalled()
    expect(dialog()).toBeNull()
  })

  it.each(['save', 'concurrent', 'revoked'])('checks the review against live membership and the original head on %s', async scenario => {
    const citation = { turnSeq: 1, messageSeq: 2, messageId: 'request' }
    const operationId = crypto.randomUUID() as SavedProposal['operationId']
    const next = { ...localVersion, revision: 2, parent: localVersion.versionId, operationId,
      versionId: crypto.randomUUID() as SavedProposal['versionId'], choices: { ...localVersion.choices, method: 'sft' } }
    const preview = vi.fn<ProposalEditor['preview']>().mockResolvedValue({
      state: 'ready', clientReady: true, assessment: { signal: 'demonstrations', issues: ['verifyMaterial'], next: [] },
    })
    const save = vi.fn<ProposalEditor['save']>().mockResolvedValue({ state: 'ready', version: next })
    const editor = { preview, save, open: vi.fn(), cite: vi.fn() }
    const openProposal = vi.fn()
    const render = (versions: SavedProposal[]) => {
      const props = Object.assign({} as ComponentProps<typeof ProposalSuggestion>, {
        t: translate(zh), sessionId: SESSION, node: { data: { versionId: localVersion.versionId, operationId, patch: { method: 'sft' }, citation } },
        beginExploration: () => ({ ...blankExploration(), proposal: editor }), openProposal,
        useResource: () => ({ status: 'live', value: { state: 'ready', versions } }),
      })
      act(() => { root.render(<ProposalSuggestion {...props} />) })
    }
    render([localVersion])
    const dialog = () => page.current!.document.querySelector<HTMLElement>('[role=dialog]')!
    const choose = async (name: string) => act(async () => { click(name, dialog()) })
    await act(async () => { click('预览 AI 修改') })
    expect(dialog().textContent).toContain(zh.dpo)
    expect(dialog().textContent).toContain(zh.sft)
    await choose(zh.cancel)
    expect(save).not.toHaveBeenCalled()
    await act(async () => { click('预览 AI 修改') })
    await choose(zh.proposalConfirm)
    expect(save).not.toHaveBeenCalled()
    await act(async () => { dialog().querySelector<HTMLInputElement>('input[type=checkbox]')!.click() })
    if (scenario === 'revoked') {
      render([])
      expect(dialog()).toBeNull()
      expect(container.textContent).toBe(zh.proposalBlocked)
      expect(save).not.toHaveBeenCalled()
      return
    }
    if (scenario === 'concurrent') {
      const other = { ...next, choices: { method: 'orpo' }, operationId: localVersion.operationId }
      render([other, localVersion])
      expect(dialog().textContent).toContain(zh.proposalStale)
      expect(dialog().textContent).toContain(zh.orpo)
      await choose(zh.proposalConfirm)
      expect(save).not.toHaveBeenCalled()
      return
    }
    await choose(zh.proposalConfirm)
    expect(save.mock.calls[0]![0]).toEqual({
      revision: 1, proposalId: localVersion.proposalId, operationId, choices: next.choices, confirmedLocks: ['method'],
    })
    expect(editor.open).toHaveBeenCalledWith(next, citation)
    render([next, localVersion])
    click('查看已保存的第 2 版')
    expect(openProposal).toHaveBeenCalledWith(next, citation)
    expect(save).toHaveBeenCalledOnce()
  })

  it.each([['zh', zh], ['en', en]] as const)('keeps the %s proposal actions directly accessible beside the branch shortcut', async (_, copy) => {
    const preview = vi.fn<ProposalEditor['preview']>().mockResolvedValue({
      state: 'ready', clientReady: false, assessment: { signal: 'preferences', issues: [], next: [] },
    })
    const editor = { preview, save: vi.fn(), open: vi.fn(), cite: vi.fn<ProposalEditor['cite']>().mockReturnValue('added') }
    const props = { t: translate(copy), beginExploration: () => ({ ...blankExploration(), proposal: editor }), prepareDraft: vi.fn() } as ComponentProps<typeof Preferences>
    act(() => { root.render(<ProposalControls {...props} version={localVersion} versions={[localVersion]} />) })
    const actions = [...container.querySelectorAll('button')]
    expect(actions.map(button => button.getAttribute('aria-label') ?? button.textContent)).toEqual([
      copy.proposalAsk, copy.proposalCite, copy.proposalEdit, copy.proposalBranch,
    ])
    click(copy.proposalAsk)
    click(copy.proposalCite)
    expect(editor.cite.mock.calls).toEqual([[props.t, localVersion, true], [props.t, localVersion]])
    await act(async () => { actions.at(-1)!.click() })
    const dialog = page.current!.document.querySelector('[role=dialog]')!
    expect(dialog.textContent).toContain(copy.proposalSave)
    expect(editor.save).not.toHaveBeenCalled()
  })

  it('requires consent to change a locked version and forks without overwriting another window', async () => {
    const preview = vi.fn<ProposalEditor['preview']>().mockResolvedValue({
      state: 'ready', clientReady: false, assessment: { signal: 'demonstrations', issues: ['verifySite'], next: [] },
    })
    const save = vi.fn<ProposalEditor['save']>().mockResolvedValueOnce({ state: 'conflict' })
      .mockResolvedValueOnce({ state: 'unavailable' }).mockResolvedValueOnce({ state: 'ready', version: localVersion })
    const editor = { preview, save, open: vi.fn(), cite: vi.fn() }
    const props = { t: translate(zh), beginExploration: () => ({ ...blankExploration(), proposal: editor }), prepareDraft: vi.fn() } as ComponentProps<typeof Preferences>
    act(() => { root.render(<ProposalControls {...props} version={localVersion} versions={[localVersion]} />) })
    const dialog = () => page.current!.document.querySelector<HTMLElement>('[role=dialog]')!
    const choose = async (name: string) => act(async () => { click(name, dialog()) })
    await act(async () => { click(zh.proposalEdit) })
    await act(async () => { [...dialog().querySelectorAll('label')].find(row => row.textContent === '锁定方法')!.click() })
    await choose(zh.sft)
    await choose(zh.proposalReview)
    expect(dialog().textContent).toContain(zh.dpo)
    expect(dialog().textContent).toContain(zh.sft)
    await choose(zh.proposalConfirm)
    expect(save).not.toHaveBeenCalled()
    await act(async () => { dialog().querySelector<HTMLInputElement>('input[type=checkbox]')!.click() })
    await choose(zh.proposalConfirm)
    expect(save.mock.calls[0]![0]).toMatchObject({ proposalId: localVersion.proposalId, revision: 1, confirmedLocks: ['method'] })
    expect(dialog().textContent).toContain(zh.proposalConflict)
    const other: SavedProposal = { ...localVersion, revision: 2, choices: { method: 'orpo' } }
    act(() => { root.render(<ProposalControls {...props} version={localVersion} versions={[other, localVersion]} />) })
    expect(dialog().textContent).toContain(zh.dpo)
    expect(dialog().textContent).toContain(zh.sft)
    expect(dialog().textContent).toContain(zh.orpo)
    await choose(zh.proposalFork)
    expect(save.mock.calls[1]![0]).toMatchObject({ revision: 0, derivedFrom: localVersion.versionId })
    expect(save.mock.calls[1]![0].operationId).not.toBe(save.mock.calls[0]![0].operationId)
    expect(dialog().textContent).toContain(zh.proposalUnavailable)
    await choose(zh.proposalFork)
    expect(save.mock.calls[2]![0]).toEqual(save.mock.calls[1]![0])
    expect(editor.open).toHaveBeenCalledOnce()
  })
  it('drafts the same scoped preferences from either direction without changing projects', () => {
    const prepareDraft = vi.fn<PrepareDraft>().mockReturnValue('added')
    const openWorkspace = vi.fn()
    const props = { t: translate(zh), sessionId: SESSION, prepareDraft, openWorkspace, beginExploration: blankExploration } as ComponentProps<typeof TrainingHero>
    const modal = () => page.current!.document.querySelector<HTMLElement>('[role=dialog]')!
    const choose = (name: string) => click(name, modal())
    const fill = (selector: string, value: string) => {
      const input = modal().querySelector<HTMLInputElement>(selector)!
      const view = input.ownerDocument.defaultView!
      act(() => {
        Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
        input.dispatchEvent(new view.Event('input', { bubbles: true }))
      })
    }
    act(() => { root.render(<TrainingHero {...props} />) })
    click(zh.start)
    click(zh.exploreMethod, page.current!.document)
    choose(zh.dpo)
    choose(zh.exploreUseCases)
    expect(modal().textContent).toContain(zh.dpoHint)
    expect(modal().textContent!.indexOf(zh.replyRewrite)).toBeLessThan(modal().textContent!.indexOf(zh.refundPromise))
    choose(zh.refundPromise)
    const methodLock = [...modal().querySelectorAll('label')].find(row => row.textContent === '锁定方法')!
    act(() => { methodLock.click() })
    choose(zh.exploreAlternatives)
    expect([...modal().querySelectorAll('button')].find(node => node.textContent?.startsWith(zh.sft))?.disabled).toBe(true)
    fill('input[list]', 'LoRA')
    expect(prepareDraft).not.toHaveBeenCalled()
    choose(zh.addPreferences)
    expect(prepareDraft.mock.calls[0]?.[0]).toMatchInlineSnapshot(`
      "请保留以下偏好，先核实所需条件。有冲突请和我确认，暂不执行。
      场景 · 退款承诺抽取
      方法 · 直接偏好优化（DPO） · 已锁定，修改前请先征得我同意
      参数更新 · LoRA"
    `)
    expect(openWorkspace).not.toHaveBeenCalled()

    renderTab(() => live({ state: 'empty' }), { prepareDraft })
    click(zh.exploreScenario)
    fill('input[type=search]', '退款')
    expect(modal().textContent).toContain(zh.refundPolicy)
    expect(modal().textContent).not.toContain(zh.generation)
    choose(zh.refundPromise)
    choose(zh.exploreAlternatives)
    choose(zh.dpo)
    act(() => { [...modal().querySelectorAll('label')].find(row => row.textContent === '锁定方法')!.click() })
    fill('input[list]', 'LoRA')
    choose(zh.addPreferences)
    expect(prepareDraft).toHaveBeenCalledTimes(2)
    expect(prepareDraft.mock.calls[1]?.[0]).toEqual(prepareDraft.mock.calls[0]?.[0])
    renderTab(() => live({ state: 'empty' }), {
      prepareDraft, beginExploration: () => ({
        ...blankExploration(),
        previous: { scenario: 'refundPromise', method: 'dpo', updates: 'lora', locked: ['method'] },
      }),
    })
    click(zh.exploreScenario)
    expect(modal().querySelector<HTMLInputElement>('input[list]')!.value).toBe('LoRA')
    fill('input[type=search]', '根据门店时序预估每日订单量')
    expect(modal().textContent).toContain(zh.exploreEmpty)
    choose(zh.exploreCustom)
    const stage = modal().querySelector('select')!
    act(() => {
      stage.value = 'compare'
      stage.dispatchEvent(new stage.ownerDocument.defaultView!.Event('change', { bubbles: true }))
    })
    expect(modal().textContent).toContain(zh.exploreEval)
    expect(modal().textContent).not.toContain(zh.dpoHint)
    choose(zh.addPreferences)
    const custom = prepareDraft.mock.calls[2]?.[0]
    expect(custom).toContain('根据门店时序预估每日订单量')
    expect(custom).toContain(zh.dpo)
    expect(custom).toContain(zh.exploreEval)
    expect(custom).not.toContain(zh.refundPromise)
  })

  it('can cancel exploration before drafting and cancel a native append preview without submitting', () => {
    const confirm = vi.fn(() => 'added' as const)
    const prepareDraft = vi.fn<PrepareDraft>(prompt => ({ prompt, confirm }))
    renderTab(() => live({ state: 'empty' }), { prepareDraft, lang: en })
    const choose = (name: string) => click(name, page.current!.document)
    click(en.exploreMethod)
    choose(en.dpo)
    choose(en.cancel)
    expect(prepareDraft).not.toHaveBeenCalled()
    click(en.exploreScenario)
    choose(en.forecast)
    choose(en.addPreferences)
    expect(prepareDraft.mock.calls[0]?.[0]).toBe(en.preferencePrompt + '\nScenario · ' + en.forecast)
    choose(en.cancel)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('offers six localized draft starts and opens the workspace independently', () => {
    const openWorkspace = vi.fn()
    const prepareDraft = vi.fn<PrepareDraft>().mockReturnValue('added')
    const props = { t: translate(zh), sessionId: SESSION, prepareDraft, openWorkspace } as ComponentProps<typeof TrainingHero>
    act(() => { root.render(<TrainingHero {...props} />) })
    const entries = [
      [zh.define, zh.definePrompt], [zh.prepare, zh.preparePrompt], [zh.compare, zh.comparePrompt],
      [zh.improve, zh.improvePrompt], [zh.reproduce, zh.reproducePrompt], [zh.deliver, zh.deliverPrompt],
    ] as const
    for (const [label, prompt] of entries) {
      click(zh.start)
      click(label, page.current?.document)
      expect(prepareDraft).toHaveBeenLastCalledWith(prompt)
    }
    expect(openWorkspace).not.toHaveBeenCalled()
    click(zh.start)
    click(zh.openPlayground, page.current?.document)
    expect(openWorkspace).toHaveBeenCalledOnce()
    expect(prepareDraft).toHaveBeenCalledTimes(6)
  })

  it('keeps scope edits through a refresh, previews only ids and resets them on revision changes', () => {
    const confirm = vi.fn(() => 'added' as const)
    const prepareDraft = vi.fn<PrepareDraft>(prompt => ({ prompt, confirm }))
    const read = () => live(structuredClone(currentPlan))
    renderTab(read, { prepareDraft })
    expect(container.textContent).toContain('Detect drift')
    expect(container.textContent).toContain('需要 Check the inputs')
    expect(container.textContent).toContain('待补充 · 源文件')
    const boxes = () => [...container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
    expect(boxes()).toHaveLength(2)
    act(() => { for (const box of boxes()) box.click() })
    expect(prepareDraft).not.toHaveBeenCalled()
    renderTab(read, { prepareDraft })
    expect(boxes().map(box => box.checked)).toEqual([true, false])
    expect(container.textContent).toContain(zh.willSelect)
    expect(container.textContent).toContain(zh.willRemove)
    click(zh.previewScope)
    const [prompt] = prepareDraft.mock.calls[0]!
    expect(prompt).toMatchInlineSnapshot(`
      "请只更新第 3 版方案的选择，保留以下任务编号和版本，取消其余选择。如版本已变，请先和我核对。仅更新方案，不执行、不训练、不发布。
      input_check · 第 2 版"
    `)
    click(zh.cancel, page.current?.document)
    expect(confirm).not.toHaveBeenCalled()
    click(zh.previewScope)
    click(zh.append, page.current?.document)
    expect(confirm).toHaveBeenCalledOnce()
    renderTab(() => live({ state: 'empty', plan: { ...plan, revision: 4 } }), { prepareDraft })
    expect(boxes().map(box => box.checked)).toEqual([false, true])
    expect(container.textContent).not.toContain(zh.willSelect)
  })

  it('keeps the task report ahead of technical details and previews its latest aggregate only', () => {
    const item = plan.items[2]!
    const latest = { ...plan, items: [item] }
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const params = { sessionId: SESSION, training: { projectId, itemId: first, version: 1, focus: 'data' } }
    renderTab(() => live({ state: 'empty', plan: latest }), { prepareDraft, params })
    const record = container.querySelector('article')!
    expect(record.querySelector('h3')?.textContent).toBe(item.title)
    expect(record.querySelector('strong')?.textContent).toContain('600 / 12,002')
    expect(record.querySelector('details[open]')).toBeNull()
    expect(record.querySelector('summary')?.textContent).not.toContain(item.id)
    expect(prepareDraft).not.toHaveBeenCalled()
    click(zh.analyzeReport)
    expect(prepareDraft.mock.calls[0]?.[1]).toMatchObject({ revision: latest.revision, projectId, quote: expect.stringContaining(item.id) })
    renderTab(() => live(currentPlan), { prepareDraft, params })
    expect(container.textContent).not.toContain(zh.analyzeReport)
  })

  it('shows the exact historical result and refuses a replaced plan or version', () => {
    const read = () => live(currentPlan)
    const params = { sessionId: SESSION, training: { projectId, itemId: first, version: 1 } }
    renderTab(read, { params })
    expect(container.textContent).toContain('Original check')
    expect(container.textContent).toContain('600 / 12,002 条与参考不一致（5.0%）')
    expect(container.textContent).toContain('与参考一致 11,402 条')
    expect(container.textContent).toContain('index.jsonl')
    expect(container.querySelector('input[type=checkbox]')).toBeNull()
    expect(container.textContent).not.toContain('Check the inputs')
    const item = plan.items[2]!
    renderTab(() => live({ ...currentPlan, plan: { ...plan, items: [
      { ...item, report: { ...item.report!, wrong: 0, correct: 0, compared: 0, kept: 0, rows: 5 } },
    ] } }), { params, lang: en })
    expect(container.textContent).toContain(en.unmeasured)
    expect(container.textContent).not.toContain('%')
    renderTab(read, { revision: 2, params: { sessionId: SESSION, training: { projectId, plan: true, version: 2 } } })
    expect(container.textContent).toContain('无法打开第 2 版方案')
    expect(container.textContent).not.toContain(plan.goal)
    click(zh.current)
    expect(container.textContent).toContain(plan.goal)
    renderTab(read, { revision: 3, params: { sessionId: SESSION, training: { ...params.training, runId: 'run-1' } } })
    expect(container.textContent).toContain(zh.mismatch)
  })

  it('watches report jobs without any classifier project and sends only project identity to the Host', async () => {
    const snapshot = vi.fn(async () => ({ ok: true, value: currentPlan } as const))
    const source = new TrainingResources({ snapshot }, connection())
    const controller = new AbortController()
    const address = trainingAddress(SESSION, 'scope', { projectId, itemId: first, version: 2 })
    const roster = observable<JobsSnapshot>({ rows: {}, observed: {} })
    const dispose = source.watch({ state: roster, watchRows: () => () => {} })
    const stream = source.open(address, controller)[Symbol.asyncIterator]()
    await stream.next()
    expect(snapshot).toHaveBeenCalledWith({ sessionId: SESSION, projectId }, expect.any(AbortSignal))
    const job: JobView = { id: 'report-1' as JobView['id'], kind: 'report', label: 'Report', startedAt: 5,
      status: 'running', output: { total: 0, earliest: 0 } }
    const update = stream.next()
    roster.set({ rows: { [SESSION]: [job] }, observed: {} })
    await update
    expect(snapshot).toHaveBeenCalledTimes(2)
    source.refreshFromChat(SESSION, { projectId, version: 3, plan: true })
    await stream.next()
    expect(snapshot).toHaveBeenCalledTimes(3)
    controller.abort()
    await stream.next()
    expect(roster.listeners.size).toBe(0)
    dispose()
  })
})

describe('Training resource', () => {
  it('drops late results after a disconnect, refreshes after reconnect and releases on close', async () => {
    const generation = connection()
    const result = Promise.withResolvers<RemoteResult<EidolonTrainingSnapshot>>()
    const snapshot = vi.fn(async () => empty as RemoteResult<EidolonTrainingSnapshot>).mockImplementationOnce(() => result.promise)
    const source = new TrainingResources({ snapshot }, generation)
    const controller = new AbortController()
    const stream = source.open(trainingAddress(SESSION, 'scope', firstTarget), controller)[Symbol.asyncIterator]()
    const first = stream.next()
    generation.set(undefined)
    result.resolve({ ok: true, value: ready })
    expect((await first).value).toEqual({ ok: true, value: { state: 'disconnected' } })
    generation.set({ id: 2, host: { home: '/new-home' } })
    expect((await stream.next()).value).toEqual(empty)
    expect(snapshot).toHaveBeenLastCalledWith({ sessionId: SESSION, ...firstTarget }, expect.any(AbortSignal))
    controller.abort()
    expect((await stream.next()).done).toBe(true)
    expect(generation.listeners.size).toBe(0)
  })

  it('clears stale snapshots on a permission denial and observes Jobs only for authorized projects', async () => {
    const error = new RemoteError('remote-access/denied', 'private', { action: 'eidolonTraining/snapshot', reason: 'no-allow' })
    const snapshot = vi.fn(async (): Promise<RemoteResult<EidolonTrainingSnapshot>> => ({ ok: false, error }))
      .mockResolvedValueOnce({ ok: true, value: ready })
    const source = new TrainingResources({ snapshot }, connection())
    const address = trainingAddress(SESSION, 'scope')
    const controller = new AbortController()
    const release = vi.fn()
    const watchRows = vi.fn(() => release)
    const dispose = source.watch({ state: observable<JobsSnapshot>({ rows: {}, observed: {} }), watchRows })
    const stream = source.open(address, controller)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toEqual({ ok: true, value: ready })
    expect(watchRows).toHaveBeenCalledWith(SESSION)
    source.refresh(address)
    expect((await stream.next()).value).toEqual({ ok: true, value: { state: 'forbidden' } })
    expect(release).toHaveBeenCalledOnce()
    dispose()
    controller.abort()
    await stream.next()
  })

  it('rereads only on matching training job changes or when chat reopens this Session', async () => {
    const generation = connection()
    const snapshot = vi.fn(async () => ({ ok: true, value: ready } as const))
    const source = new TrainingResources({ snapshot }, generation)
    const controller = new AbortController()
    const address = trainingAddress(SESSION, 'scope')
    const stream = source.open(address, controller)[Symbol.asyncIterator]()
    const roster = observable<JobsSnapshot>({ rows: {}, observed: {} })
    const release = vi.fn()
    const dispose = source.watch({ state: roster, watchRows: () => release })
    await stream.next()
    const job: JobView = { id: 'training-7' as JobView['id'], kind: 'training', label: 'Training', startedAt: 5,
      status: 'running', output: { total: 0, earliest: 0 } }
    const change = stream.next()
    roster.set({ rows: { [OTHER]: [job], [SESSION]: [{ ...job, kind: 'bash' }] }, observed: {} })
    source.refreshFromChat(OTHER)
    await Promise.resolve()
    expect(snapshot).toHaveBeenCalledOnce()
    roster.set({ rows: { [SESSION]: [job] }, observed: {} })
    await change
    const next = stream.next()
    roster.set({ rows: { [SESSION]: [{ ...job, progress: 'private log line' }] }, observed: {} })
    await next
    expect(snapshot).toHaveBeenCalledTimes(3)
    expect(snapshot).toHaveBeenLastCalledWith({ sessionId: SESSION }, expect.any(AbortSignal))
    dispose()
    expect(release).toHaveBeenCalledOnce()
    expect(roster.listeners.size).toBe(0)
    source.refreshFromChat(SESSION)
    await stream.next()
    expect(snapshot).toHaveBeenCalledTimes(4)
    controller.abort()
    await stream.next()
  })
})

describe('Self-test review', () => {
  const sample = (row: number) => ({ row, input: 'Sensitive input', right: 'Original label', model: 'Wrong guess', confidence: 0.4 })
  const errorsPage = (offset: number) => ({
    state: 'ready' as const, total: 11, offset,
    rows: offset ? [sample(86)] : Array.from({ length: 10 }, (_, n) => sample(n + 3)),
  })

  it('loads only after a click, pages, previews, retries and never copies examples to a draft', async () => {
    const readPage = vi.fn((address: string) => ({
      status: 'live' as const, failure: undefined, value: errorsPage(address.endsWith('/10') ? 10 : 0),
    }))
    const append = vi.fn<AppendFeedback>().mockResolvedValueOnce('blocked').mockResolvedValue('added')
    const params = { sessionId: SESSION, training: firstTarget }
    renderTab(() => live(previous), { params, page: readPage, append })
    click(zh.sectionEvaluation)
    expect(readPage).not.toHaveBeenCalled()
    click(zh.showErrors)
    expect(readPage).toHaveBeenLastCalledWith(errorsAddress(SESSION, firstTarget, 0))
    expect(container.textContent).toContain('置信度 40%')
    const pick = () => { act(() => { container.querySelector<HTMLInputElement>('input[type=checkbox]')?.click() }) }
    pick()
    click(zh.next)
    expect(readPage).toHaveBeenLastCalledWith(errorsAddress(SESSION, firstTarget, 10))
    pick()
    expect(container.textContent).toContain('源表第 3, 86 条')
    const box = container.querySelector('textarea')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(box, '分开处理撤回的请求')
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(append).not.toHaveBeenCalled()
    await act(async () => { click(zh.append) })
    expect(container.textContent).toContain(zh.draftBlocked)
    expect(box.value).toBe('分开处理撤回的请求')
    await act(async () => { click(zh.append) })
    const { target, offset, prompt, selected } = append.mock.calls[1]![0]
    expect(selected).toEqual([{ row: 3, offset: 0 }, { row: 86, offset: 10 }])
    expect(target).toEqual(firstTarget)
    expect(offset).toEqual(10)
    expect(prompt).toMatchInlineSnapshot(`
      "请核对第 1 版任务书的 run-1 自测错例（源表第 3, 86 条，不含表头）。我的纠正建议是
      分开处理撤回的请求
      请先和我确认下一版规则，或另存一份修正后的数据。保留原表，训练前请先征求确认。"
    `)
    for (const secret of ['Sensitive input', 'Original label', 'Wrong guess', '/first', projectId]) {
      expect(prompt).not.toContain(secret)
    }
    expect(container.textContent).toContain(zh.added)
    click(zh.append)
    expect(append).toHaveBeenCalledTimes(2)
    renderTab(() => ({ ...live(previous), status: 'failed' }), { params, page: readPage, append })
    expect(container.textContent).not.toContain('Sensitive input')
    expect(container.textContent).not.toContain(zh.showErrors)
  })

  it('binds temporary pages to the run and cancels an abandoned read', async () => {
    const pending = Promise.withResolvers<RemoteResult<ResourceProtocolMap['eidolon-training-errors']>>()
    const read = vi.fn(() => pending.promise)
    const pages = new ErrorPages({ selfTestErrors: read })
    const controller = new AbortController()
    const stream = pages.open(errorsAddress(SESSION, firstTarget, 10), controller)[Symbol.asyncIterator]()
    const frame = stream.next()
    expect(read).toHaveBeenCalledWith({ sessionId: SESSION, ...firstTarget, offset: 10 }, controller.signal)
    controller.abort()
    pending.resolve({ ok: true, value: errorsPage(10) })
    expect((await frame).done).toBe(true)
  })

  it('appends through the published Conversation input even with its editor unmounted, never against a replaced Session', async () => {
    const lib = await pageModule()
    const ctx = new Context()
    const generation = connection()
    const mounted = observable<SessionId | undefined>(SESSION)
    const held = observable({ status: 'live', value: errorsPage(0) })
    const directory = observable({ status: 'live', value: workspace })
    const scope = observable<{ status: 'live'; value: View['value'] }>({ status: 'live', value: currentPlan })
    const selfTestErrors = vi.fn(async ({ offset }: { offset: number }):
      Promise<RemoteResult<ResourceProtocolMap['eidolon-training-errors']>> => ({ ok: true, value: errorsPage(offset) }))
    const session = {
      ...observable({ openState: 'open', sessionId: SESSION, removed: false, subagent: null }),
      sessionId: SESSION, projections: { faceOf: () => observable(undefined) },
    }
    const current = { ctx, sessionId: SESSION, session, eventSource: observable({ entries: [] }) }
    let binding: typeof current | undefined = current
    const noop = () => () => {}
    const publication: ArtifactOccurrence = {
      target: { ...firstTarget, projectId: support.projectId },
      resultSeq: 7 as ArtifactOccurrence['resultSeq'], callSeq: 6 as ArtifactOccurrence['callSeq'],
      turnSeq: 1 as ArtifactOccurrence['turnSeq'], callId: 'score' as ArtifactOccurrence['callId'],
      commitId: '00000000-0000-4000-8000-000000000001' as ArtifactOccurrence['commitId'], kinds: ['evaluation'],
    }
    const artifacts = vi.fn(async () => ({ ok: true, value: { state: 'ready', page: { entries: [publication] } } }))
    const runEnd = '00000000-0000-4000-8000-000000000002'
    const history = vi.fn(async () => ({ ok: true, value: { state: 'ready', versions: [
      { kind: 'end', runId: firstTarget.runId, status: 'done', commitId: runEnd },
      { kind: 'submitted', runId: firstTarget.runId, commitId: publication.commitId },
    ] } }))
    ctx.provide('remote', {
      eidolonTraining: { selfTestErrors, history, projects: () => ({ ok: true, value: directory.getSnapshot().value }) },
    })
    const proposals = observable({ status: 'live', value: { state: 'ready', versions: [localVersion] } })
    ctx.provide('resources', { source: (address: string) => address.startsWith('dsh-resource://eidolon-board/') ? proposals
      : address === directoryAddress(SESSION) ? directory : address === 'scope' ? scope : held })
    let fullscreen = false
    const exitFullscreen = vi.fn(() => { fullscreen = false })
    ctx.provide('sidebarRight', { mounted, isFullscreen: () => fullscreen, exitFullscreen })
    ctx.provide('sessions', {
      sessionOf: () => session, binding: () => binding, retainInfo: () => observable({ retainedBy: { mainView: 1 } }),
      subagentAddress: () => undefined, retain: () => ({ release() {} }),
      list: observable({ byId: {} }),
    })
    ctx.provide('slots', { registerFactory: noop, inject: noop, subscribe: noop, entries: () => [] })
    ctx.provide('uiSession', { provide: noop })
    ctx.provide('locale', { register: noop, bind: () => String, subscribe: noop })
    ctx.provide('configForms', { get: () => undefined, developerTools: { enabled: observable(false) } })
    try {
      lib.apply(ctx, { maxConcurrentFileUploads: observable(1) } as unknown as Parameters<typeof lib.apply>[1])
      await vi.waitFor(() => { expect(ctx.get('conversation')).toBeDefined() })
      const input = ctx.get('conversation')!.input
      const editor = input.for(ctx)
      const prepare = draftFor(ctx, SESSION, generation)
      const drafts = new ExplorationDrafts(ctx, generation)
      const beginExploration = () => drafts.open(SESSION)
      const hero = { t: translate(zh), sessionId: SESSION, prepareDraft: prepare, openWorkspace: vi.fn(), beginExploration } as ComponentProps<typeof TrainingHero>
      const dialog = () => page.current!.document.querySelector<HTMLElement>('[role=dialog]')!
      const choose = (label: string) => click(label, dialog())
      act(() => { root.render(<TrainingHero {...hero} />) })
      click(zh.start)
      click(zh.exploreMethod, page.current!.document)
      choose(zh.dpo)
      act(() => { [...dialog().querySelectorAll('label')].find(row => row.textContent === '锁定方法')!.click() })
      choose(zh.exploreUseCases)
      choose(zh.refundPromise)
      choose(zh.addPreferences)
      const original = editor.state.getSnapshot().draft
      expect(original).toContain(zh.refundPromise)
      const chosen: ExplorationEdit['previous'] = { scenario: 'refundPromise', method: 'dpo', locked: ['method'] }
      expect(beginExploration()?.previous).toEqual(chosen)
      renderTab(() => live({ state: 'empty' }), { prepareDraft: prepare, beginExploration })
      click(zh.exploreScenario)
      expect(dialog().textContent).toContain(zh.dpoHint)
      expect(dialog().querySelector<HTMLInputElement>('input[type=checkbox]:checked')).not.toBeNull()
      choose(zh.classification)
      choose(zh.addPreferences)
      choose(zh.cancel)
      expect(editor.state.getSnapshot().draft).toBe(original)
      expect(beginExploration()?.previous).toEqual(chosen)
      click(zh.exploreScenario)
      choose(zh.classification)
      choose(zh.addPreferences)
      choose(zh.append)
      expect(editor.state.getSnapshot().draft).toContain(original)
      expect(beginExploration()?.previous).toEqual({ ...chosen, scenario: 'classification' })
      const outgoing = beginExploration()!
      mounted.set(OTHER)
      expect(beginExploration()).toBeUndefined()
      expect(outgoing.append(chosen, original, prepare)).toBe('draftBlocked')
      mounted.set(SESSION)
      const staleEdit = beginExploration()!.append(chosen, 'Change pending', prepare)
      if (typeof staleEdit === 'string') throw new Error('Missing exploration preview')
      editor.setDraft('Existing text')
      expect(staleEdit.confirm()).toBe('draftBlocked')
      expect(editor.state.getSnapshot().draft).toBe('Existing text')
      expect(beginExploration()?.previous).toEqual({})
      editor.setDraft('')
      expect(beginExploration()?.previous).toEqual({})
      editor.setDraft(original)
      expect(beginExploration()?.previous).toEqual({})
      const select = (project: PlaygroundProject) => {
        const preview = prepare('', undefined, project)
        if (typeof preview === 'string') throw new Error('Missing project preview')
        return preview
      }
      const readBoard = vi.fn(async () => ({ ok: true, value: proposals.getSnapshot().value }))
      Object.assign(ctx.remote, { eidolonBoard: { board: readBoard, artifacts } })
      const format = ctx.locale.bind('eidolonTraining')
      const chip = proposalChip(format, localVersion)
      const codec = proposalSource(ctx, generation).codec!
      const cite = () => {
        const prompt = beginExploration()!.proposal!.cite(format, localVersion)
        if (typeof prompt === 'string') throw new Error(prompt)
        return prompt
      }
      editor.setDraft('保留原稿。')
      fullscreen = true
      const superseded = cite()
      editor.setDraft('草稿已更新。')
      expect(superseded.confirm()).toEqual('draftBlocked')
      expect(fullscreen).toBe(true)
      const existing = editor.state.getSnapshot()
      const previewVersion = cite()
      expect(previewVersion.prompt).not.toContain(localVersion.versionId)
      expect(previewVersion.confirm()).toBe('added')
      expect(fullscreen).toBe(false)
      const citedProposal = editor.state.getSnapshot()
      expect(citedProposal.draft).toContain(existing.draft)
      expect(citedProposal.occurrences).toMatchObject([chip])
      expect(ordinaryDraft(citedProposal)).toBe(false)
      const request = new AbortController().signal
      expect(await codec.serialize(chip.ref, request)).toBe(chip.ref)
      expect(readBoard).toHaveBeenCalledWith({ sessionId: SESSION }, request)
      const updated = { ...localVersion, versionId: crypto.randomUUID() as SavedProposal['versionId'], revision: 2 }
      proposals.set({ status: 'live', value: { state: 'ready', versions: [updated, localVersion] } })
      expect(await codec.serialize(chip.ref, request)).toBe(chip.ref)
      editor.setDraft('把方法改成 SFT。')
      proposals.set({ status: 'live', value: { state: 'ready', versions: [localVersion] } })
      const revision = beginExploration()!.proposal!.cite(format, localVersion, true)
      if (typeof revision === 'string') throw new Error(revision)
      expect(revision.prompt).toBe(proposalPrompt(format, localVersion, true))
      expect(revision.confirm()).toBe('added')
      const revisionRef = proposalChip(format, localVersion, true).ref
      expect(await codec.serialize(revisionRef, request)).toBe(revisionRef)
      proposals.set({ status: 'live', value: { state: 'ready', versions: [updated, localVersion] } })
      await expect(codec.serialize(revisionRef, request)).rejects.toThrow()
      expect(editor.state.getSnapshot().draft).toContain('把方法改成 SFT。')
      proposals.set({ status: 'live', value: { state: 'ready', versions: [] } })
      await expect(codec.serialize(revisionRef, request)).rejects.toThrow()
      editor.setDraft('只核对规则。')
      const preview = select(support)
      expect(editor.state.getSnapshot().draft).toBe('只核对规则。')
      expect(preview.confirm()).toBe('added')
      expect(editor.state.getSnapshot().draft).toBe(projectReference(support) + ' 只核对规则。')
      expect(editor.state.getSnapshot().occurrences).toMatchObject([projectChip(support)])
      const source = projectSource(ctx, generation)
      const signal = new AbortController().signal
      const ref = projectReference(support)
      expect(await source.codec?.serialize(ref, signal)).toBe(ref)
      const attachment = 'sheet' as Parameters<typeof editor.addAttachments>[0][number]
      expect(editor.addAttachments([attachment])).toBe(true)
      const evidence = { projectId, revision: plan.revision, address: 'scope', quote: '数据质量报告 · 第 1 版，共 10 条' }
      const previewQuote = prepare(zh.analyzeQuestion, evidence)
      if (typeof previewQuote === 'string') throw new Error('Missing quote preview')
      expect(editor.state.getSnapshot().draft).not.toContain(evidence.quote)
      scope.set({ status: 'live', value: structuredClone(currentPlan) })
      fullscreen = true
      expect(previewQuote.confirm()).toBe('added')
      expect(fullscreen).toBe(false)
      const reviewed = editor.state.getSnapshot()
      expect(reviewed.draft).toContain(evidence.quote)
      expect(reviewed.draft).toContain(zh.analyzeQuestion)
      expect(reviewed.draft).toContain('只核对规则。')
      expect(draftTarget(reviewed.draft)).toBe(ref)
      expect(reviewed.attachmentIds).toEqual([attachment])
      expect(prepare('', evidence)).toBe('duplicate')
      editor.setDraft('')
      const linkedPlan = { ...plan, projectId: support.projectId }
      scope.set({ status: 'live', value: { state: 'empty', plan: linkedPlan } })
      const item = linkedPlan.items[2]!
      const t = translate(zh) as ComponentProps<typeof ReportReference>['t']
      act(() => { root.render(<ReportReference t={t} plan={linkedPlan} item={item} address="scope"
        prepareDraft={(text, selection) => prepare(text, selection, support)} />) })
      click(zh.analyzeReport)
      const popup = page.current!.document
      const info = popup.querySelector('details')
      expect(info?.open).toBe(false)
      expect(info?.textContent).toContain(support.projectId)
      expect(info?.textContent).toContain(item.id)
      expect(popup.body.textContent).toContain('本轮默认仅讨论')
      expect(popup.body.textContent).toContain(projectChip(support).label)
      expect(popup.body.textContent).toContain('12002')
      click(zh.append, popup)
      const quoted = editor.state.getSnapshot()
      expect(quoted.draft).toContain(support.projectId)
      expect(quoted.draft).toContain(item.id)
      expect(quoted.draft).toContain(zh.analyzeQuestion)
      expect(draftTarget(quoted.draft)).toBeUndefined()
      const operation = { projectId: support.projectId, address: 'scope', version: 1, runId: 'run-1', scoring: undefined }
      editor.setDraft(artifactReference(publication, 'evaluation'))
      expect(prepare('Try the model', operation, support)).toBe('finishDiscussion')
      scope.set({ status: 'live', value: { ...ready, project: { ...ready.project, id: support.projectId, version: 1 }, selected: historical } })
      editor.setDraft('My existing notes')
      const trial = () => {
        const preview = prepare('Try the model', operation, support)
        if (typeof preview === 'string') throw new Error('Expected a trial preview')
        return preview
      }
      const staleTrial = trial()
      editor.setDraft('Edited notes')
      expect(staleTrial.confirm()).toBe('draftBlocked')
      const revokedTrial = trial()
      directory.set({ status: 'live', value: { ...workspace, projects: [] } })
      expect(revokedTrial.confirm()).toBe('draftBlocked')
      directory.set({ status: 'live', value: workspace })
      expect(editor.state.getSnapshot().draft).toEqual('Edited notes')
      const automatic = draftFor(ctx, SESSION, generation, () => support)('Try a preview', operation, support)
      if (typeof automatic === 'string') throw new Error('Expected an automatic project preview')
      expect(automatic.marker).toBeUndefined()
      expect(automatic.confirm()).toBe('added')
      expect(editor.state.getSnapshot().draft).toEqual('Edited notes\nTry a preview')
      editor.setDraft('Edited notes')
      expect(trial().confirm()).toBe('added')
      expect(editor.state.getSnapshot().draft).toContain('Edited notes\nTry the model')
      expect(draftTarget(editor.state.getSnapshot().draft)).toBe(ref)
      scope.set({ status: 'live', value: currentPlan })
      editor.removeAttachment(attachment)
      editor.setDraft('只核对规则。')
      expect(select(support).confirm()).toBe('added')
      const result = projectRule.match(ref, 0, { read: () => undefined })
      expect(result?.data).toEqual({ projectId: support.projectId, revision: support.revision })
      expect(projectRule.match(ref, 1, { read: () => undefined })).toBeUndefined()
      const stale = select(routing)
      directory.set({ status: 'live', value: { ...workspace, projects: [support, { ...routing, revision: 4 }] } })
      expect(stale.confirm()).toBe('draftBlocked')
      expect(editor.state.getSnapshot().draft).toBe(projectReference(support) + ' 只核对规则。')
      const replace = select({ ...routing, revision: 4 })
      expect(replace.replacing).toBe(true)
      expect(replace.confirm()).toBe('added')
      await expect(source.codec?.serialize(ref, signal)).rejects.toThrow()
      expect(editor.state.getSnapshot().draft).toBe(projectReference({ ...routing, revision: 4 }) + ' 只核对规则。')
      editor.setDraft('')
      fullscreen = true
      expect(prepare(zh.definePrompt)).toBe('added')
      expect(fullscreen).toBe(false)
      expect(editor.state.getSnapshot().draft).toBe(zh.definePrompt)
      expect(prepare(zh.definePrompt)).toBe('duplicate')
      editor.setDraft('First draft')
      const pending = prepare(zh.preparePrompt)
      expect(editor.state.getSnapshot().draft).toBe('First draft')
      if (typeof pending === 'string') throw new Error('No append preview')
      editor.setDraft('Edited before confirming')
      expect(pending.confirm()).toBe('added')
      expect(editor.state.getSnapshot().draft).toBe('Edited before confirming\n' + zh.preparePrompt)
      const changed = prepare(zh.comparePrompt)
      if (typeof changed === 'string') throw new Error('No selection preview')
      binding = { ...current }
      expect(changed.confirm()).toBe('draftBlocked')
      binding = current
      const selection = { projectId, revision: plan.revision, address: 'scope' }
      const refreshed = prepare('Select first item', selection)
      const outdated = prepare('Remove every selection', selection)
      if (typeof refreshed === 'string' || typeof outdated === 'string') throw new Error('No plan preview')
      scope.set({ status: 'live', value: structuredClone(currentPlan) })
      expect(refreshed.confirm()).toBe('added')
      scope.set({ status: 'live', value: { ...currentPlan, plan: { ...plan, revision: plan.revision + 1 } } })
      expect(outdated.confirm()).toBe('draftBlocked')
      expect(editor.state.getSnapshot().draft).not.toContain('Remove every selection')
      editor.setDraft('Existing draft')
      const add = feedbackFor(ctx, SESSION, generation)
      const correction = () => add({ prompt: 'Check these labels', target: { ...firstTarget, projectId: support.projectId },
        recordAddress: 'record', offset: 0, selected: [{ row: 3, offset: 0 }] })
      expect(editor.addAttachments([attachment])).toBe(true)
      expect(await correction()).toBe('feedbackNeedsProject')
      expect(select({ ...routing, revision: 4 }).confirm()).toBe('added')
      expect(await correction()).toBe('feedbackOtherProject')
      expect(selfTestErrors).not.toHaveBeenCalled()
      expect(editor.state.getSnapshot().draft).toBe(projectReference({ ...routing, revision: 4 }) + ' Existing draft')
      expect(select(support).confirm()).toBe('added')
      const switching = correction()
      expect(select({ ...routing, revision: 4 }).confirm()).toBe('added')
      expect(await switching).toBe('blocked')
      expect(editor.state.getSnapshot().draft).not.toContain('Check these labels')
      expect(select(support).confirm()).toBe('added')
      directory.set({ status: 'live', value: { ...workspace, projects: [{ ...support, revision: 5 }] } })
      expect(await correction()).toBe('targetExpired')
      directory.set({ status: 'live', value: workspace })
      expect(await correction()).toBe('added')
      expect(editor.state.getSnapshot().draft).toBe(ref + ' Existing draft\nCheck these labels')
      expect(editor.state.getSnapshot().attachmentIds).toEqual([attachment])
      editor.setDraft('Existing draft')
      let selected: PlaygroundProject | undefined = support
      directory.set({ status: 'live', value: { ...workspace, projects: [support] } })
      const autoAdd = feedbackFor(ctx, SESSION, generation, () => selected)
      const correctDefault = () => autoAdd({ prompt: 'Check these labels', target: { ...firstTarget, projectId: support.projectId },
        recordAddress: 'record', offset: 0, selected: [{ row: 3, offset: 0 }] })
      const beforeDiscussion = correctDefault()
      selected = undefined
      expect(await beforeDiscussion).toBe('blocked')
      expect(await correctDefault()).toBe('feedbackNeedsProject')
      expect(editor.state.getSnapshot().draft).toBe('Existing draft')
      selected = support
      expect(await correctDefault()).toBe('added')
      expect(editor.state.getSnapshot().draft).toBe('Existing draft\nCheck these labels')
      expect(editor.state.getSnapshot().attachmentIds).toEqual([attachment])
      directory.set({ status: 'live', value: workspace })
      editor.setDraft('Keep my question')
      const pinned = {
        origin: { project: support, occurrence: publication, kind: 'evaluation' as const },
        target: { ...firstTarget, projectId: support.projectId, commitId: publication.commitId },
        recordAddress: 'record', offset: 10, selected: [{ row: 3, offset: 0 }, { row: 86, offset: 10 }], prompt: zh.errorQuestion,
      }
      const { serialize, clipboardText } = errorSource(ctx, generation).codec!
      fullscreen = true
      expect(await add(pinned)).toBe('added')
      expect(fullscreen).toBe(false)
      expect(exitFullscreen).toHaveBeenCalledTimes(4)
      const first = editor.state.getSnapshot()
      expect(first.draft).toContain('Keep my question')
      expect(first.draft).toContain(zh.errorQuestion)
      expect(first.draft).not.toContain('Sensitive input')
      expect(first.attachmentIds).toEqual([attachment])
      expect(ordinaryDraft(first)).toBe(false)
      const line = await serialize(first.occurrences[0]!.ref, signal)
      expect(line).toContain('[self-test:rows:0.3,10.86]')
      expect(line).toContain('/evaluation]')
      expect(selfTestErrors).toHaveBeenLastCalledWith(expect.objectContaining({ commitId: runEnd }), signal)
      expect(line).not.toContain(support.projectId)
      expect(line).not.toContain('Sensitive input')
      expect(await add(pinned)).toBe('errorDuplicate')
      editor.setDraft('Target stays')
      expect(select(routing).confirm()).toBe('added')
      const manualTarget = draftTarget(editor.state.getSnapshot().draft)
      const examples = [sample(3), sample(86)]
      vi.stubGlobal('crypto', {})
      expect(await add({ ...pinned, examples })).toBe('excerptUnavailable')
      vi.stubGlobal('crypto', webcrypto)
      expect(await add({ ...pinned, examples })).toBe('added')
      const saved = editor.state.getSnapshot()
      expect(draftTarget(saved.draft)).toBe(manualTarget)
      const error = saved.occurrences.find(item => item.source === 'eidolon-self-test')!
      expect(JSON.stringify(saved)).not.toMatch(/Sensitive input|Original label|Wrong guess/u)
      expect(error.label).toBe('errorExcerptLabel')
      expect(clipboardText(error.ref)).toBe(line)
      const sent = await serialize(error.ref, signal)
      const excerptPreview = errorSummary(String, publication, pinned.selected, examples)
      expect(sent).toContain(excerptPreview.replaceAll('\n', '\n> '))
      expect(sent).toContain('[self-test:examples:0.3,10.86]')
      expect(sent).not.toContain(support.projectId)
      const revoked = { ...support, linkedSessionIds: [OTHER] }
      selfTestErrors.mockImplementationOnce(async () => {
        directory.set({ status: 'live', value: { ...workspace, projects: [routing, revoked] } })
        return { ok: true, value: errorsPage(0) }
      })
      await expect(serialize(error.ref, signal)).rejects.toThrow('errorExpired')
      await expect(serialize(error.ref, signal)).rejects.toThrow('errorExpired')
      expect(editor.state.getSnapshot()).toMatchObject({ draft: saved.draft, attachmentIds: [attachment] })
      expect(draftTarget(saved.draft)).toBe(manualTarget)
      directory.set({ status: 'live', value: workspace })
      const staleRead = serialize(error.ref, signal)
      generation.set({ id: 2, host: { home: '/other' } })
      await expect(staleRead).rejects.toThrow('errorExpired')
      expect(await serialize(error.ref, signal)).toContain('Sensitive input')
      selfTestErrors.mockResolvedValueOnce({ ok: true, value: { ...errorsPage(0), rows: [{ ...sample(3), model: 'changed' }] } })
      await expect(serialize(error.ref, signal)).rejects.toThrow()
      artifacts.mockResolvedValueOnce({ ok: true, value: { state: 'ready', page: { entries: [] } } })
      await expect(serialize(error.ref, signal)).rejects.toThrow()
      expect(editor.state.getSnapshot().draft).toBe(saved.draft)
      editor.setDraft(clipboardText(error.ref))
      expect(editor.state.getSnapshot().occurrences).toEqual([])
      await expect(serialize(error.ref, signal)).rejects.toThrow('errorExpired')
      editor.setDraft('Restored')
      const restored = { source: error.source, label: error.label, ref: error.ref, clipboardText: error.clipboardText }
      expect(editor.addReferences([restored])).toBe(true)
      expect(await serialize(error.ref, signal)).toBe(sent)
      selfTestErrors.mockResolvedValueOnce({ ok: true, value: { state: 'forbidden' } })
      await expect(serialize(error.ref, signal)).rejects.toThrow('errorExpired')
      expect(editor.state.getSnapshot().draft).not.toContain('Sensitive input')
      const previous = errorChip(String, publication, pinned.selected, examples, 'evaluation')
      editor.setDraft('Older draft')
      expect(editor.addReferences([previous])).toBe(true)
      expect(await serialize(previous.ref, signal)).toBe(sent)
      selfTestErrors.mockResolvedValueOnce({ ok: true, value: { state: 'mismatch' } })
      await expect(serialize(previous.ref, signal)).rejects.toThrow('errorExpired')
      editor.setDraft('Review the completed run')
      const run: ArtifactOccurrence = { ...publication, kinds: ['run'], assessment: 'independent' }
      expect(await add({ ...pinned, origin: { project: support, occurrence: run, kind: 'run', runEnd },
        target: { ...pinned.target, commitId: runEnd } })).toBe('added')
      const runRef = editor.state.getSnapshot().occurrences[0]!.ref
      const entry = { ok: true, value: { state: 'ready', page: { entries: [run] } } }
      artifacts.mockResolvedValueOnce(entry)
      expect(await serialize(runRef, signal)).toContain('/run]')
      expect(selfTestErrors).toHaveBeenLastCalledWith(expect.objectContaining({ commitId: runEnd }), signal)
      artifacts.mockResolvedValueOnce(entry)
      history.mockResolvedValueOnce({ ok: true, value: { state: 'ready', versions: [] } })
      await expect(serialize(runRef, signal)).rejects.toThrow()
      expect(editor.state.getSnapshot().occurrences[0]!.ref).toBe(runRef)
      editor.removeAttachment(attachment)
      editor.setDraft('Existing draft')
      const append = (prompt: string) => add({ prompt, target: firstTarget, recordAddress: 'record', offset: 0,
        selected: [{ row: 3, offset: 0 }, { row: 86, offset: 10 }] })
      expect(await append('Feedback')).toBe('added')
      expect(editor.state.getSnapshot().draft).toBe('Existing draft\nFeedback')
      expect(await append('Feedback')).toBe('duplicate')
      mounted.set(OTHER)
      expect(await append('Wrong session')).toBe('blocked')
      mounted.set(SESSION)
      const inFlight = append('Stale generation')
      binding = { ...current }
      expect(await inFlight).toBe('blocked')
      selfTestErrors.mockResolvedValueOnce({ ok: true, value: { state: 'mismatch' } })
      expect(await append('Wrong project')).toBe('mismatch')
      selfTestErrors.mockResolvedValueOnce({ ok: true, value: errorsPage(0) })
        .mockResolvedValueOnce({ ok: true, value: { ...errorsPage(10), rows: [sample(72)] } })
      expect(await append('Changed record')).toBe('mismatch')
      selfTestErrors.mockResolvedValueOnce({ ok: true, value: { state: 'unavailable' } })
      expect(await append('Changed table')).toBe('errorsFailed')
      const closed = append('Closed tab')
      held.set({ ...held.getSnapshot() })
      expect(await closed).toBe('blocked')
      binding = undefined
      expect(await append('Lost session')).toBe('blocked')
      expect(editor.state.getSnapshot().draft).toBe('Existing draft\nFeedback')
    } finally {
      await ctx.fiber.dispose()
    }
  })
})

async function pageModule() {
  return await page.current?.modules.import('@deepseek-ai/dsh-client-ui-conversation/client') as
    typeof import('@deepseek-ai/dsh-client-ui-conversation/client')
}

it('publishes an action on a successful training turn through live updates and replay', async () => {
  const lib = await page.current?.modules.import('@deepseek-ai/dsh-client-ui-conversation/client') as
    typeof import('@deepseek-ai/dsh-client-ui-conversation/client')
  const ctx = new Context()
  const registry = new lib.ConversationEventRegistry(ctx)
  const target: ConversationViewDefinition<ConversationViewNode, ConversationTimelineSnapshot> = {
    target: 'test',
    create: () => ({
      empty: { turnOrder: [], turns: new Map() },
      replace: ({ timeline }) => timeline,
      apply: ({ timeline }) => timeline,
    }),
  }
  const at = (seq: number, type: string, data: object) => ({
    type: 'event' as const,
    event: { seq, time: seq * 1000, type, data, ...type === 'tool/result' ? { surfaceOp: 'append' } : {} } as SessionEvent,
  })
  const call = (seq: number, callId: string, name: string) =>
    at(seq, 'tool/call', { turn: 1, step: 1, name, callId, arguments: '{}' })
  const result = (seq: number, callId: string, isError = false, meta?: unknown) => at(seq, 'tool/result', {
    turn: 1, meta, step: 1, message: { id: 'result-' + callId, role: 'tool', source: { kind: 'tool', callId }, isError, content: [] },
  })
  const earlier = [
    at(1, 'turn/start', { turn: 1 }), call(2, 'train', 'train_run'), result(3, 'train', true),
    call(4, 'other', 'read'), result(5, 'other'), call(6, 'brief', 'train_brief'),
  ]
  const success = result(7, 'brief')
  const openTraining = vi.fn()
  try {
    registry.register(trainingTurn)
    const model = new lib.ConversationNodeAssembler(registry, { entries: () => [target] })
    const view = (number = 1) => {
      const timeline = model.snapshot('test') as ConversationTimelineSnapshot
      const turn = timeline.turns.get(number)
      const props = {
        turn, t: translate(zh), openTraining, sessionId: SESSION,
        useResource: () => ({ status: 'live', value: workspace }),
      } as ComponentProps<typeof TrainingAction>
      act(() => { root.render(<TrainingAction {...props} />) })
    }
    model.replaceWindow(earlier, false)
    model.activateTarget('test')
    view()
    expect(container.textContent).toBe('')
    model.append(success)
    model.flush()
    view()
    click(zh.open)
    expect(openTraining).toHaveBeenCalledOnce()
    model.replaceWindow([...earlier, success], false)
    model.flush()
    view()
    expect(container.textContent).toBe(zh.open)

    const inspections = [
      at(1, 'turn/start', { turn: 1 }), call(2, 'legacy', 'train_inspect'), result(3, 'legacy'),
      call(4, 'stats', 'train_inspect'), result(5, 'stats', false, null), call(6, 'preview', 'train_inspect'),
    ]
    model.replaceWindow(inspections, false)
    model.flush()
    view()
    expect(container.textContent).toBe('')
    const brief = { projectId, version: 2 }
    const preview = result(7, 'preview', false, { eidolonTraining: brief })
    model.append(preview)
    model.flush()
    view()
    expect(container.textContent).toBe('查看第 2 版任务书')
    click('查看第 2 版任务书')
    expect(openTraining).toHaveBeenLastCalledWith({ ...brief, focus: 'overview' })
    model.replaceWindow([...inspections, preview], false)
    model.flush()
    view()
    expect(container.textContent).toBe('查看第 2 版任务书')

    const exact = { eidolonTraining: { ...firstTarget, ignored: 'not for display' } }
    const linked = [
      at(1, 'turn/start', { turn: 1 }),
      call(2, 'audit', 'train_review'), result(3, 'audit', false, { eidolonTraining: brief }),
      call(4, 'status', 'train_status'), result(5, 'status', false, exact),
      call(6, 'again', 'train_status'), result(7, 'again', false, exact),
      call(8, 'verify', 'train_verify'), result(9, 'verify', false, exact),
    ]
    model.replaceWindow(linked, false)
    model.flush()
    view()
    expect([...container.querySelectorAll('button')].map(button => button.textContent)).toMatchInlineSnapshot(`
      [
        "查看评测对比 第 1 版",
        "查看训练记录 第 1 版",
        "更多 · 1",
      ]
    `)
    click('更多')
    click(zh.openReview, page.current?.document)
    expect(openTraining).toHaveBeenLastCalledWith({ ...brief, focus: 'data' })
    click(zh.openTraining)
    expect(openTraining).toHaveBeenLastCalledWith({ ...firstTarget, focus: 'experiments' })
    click(zh.openEvaluation)
    expect(openTraining).toHaveBeenLastCalledWith({ ...firstTarget, focus: 'evaluation' })
    model.append(call(10, 'next', 'train_brief'))
    model.append(result(11, 'next', false, { eidolonTraining: { projectId, version: 3 } }))
    model.flush()
    view()
    click('更多')
    click('查看第 3 版任务书', page.current?.document)
    expect(openTraining).toHaveBeenLastCalledWith({ projectId, version: 3, focus: 'overview' })
    model.replaceWindow([...earlier, result(7, 'brief', false, { eidolonTraining: { version: 1, runId: 'run-1' } })], false)
    model.flush()
    view()
    expect(container.textContent).toBe('')
    const proposal = { projectId, version: 3, plan: true }
    const work = { projectId, version: 1, itemId: first }
    model.replaceWindow([
      at(1, 'turn/start', { turn: 1 }),
      call(2, 'plan', 'train_plan'), result(3, 'plan', false, { eidolonTraining: proposal }),
      call(4, 'report', 'train_report'), result(5, 'report', false, { eidolonTraining: work }),
    ], false)
    model.flush()
    view()
    click('更多')
    click('查看第 3 版方案', page.current?.document)
    expect(openTraining).toHaveBeenLastCalledWith({ ...proposal, focus: 'overview' })
    click(zh.openReport)
    expect(openTraining).toHaveBeenLastCalledWith({ ...work, focus: 'data' })
    model.append(call(6, 'support', 'train_status'))
    model.append(result(7, 'support', false, { eidolonTraining: { ...firstTarget, projectId: support.projectId } }))
    model.append(call(8, 'routing', 'train_status'))
    model.append(result(9, 'routing', false, { eidolonTraining: { ...firstTarget, projectId: routing.projectId } }))
    model.flush()
    view()
    expect(container.textContent).toContain(routing.title)
    click('更多')
    click(support.title, page.current?.document)
    expect(openTraining).toHaveBeenLastCalledWith({ ...firstTarget, projectId: support.projectId, focus: 'experiments' })
    const teacher = readFileSync(resolve(import.meta.dirname, '../../../evals/replay/teacher/session.v4.jsonl'), 'utf8')
    const events = teacher.trim().replaceAll('{{project:1}}', support.projectId).split('\n').flatMap((line, index) => {
      const event: { type: string; data: object } = JSON.parse(line)
      return ['turn/start', 'tool/call', 'tool/result'].includes(event.type) ? [at(index, event.type, event.data)] : []
    })
    model.replaceWindow(events, false)
    model.flush()
    const labels = events.filter(({ event }) => event.type === 'turn/start').map(({ event }) => {
      if (event.type !== 'turn/start') throw new Error('Missing teacher turn')
      view(event.data.turn)
      return container.textContent
    })
    expect(labels).toMatchInlineSnapshot(`
      [
        "查看第 1 版任务书",
        "",
        "",
        "查看标注审核 第 1 版",
        "",
        "查看标注审核 第 1 版",
        "",
        "",
        "",
      ]
    `)
  } finally {
    await ctx.fiber.dispose()
  }
})

it('tracks the active Host training plugin and clears even a held tab on hot disable', async () => {
  const ctx = new Context()
  // The native resource provider and registry must share one window's AbortSignal brand.
  const browser = page.current?.document.defaultView
  if (!browser) throw new Error('Missing browser')
  for (const key of ['AbortController', 'AbortSignal', 'Event', 'EventTarget'] as const) vi.stubGlobal(key, browser[key])
  const resources = await page.current?.modules.import('@deepseek-ai/dsh-client-resources/client') as
    typeof import('@deepseek-ai/dsh-client-resources/client')
  const remote = { snapshot: vi.fn(async () => ({ ok: true, value: ready })) }
  const inventory = (enabled: boolean, fiberPhase: string | null) => ({ ok: true, value: { entries: [
    { moduleName: '@eidolon-apps/dsh-infra', enabled: true, fiberPhase: 'active' },
    { moduleName: '@eidolon-apps/dsh-infra/train', enabled, fiberPhase },
  ] } })
  const active = inventory(true, 'active')
  const inactive = inventory(false, null)
  const list = vi.fn(async () => inactive)
  const changes = observable(0)
  const changed = () => { changes.set(changes.getSnapshot() + 1) }
  class Access extends Service {
    whenAccess(action: string, callback: () => Iterable<() => void, void, void>) {
      expect(action).toBe('pluginInventory/list')
      return this.ctx.effect(callback)
    }
  }
  new Access(ctx, 'remoteAccess')
  const unmount = vi.fn(async () => {})
  const openTab = vi.fn()
  const unregisterType = vi.fn()
  const register = vi.fn((_definition: SidebarRightTabDefinition) => unregisterType)
  const unregisterLocale = vi.fn()
  const unregisterTurn = vi.fn()
  const slots = new Map<string, { name: string; key?: string; inject?: (sessionId: SessionId) => TrainingActionInjected }>()
  ctx.provide('remote', {
    $mount: async () => unmount, eidolonTraining: remote, eidolonBoard: {}, pluginInventory: { list },
    $on: (event: string, fn: () => void) => {
      expect(event).toBe('plugin-manager/changed')
      return changes.subscribe(fn)
    },
  })
  ctx.provide('remote:pluginInventory', { list })
  ctx.provide('sidebarRightTabs', { register })
  ctx.provide('sidebarRight', { openTab, mounted: observable(SESSION) })
  ctx.provide('uiWorkspace', {})
  ctx.provide('connection', { generation: connection() })
  ctx.provide('uiSession', {})
  ctx.provide('sessions', {})
  ctx.provide('inputTriggers', { registerSource: () => () => {} })
  ctx.provide('uiConversation', { events: { register: () => unregisterTurn }, userText: { register: () => () => {} } })
  ctx.provide('locale', { register: () => unregisterLocale, bind: () => translate(zh) })
  ctx.provide('slots', {
    provideRoot: vi.fn(),
    inject: (_name: string, run: () => () => void) => run(),
    register: (row: { name: string }) => {
      slots.set(row.name, row)
      return () => { slots.delete(row.name) }
    },
  })
  try {
    await ctx.plugin(resources)
    const fiber = ctx.plugin({ inject, apply })
    await fiber.await()
    expect(register).not.toHaveBeenCalled()
    ctx.provide('remote:eidolonBoard', ctx.remote.eidolonBoard)
    ctx.provide('remote:eidolonTraining', remote)
    await vi.waitFor(() => { expect(list).toHaveBeenCalledOnce() })
    expect(register).not.toHaveBeenCalled()
    expect(slots.size).toBe(0)
    list.mockResolvedValueOnce(inventory(true, 'pending'))
    changed()
    await Promise.resolve()
    await Promise.resolve()
    expect(register).not.toHaveBeenCalled()
    list.mockResolvedValueOnce(active)
    changed()
    await vi.waitFor(() => { expect(register).toHaveBeenCalledOnce() })
    const tab = register.mock.calls[0]?.[0]
    expect(tab?.guide?.[0]?.title()).toEqual(zh.title)
    expect(tab?.kind).toBe('eidolon-training')
    expect(slots.get('sidebar.right.pane.tab')?.key).toBe(tab?.id)
    expect(slots.get('sidebar.right.pane.tab.title')?.key).toBe(tab?.id)
    expect(slots.has('tool.call.toolview')).toBe(false)
    slots.get('conversation.chat.turnTail')?.inject?.(SESSION).openTraining()
    expect(openTab).toHaveBeenCalledWith(tab?.kind)
    slots.get('conversation.chat.turnTail')?.inject?.(SESSION).openTraining(firstTarget)
    expect(openTab).toHaveBeenLastCalledWith(tab?.kind, { params: { sessionId: SESSION, training: firstTarget } })
    expect(remote.snapshot).not.toHaveBeenCalled()
    const source = ctx.resources.source(trainingAddress(SESSION, 'directory'))
    const release = source.subscribe(() => {})
    await vi.waitFor(() => { expect(source.getSnapshot().value).toEqual(ready) })
    const late = Promise.withResolvers<typeof active>()
    list.mockImplementationOnce(() => late.promise)
    changed()
    changed()
    await vi.waitFor(() => { expect(slots.size).toBe(0) })
    expect(unmount).not.toHaveBeenCalled()
    expect(source.getSnapshot()).toMatchObject({ status: 'none', value: undefined })
    late.resolve(active)
    await late.promise
    await Promise.resolve()
    expect(register).toHaveBeenCalledOnce()
    list.mockResolvedValue(active)
    ctx.emit('connection/reset')
    await vi.waitFor(() => { expect(register).toHaveBeenCalledTimes(2) })
    expect(slots.has('conversation.hero.options')).toBe(true)
    expect(slots.has('conversation.input.dock')).toBe(true)
    expect(slots.has('conversation.user.text.node')).toBe(true)
    expect(slots.has('conversation.chat.node')).toBe(true)
    expect(slots.size).toBe(7)
    expect(remote.snapshot).toHaveBeenCalledTimes(2)
    release()
    const afterUnload = Promise.withResolvers<typeof active>()
    list.mockImplementationOnce(() => afterUnload.promise)
    changed()
    await fiber.dispose()
    afterUnload.resolve(active)
    await afterUnload.promise
    await Promise.resolve()
    expect(register).toHaveBeenCalledTimes(2)
    expect(slots.size).toBe(0)
    expect(changes.listeners.size).toBe(0)
    expect(unmount).toHaveBeenCalledOnce()
    for (const dispose of [unregisterType, unregisterLocale]) expect(dispose).toHaveBeenCalledTimes(2)
    expect(unregisterTurn).toHaveBeenCalledTimes(6)
  } finally {
    await ctx.fiber.dispose()
  }
})
