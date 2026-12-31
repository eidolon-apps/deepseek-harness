// @vitest-environment jsdom
/** Exercise the real browser controls, Session-scoped reads and native training turns. */
import { webcrypto } from 'node:crypto'
import { Context, Service } from '@deepseek-ai/cordis'
import { apply, inject } from '../src/client/index.ts'
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ConnectionGeneration } from '@deepseek-ai/dsh-client-connection/client'
import type { JobsSnapshot, JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import type { ResourceSnapshot } from '@deepseek-ai/dsh-client-resources/client'
import type { ResourceProtocolMap } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { researchChip, researchSource, workTitles } from '../src/client/ResearchReference.ts'
import { errorChip, errorSource, errorSummary } from '../src/client/ErrorReference.ts'
import { type ArtifactOccurrence } from '../src/shared/artifacts.ts'
import { ErrorPages, errorsAddress, feedbackFor, type AppendFeedback } from '../src/client/feedback.ts'
import { TrainingTab } from '../src/client/TrainingTab.tsx'
import { AssetPicker, assetActions, assetSource, materialReader } from '../src/client/Assets.tsx'
import type { ReusableAsset } from '../src/shared/assets.ts'
import { SessionFeed, stateAddress } from '../src/client/training-state.ts'
import { draftFor, type PrepareDraft } from '../src/client/draft.ts'
import type { SavedProposal } from '../src/shared/board.ts'
import { proposalSource, proposalChip, proposalPrompt } from '../src/client/ProposalReference.ts'
import { ProposalSuggestion } from '../src/client/ProposalSuggestion.tsx'
import { ProposalControls } from '../src/client/Proposal.tsx'
import { ExploreMenu, ComposerOverlay, HomeOptions, PlaygroundButton, type ComposerCommand } from '../src/client/Playground.tsx'
import { GuidanceDock } from '../src/client/GuidanceDock.tsx'
import type { ExampleTopic } from '../src/client/ExplorationExamples.tsx'
import { ExplorationDrafts, type ExplorationEdit, type ProposalEditor } from '../src/client/exploration-draft.ts'
import { zh, en } from '../src/client/locales.ts'
import { TrainingResources, trainingAddress } from '../src/client/resource.ts'
import type { EidolonPlan, EidolonTrainingRunDetail, EidolonTrainingSnapshot, EidolonWorkId, TrainingHead } from '../src/shared/training.ts'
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
const ownerId = SESSION
const firstTarget = { ownerId, runId: 'run-1', version: 1 }
const ready = {
  state: 'ready',
  record: { id: ownerId, latestVersion: 3, version: 3, standardVersion: 2, goal: 'Route support tickets', method: 'Fine-tune', train: 30, dev: 8, test: 12,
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

const previous = { ...ready, record: { ...ready.record, version: 1, goal: 'Original brief', minutes: 7 }, selected: historical }

type View = ResourceSnapshot<ResourceProtocolMap['eidolon-training']>
const live = (value: View['value']): View => ({ status: 'live', value, failure: undefined })
const translate = (dict: typeof zh) => (key: keyof typeof zh, params: Record<string, unknown> = {}) =>
  dict[key].replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name]))

let root: Root
let container: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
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

function renderExplore(options: {
  prepareDraft?: PrepareDraft; lang?: typeof zh; beginExploration?: () => ExplorationEdit | undefined
} = {}) {
  const props = {
    t: translate(options.lang ?? zh), beginExploration: options.beginExploration ?? blankExploration,
    prepareDraft: options.prepareDraft ?? vi.fn(),
  } as ComponentProps<typeof ExploreMenu>
  act(() => { root.render(<ExploreMenu {...props} />) })
}

function suggestion(label: string, copy = zh) {
  click(copy.explore)
  click(label, page.current!.document)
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
    prepareDraft: options.prepareDraft ?? vi.fn(), beginExploration: options.beginExploration ?? blankExploration,
    useResource: (address: string) => address.startsWith('dsh-resource://eidolon-playgrounds/')
      ? { status: 'live', value: { ...workspace, head: { ...support, ownerId: options.sessionId ?? SESSION } } }
      : address.startsWith('dsh-resource://eidolon-board/') ? { status: 'live', value: { state: 'ready', versions: [], layout: { revision: 0, items: [] } } }
      : address.startsWith('dsh-resource://eidolon-history/') ? { status: 'live', value: { state: 'ready', versions: [] } }
      : address.startsWith('dsh-resource://eidolon-artifacts/') ? { status: 'live', value: { state: 'ready', occurrences: [], more: false } }
      : address.startsWith('dsh-resource://eidolon-training-errors/') ? options.page?.(address) : read(address),
    useInput: (select: (state: object) => unknown) => select({ attachmentIds: [], draft: '', occurrences: [] }),
    useSession: (select: (state: object) => unknown) => select({ blank: true }),
    useProjection: (key: string) => key === 'workingDirectory' ? options.directory ?? '/first' : null,
    useTabInfo: () => ({ tab: { visible: options.visible ?? true, navigation: { revision: options.revision ?? 1, params: options.params } } }),
  } as ComponentProps<typeof TrainingTab>
  act(() => { root.render(<TrainingTab {...props} />) })
  const browse = [...container.querySelectorAll('button')].find(node => node.textContent?.includes((options.lang ?? zh).trainingRecord))
  if (browse) act(() => browse.click())
  return refresh
}

function click(label: string, parent: ParentNode = container) {
  const buttons = [...parent.querySelectorAll('button')]
  const button = buttons.find(node => node.textContent === label) ?? buttons.find(node => node.textContent?.includes(label))
  if (!button) throw new Error('Missing button ' + label)
  act(() => { button.click() })
}

const support: TrainingHead = { ownerId: SESSION, revision: 2, title: '售后质检' }
const workspace = { state: 'ready', head: support } as const
describe('Training page', () => {
  it('previews only the selected kind and adds the chosen version on confirmation', async () => {
    const assets = (['dataset', 'model', 'evaluation'] as const).map((kind, i) => ({
      id: String(i).repeat(64) as ReusableAsset['id'], kind, title: '退款', version: 3,
      created: '2026-05-01T00:00:00Z', content: JSON.stringify({ kind }),
    }))
    const close = vi.fn()
    const addAsset = vi.fn(async () => 'added' as const)
    const props = {
      t: translate(zh), sessionId: SESSION, addAsset, close,
      useResource: () => ({ status: 'live', failure: undefined, value: { state: 'ready', assets } }),
    } as ComponentProps<typeof AssetPicker>
    act(() => { root.render(<AssetPicker {...props} />) })
    const modal = page.current!.document.querySelector<HTMLElement>('[role=dialog]')!
    const choices = () => modal.querySelectorAll<HTMLInputElement>('input[type=radio]')
    expect(choices()).toHaveLength(3)
    for (const [index, label] of [zh.reuseDataset, zh.reuseModel, zh.reuseEvaluation].entries()) {
      click(label, modal)
      expect(choices()).toHaveLength(1)
      expect(choices()[0]!.checked).toBe(false)
      const item = assets[index]!
      act(() => { choices()[0]!.click() })
      expect(modal.querySelector('details')?.textContent).toContain(item.content)
      expect(addAsset).not.toHaveBeenCalled()
    }
    await act(async () => { click(zh.reuseAdd, modal) })
    expect(addAsset).toHaveBeenCalledExactlyOnceWith(assets[2], expect.any(AbortSignal), false)
    expect(close).toHaveBeenCalledOnce()
  })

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
    expect(container.textContent).toContain(zh.noRecords)
    renderTab(() => live({ state: 'ready', record: ready.record, runs: [] }))
    expect(container.textContent).toContain(zh.noRuns)
    renderTab(() => live({ state: 'forbidden' }))
    expect(container.textContent).toContain(zh.forbidden)
    expect(container.textContent).not.toContain(ready.record.goal)
    const refresh = renderTab(() => live({ state: 'unavailable' }))
    click(zh.retry)
    expect(refresh).toHaveBeenCalledOnce()
    renderTab(() => live({ state: 'disconnected' }))
    expect(container.textContent).toContain(zh.disconnected)
    expect([...container.querySelectorAll('button')].find(button => button.textContent === zh.retry)?.disabled).toBe(true)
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
    expect(container.textContent).toContain(ready.record.goal)
    renderTab(read, { params, revision: 2 })
    expect(container.textContent).toContain('Original brief')
    read.mockClear()
    renderTab(read, { params, sessionId: OTHER })
    expect(read).not.toHaveBeenCalled()
    expect(container.textContent).toContain(zh.mismatch)
    renderTab(() => live({ ...previous, record: { ...previous.record, id: 'b'.repeat(64) as SessionId } }), { params, directory: '/moved' })
    expect(container.textContent).toContain(zh.mismatch)
    expect(container.textContent).not.toContain('Original brief')
    renderTab(() => live({ state: 'mismatch' }), { params })
    expect(container.textContent).toContain(zh.mismatch)
    renderTab(() => live({ ...ready, runs: [] }), { revision: 3, params: { sessionId: SESSION, training: { ownerId, version: 3 } } })
    expect(container.textContent).toContain(zh.noVersionRun)
    expect(container.textContent).toContain(ready.record.goal)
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
    const selfTest = container.querySelector('section[aria-label="' + zh.selfTest + '"]')!
    expect(selfTest.querySelector('button[aria-expanded="false"]')?.textContent).toBe(zh.showErrors)
    expect([...container.querySelectorAll('button')].map(button => button.textContent)).not.toContain(zh.quoteReport)
    act(() => { selected().dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true })) })
    expect(document.activeElement).toBe(selected())
    expect(selected().textContent).toBe(zh.sectionOverview)
    expect(container.textContent).toContain(previous.record.goal)
    open('invalid', 3)
    expect(container.textContent).toContain(zh.mismatch)
  })

  it('keeps scores on their own brief and never attaches an older experiment to the latest result', () => {
    const read = (address: string) => live(address.endsWith('/run-1') ? previous : { ...ready, selected: historical })
    renderTab(read)
    expect(container.textContent).not.toContain('误报率 8%')
    expect(container.textContent).toContain(zh.noVersionRun)
    click(zh.openRun)
    expect(container.textContent).toContain(previous.record.goal)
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
    const record = { ...previous, record: { ...previous.record, latestVersion: 1 }, selected, learning }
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
    click('申请独立复测')
    expect(prepareDraft.mock.calls[0]?.[0]).toContain('算力授权')
    click(zh.quoteReport)
    expect(prepareDraft.mock.calls[1]?.[1]).toMatchObject({ ...firstTarget, reportSummary: expect.stringContaining('8/89') })
    expect(prepareDraft.mock.calls[1]?.[1]).not.toHaveProperty('quote')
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
    expect(draft.mock.calls[0]?.[0]).toContain('所选教师标注')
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
    expect(text).toContain('误判为「paid」· 共 24 条')
    expect(text).toContain('只统计正确答案不是「paid」的样本。')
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
      renderTab(() => live({ ...ready, selected: { ...latest, version: ready.record.version, status: 'done', acceptance } }))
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
    expect(container.textContent).toContain('训练方案')
    expect(container.querySelector('button[aria-label="run-2"]')?.textContent).toBe('run-2')
    click('run-2')
    click('run-1', page.current?.document)
    expect(container.querySelector('button[aria-label="run-1"]')?.textContent).toBe('run-1')
    expect(container.textContent).toContain('时限 9 分钟')
    expect(container.textContent).toContain('时限 7 分钟')
    expect(container.textContent).toContain('之前的训练方案')
    expect(container.textContent).not.toContain(ready.record.goal)
    click(zh.sectionEvaluation)
    expect(container.textContent).toContain('0%（0/90）')
    expect(container.textContent).toContain('综合判定 · 未达标')
    expect(container.textContent).toContain('误报率 8% · 上限 5%')
    expect(container.textContent).toContain(zh.unmeasured)
    expect(container.textContent).toContain(zh.baseline)
    expect(container.textContent).not.toContain('0/0')
    click(zh.refresh)
    expect(refresh).toHaveBeenCalledWith(trainingAddress(SESSION, JSON.stringify(['/first', null]), firstTarget, support))
    renderTab(read, { directory: '/second', lang: en })
    expect(read).toHaveBeenLastCalledWith(trainingAddress(SESSION, JSON.stringify(['/second', null]), undefined, support))
    expect(container.textContent).toContain('Training')
    expect(container.textContent).not.toContain('run-1')
    renderTab(read, { sessionId: OTHER, visible: false })
    expect(container.textContent).toBe('')
    renderTab(read, { sessionId: OTHER })
    expect(read).toHaveBeenLastCalledWith(trainingAddress(OTHER, JSON.stringify(['/first', null]), undefined, support))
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

describe('Playground updates within one connection', () => {
  it.each(['end', 'reject'])('resubscribes to the same Session when a plugin reload interrupts a read (%s)', async interruption => {
    const generation = connection()
    const follow = vi.fn(async function* (ownerId: SessionId) {
      yield { state: 'ready', ownerId }
      if (interruption === 'reject') throw new Error('Stream released')
    })
    const feed = new SessionFeed('test:', generation, follow)
    const controller = new AbortController()
    const stream = feed.open('test:' + encodeURIComponent(SESSION), controller)[Symbol.asyncIterator]()
    const frame = async () => (await stream.next()).value
    const first = { ok: true, value: { state: 'ready', ownerId: SESSION } }
    expect(await frame()).toEqual(first)
    expect(await frame()).toEqual({ ok: true, value: { state: 'reconnecting' } })
    expect(await frame()).toEqual(first)
    expect(await frame()).toEqual({ ok: true, value: { state: 'unavailable' } })
    expect(follow).toHaveBeenCalledTimes(2)
    feed.refresh(SESSION)
    expect(await frame()).toEqual(first)
    controller.abort()
    expect((await stream.next()).done).toBe(true)
    expect(generation.listeners.size).toBe(0)
  })

  it('waits for a user action after denial and drops the previous connection on reconnect', async () => {
    const generation = connection()
    const follow = vi.fn(async function* () { yield { state: 'forbidden' } })
    const feed = new SessionFeed('test:', generation, follow)
    const controller = new AbortController()
    const stream = feed.open('test:' + encodeURIComponent(SESSION), controller)[Symbol.asyncIterator]()
    expect((await stream.next()).value).toEqual({ ok: true, value: { state: 'forbidden' } })
    const offline = stream.next()
    await Promise.resolve()
    generation.set(undefined)
    expect((await offline).value).toEqual({ ok: true, value: { state: 'disconnected' } })
    expect(follow).toHaveBeenCalledOnce()
    generation.set({ id: 2, host: { home: '/next' } })
    expect((await stream.next()).value).toEqual({ ok: true, value: { state: 'forbidden' } })
    controller.abort()
    expect((await stream.next()).done).toBe(true)
    expect(follow).toHaveBeenCalledTimes(2)
  })

  it('cancels a pending recovery when leaving the Session', async () => {
    const follow = vi.fn(async function* () { yield workspace })
    const feed = new SessionFeed('test:', connection(), follow)
    const controller = new AbortController()
    const stream = feed.open('test:' + encodeURIComponent(SESSION), controller)[Symbol.asyncIterator]()
    await stream.next()
    expect((await stream.next()).value).toEqual({ ok: true, value: { state: 'reconnecting' } })
    controller.abort()
    expect((await stream.next()).done).toBe(true)
    expect(follow).toHaveBeenCalledOnce()
  })

  it('keeps the same accessible icon on home and on a chat header', () => {
    const openPlayground = vi.fn()
    const props = {
      openPlayground, t: translate(zh), sessionId: SESSION, useResource: () => ({ status: 'loading' }),
    } as ComponentProps<typeof HomeOptions> & ComponentProps<typeof PlaygroundButton>
    act(() => { root.render(<><HomeOptions {...props} /><PlaygroundButton {...props} /></>) })
    const buttons = [...container.querySelectorAll('button')]
    expect(buttons.map(button => [button.getAttribute('aria-label'), button.textContent])).toMatchInlineSnapshot(`
      [
        [
          "打开训练场",
          "",
        ],
        [
          "打开训练场",
          "",
        ],
      ]
    `)
    expect(buttons[0]!.querySelector('svg')!.getAttribute('data-icon')).toBe(buttons[1]!.querySelector('svg')!.getAttribute('data-icon'))
    act(() => { buttons[0]!.click() })
    expect(openPlayground).toHaveBeenCalledOnce()
  })
})

describe('Main composer questions', () => {
  const session = { sessionId: SESSION, openState: 'open', blank: true, pendingSubmissions: [] }
  const input = { draft: '', phase: 'plain', attachmentIds: [], occurrences: [], queue: [] }
  const available = { status: 'live', value: { ...workspace, canTrain: true, hasContent: false } }

  function dock(copy: typeof zh, overrides: object = {}) {
    return {
      t: translate(copy), sessionId: SESSION, session, input,
      useMounted: () => true, useSessionRetainInfo: () => true, usePending: () => false,
      useResource: () => available, ...overrides,
    } as ComponentProps<typeof GuidanceDock>
  }

  it('leaves the picker and full example browser available after typing', () => {
    const props = dock(zh, { input: { ...input, draft: '先说说区别' } })
    const chooseAsset = vi.fn()
    const home = { ...props, beginExploration: blankExploration, openPlayground: vi.fn(), chooseAsset }
    act(() => { root.render(<><HomeOptions {...home} /><GuidanceDock {...props} /></>) })
    expect(container.textContent).not.toContain(zh.exampleRetailProblem)
    click(zh.homePick)
    expect(chooseAsset).toHaveBeenCalledOnce()
    click(zh.homeExplore)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    expect(modal.textContent).toContain(zh.exampleRetailProblem)
    click(zh.cancel, modal)
  })

  it.each([zh, en])('opens the selected question in the existing editor without adding a draft ($homeExamples)', copy => {
    let command: ComposerCommand | undefined
    const prepareDraft = vi.fn<PrepareDraft>()
    const props = dock(copy, {
      prepareDraft, openExample: (topic: ExampleTopic) => { command = { sessionId: SESSION, action: 'explore', topic } },
    })
    const overlay: ComponentProps<typeof ComposerOverlay> = {
      ...props, beginExploration: blankExploration, addAsset: vi.fn(), revealFirstResult: vi.fn(),
      useTrainingCommand: select => select(command), dismiss: () => { command = undefined },
    }
    const render = () => act(() => { root.render(<><GuidanceDock {...props} /><ComposerOverlay {...overlay} /></>) })
    render()
    expect(container.querySelectorAll('button[aria-haspopup=dialog]')).toHaveLength(3)
    for (const topic of ['Routing', 'Retail', 'Preference'] as const) {
      expect(container.textContent).toContain(copy[`example${topic}Blurb`])
      click(copy[`example${topic}Problem`])
      render()
      const modal = page.current!.document.querySelector('[role=dialog]')!
      expect(modal.textContent).toContain(copy[`example${topic}Context`])
      click(copy.cancel, modal)
    }
    expect(prepareDraft).not.toHaveBeenCalled()
  })

  it('keeps the native composer free of unrelated questions and gates material hints on the live main Session', () => {
    const file = { ...input, attachmentIds: ['local'] }
    const render = (overrides: object) => {
      act(() => { root.render(<GuidanceDock {...dock(zh, overrides)} />) })
      return container.textContent
    }
    for (const change of [{ draft: 'debug this function' }, { hasQuotes: true }, { occurrences: [{ source: 'file' }] }]) {
      expect(render({ input: { ...input, ...change } })).toBe('')
    }
    expect(render({ session: { ...session, blank: false } })).toBe('')
    expect(render({ useResource: () => ({ ...available, value: { ...available.value, hasContent: true } }) })).toBe('')
    const material = translate(zh)('materialFileIdeas', { count: 1 })
    expect(render({ input: file, session: { ...session, blank: false } })).toBe(material)
    for (const change of [
      { sessionId: OTHER }, { subagent: {} }, { removed: true }, { openState: 'loading' },
      { running: true }, { awaitingFirstTurn: true }, { pendingSubmissions: [{}] },
    ]) expect(render({ input: file, session: { ...session, ...change } })).toBe('')
    for (const change of [{ phase: 'claimed' }, { phase: 'sending' }, { queue: [{}] }]) {
      expect(render({ input: { ...file, ...change } })).toBe('')
    }
    for (const kind of ['question', 'approval']) {
      const waiting = (id: SessionId) => ({
        usePending: (select: (map: Map<SessionId, { kind: string }>) => boolean) => select(new Map([[id, { kind }]])),
      })
      expect(render({ input: file, ...waiting(SESSION) })).toBe('')
      expect(render({ input: file, ...waiting(OTHER) })).toBe(material)
    }
    for (const blocked of [
      { useMounted: () => false }, { useSessionRetainInfo: () => false },
      { useResource: () => ({ ...available, status: 'loading' }) },
      { useResource: () => ({ ...available, value: { ...available.value, canTrain: false } }) },
    ]) expect(render({ input: file, ...blocked })).toBe('')
    expect(render({ input: file })).toBe(material)
    expect(render({})).toContain(zh.exampleRetailProblem)
  })
})

const first = 'input_check' as EidolonWorkId
const next = 'review' as EidolonWorkId
const plan: EidolonPlan = {
  revision: 3, ownerId, goal: 'Compare current results',
  items: [
    {
      id: first, version: 2, title: 'Check the inputs', question: 'Which inputs changed?', why: 'Detect drift',
      unit: 'row', files: ['private.csv'], criteria: 'Check each revision', method: 'Audit', model: 'Existing model',
      deliverable: 'data', selected: false, status: 'proposed', missing: [], dependsOn: [],
    },
    {
      id: next, version: 1, title: 'Compare results', question: 'Does this match?', criteria: 'Same references',
      unit: 'example', files: [], deliverable: 'baseline', selected: true, status: 'blocked', missing: ['files'], dependsOn: [first],
      prerequisites: [{ id: first, version: 2 }],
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
    const t = translate(zh) as ComponentProps<typeof ExploreMenu>['t']
    const summary = proposalPrompt(t, localVersion)
    expect(summary).toContain('训练方案')
    expect(summary).toContain(zh.dpoHint)
    expect(summary).toContain(zh.proposalPermissions)
    expect(summary).toContain('不查询本机文件、数据库、服务或环境变量')
    expect(summary).not.toMatch(/ownerId=|eidolonProposal=|[a-f0-9-]{36}/u)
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
    const props = { t: translate(zh), prepareDraft, beginExploration: () => ({ ...blankExploration(), proposal: editor }) } as ComponentProps<typeof ExploreMenu>
    const dialog = () => page.current!.document.querySelector<HTMLElement>('[role=dialog]')!
    const choose = async (name: string) => act(async () => { click(name, dialog()) })
    renderExplore(props)
    suggestion(label)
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
    click('查看已保存的方案')
    expect(openProposal).toHaveBeenCalledWith(next, citation)
    expect(save).toHaveBeenCalledOnce()
  })

  it.each([['zh', zh], ['en', en]] as const)('keeps the %s proposal actions directly accessible beside the branch shortcut', async (_, copy) => {
    const preview = vi.fn<ProposalEditor['preview']>().mockResolvedValue({
      state: 'ready', clientReady: false, assessment: { signal: 'preferences', issues: [], next: [] },
    })
    const editor = { preview, save: vi.fn(), open: vi.fn(), cite: vi.fn<ProposalEditor['cite']>().mockReturnValue('added') }
    const props = { t: translate(copy), beginExploration: () => ({ ...blankExploration(), proposal: editor }), prepareDraft: vi.fn() } as ComponentProps<typeof ExploreMenu>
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
    const props = { t: translate(zh), beginExploration: () => ({ ...blankExploration(), proposal: editor }), prepareDraft: vi.fn() } as ComponentProps<typeof ExploreMenu>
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

  function fillExploration(selector: string, value: string) {
    const input = page.current!.document.querySelector<HTMLInputElement>(`[role=dialog] ${selector}`)!
    const view = input.ownerDocument.defaultView!
    act(() => {
      Object.getOwnPropertyDescriptor(view.HTMLInputElement.prototype, 'value')!.set!.call(input, value)
      input.dispatchEvent(new view.Event('input', { bubbles: true }))
    })
  }

  it('drafts the same scoped preferences from either direction without changing playgrounds', () => {
    const prepareDraft = vi.fn<PrepareDraft>().mockReturnValue('added')
    const props = { t: translate(zh), sessionId: SESSION, prepareDraft, beginExploration: blankExploration } as ComponentProps<typeof ExploreMenu>
    const modal = () => page.current!.document.querySelector<HTMLElement>('[role=dialog]')!
    const choose = (name: string) => click(name, modal())
    renderExplore(props)
    click(zh.explore)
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
    fillExploration('input[list]', 'LoRA')
    expect(prepareDraft).not.toHaveBeenCalled()
    choose(zh.addPreferences)
    expect(prepareDraft.mock.calls[0]?.[0]).toMatchInlineSnapshot(`
      "请保留以下偏好，先核实所需条件。有冲突请和我确认，暂不执行。
      场景 · 退款承诺抽取
      方法 · 直接偏好优化（DPO） · 已锁定，修改前请先征得我同意
      参数更新 · LoRA"
    `)

    renderExplore({ prepareDraft })
    suggestion(zh.exploreScenario)
    fillExploration('input[type=search]', '退款')
    expect(modal().textContent).toContain(zh.refundPolicy)
    expect(modal().textContent).not.toContain(zh.generation)
    choose(zh.refundPromise)
    choose(zh.exploreAlternatives)
    choose(zh.dpo)
    act(() => { [...modal().querySelectorAll('label')].find(row => row.textContent === '锁定方法')!.click() })
    fillExploration('input[list]', 'LoRA')
    choose(zh.addPreferences)
    expect(prepareDraft).toHaveBeenCalledTimes(2)
    expect(prepareDraft.mock.calls[1]?.[0]).toEqual(prepareDraft.mock.calls[0]?.[0])
    renderExplore({
      prepareDraft, beginExploration: () => ({
        ...blankExploration(),
        previous: { scenario: 'refundPromise', method: 'dpo', updates: 'lora', locked: ['method'] },
      }),
    })
    suggestion(zh.exploreScenario)
    expect(modal().querySelector<HTMLInputElement>('input[list]')!.value).toBe('LoRA')
    fillExploration('input[type=search]', '根据门店时序预估每日订单量')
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
    renderExplore({ prepareDraft, lang: en })
    const choose = (name: string) => click(name, page.current!.document)
    suggestion(en.exploreMethod, en)
    choose(en.dpo)
    choose(en.cancel)
    expect(prepareDraft).not.toHaveBeenCalled()
    suggestion(en.exploreScenario, en)
    choose(en.forecast)
    choose(en.addPreferences)
    expect(prepareDraft.mock.calls[0]?.[0]).toBe(en.preferencePrompt + '\nScenario · ' + en.forecast)
    choose(en.cancel)
    expect(confirm).not.toHaveBeenCalled()
  })

  it.each([zh, en])('shows how one condition changes the example and the question ($exampleSearch)', copy => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const preview = vi.fn<ProposalEditor['preview']>()
    const save = vi.fn<ProposalEditor['save']>()
    renderExplore({ lang: copy, prepareDraft, beginExploration: () => ({
      ...blankExploration(), proposal: { preview, save, open: vi.fn(), cite: vi.fn() },
    }) })
    click(copy.explore)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    expect(modal.textContent).toContain(copy.exampleHint)
    let previousQuestion
    for (const [topic, conditions] of [
      ['Routing', ['Accuracy', 'Labels', 'VerifyChange']],
      ['Retail', ['Stockout', 'Weekly', 'Campaign']],
      ['Preference', ['Unranked', 'Ranked', 'Tie']],
      ['Sound', ['Days', 'Intervals']],
      ['Forecast', ['Early', 'Late']],
      ['Review', ['Tuned', 'Unseen']],
      ['Dispatch', ['History', 'Simulator']],
    ] as const) {
      click(copy[`example${topic}Problem`], modal)
      expect(modal.textContent).toContain(copy[`example${topic}Context`])
      expect(modal.textContent).toContain(copy[`example${conditions[0]}Text`])
      for (const key of conditions) {
        click(copy[`example${key}`], modal)
        const question = copy[`example${key}Text`]
        expect(modal.textContent).toContain(copy[`example${key}Effect`])
        expect(modal.textContent).toContain(question)
        if (previousQuestion) expect(modal.textContent).not.toContain(previousQuestion)
        previousQuestion = question
      }
    }
    click(copy.examplePreferenceProblem, modal)
    expect(modal.textContent).toContain(copy.exampleTieText)
    click(copy.cancel, modal)
    expect(prepareDraft).not.toHaveBeenCalled()
    expect(preview).not.toHaveBeenCalled()
    expect(save).not.toHaveBeenCalled()
  })

  it.each([zh, en])('finds one example by material or method and appends only its preview ($exampleSearch)', copy => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ lang: copy, prepareDraft })
    click(copy.explore)
    const modal = () => page.current!.document.querySelector('[role=dialog]')!
    const choose = (label: string) => click(label, modal())
    const search = (query: string) => fillExploration('input[type=search]', query)
    const count = (n: number) => translate(copy)('exampleCount', { count: n })
    expect(modal().textContent).toContain(count(7))
    expect(modal().textContent).toContain(copy.exampleScroll)
    search(copy.exampleSoundMaterial)
    expect(modal().textContent).toContain(count(1))
    expect(modal().textContent).not.toContain(copy.exampleScroll)
    expect(modal().textContent).toContain(copy.exampleDaysText)
    choose(copy.exampleIntervals)
    search(copy.exampleSoundMethod)
    expect(modal().textContent).toContain(copy.exampleIntervalsText)
    choose(copy.exploreMethod)
    expect(modal().textContent).not.toContain(copy.exampleAppend)
    choose(copy.exploreExamples)
    expect(modal().textContent).toContain(copy.exampleIntervalsText)
    search('unlisted-task-2026')
    expect(modal().textContent).toContain(count(0))
    expect(modal().textContent).toContain(copy.exampleEmpty)
    expect(modal().textContent).not.toContain(copy.exampleIntervalsText)
    expect(modal().textContent).not.toContain(copy.exampleAppend)
    search('lora')
    expect(modal().textContent).toContain(copy.examplePreferenceProblem)
    choose(copy.exampleTie)
    search('')
    expect(modal().textContent).toContain(copy.exampleTieText)
    expect(modal().textContent).toContain(copy.exampleNotice)
    expect(prepareDraft).not.toHaveBeenCalled()
    choose(copy.exampleAppend)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(copy.exampleTieText)
  })

  it.each([
    { copy: zh, stock: '库存', tie: '平局', review: '重复转接率' },
    { copy: en, stock: 'inventory', tie: 'tie', review: 'on-time resolution' },
  ])('previews a condition matched by label, question or effect and respects an explicit switch ($stock)', ({
    copy, stock, tie, review,
  }) => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ lang: copy, prepareDraft })
    click(copy.explore)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    const search = (query: string) => fillExploration('input[type=search]', query)
    const selected = () => [...modal.querySelectorAll('button[aria-pressed=true]')].map(node => node.textContent)
    search(copy.exampleLabels)
    expect(selected()).toContain(copy.exampleLabels)
    expect(modal.textContent).toContain(copy.exampleLabelsText)
    expect(modal.textContent).not.toContain(copy.exampleAccuracyText)
    search(review)
    expect(selected()).toContain(copy.exampleVerifyChange)
    expect(modal.textContent).toContain(copy.exampleVerifyChangeEffect)
    expect(modal.textContent).toContain(copy.exampleVerifyChangeText)
    search(stock)
    expect(selected()).toContain(copy.exampleStockout)
    expect(modal.textContent).toContain(copy.exampleStockoutText)
    search(tie)
    expect(selected()).toContain(copy.exampleTie)
    expect(modal.textContent).toContain(copy.exampleTieText)
    click(copy.exampleRanked, modal)
    expect(selected()).toContain(copy.exampleRanked)
    expect(modal.textContent).not.toContain(copy.exampleTieText)
    search('')
    expect(selected()).toContain(copy.exampleRanked)
    search(tie)
    expect(selected()).toContain(copy.exampleTie)
    search('  ')
    expect(selected()).toContain(copy.exampleRanked)
    expect(prepareDraft).not.toHaveBeenCalled()
    click(copy.exampleAppend, modal)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(copy.exampleRankedText)
  })

  it('narrows a complete condition label while keeping partial queries broad', () => {
    renderExplore({ lang: en })
    click(en.explore)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    const search = (query: string) => fillExploration('input[type=search]', query)
    search('ti')
    expect(modal.textContent).toContain(en.exampleSoundProblem)
    expect(modal.textContent).toContain(en.examplePreferenceProblem)
    search('  tIE  ')
    expect(modal.textContent).toContain(translate(en)('exampleCount', { count: 1 }))
    expect(modal.textContent).not.toContain(en.exampleSoundProblem)
    expect(modal.textContent).toContain(en.exampleTieText)
    click(en.exampleRanked, modal)
    search('')
    expect(modal.textContent).toContain(translate(en)('exampleCount', { count: 7 }))
    expect(modal.textContent).toContain(en.exampleRankedText)
  })

  it('keeps the topic list reachable after a choice and expands it for a new search', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ prepareDraft })
    click(zh.explore)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    const toggle = modal.querySelector<HTMLButtonElement>('button[aria-controls]')!
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    click(zh.exampleSoundProblem, modal)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain(zh.exampleSoundProblem)
    expect(toggle.textContent).toContain(translate(zh)('exampleSwitch', { count: 7 }))
    expect(modal.textContent).toContain(zh.exampleDaysText)
    act(() => { toggle.click() })
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    click(zh.exampleRetailProblem, modal)
    click(zh.exampleCampaign, modal)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    fillExploration('input[type=search]', '预测')
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    fillExploration('input[type=search]', '')
    expect(modal.textContent).toContain(zh.exampleCampaignText)
    expect(prepareDraft).not.toHaveBeenCalled()
  })

  it('requires each search term to describe the same example condition', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ prepareDraft })
    click(zh.explore)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    fillExploration('input[type=search]', '准备样本 按时解决率')
    expect(modal.textContent).toContain(zh.exampleEmpty)
    expect(modal.textContent).not.toContain(zh.exampleAppend)
    fillExploration('input[type=search]', '客服工单 准备样本')
    expect(modal.textContent).toContain(translate(zh)('exampleMatch', { condition: zh.exampleLabels }))
    click(zh.exampleAppend, modal)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(zh.exampleLabelsText)
  })

  it('withholds the example draft until the preference is valid again', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ prepareDraft })
    suggestion(zh.exploreMethod)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    fillExploration('input[list]', 'x'.repeat(1001))
    click(zh.exploreExamples, modal)
    click(zh.exampleRetailProblem, modal)
    expect(modal.textContent).toContain(zh.exploreInvalid)
    expect(modal.textContent).not.toContain(zh.exampleAppend)
    expect(modal.textContent).not.toContain(zh.exampleStockoutText)
    click(zh.exploreMethod, modal)
    fillExploration('input[list]', '')
    click(zh.exploreExamples, modal)
    expect(modal.textContent).toContain(zh.exampleStockoutText)
    expect(prepareDraft).not.toHaveBeenCalled()
    click(zh.exampleAppend, modal)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(zh.exampleStockoutText)
  })

  it('keeps explicit method and update locks in the exact preview without assuming any example facts', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ prepareDraft })
    const modal = () => page.current!.document.querySelector('[role=dialog]')!
    const choose = (label: string) => click(label, modal())
    suggestion(zh.exploreMethod)
    choose(zh.dpo)
    fillExploration('input[list]', 'LoRA')
    for (const field of [zh.method, zh.updates]) {
      act(() => { [...modal().querySelectorAll('label')].find(row => row.textContent === '锁定' + field)!.click() })
    }
    choose(zh.exploreExamples)
    choose(zh.examplePreferenceProblem)
    choose(zh.exampleUnranked)
    const mine = [zh.preferencePrompt, '方法 · ' + zh.dpo + ' · ' + zh.exploreKeep,
      '参数更新 · LoRA · ' + zh.exploreKeep].join('\n')
    const text = mine + '\n' + zh.exampleUnrankedText
    expect(modal().textContent).toContain(mine)
    expect(modal().textContent).not.toContain(text)
    const include = () => modal().querySelector<HTMLInputElement>('input[type=checkbox]')!
    expect(include().checked).toBe(false)
    act(() => { include().click() })
    expect(modal().textContent).toContain(text)
    choose(zh.exampleTie)
    choose(zh.exampleUnranked)
    expect(include().checked).toBe(false)
    act(() => { include().click() })
    choose(zh.exampleRetailProblem)
    choose(zh.examplePreferenceProblem)
    expect(include().checked).toBe(false)
    act(() => { include().click() })
    fillExploration('input[type=search]', 'DPO')
    expect(include().checked).toBe(false)
    act(() => { include().click() })
    expect(modal().textContent).toContain(text)
    expect(prepareDraft).not.toHaveBeenCalled()
    choose(zh.exampleAppend)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(text)
  })

  it.each([zh, en])('keeps the locked custom method separate from a hypothetical DPO question ($exploreOnlyMine)', copy => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ lang: copy, prepareDraft })
    const modal = page.current!.document
    const choose = (label: string) => click(label, modal)
    const method = 'Only evaluate policy M8. Do not use DPO.'
    suggestion(copy.exploreMethod, copy)
    fillExploration('input[type=search]', method)
    choose(copy.exploreCustom)
    const label = translate(copy)('exploreLock', { field: copy.method })
    act(() => { [...modal.querySelectorAll('label')].find(row => row.textContent === label)!.click() })
    choose(copy.exploreExamples)
    choose(copy.examplePreferenceProblem)
    const expected = [copy.preferencePrompt, copy.method + ' · ' + method + ' · ' + copy.exploreKeep].join('\n')
    expect(modal.body.textContent).toContain(copy.exampleUnrankedText)
    expect(modal.body.textContent).toContain(copy.exploreOnlyMine)
    expect(modal.body.textContent).toContain(expected)
    choose(copy.exampleAppend)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(expected)
  })

  it('keeps a previous lock in the draft and adds only the question after an explicit choice', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ prepareDraft, beginExploration: () => ({
      ...blankExploration(), previous: { method: 'M8', locked: ['method'] },
    }) })
    suggestion(zh.exploreExamples)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    const choose = (label: string) => click(label, modal)
    choose(zh.examplePreferenceProblem)
    expect(modal.textContent).toContain(zh.exploreInDraft)
    expect(modal.textContent).toContain(zh.exploreOptIn)
    expect(modal.textContent).toContain('M8 · ' + zh.exploreKeep)
    expect(modal.textContent).not.toContain(zh.exampleAppend)
    act(() => { modal.querySelector<HTMLInputElement>('input[type=checkbox]')!.click() })
    expect(modal.textContent).toContain(zh.exploreOnlyQuestion)
    choose(zh.exampleAppend)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(zh.exampleUnrankedText)
  })

  it('forgets the example choice after editing preferences and previews only the changed fields', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ prepareDraft, beginExploration: () => ({
      ...blankExploration(), previous: { method: 'M8', locked: ['method'] },
    }) })
    suggestion(zh.exploreExamples)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    const choose = (label: string) => click(label, modal)
    const include = () => modal.querySelector<HTMLInputElement>('input[type=checkbox]')!
    choose(zh.examplePreferenceProblem)
    act(() => { include().click() })
    choose(zh.exploreMethod)
    fillExploration('input[list]', 'LoRA')
    choose(zh.exploreExamples)
    expect(include().checked).toBe(false)
    expect(modal.textContent).toContain(zh.exploreAllChoices)
    const expected = zh.preferencePrompt + '\n参数更新 · LoRA'
    expect(modal.textContent).toContain(expected)
    choose(zh.exampleAppend)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(expected)
  })

  it('reopens the applied question without adding it a second time when a preference changes', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const append = vi.fn<ExplorationEdit['append']>(blankExploration().append)
    renderExplore({ prepareDraft, beginExploration: () => ({
      previous: { method: 'M8', locked: ['method'] },
      applied: { topic: 'Preference', option: 'Tie', question: zh.exampleTieText }, append,
    }) })
    click(zh.explore)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    const choose = (label: string) => click(label, modal)
    expect(modal.textContent).toContain(zh.exampleTieText)
    expect(modal.textContent).toContain(zh.exploreQuestionAdded)
    expect(modal.textContent).not.toContain(zh.exampleAppend)
    expect(modal.querySelector('input[type=checkbox]')).toBeNull()
    choose(zh.exampleRanked)
    expect(modal.textContent).not.toContain(zh.exploreQuestionAdded)
    expect(modal.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false)
    choose(zh.exampleTie)
    choose(zh.exploreMethod)
    fillExploration('input[list]', 'LoRA')
    choose(zh.exploreExamples)
    expect(modal.textContent).toContain(zh.exploreOnlyMine)
    expect(modal.textContent).toContain(zh.exploreSavedQuestion)
    choose(zh.exampleAppend)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(zh.preferencePrompt + '\n参数更新 · LoRA')
    expect(append.mock.calls[0]?.[3]).toBeUndefined()
  })

  it('offers the changed condition on reopening an example without user preferences', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const append = vi.fn<ExplorationEdit['append']>(blankExploration().append)
    renderExplore({ prepareDraft, beginExploration: () => ({
      previous: {}, applied: { topic: 'Retail', option: 'Weekly', question: zh.exampleWeeklyText }, append,
    }) })
    click(zh.explore)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    expect(modal.textContent).toContain(zh.exampleWeeklyText)
    expect(modal.textContent).toContain(zh.exploreQuestionAdded)
    expect(modal.textContent).not.toContain(zh.exampleAppend)
    click(zh.exampleCampaign, modal)
    click(zh.exampleAppend, modal)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(zh.exampleCampaignText)
    expect(append.mock.calls[0]?.[3]).toEqual({ topic: 'Retail', option: 'Campaign', question: zh.exampleCampaignText })
  })

  it.each([false, true])('previews the unlock without repeating the only earlier requirement (clear it too: %s)', clear => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    renderExplore({ prepareDraft, beginExploration: () => ({
      ...blankExploration(), previous: { method: 'M8', locked: ['method'] },
    }) })
    suggestion(zh.exploreMethod)
    const modal = page.current!.document.querySelector('[role=dialog]')!
    const choose = (label: string) => click(label, modal)
    const field = { field: zh.method }
    const removal = translate(zh)('exploreClear', field)
    expect([...modal.querySelectorAll('button')].find(node => node.textContent === removal)?.disabled).toBe(true)
    act(() => { modal.querySelector<HTMLInputElement>('input[type=checkbox]:checked')!.click() })
    const expected = [translate(zh)('exploreUnlock', field)]
    if (clear) {
      choose(removal)
      expected.push(translate(zh)('exploreUnset', field))
    }
    choose(zh.exploreExamples)
    choose(zh.examplePreferenceProblem)
    expect(modal.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false)
    expect(modal.textContent).toContain(expected.join('\n'))
    if (clear) expect(modal.textContent).not.toContain(zh.preferencePrompt)
    choose(zh.exampleAppend)
    expect(prepareDraft).toHaveBeenCalledExactlyOnceWith(expected.join('\n'))
  })

  it('reveals the first new result once and never opens historical content on a Session switch', () => {
    const revealFirstResult = vi.fn()
    const openPlayground = vi.fn()
    const render = (sessionId: SessionId, revision: number, saved = false) => {
      const props = {
        sessionId, t: translate(zh), revealFirstResult, openPlayground,
        useTrainingCommand: () => undefined,
        useResource: () => ({ status: 'live', value: { state: 'ready', head: { revision }, hasContent: saved || revision > 0 } }),
      } as ComponentProps<typeof ComposerOverlay> & ComponentProps<typeof PlaygroundButton>
      act(() => { root.render(<><ComposerOverlay {...props} /><PlaygroundButton {...props} /></>) })
    }
    render(SESSION, 0)
    const launcher = container.querySelector('button')!
    expect(launcher.getAttribute('aria-label')).toBe(zh.openPlayground)
    expect(launcher.textContent).toBe('')
    expect(launcher.querySelector('svg')).not.toBeNull()
    render(SESSION, 1)
    expect(revealFirstResult).toHaveBeenCalledOnce()
    render(SESSION, 2)
    render(OTHER, 0)
    render(SESSION, 2)
    render(OTHER, 0, true)
    act(() => { container.querySelector('button')!.click() })
    expect(openPlayground).toHaveBeenCalledOnce()
    render(OTHER, 1)
    expect(revealFirstResult).toHaveBeenCalledOnce()
  })

  it('opens the cited research version and offers a discussion draft without execution controls', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const base = {
      id: first, version: 1, title: 'Initial input', question: 'Which evidence?', files: [],
      deliverable: 'proposal', selected: false, status: 'proposed', missing: [], dependsOn: [],
    } as const
    const study: EidolonPlan = {
      ownerId, revision: 3, goal: 'Evaluate two models', items: [
        { ...base, version: 2, title: 'Newer input' },
        { ...base, id: next, title: 'Correction', sources: [{ id: first, version: 1, relation: 'revise', role: 'labels' }] },
        base,
      ],
    }
    renderTab(() => live({ state: 'empty', plan: study }), { prepareDraft })
    expect(container.querySelector('input[type=checkbox]')).toBeNull()
    expect(container.textContent).not.toContain(zh.previewScope)
    expect(container.textContent).toContain(zh.researchProposal)
    click('修订自 · labels · Initial input')
    expect(container.textContent).not.toContain('Newer input')
    expect(container.textContent).toContain('Initial input')
    expect(prepareDraft).not.toHaveBeenCalled()
    click(zh.planDiscuss)
    expect(prepareDraft).toHaveBeenCalledWith(expect.stringContaining('Initial input'),
      expect.objectContaining({ target: { itemId: first, version: 1, ownerId }, quote: '[train_plan input_check@1]' }))
    expect(prepareDraft.mock.calls[0]![0]).not.toContain('input_check')
  })

  it.each([
    ['ready', zh.experimentStart], ['pending', zh.experimentFollow], ['failed', zh.experimentRetry], ['stopped', zh.experimentRetry],
  ] as const)('prepares only the relevant chat request when an experiment is %s', (status, label) => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const study: EidolonPlan = { ownerId, revision: 1, goal: 'Review code', items: [{
      id: first, title: 'Check script', question: 'Does it work?', version: 2, selected: true, deliverable: 'experiment',
      experiment: { entry: 'entry.py', seconds: 30, gpus: 0, outputs: ['file'] }, files: ['entry.py'],
      status, missing: [], dependsOn: [], ...status !== 'ready' && { run: 'original-42' },
    }] }
    renderTab(() => live({ state: 'empty', plan: study }), { prepareDraft })
    expect(prepareDraft).not.toHaveBeenCalled()
    for (const other of [zh.experimentStart, zh.experimentFollow, zh.experimentRetry]) {
      if (label !== other) expect(container.textContent).not.toContain(other)
    }
    click(label)
    const quote = status === 'ready' ? '[train_plan input_check@2]' : '[train_plan input_check@2 run original-42]'
    expect(prepareDraft).toHaveBeenCalledWith(expect.stringContaining('Check script'),
      expect.objectContaining({ target: { itemId: first, version: 2, ownerId }, quote }))
    const [request] = prepareDraft.mock.calls[0]!
    expect(request).not.toMatch(/input_check|original-42/u)
    expect(request).toContain(status === 'pending' ? '不要重新提交' : '算力授权')
  })

  it('shows the prerequisite as published and never borrows the new name when its source disappears', () => {
    const dependent = { ...plan.items[1]!, prerequisites: [{ id: first, version: 1 }], missing: [first] }
    const items = [plan.items[0]!, dependent, plan.items[2]!]
    renderTab(() => live({ state: 'empty', plan: { ...plan, items } }))
    expect(container.textContent).toContain('需要 Original check')
    expect(container.textContent).not.toContain('需要 Check the inputs')
    renderTab(() => live({ state: 'empty', plan: { ...plan, items: items.slice(0, 2) } }))
    expect(container.textContent).toContain('需要 ' + zh.canvasMissing)
    expect(container.textContent).not.toContain('需要 Check the inputs')
  })

  it('keeps scope edits through refresh, previews names with pinned references and resets on revision changes', () => {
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
    const [prompt, selection] = prepareDraft.mock.calls[0]!
    expect(selection).toMatchObject({ revision: 3, quote: '[train_plan revision 3] input_check@2' })
    expect(prompt).toMatchInlineSnapshot(`
      "请只选中以下任务，取消其余选择并保留全部记录。如果方案已变，先和我核对。只更新选择，不执行、不训练、不发布。
      Check the inputs"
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

  it('labels the inspected rows when two checks of the same file share a name and a digest', () => {
    const params = { sessionId: SESSION, training: { ownerId, itemId: first, version: 1 } }
    const table = { id: first, version: 1, title: 'input.csv', digest: 'a'.repeat(64), measurements: [{ name: 'rows', value: 100 }] }
    const research: EidolonPlan = {
      ...plan, items: [], observations: [
        { ...table, inspection: { on: 'source', filters: 0 } },
        { ...table, id: next, measurements: [{ name: 'rows', value: 60 }],
          inspection: { on: 'training', filters: 1, briefVersion: 1, trainingDigest: 'b'.repeat(64) } },
      ],
    }
    renderTab(() => live({ state: 'empty', plan: research }), { params })
    expect(container.textContent).toContain(zh.checkSource)
    expect(container.textContent).toContain(zh.canvasRows + ' · 100')
    const training = { sessionId: SESSION, training: { ownerId, itemId: next, version: 1 } }
    renderTab(() => live({ state: 'empty', plan: research }), { params: training, revision: 2 })
    expect(container.textContent).toContain(zh.checkFilteredTraining)
    expect(container.textContent).toContain(zh.canvasRows + ' · 60')
    expect(container.textContent).not.toContain(zh.canvasRows + ' · 100')
  })

  it('follows exact evidence links in both directions without editing the chat or starting a run', () => {
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const params = { sessionId: SESSION, training: { ownerId, itemId: first, version: 1 } }
    const check = { id: first, version: 1, title: 'First measurement', digest: 'a'.repeat(64), measurements: [{ name: 'latency', value: 19 }] }
    const research: EidolonPlan = {
      ...plan, observations: [{ ...check, version: 2, title: 'Second measurement' }, check],
      items: [{
        ...plan.items[1]!, title: 'Another sample', deliverable: 'proposal', selected: false, status: 'proposed',
        sources: [{ id: first, version: 1, relation: 'use', role: 'evidence' }],
        decision: { action: 'wait', conclusion: 'Inconclusive', uncertainty: 'Unmatched', next: 'Check the cohorts' },
      }],
    }
    renderTab(() => live({ state: 'empty', plan: research }), { params, prepareDraft })
    expect(container.textContent).toContain('latency · 19')
    expect(container.textContent).not.toContain('Second measurement')
    expect(container.querySelector('input[type=checkbox]')).toBeNull()
    click('Another sample')
    expect(container.textContent).toContain('Inconclusive')
    expect(container.textContent).toContain('Unmatched')
    expect(container.textContent).toContain('Check the cohorts')
    click('First measurement')
    expect(container.textContent).toContain('latency · 19')
    expect(prepareDraft).not.toHaveBeenCalled()
  })

  it('keeps the task report ahead of technical details and previews its latest aggregate only', () => {
    const item = plan.items[2]!
    const latest = { ...plan, items: [item] }
    const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
    const params = { sessionId: SESSION, training: { ownerId, itemId: first, version: 1, focus: 'data' } }
    renderTab(() => live({ state: 'empty', plan: latest }), { prepareDraft, params })
    const record = container.querySelector('article')!
    expect(record.querySelector('h3')?.textContent).toBe(item.title)
    expect(record.querySelector('strong')?.textContent).toContain('600 / 12,002')
    expect(record.querySelector('details[open]')).toBeNull()
    expect(record.querySelector('summary')?.textContent).not.toContain(item.id)
    expect(prepareDraft).not.toHaveBeenCalled()
    click(zh.analyzeReport)
    expect(prepareDraft.mock.calls[0]?.[1]).toMatchObject({
      target: { ownerId, itemId: item.id, version: item.version }, attempt: item.report!.run,
      quote: '[train_plan ' + item.id + '@' + item.version + ' run ' + item.report!.run + ']',
      reportSummary: expect.stringContaining('600'),
    })
    renderTab(() => live(currentPlan), { prepareDraft, params })
    expect(container.textContent).not.toContain(zh.analyzeReport)
  })

  it('shows the exact historical result and refuses a replaced plan or version', () => {
    const read = () => live(currentPlan)
    const params = { sessionId: SESSION, training: { ownerId, itemId: first, version: 1 } }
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
    renderTab(read, { revision: 2, params: { sessionId: SESSION, training: { ownerId, plan: true, version: 2 } } })
    expect(container.textContent).toContain('无法打开所选方案')
    expect(container.textContent).not.toContain(plan.goal)
    click(zh.current)
    expect(container.textContent).toContain(plan.goal)
    renderTab(read, { revision: 3, params: { sessionId: SESSION, training: { ...params.training, runId: 'run-1' } } })
    expect(container.textContent).toContain(zh.mismatch)
  })

  it('watches report jobs without any classifier record and sends only record identity to the Host', async () => {
    const snapshot = vi.fn(async () => ({ ok: true, value: currentPlan } as const))
    const source = new TrainingResources({ snapshot }, connection())
    const controller = new AbortController()
    const address = trainingAddress(SESSION, 'scope', { ownerId, itemId: first, version: 2 })
    const roster = observable<JobsSnapshot>({ rows: {}, observed: {} })
    const dispose = source.watch({ state: roster, watchRows: () => () => {} })
    const stream = source.open(address, controller)[Symbol.asyncIterator]()
    await stream.next()
    expect(snapshot).toHaveBeenCalledWith({ sessionId: SESSION }, expect.any(AbortSignal))
    const job: JobView = { id: 'report-1' as JobView['id'], kind: 'report', label: 'Report', startedAt: 5,
      status: 'running', output: { total: 0, earliest: 0 } }
    const update = stream.next()
    roster.set({ rows: { [SESSION]: [job] }, observed: {} })
    await update
    expect(snapshot).toHaveBeenCalledTimes(2)
    source.refreshFromChat(SESSION, { ownerId, version: 3, plan: true })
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
    expect(snapshot).toHaveBeenLastCalledWith({ sessionId: SESSION, runId: firstTarget.runId, version: firstTarget.version }, expect.any(AbortSignal))
    controller.abort()
    expect((await stream.next()).done).toBe(true)
    expect(generation.listeners.size).toBe(0)
  })

  it('clears stale snapshots on a permission denial and observes Jobs only for authorized playgrounds', async () => {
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
    expect(container.querySelector('textarea')).toBeNull()
    expect(container.textContent).toContain(zh.reviseInChat)
    expect(append).not.toHaveBeenCalled()
    await act(async () => { click(zh.append) })
    expect(container.textContent).toContain(zh.draftBlocked)
    await act(async () => { click(zh.append) })
    const { target, offset, prompt, selected } = append.mock.calls[1]![0]
    expect(selected).toEqual([{ row: 3, offset: 0 }, { row: 86, offset: 10 }])
    expect(target).toEqual(firstTarget)
    expect(offset).toEqual(10)
    expect(prompt).toMatchInlineSnapshot(`
      "请核对所选训练方案的 run-1 自测错例（源表第 3, 86 条，不含表头）。
      请先和我确认调整后的规则，或另存一份修正后的数据。保留原表，训练前请先征求确认。"
    `)
    for (const secret of ['Sensitive input', 'Original label', 'Wrong guess', '/first', ownerId]) {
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
    expect(read).toHaveBeenCalledWith({ sessionId: SESSION, runId: firstTarget.runId, version: firstTarget.version, offset: 10 }, controller.signal)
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
      ...observable({ openState: 'open', sessionId: SESSION, removed: false, subagent: null, pendingSubmissions: [] }),
      sessionId: SESSION, projections: { faceOf: () => observable(undefined) },
    }
    const current = { ctx, sessionId: SESSION, session, eventSource: observable({ entries: [] }) }
    let binding: typeof current | undefined = current
    const noop = () => () => {}
    const publication: ArtifactOccurrence = {
      target: { ...firstTarget, ownerId: support.ownerId },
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
      eidolonTraining: { selfTestErrors, history },
    })
    const proposals = observable({ status: 'live', value: { state: 'ready', versions: [localVersion] } })
    ctx.provide('resources', { source: (address: string) => address.startsWith('dsh-resource://eidolon-board/') ? proposals
      : address === stateAddress(SESSION) ? directory : address === 'scope' ? scope : held })
    let fullscreen = false
    const exitFullscreen = vi.fn(() => { fullscreen = false })
    ctx.provide('sidebarRight', { mounted, isFullscreen: () => fullscreen, exitFullscreen })
    ctx.provide('sessions', {
      sessionOf: () => session, binding: () => binding, retainInfo: () => observable({ retainedBy: { mainView: 1 } }),
      subagentAddress: () => undefined, retain: () => ({ release() {} }),
      list: observable({ byId: {} }),
    })
    ctx.provide('slots', { registerFactory: noop, inject: noop, subscribe: noop, entries: () => [] })
    const pendingInteractions = observable(new Map<SessionId, { kind: string }>())
    ctx.provide('uiSession', { provide: noop, pendingInteractions })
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
      const hero = { t: translate(zh), sessionId: SESSION, prepareDraft: prepare, beginExploration } as ComponentProps<typeof ExploreMenu>
      const dialog = () => page.current!.document.querySelector<HTMLElement>('[role=dialog]')!
      const choose = (label: string) => click(label, dialog())
      renderExplore(hero)
      click(zh.explore)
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
      renderExplore({ prepareDraft: prepare, beginExploration })
      suggestion(zh.exploreScenario)
      expect(dialog().textContent).toContain(zh.dpoHint)
      expect(dialog().querySelector<HTMLInputElement>('input[type=checkbox]:checked')).not.toBeNull()
      choose(zh.classification)
      choose(zh.addPreferences)
      choose(zh.cancel)
      expect(editor.state.getSnapshot().draft).toBe(original)
      expect(beginExploration()?.previous).toEqual(chosen)
      suggestion(zh.exploreScenario)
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

      const signal = new AbortController().signal
      const attachment = 'sheet' as Parameters<typeof editor.addAttachments>[0][number]
      editor.setDraft('')
      expect(editor.addAttachments([attachment])).toBe(true)
      const offered = editor.state.getSnapshot()
      const question = 'Which checks are possible without opening the file?'
      const fileReview = prepare(question, undefined, offered)
      if (typeof fileReview === 'string') throw new Error('Missing attachment review')
      editor.removeAttachment(attachment)
      expect(fileReview.confirm()).toBe('draftBlocked')
      expect(prepare(question, undefined, offered)).toBe('draftBlocked')
      expect(editor.state.getSnapshot().draft).toBe('')
      expect(editor.addAttachments([attachment])).toBe(true)
      const activeFile = editor.state.getSnapshot()
      const interrupted = prepare(question, undefined, activeFile)
      if (typeof interrupted === 'string') throw new Error('Missing attachment review')
      pendingInteractions.set(new Map([[SESSION, { kind: 'question' }]]))
      expect(interrupted.confirm()).toBe('draftBlocked')
      expect(prepare(question, undefined, activeFile)).toBe('draftBlocked')
      pendingInteractions.set(new Map())
      expect(editor.state.getSnapshot().draft).toBe('')
      editor.removeAttachment(attachment)
      editor.setDraft('只讨论，不打开文件。')
      const example = beginExploration()!.append({}, zh.exampleDaysText, prepare)
      if (typeof example === 'string') throw new Error('Missing question preview')
      expect(editor.addAttachments([attachment])).toBe(true)
      expect(example.confirm()).toBe('draftBlocked')
      expect(editor.state.getSnapshot().draft).toBe('只讨论，不打开文件。')
      const withAttachment = beginExploration()!.append({}, zh.exampleDaysText, prepare)
      if (typeof withAttachment === 'string') throw new Error('Missing updated preview')
      expect(withAttachment.confirm()).toBe('added')
      expect(editor.state.getSnapshot().attachmentIds).toEqual([attachment])
      expect(editor.state.getSnapshot().draft).toBe(
        '只讨论，不打开文件。\n如果设备录音里的异响只记了日期，能验证什么？要定位每次异响还缺什么？只讨论，不分析录音。',
      )
      editor.removeAttachment(attachment)
      const asset: ReusableAsset = {
        id: 'a'.repeat(64) as ReusableAsset['id'], kind: 'dataset', title: '已核对的语料', version: 2,
        sourceSessionId: OTHER, summary: { type: 'clean', kept: 48 },
        created: '2026-05-01T00:00:00Z', content: '{"file":"rows.csv","digest":"verified"}',
      } as const
      const assets = vi.fn(async () => ({ ok: true, value: { state: 'ready', assets: [asset] } }))
      Object.assign(ctx.remote.eidolonTraining, { assets })
      const { addAsset } = assetActions(ctx, SESSION, generation)
      editor.setDraft('基于这批数据再试一次')
      assets.mockResolvedValueOnce({ ok: true, value: { state: 'ready', assets: [] } })
      expect(await addAsset(asset, signal, false)).toBe('reuseExpired')
      const late = addAsset(asset, signal, false)
      editor.addAttachments([attachment])
      expect(await late).toBe('draftBlocked')
      editor.removeAttachment(attachment)
      const closing = new AbortController()
      const abandoned = addAsset(asset, closing.signal, false)
      closing.abort()
      expect(await abandoned).toBe('draftBlocked')
      expect(editor.state.getSnapshot().occurrences).toHaveLength(0)
      expect(await addAsset(asset, signal, false)).toBe('added')
      expect(await addAsset(asset, signal, false)).toBe('duplicate')
      const reused = editor.state.getSnapshot().occurrences[0]!
      const refreshAssets = vi.fn()
      const reuse = assetSource(ctx, generation, { refresh: refreshAssets }).codec!
      expect(reuse.clipboardText(reused.ref)).toBe(reused.clipboardText)
      expect(await reuse.serialize(reused.ref, signal)).toContain(asset.content)
      expect(assets).toHaveBeenCalledWith({ sessionId: SESSION }, signal)
      assets.mockResolvedValueOnce({ ok: true, value: { state: 'ready', assets: [] } })
      await expect(reuse.serialize(reused.ref, signal)).rejects.toThrow()
      expect(refreshAssets).toHaveBeenCalledExactlyOnceWith(SESSION)
      const read = materialReader(ctx, SESSION, generation)
      const originalDraft = editor.state.getSnapshot()
      const discover = () => read(originalDraft.draftRev, reused.occurrenceId, signal)
      assets.mockClear()
      expect(await read(originalDraft.draftRev, reused.occurrenceId + 1, signal)).toBeUndefined()
      expect(await read(originalDraft.draftRev + 1, reused.occurrenceId, signal)).toBeUndefined()
      expect(assets).not.toHaveBeenCalled()
      const record = await discover()
      expect(assets).toHaveBeenCalledExactlyOnceWith({ sessionId: SESSION }, signal)
      expect(record?.summary).toEqual(asset.summary)
      expect(record).not.toHaveProperty('content')
      expect(record?.source).toContain(asset.title)
      for (const changed of [[], [{ ...asset, version: 3 }], [{ ...asset, content: '{}' }], [{ ...asset, sourceSessionId: SESSION }]]) {
        assets.mockResolvedValueOnce({ ok: true, value: { state: 'ready', assets: changed } })
        expect(await record!.verify(signal)).toBe(false)
      }
      const cancel = new AbortController()
      const verifying = record!.verify(cancel.signal)
      cancel.abort()
      expect(await verifying).toBe(false)
      const switching = discover()
      mounted.set(OTHER)
      expect(await switching).toBeUndefined()
      mounted.set(SESSION)
      const rebinding = discover()
      binding = { ...current }
      expect(await rebinding).toBeUndefined()
      binding = current
      const awaitingApproval = record!.verify(signal)
      pendingInteractions.set(new Map([[SESSION, { kind: 'approval' }]]))
      expect(await awaitingApproval).toBe(false)
      pendingInteractions.set(new Map())
      expect(editor.state.getSnapshot()).toBe(originalDraft)
      const withFile = discover()
      editor.addAttachments([attachment])
      expect(await withFile).toBeUndefined()
      expect(await discover()).toBeUndefined()
      editor.removeAttachment(attachment)
      expect(await record!.verify(signal)).toBe(false)
      const restoredRecord = await discover()
      expect(await restoredRecord!.verify(signal)).toBe(true)
      const reconnecting = discover()
      generation.set({ id: 2, host: { home: '/home' } })
      expect(await reconnecting).toBeUndefined()
      const second = { ...asset, id: 'b'.repeat(64) as ReusableAsset['id'] }
      assets.mockResolvedValueOnce({ ok: true, value: { state: 'ready', assets: [second] } })
      expect(await addAsset(second, signal, false)).toBe('added')
      const both = editor.state.getSnapshot()
      expect(await read(both.draftRev, reused.occurrenceId, signal)).toBeUndefined()
      const other = both.occurrences[1]!
      await expect(reuse.serialize(other.ref, signal)).rejects.toThrow(format('reuseSendBlocked', { number: 2 }))
      assets.mockResolvedValueOnce({ ok: true, value: { state: 'ready', assets: [{ ...second, content: '{}' }] } })
      await expect(reuse.serialize(other.ref, signal)).rejects.toThrow(format('reuseSendChanged', { number: 2 }))
      expect(editor.state.getSnapshot()).toBe(both)
      assets.mockResolvedValueOnce({ ok: true, value: { state: 'ready', assets: [asset, second] } })
      expect(await reuse.serialize(other.ref, signal)).toBe(other.clipboardText)
      const checked = prepare(zh.discussSamplesPrompt)
      if (typeof checked === 'string') throw new Error('Missing material preview')
      const pendingSend = reuse.serialize(reused.ref, signal)
      editor.addAttachments([attachment])
      expect(checked.confirm()).toBe('draftBlocked')
      await expect(pendingSend).rejects.toThrow(format('draftBlocked'))
      editor.removeAttachment(attachment)
      expect(editor.state.getSnapshot().draft).toContain('基于这批数据')
      editor.setDraft('')
      const archived = { ...asset, history: 'e'.repeat(64) as NonNullable<ReusableAsset['history']> }
      const past = { ok: true, value: { state: 'ready', assets: [archived] } }
      assets.mockResolvedValueOnce(past).mockResolvedValueOnce(past)
      expect(await addAsset(archived, signal, false)).toBe('added')
      const archiveDraft = editor.state.getSnapshot()
      const oldRecord = await read(archiveDraft.draftRev, archiveDraft.occurrences[0]!.occurrenceId, signal)
      expect(assets).toHaveBeenLastCalledWith({ sessionId: SESSION, history: archived.history }, signal)
      expect(await oldRecord!.verify(signal)).toBe(false)
      expect(assets).toHaveBeenLastCalledWith({ sessionId: SESSION, history: archived.history }, signal)
      assets.mockResolvedValueOnce(past)
      const edited = oldRecord!.verify(signal)
      editor.setDraft('')
      expect(await edited).toBe(false)
      const label = [format('reuseDataset'), new Date(asset.created).toLocaleString(), asset.title].join(' · ')
      expect(editor.addReferences([{ source: reused.source, ref: reused.ref, clipboardText: reused.clipboardText, label }])).toBe(true)
      expect(await reuse.serialize(reused.ref, signal)).toBe(reused.clipboardText)
      editor.setDraft('')
      const focus = vi.spyOn(editor, 'focus')
      expect(prepare('Check the baseline')).toBe('added')
      expect(focus).toHaveBeenCalledOnce()
      editor.setDraft('')
      fullscreen = true
      expect(prepare('Inspect labels')).toBe('added')
      expect(fullscreen).toBe(false)
      expect(editor.state.getSnapshot().draft).toBe('Inspect labels')
      expect(prepare('Inspect labels')).toBe('duplicate')
      expect(focus).toHaveBeenCalledOnce()
      focus.mockRestore()
      editor.setDraft('First draft')
      const pending = prepare('Check the baseline')
      expect(editor.state.getSnapshot().draft).toBe('First draft')
      if (typeof pending === 'string') throw new Error('No append preview')
      editor.setDraft('Edited before confirming')
      expect(pending.confirm()).toBe('added')
      expect(editor.state.getSnapshot().draft).toBe('Edited before confirming\n' + 'Check the baseline')
      const changed = prepare('Compare options')
      if (typeof changed === 'string') throw new Error('No selection preview')
      binding = { ...current }
      expect(changed.confirm()).toBe('draftBlocked')
      binding = current
      const selection = { ownerId, revision: plan.revision, address: 'scope' }
      const runRequest = { ...selection, requestExecution: true as const }
      const earlier = prepare('Request execution', runRequest)
      if (typeof earlier === 'string') throw new Error('No request preview')
      pendingInteractions.set(new Map([[SESSION, { kind: 'approval' }]]))
      expect(prepare.interaction?.getSnapshot()).toBe('approval')
      expect(earlier.confirm()).toBe('approvalInChat')
      expect(prepare('Request execution', runRequest)).toBe('approvalInChat')
      expect(prepare('Continue discussing', selection)).toMatchObject({ prompt: 'Continue discussing' })
      pendingInteractions.set(new Map([[SESSION, { kind: 'question' }], [OTHER, { kind: 'approval' }]]))
      expect(prepare.interaction?.getSnapshot()).toBe('question')
      pendingInteractions.set(new Map([[OTHER, { kind: 'approval' }]]))
      expect(prepare.interaction?.getSnapshot()).toBeUndefined()
      expect(prepare('Request execution', runRequest)).toMatchObject({ prompt: 'Request execution' })
      pendingInteractions.set(new Map())
      expect(editor.state.getSnapshot().draft).not.toContain('Request execution')
      const refreshed = prepare('Select first item', selection)
      const outdated = prepare('Remove every selection', selection)
      if (typeof refreshed === 'string' || typeof outdated === 'string') throw new Error('No plan preview')
      scope.set({ status: 'live', value: structuredClone(currentPlan) })
      expect(refreshed.confirm()).toBe('added')
      scope.set({ status: 'live', value: { ...currentPlan, plan: { ...plan, revision: plan.revision + 1 } } })
      expect(outdated.confirm()).toBe('draftBlocked')
      expect(editor.state.getSnapshot().draft).not.toContain('Remove every selection')
      editor.setDraft('Existing draft')
      const snapshot = vi.fn(async (): Promise<RemoteResult<ResourceProtocolMap['eidolon-training']>> =>
        ({ ok: true, value: currentPlan }))
      Object.assign(ctx.remote.eidolonTraining, { snapshot })
      scope.set({ status: 'live', value: currentPlan })
      const pair = prepare('Compare these inputs', {
        research: true, ownerId, address: 'scope', target: { ownerId, itemId: next, version: 1 },
        compare: { address: 'scope', target: { ownerId, itemId: plan.items[0]!.id, version: 2 } },
        quote: '[train_plan input_check@2]\n[train_plan review@1]', quoteSummary: { body: 'Check inputs · Compare results' },
      })
      if (typeof pair === 'string') throw new Error('Missing comparison')
      expect(pair.confirm()).toBe('added')
      const comparison = editor.state.getSnapshot().occurrences[0]!
      const directory = { refresh: vi.fn() }
      const research = researchSource(ctx, generation, directory).codec!
      expect(await research.serialize(comparison.ref, signal)).toBe('\n> [train_plan input_check@2]\n> [train_plan review@1]\n')
      snapshot.mockResolvedValueOnce({ ok: true, value: { state: 'empty', plan: { ...plan, items: [plan.items[1]!] } } })
      await expect(research.serialize(comparison.ref, signal)).rejects.toThrow()
      expect(directory.refresh).not.toHaveBeenCalled()
      const denied = new RemoteError('remote-access/denied', 'private', { action: 'eidolonTraining/snapshot', reason: 'no-allow' })
      for (const frame of [
        { ok: true, value: { state: 'forbidden' } },
        { ok: false, error: denied },
        { ok: true, value: { state: 'mismatch' } },
      ] as const) {
        directory.refresh.mockClear()
        snapshot.mockResolvedValueOnce(frame)
        await expect(research.serialize(comparison.ref, signal)).rejects.toThrow()
        expect(directory.refresh).toHaveBeenCalledExactlyOnceWith(ownerId)
      }
      expect(await research.serialize(comparison.ref, signal)).toBe(comparison.clipboardText)
      expect(editor.state.getSnapshot().draft).toContain('Existing draft')
      expect(editor.state.getSnapshot().draft).toContain('Compare these inputs')
      expect(editor.state.getSnapshot().occurrences[0]?.ref).toBe(comparison.ref)
      const revised = { ...plan.items[0]!, title: 'Compare results', run: 'follow', status: 'pending' as const }
      const sameName = { ...plan, items: [revised, plan.items[1]!] }
      const names = workTitles(sameName, translate(zh))
      expect(names.get('input_check@2')).toContain('Audit')
      expect(names.get('review@1')).toBe('Compare results')
      expect(names.get('input_check@2')).not.toContain('private.csv')
      const submit = (quote: string) => {
        editor.setDraft('Follow exactly this run')
        const chip = researchChip(ownerId, quote, 'Selected inputs')
        expect(editor.addReferences([chip])).toBe(true)
        snapshot.mockResolvedValueOnce({ ok: true, value: { state: 'empty', plan: sameName } })
        return research.serialize(chip.ref, signal)
      }
      await expect(submit('[train_plan input_check@2 run follow]')).resolves.toContain('run follow')
      await expect(submit('[train_plan input_check@2 run follow]\n[train_plan review@1]')).rejects.toThrow()
      await expect(submit('[train_plan input_check@2 run vanished]')).rejects.toThrow()
      await expect(submit('[train_plan revision 3] input_check@2, review@1')).resolves.toContain('input_check@2, review@1')
      await expect(submit('[train_plan revision 3] review@1, review@1')).rejects.toThrow()
      await expect(submit('[train_plan revision 3] input_check@1')).rejects.toThrow()
      await expect(submit('[train_plan revision 2] review@1')).rejects.toThrow()
      editor.setDraft('Existing draft')
      const add = feedbackFor(ctx, SESSION, generation)
      expect(editor.addAttachments([attachment])).toBe(true)
      editor.setDraft('Keep my question')
      const pinned = {
        origin: { record: support, occurrence: publication, kind: 'evaluation' as const },
        target: { ...firstTarget, ownerId: support.ownerId, commitId: publication.commitId },
        recordAddress: 'record', offset: 10, selected: [{ row: 3, offset: 0 }, { row: 86, offset: 10 }], prompt: zh.errorQuestion,
      }
      const { serialize, clipboardText } = errorSource(ctx, generation).codec!
      fullscreen = true
      expect(await add(pinned)).toBe('added')
      expect(fullscreen).toBe(false)
      expect(exitFullscreen).toHaveBeenCalledTimes(3)
      const first = editor.state.getSnapshot()
      expect(first.draft).toContain('Keep my question')
      expect(first.draft).toContain(zh.errorQuestion)
      expect(first.draft).not.toContain('Sensitive input')
      expect(first.attachmentIds).toEqual([attachment])
      const line = await serialize(first.occurrences[0]!.ref, signal)
      expect(line).toContain('[self-test:rows:0.3,10.86]')
      expect(line).toContain('/evaluation]')
      expect(selfTestErrors).toHaveBeenLastCalledWith(expect.objectContaining({ commitId: runEnd }), signal)
      expect(line).not.toContain(support.ownerId)
      expect(line).not.toContain('Sensitive input')
      expect(await add(pinned)).toBe('errorDuplicate')
      editor.setDraft('Target stays')
      const examples = [sample(3), sample(86)]
      vi.stubGlobal('crypto', {})
      expect(await add({ ...pinned, examples })).toBe('excerptUnavailable')
      vi.stubGlobal('crypto', webcrypto)
      expect(await add({ ...pinned, examples })).toBe('added')
      const saved = editor.state.getSnapshot()
      const error = saved.occurrences.find(item => item.source === 'eidolon-self-test')!
      expect(JSON.stringify(saved)).not.toMatch(/Sensitive input|Original label|Wrong guess/u)
      expect(error.label).toBe('errorExcerptLabel')
      expect(clipboardText(error.ref)).toBe(line)
      const sent = await serialize(error.ref, signal)
      const excerptPreview = errorSummary(String, publication, pinned.selected, examples)
      expect(sent).toContain(excerptPreview.replaceAll('\n', '\n> '))
      expect(sent).toContain('[self-test:examples:0.3,10.86]')
      expect(sent).not.toContain(support.ownerId)
      history.mockResolvedValueOnce({ ok: true, value: { state: 'ready', versions: [] } })
      await expect(serialize(error.ref, signal)).rejects.toThrow('errorExpired')
      const staleRead = serialize(error.ref, signal)
      generation.set({ id: 3, host: { home: '/other' } })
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
      expect(await add({ ...pinned, origin: { record: support, occurrence: run, kind: 'run', runEnd },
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
      expect(await append('Wrong record')).toBe('mismatch')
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
  const slots = new Map<string, { name: string; key?: string }>()
  ctx.provide('remote', {
    $mount: async () => unmount, eidolonTraining: remote, eidolonBoard: {}, pluginInventory: { list },
    $on: (event: string, fn: () => void) => {
      expect(event).toBe('plugin-manager/changed')
      return changes.subscribe(fn)
    },
  })
  ctx.provide('remote:pluginInventory', { list })
  const commands = new Map<string, string>()
  ctx.provide('commandUi', { register: ({ name, label }: { name: string; label(): string }) => {
    commands.set(name, label())
    return () => { commands.delete(name) }
  } })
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
    expect(slots.has('conversation.chat.turnTail')).toBe(false)
    expect(remote.snapshot).not.toHaveBeenCalled()
    const source = ctx.resources.source(trainingAddress(SESSION, 'directory'))
    const release = source.subscribe(() => {})
    await vi.waitFor(() => { expect(source.getSnapshot().value).toEqual(ready) })
    const late = Promise.withResolvers<typeof active>()
    list.mockImplementationOnce(() => late.promise)
    changed()
    changed()
    await vi.waitFor(() => { expect(slots.size).toBe(0) })
    expect(commands.size).toBe(0)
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
    expect(slots.has('conversation.input.overlay')).toBe(true)
    expect(slots.has('conversation.session.header.utilities')).toBe(true)
    expect(slots.has('conversation.user.text.node')).toBe(true)
    expect(slots.has('conversation.chat.node')).toBe(true)
    expect(slots.has('conversation.input.placeholder')).toBe(false)
    expect(slots.has('conversation.session.header.actions')).toBe(false)
    expect(slots.size).toBe(9)
    expect([...commands]).toEqual([['reuse', zh.reuse], ['explore', zh.exploreTitle]])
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
    expect(commands.size).toBe(0)
    expect(changes.listeners.size).toBe(0)
    expect(unmount).toHaveBeenCalledOnce()
    for (const dispose of [unregisterType, unregisterLocale]) expect(dispose).toHaveBeenCalledTimes(2)
    expect(unregisterTurn).toHaveBeenCalledTimes(10)
  } finally {
    await ctx.fiber.dispose()
  }
})
