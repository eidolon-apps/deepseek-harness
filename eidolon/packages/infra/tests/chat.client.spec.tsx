// @vitest-environment jsdom
/** Chat actions use the current Session's record directory and the existing draft editor. */
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { Evidence, referenceGroups } from '../src/client/Evidence.tsx'
import type { ReusableAsset } from '../src/shared/assets.ts'
import type { ArtifactCitation } from '../src/shared/artifacts.ts'
import { AssetPicker } from '../src/client/Assets.tsx'
import { ReportReference } from '../src/client/ReportReference.tsx'
import { zh } from '../src/client/locales.ts'
import { trainingAddress } from '../src/client/resource.ts'
import { navigationTarget, readTarget } from '../src/client/target.ts'
import type { PrepareDraft } from '../src/client/draft.ts'
import type { EidolonPlan, EidolonTrainingReport, EidolonWorkItem, TrainingHead } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})

const sessionId = 'current' as SessionId
const other = 'other' as SessionId
const record: TrainingHead = {
  ownerId: sessionId,
  title: '评论情感分类', revision: 4,
}
const copy: Record<string, string> = zh
const t = (key: string, params: Record<string, unknown> = {}) => {
  const label = copy[key]
  if (!label) throw new Error('Missing translation ' + key)
  return label.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name]))
}

let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('section')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => { root.unmount() })
  host.remove()
  vi.unstubAllGlobals()
})
afterAll(async () => { await page.current?.dispose() })

function click(text: string, scope: ParentNode = host) {
  const action = [...scope.querySelectorAll('button')].find(button => button.textContent?.includes(text))
  if (!action) throw new Error('Missing action ' + text)
  act(() => { action.click() })
}

it('offers a separate one-time trial only for an eligible model', async () => {
  const model = { id: 'selected', title: '客服分流', kind: 'model', version: 2, run: 'run-2',
    created: '2026-12-28T00:00:00Z', canTry: true, content: '{"path":"v2"}' }
  const addAsset = vi.fn(async () => 'added' as const)
  const close = vi.fn()
  const useResource = () => ({ failure: undefined, status: 'live' as const, value: { state: 'ready', assets: [model] } })
  const props = { sessionId, addAsset, close, useResource, t } as ComponentProps<typeof AssetPicker>
  act(() => { root.render(<AssetPicker {...props} />) })
  const dialog = page.current!.document.body
  expect(dialog.textContent).not.toContain(zh.trialAttach)
  expect(dialog.textContent).toContain(zh.trialEligible)
  act(() => { dialog.querySelector<HTMLInputElement>('input[type=radio]')!.click() })
  expect(addAsset).not.toHaveBeenCalled()
  await act(async () => { click(zh.trialAttach, dialog) })
  expect(addAsset).toHaveBeenCalledWith(model, expect.any(AbortSignal), true)
  expect(close).toHaveBeenCalledOnce()
})

it('previews only the selected asset and inserts it into the receiving draft on request', async () => {
  const asset = { id: 'version', title: '工单分类', kind: 'model', version: 2, run: 'run-1',
    created: '2026-04-10T00:00:00Z', content: '{"volume":"models","path":"v2"}' }
  const second = { ...asset, id: 'other', version: 3, run: 'run-2' }
  const addAsset = vi.fn(async () => 'added' as const)
  const close = vi.fn()
  const useResource = () => ({ failure: undefined, status: 'live' as const, value: { state: 'ready', assets: [asset, second] } })
  const props = { sessionId, addAsset, sourceTitle: () => '客服复核', close, useResource, t } as ComponentProps<typeof AssetPicker>
  act(() => { root.render(<AssetPicker {...props} />) })
  const dialog = page.current!.document.body
  expect(dialog.textContent).not.toContain(asset.content)
  const choices = dialog.querySelectorAll<HTMLInputElement>('input[type=radio]')
  act(() => { choices[0]!.click() })
  expect(dialog.textContent).toContain(asset.content)
  expect(addAsset).not.toHaveBeenCalled()
  expect(dialog.textContent).toContain('客服复核')
  await act(async () => { click(zh.reuseMore, dialog) })
  expect(close).not.toHaveBeenCalled()
  expect(addAsset).toHaveBeenCalledOnce()
  expect(dialog.textContent).not.toContain(asset.content)
  expect(dialog.textContent).toContain(zh.addedChoice)
  expect(choices[0]!.disabled).toBe(true)
  act(() => { choices[1]!.click() })
  await act(async () => { click(zh.reuseAdd, dialog) })
  expect(addAsset).toHaveBeenNthCalledWith(1, asset, expect.any(AbortSignal), false)
  expect(addAsset).toHaveBeenNthCalledWith(2, second, expect.any(AbortSignal), false)
  expect(close).toHaveBeenCalledOnce()
})

it('previews an aggregate quote without paths, labels, sample text or a record write marker', () => {
  const item: EidolonWorkItem = {
    id: 'quality' as EidolonWorkItem['id'], version: 1, deliverable: 'data', status: 'done',
    title: 'private title', files: ['private.csv'], answer: 'private label', question: 'private sample',
    criteria: 'criteria', unit: 'row', missing: [], dependsOn: [], selected: true,
    report: {
      run: 'report-1', digest: 'private digest', volume: 'private volume', path: 'private path',
      rows: 12500, kept: 12475, duplicates: 20, conflicts: 3, missing: 2, reloaded: true,
    },
  }
  const plan: EidolonPlan = { ownerId: record.ownerId, revision: 3, items: [item], goal: 'private goal' }
  const confirm = vi.fn(() => 'added' as const)
  const prepareDraft = vi.fn<PrepareDraft>((text, selection) => ({
    prompt: text, reportSummary: selection?.reportSummary, reference: selection?.quoteSummary?.body ?? '', confirm,
  }))
  act(() => { root.render(<ReportReference {...{ prepareDraft, t, plan, item }} address="scope" />) })
  click(zh.analyzeReport)
  expect(prepareDraft.mock.calls[0]?.[0]).toBe(zh.analyzeQuestion)
  expect(prepareDraft.mock.calls[0]?.[1]?.quote).toBe('[train_plan quality@1 run report-1]')
  expect(prepareDraft.mock.calls[0]?.[1]?.reportSummary).toMatchInlineSnapshot(`"数据质量报告 · 共 12500 条，保留 12475 条，重复 20 条，冲突 3 条，缺失 2 条。"`)
  expect(confirm).not.toHaveBeenCalled()
  const modal = page.current?.document
  expect(modal?.body.textContent).toContain('保留 12475 条')
  expect(modal?.body.textContent).not.toContain('private.csv')
  click(zh.cancel, modal)
  expect(confirm).not.toHaveBeenCalled()
  click(zh.quoteReport)
  expect(prepareDraft.mock.calls[1]?.[0]).toBe('')
  click(zh.append, modal)
  expect(confirm).toHaveBeenCalledOnce()
  expect(host.textContent).not.toContain(zh.added)
})

it('quotes teacher agreement with comparable baseline counts and excludes scores on another population', () => {
  const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
  const score = (errors: number, of: number): EidolonTrainingReport => {
    const verdict = errors > 5 ? 'missed' : 'met'
    const value = 100 * errors / of
    return { metric: 'wrong', value, rows: of, errors, of, verdict, limits: [{ metric: 'wrong', isMain: true, value, verdict, max: 5 }] }
  }
  const quote = (of: number) => {
    const value = {
      state: 'ready', record: { id: record.ownerId, version: 2, latestVersion: 2, versions: [2],
        standardVersion: 1, goal: 'private goal', train: 200, dev: 100, test: 100 },
      learning: { model: 'private', sourceDigest: 'private', callDigest: 'private' }, runs: [],
      selected: { id: 'run-1', version: 2, created: '2026-12-01T00:00:00Z', status: 'done',
        minutes: 3, gpus: 1, memoryGiB: 4, acceptance: score(8, 100), baseline: score(3, of) },
    } as const
    act(() => { root.render(<ReportReference {...{ t, value, prepareDraft }} address="run" />) })
    click(zh.quoteReport)
    const selection = prepareDraft.mock.lastCall?.[1]
    expect(selection).toMatchObject({ runId: 'run-1', version: 2 })
    expect(selection?.quote).toBeUndefined()
    return selection?.reportSummary
  }
  expect(quote(100)).toMatchInlineSnapshot(`"训练评测 · 与教师标注的一致性 · 错误率 · 基线 3%（3/100） · 当前模型 8%（8/100） · 上限 5% · 内部验收 · 未达标"`)
  expect(quote(60)).not.toContain(zh.baseline)
})

it('uses the section only for navigation, leaving a single authorized run resource', () => {
  const target = { ownerId: record.ownerId, version: 1, runId: 'run-1' }
  const training = { ...target, focus: 'evaluation' } as const
  expect(readTarget(training)).toEqual(target)
  expect(navigationTarget(sessionId, { sessionId, training })).toEqual(training)
  expect(navigationTarget(other, { sessionId, training })).toBeNull()
  expect(trainingAddress(sessionId, 'scope', training))
    .toBe(trainingAddress(sessionId, 'scope', { ...target, focus: 'experiments' }))
})

it('keeps distinct return addresses on one card and does not merge unavailable evidence into it', async () => {
  const id = 'a'.repeat(64) as ReusableAsset['id']
  const asset: ReusableAsset = { id, title: 'Review', version: 1, kind: 'evaluation', content: '{}', created: '2026-10-30' }
  const citation = (n: number) => ({ turnSeq: n, messageSeq: n + 1, messageId: String(n) } as ArtifactCitation)
  const scroll = vi.fn()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scroll, configurable: true })
  onTestFinished(() => { Reflect.deleteProperty(Element.prototype, 'scrollIntoView') })
  const groups = referenceGroups([{ id, asset, citation: citation(8) }, { id, asset, citation: citation(5) },
    { id, asset, citation: citation(5) }, { id, citation: citation(2) }])
  expect(groups).toHaveLength(2)
  const revealCitation = vi.fn(async () => 'landed' as const)
  const props = {
    t, groups, board: { state: 'ready', versions: [], layout: null },
    target: { assetId: id, messageSeq: citation(5).messageSeq },
    addAsset: vi.fn(), revealResult: vi.fn(), revealCitation, prepareDraft: vi.fn(), refreshBoard: vi.fn(),
  } as ComponentProps<typeof Evidence>
  act(() => { root.render(<Evidence {...props} />) })
  expect(scroll).toHaveBeenCalledOnce()
  expect(document.activeElement).toBe(host.querySelector('article'))
  expect(host.querySelectorAll('article')).toHaveLength(2)
  expect(host.textContent).toContain(zh.reuseSent)
  const technical = host.querySelector<HTMLDetailsElement>('article details details')!
  expect(technical.open).toBe(false)
  expect(technical.querySelector('summary')?.textContent).toBe(zh.reuseTechnical)
  expect(technical.querySelector('pre')?.textContent).toContain(asset.content)
  expect(host.textContent).not.toContain(zh.reusePreview)
  await act(async () => {
    const items = [...host.querySelectorAll<HTMLButtonElement>('article button')]
    items.find(item => item.textContent === t('reuseReturn', { number: 2 }))!.click()
  })
  expect(revealCitation).toHaveBeenCalledWith(citation(8), expect.any(AbortSignal))
})

it('follows the chosen message when a source is reused, revoked and restored', () => {
  const id = 'a'.repeat(64) as ReusableAsset['id']
  const otherId = 'b'.repeat(64) as ReusableAsset['id']
  const asset: ReusableAsset = { id, title: 'Inputs', version: 1, kind: 'dataset', content: '{}', created: '2026-10-30' }
  const model = { ...asset, id: otherId, kind: 'model' as const, title: 'Candidate' }
  const older = { turnSeq: 4, messageSeq: 5, messageId: 'one' } as ArtifactCitation
  const newer = { turnSeq: 9, messageSeq: 10, messageId: 'two' } as ArtifactCitation
  const addAsset = vi.fn()
  const prepareDraft = vi.fn()
  const refreshBoard = vi.fn()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: vi.fn(), configurable: true })
  onTestFinished(() => { Reflect.deleteProperty(Element.prototype, 'scrollIntoView') })
  function view(messageSeq?: ArtifactCitation['messageSeq'], revoked = false) {
    const groups = referenceGroups([
      { id: otherId, citation: newer, ...!revoked && { asset: model } },
      { id, asset, citation: newer }, { id, asset, citation: older },
    ])
    const props = {
      t, groups, board: { state: 'ready', versions: [], layout: null }, addAsset, prepareDraft,
      target: messageSeq ? { assetId: id, messageSeq } : undefined,
      revealCitation: vi.fn(), revealResult: vi.fn(), refreshBoard,
    } as ComponentProps<typeof Evidence>
    act(() => { root.render(<Evidence {...props} />) })
  }
  view()
  expect(host.textContent).toContain(zh.guidePair)
  view(older.messageSeq)
  expect(host.textContent).toContain(zh.guideData)
  expect(host.textContent).not.toContain(zh.guidePair)
  expect(host.querySelector('article')?.textContent).toContain(asset.title)
  expect(host.querySelector('h3')?.textContent).toBe(zh.otherReferences)
  view(newer.messageSeq, true)
  expect(host.textContent).toContain(zh.guideIncomplete)
  expect(host.textContent).not.toContain(zh.guideData)
  expect(host.textContent).not.toContain(model.title)
  click(zh.refresh, host)
  expect(refreshBoard).toHaveBeenCalledOnce()
  view(newer.messageSeq)
  expect(host.textContent).toContain(zh.guidePair)
  expect(host.textContent).not.toContain(zh.guideIncomplete)
  expect(addAsset).not.toHaveBeenCalled()
  expect(prepareDraft).not.toHaveBeenCalled()
})
