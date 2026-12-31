// @vitest-environment jsdom
/** Follow the same authorized sources across navigation, draft review and sent messages. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type { UserTextFacts } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import type { PrepareDraft } from '../src/client/draft.ts'
import { en, zh } from '../src/client/locales.ts'
import { researchChip, researchSource, workTitles } from '../src/client/ResearchReference.ts'
import { ResearchTrail } from '../src/client/ResearchTrail.tsx'
import { referenceRule, SentArtifact } from '../src/client/SentArtifact.tsx'
import { artifactReference, type ArtifactCitation, type ArtifactOccurrence } from '../src/shared/artifacts.ts'
import type { SavedProposal } from '../src/shared/board.ts'
import type { EidolonPlan, EidolonWorkId, EidolonWorkItem, PlaygroundVersion, ResearchObservation } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

const translate = (dict: Record<string, string>) => (key: string, params: Record<string, unknown> = {}) =>
  dict[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))
const t = translate(zh)
const ownerId = brandString<SessionId>('main')
const head = { ownerId, title: 'Study', revision: 8 }
const plan: EidolonPlan = { ownerId, revision: 4, goal: 'Compare', items: [] }
const check: ResearchObservation = {
  id: brandString<EidolonWorkId>('table'), title: 'input.csv', digest: 'f'.repeat(64), version: 1,
  inspection: { on: 'source', filters: 0 }, measurements: [{ name: 'rows', value: 100 }],
}
const training: ResearchObservation = {
  ...check, id: brandString<EidolonWorkId>('subset'), measurements: [{ name: 'rows', value: 60 }],
  inspection: { on: 'training', filters: 0, trainingDigest: 'd'.repeat(64), briefVersion: 4 },
}
const task: EidolonWorkItem = {
  id: brandString<EidolonWorkId>('trial'), version: 1, title: 'Method', question: 'Compare?', files: [],
  dependsOn: [], missing: [], deliverable: 'experiment', status: 'done', selected: true, run: 'retry',
  attempts: [{ run: 'initial', status: 'failed', approvedInputs: ['a'.repeat(64)] }],
}
const fact = { turnSeq: 1, messageSeq: 2, messageId: 'original' } as ArtifactCitation
const request = { turnSeq: 4, messageSeq: 5, messageId: 'save' } as ArtifactCitation
const citation = { turnSeq: 12, messageSeq: 13, messageId: 'compare' } as ArtifactCitation
const publication: ArtifactOccurrence = {
  turnSeq: 4 as SessionSeq, callSeq: 6 as SessionSeq, resultSeq: 7 as SessionSeq, callId: 'publish' as ArtifactOccurrence['callId'],
  commitId: brandString<ArtifactOccurrence['commitId']>('00000000-0000-4000-8000-000000000001'),
  request, kinds: ['plan'], target: { ownerId, version: 3, plan: true },
}
const version = { kind: 'plan', commitId: publication.commitId, version: 3, created: '2026-12-01T12:00:00Z' } as const

type Trail = ComponentProps<typeof ResearchTrail>
function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => { root.unmount() })
    host.remove()
    vi.unstubAllGlobals()
  })
  const modal = page.current!.document.body
  const confirm = vi.fn(() => 'added' as const)
  const prepareDraft = vi.fn<PrepareDraft>((prompt, selection) => ({
    prompt, reference: selection?.quoteSummary?.body ?? '', confirm,
  }))
  const actions = { back: vi.fn(), select: vi.fn(), showRequest: vi.fn(), compare: vi.fn(), reveal: vi.fn() }
  const openResearch = vi.fn()
  const resources = (record?: EidolonPlan, occurrences: ArtifactOccurrence[] = [], versions: PlaygroundVersion[] = []) =>
    ((address: string) => {
      let value: object = { state: 'empty', plan: record }
      if (address.includes('eidolon-playgrounds')) value = { state: 'ready', head }
      if (address.includes('eidolon-history')) value = { state: 'ready', versions }
      if (address.includes('eidolon-artifacts')) value = { state: 'ready', occurrences }
      if (!record) value = { state: 'forbidden' }
      return { status: 'live', value, failure: undefined }
    }) as Trail['useResource']
  function render(record: EidolonPlan | undefined, props: Partial<Trail> = {}) {
    act(() => { root.render(<ResearchTrail t={t} view="map" setView={vi.fn()} sessionId={ownerId} directory="local" head={head} pinned={undefined}
      requested first={undefined} linked={undefined} selected={undefined} cards={[]} occurrences={[publication]}
      fallback={null} receipt={() => null} resume={vi.fn()} prepareDraft={prepareDraft}
      useResource={resources(record, [publication], [version])} {...actions} {...props} />) })
  }
  function sent(quote: string, record?: EidolonPlan, occurrences?: ArtifactOccurrence[], versions?: PlaygroundVersion[]) {
    const raw = researchChip(ownerId, quote, 'Draft name').clipboardText
    const facts: Partial<UserTextFacts> & { chatMessage: ArtifactCitation } = { chatMessage: citation }
    const node = referenceRule.match(raw, 0, {
      read<K extends keyof UserTextFacts>(key: K) { return facts[key] as UserTextFacts[K] | undefined },
    })
    if (!node || node.id === 'text') throw new Error('Missing research reference')
    const props = {
      t, node, raw, sessionId: ownerId, openResearch, interactive: true, useResource: resources(record, occurrences, versions),
    } as ComponentProps<typeof SentArtifact>
    act(() => { root.render(<SentArtifact {...props} />) })
  }
  const button = (text: string, parent: HTMLElement = host) => [...parent.querySelectorAll('button')].find(row => row.textContent === text)
  const click = (text: string, parent: HTMLElement = host) => {
    const target = button(text, parent)
    if (!target) throw new Error('Missing ' + text + ' in ' + parent.textContent)
    act(() => { target.click() })
  }
  return { ...actions, resources, render, sent, click, button, host, modal, openResearch, prepareDraft, confirm }
}

it('reopens the exact blocked work before earlier cards and respects an explicit selection', () => {
  const view = mount()
  const latest: EidolonWorkItem = { id: task.id, version: 2, title: 'Alternative', question: 'Use less data?', status: 'ready',
    dependsOn: [], missing: [], deliverable: 'experiment', selected: true,
    experiment: { entry: 'review.py', gpus: 0, seconds: 15, outputs: ['summary'] },
    files: ['review.py', 'full.csv'] }
  const blocked = { ...latest, id: brandString<EidolonWorkId>('blocked'), title: 'Audit', question: 'Audit all?',
    status: 'blocked' as const, inputBlock: { reason: 'reserved' as const, fileIndex: 1 } }
  const record = { ...plan, items: [latest, blocked], changedIds: [latest.id] }
  const useResource = view.resources(record, [], [{ ...version, version: 2, kind: 'report-check', taskId: blocked.id }])
  view.render(record, { requested: false, useResource })
  expect(view.host.textContent).toContain(t('requestReserved', { number: 2, file: 'full.csv' }))
  expect(view.button(zh.experimentStart)).toBeUndefined()
  view.click(zh.reviewInputs)
  expect(view.prepareDraft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ quote: '[train_plan blocked@2]' }))
  view.render(record, { requested: false, useResource, selected: { key: 'trial@2' } })
  expect(view.host.textContent).toContain('Use less data?')
  expect(view.host.textContent).toContain('full.csv')
  view.click(zh.experimentStart)
  expect(view.prepareDraft).toHaveBeenLastCalledWith(expect.any(String), expect.objectContaining({ requestExecution: true }))
})

it('shows program measurements and missing outputs before expanding details', () => {
  const view = mount()
  const experiment = { entry: 'review.py', gpus: 0, seconds: 15, outputs: ['summary', 'weights'] }
  const result = { run: 'retry', volume: 'v', seconds: 7, digest: 'hidden', files: [], missing: ['weights'],
    metrics: [{ name: 'average', value: 4 }] }
  const record = { ...plan, items: [{ ...task, experiment, result }] }
  view.render(record, { requested: false })
  expect(view.host.textContent).toContain(zh.programMetrics)
  expect(view.host.textContent).toContain('average · 4')
  expect(view.host.textContent).toContain(t('missingOutputs', { names: 'weights' }))
  expect(view.host.textContent).not.toContain('hidden')
  expect(view.button(zh.analyzeReport)).toBeDefined()
  view.click(zh.canvasDetail)
  expect(view.host.textContent).toContain('hidden')
})

it.each([zh, en])('separates checks, repeated filters and long methods in $numberLocale', copy => {
  const filtered = { ...check, inspection: { on: 'source', filters: 1 } } as const
  const method = 'Keep the original settings and adjust only the last condition. '.repeat(8)
  const titles = workTitles({
    ...plan,
    items: [{ ...task, version: 2, method: method + 'later' }, { ...task, method: method + 'early' }],
    observations: [
      { ...filtered, version: 3 }, { ...filtered, version: 2 }, check, training,
      { ...training, version: 2, inspection: { on: 'training', filters: 1, briefVersion: 4, trainingDigest: 'd'.repeat(64) } },
    ],
  }, translate(copy))
  expect(new Set(titles.values()).size).toBe(7)
  expect(titles.get('table@1')).toContain(copy.checkSource)
  expect(titles.get('table@2')).toContain(copy.checkFilteredSource)
  expect(titles.get('subset@1')).toContain(copy.checkTraining)
  expect(titles.get('subset@2')).toContain(copy.checkFilteredTraining)
  expect(titles.get('trial@1')).toContain('early')
  expect(titles.get('trial@2')).toContain('later')
  expect([...titles.values()].join(' ')).not.toMatch(/trial@|fffffff|ddddddd|initial|retry|adjust only/u)
})

it.each([zh, en])('distinguishes revised criteria without quoting paths or code in $numberLocale', copy => {
  const initial = { ...task, criteria: 'Check every batch', method: 'Sample' }
  const revised = { ...initial, version: 2, criteria: 'Check the first batch' }
  const record = { ...plan, items: [revised, initial] }
  const names = workTitles(record, translate(copy))
  expect(names.get('trial@1')).toBe('Method · Check every batch')
  expect(names.get('trial@2')).toBe('Method · Check the first batch')
  for (const criteria of ['See private.csv', '参阅私有.csv', 'Read /tmp/private', 'See localfile', 'print("private")', '```python\nprint("private")\n```']) {
    const hidden = { ...initial, files: ['localfile'], criteria }
    const safe = workTitles({ ...plan, items: [hidden, { ...hidden, version: 2, criteria: criteria + ' again' }] }, translate(copy))
    expect(new Set(safe.values()).size).toBe(2)
    expect([...safe.values()].join(' ')).not.toMatch(/private|私有|localfile/u)
  }
})

it.each([zh, en])('identifies the first selection only while it remains available in $numberLocale', copy => {
  const view = mount()
  const t = translate(copy)
  const selected = { key: 'table@1' }
  const single = { ...plan, observations: [check] }
  const record = { ...plan, observations: [check, training] }
  const name = workTitles(record, t).get(selected.key)!
  view.render(single, { selected, t })
  expect(view.button(copy.compareHere)).toBeUndefined()
  expect(view.button(copy.cancelCompare)).toBeUndefined()
  view.render(record, { selected, t })
  view.click(copy.compareHere)
  expect(view.compare).toHaveBeenCalledExactlyOnceWith(selected)
  view.render(record, { selected, first: selected, t })
  expect(view.host.textContent).toContain(t('compareChooseNode', { name }))
  expect(view.button(copy.compareHere)).toBeUndefined()
  view.click(copy.cancelCompare)
  expect(view.compare.mock.calls).toEqual([[selected], []])
  expect(view.select).not.toHaveBeenCalled()
  view.render(single, { selected, first: selected, t })
  expect(view.host.textContent).toContain(t('compareNoOther', { name }))
  expect(view.button(copy.cancelCompare)).toBeDefined()
  view.render({ ...plan, observations: [training] }, { selected: { key: 'subset@1' }, first: selected, t })
  expect(view.host.textContent).toContain(copy.canvasMissing)
  expect(view.host.textContent).not.toContain(name)
  view.click(copy.cancelCompare)
  expect(view.prepareDraft).not.toHaveBeenCalled()
  expect(view.confirm).not.toHaveBeenCalled()
})

it('does not count an unpinnable proposal as a second source', () => {
  const view = mount()
  const version: SavedProposal = {
    proposalId: brandString<SavedProposal['proposalId']>('idea'), versionId: brandString<SavedProposal['versionId']>('initial'),
    operationId: brandString<SavedProposal['operationId']>('save'), created: '2026-12-01T12:00:00Z',
    revision: 1, parent: null, choices: { goal: 'Next steps' },
  }
  view.render({ ...plan, observations: [check] }, {
    selected: { key: 'table@1' }, cards: [{ type: 'proposal', address: { kind: 'proposal', versionId: version.versionId }, version }],
  })
  expect(view.host.querySelectorAll('.react-flow__node')).toHaveLength(2)
  expect(view.button(zh.compareHere)).toBeUndefined()
})

it('does not compare a single finished attempt to the design or an unfinished retry', () => {
  const view = mount()
  const key = 'trial@1'
  view.render({ ...plan, items: [{ ...task, attempts: [] }] }, { selected: { key, run: 'retry' } })
  expect(view.button(zh.compareHere)).toBeUndefined()
  view.render({ ...plan, items: [{ ...task, status: 'running' }] }, { selected: { key, run: 'initial' } })
  expect(view.button(zh.compareHere)).toBeUndefined()
  expect(view.compare).not.toHaveBeenCalled()
})

it.each([zh, en])('revisits materials for the exact attempt without changing the record in $numberLocale', copy => {
  const view = mount()
  const record = { ...plan, items: [task] }
  const selection = { selected: { key: 'trial@1', run: 'initial' }, t: translate(copy) }
  view.render(record, selection)
  view.click(copy.changeMaterials)
  expect(view.modal.textContent).toContain(copy.changeUndecidedPrompt)
  for (const choice of ['changeBatch', 'changeEvidence', 'changeUndecided', 'changeOwnWords'] as const) {
    view.click(copy[choice], view.modal)
    expect(view.button(copy[choice], view.modal)?.getAttribute('aria-pressed')).toBe('true')
    const [prompt, source] = view.prepareDraft.mock.calls.at(-1)!
    expect(prompt).toBe(choice === 'changeOwnWords' ? '' : copy[`${choice}Prompt`])
    expect(source).toMatchObject({ ownerId, research: true, attempt: 'initial', quote: '[train_plan trial@1 run initial]' })
    expect(source?.requestExecution).toBeUndefined()
    expect(source).not.toHaveProperty('compare')
    expect(view.modal.textContent).toContain(source?.quoteSummary?.body)
    expect(view.modal.textContent).not.toContain('trial@1')
    if (prompt) expect(view.modal.textContent).toContain(prompt)
  }
  expect(view.modal.textContent).not.toContain(copy.changeUndecidedPrompt)
  view.click(copy.cancel, view.modal)
  view.click(copy.changeMaterials)
  view.click(copy.changeEvidence, view.modal)
  view.render(undefined, selection)
  expect(view.modal.querySelector('[role="dialog"]')).toBeNull()
  view.render(record, selection)
  expect(view.modal.querySelector('[role="dialog"]')).toBeNull()
  expect(view.confirm).not.toHaveBeenCalled()
  view.click(copy.changeMaterials)
  view.click(copy.changeOwnWords, view.modal)
  view.click(copy.append, view.modal)
  expect(view.confirm).toHaveBeenCalledOnce()
  expect(view.compare).not.toHaveBeenCalled()
  expect(view.select).not.toHaveBeenCalled()
})

it('changes the comparison request without changing either source or requesting execution', () => {
  const view = mount()
  const record = { ...plan, observations: [training, check] }
  view.render(record, { selected: { key: 'subset@1' }, first: { key: 'table@1' } })
  expect(view.button(zh.changeMaterials)).toBeUndefined()
  const scope = view.host.querySelector('select')!
  const compare = zh.comparePreview
  expect(scope.value).toBe('compareOpen')
  for (const purpose of ['compareRead', 'compareDesign', 'compareRetest'] as const) {
    act(() => {
      scope.value = purpose
      scope.dispatchEvent(new Event('change', { bubbles: true }))
    })
    view.click(compare)
    const [prompt, selection] = view.prepareDraft.mock.calls.at(-1)!
    expect(prompt).toBe(zh[`${purpose}Prompt`])
    expect(view.modal.textContent).toContain(prompt)
    expect(selection?.quote).toBe('[train_plan table@1]\n[train_plan subset@1]')
    expect(selection?.requestExecution).toBeUndefined()
    view.click(zh.cancel, view.modal)
  }
  expect(view.confirm).not.toHaveBeenCalled()
  view.render(record, { selected: { key: 'table@1' }, first: { key: 'subset@1' } })
  expect(view.host.querySelector('select')?.value).toBe('compareOpen')
})

it.each([zh, en])('offers questions for one cited check and keeps its measurements out of the request in $numberLocale', copy => {
  const view = mount()
  const selected = { key: 'subset@1' }
  const record = { ...plan, observations: [check, training] }
  const translateCopy = translate(copy)
  const title = workTitles(record, translateCopy).get(selected.key)!
  const quote = '[train_plan subset@1]'
  view.render(record, { linked: selected, t: translateCopy })
  view.click(copy.checkDirections)
  expect(view.modal.textContent).toContain(copy.checkTraining)
  expect(view.modal.textContent).toContain(copy.findingTraining)
  expect(view.modal.textContent).not.toContain(copy.checkSource)
  expect(view.modal.querySelector('[aria-pressed=true]')).toBeNull()
  expect(view.button(copy.exampleAppend, view.modal)?.disabled).toBe(true)
  expect(view.prepareDraft).not.toHaveBeenCalled()
  for (const idea of ['ideaHoldout', 'ideaNeeds'] as const) {
    const prompt = copy[`${idea}Prompt`]
    view.click(copy[idea] + prompt, view.modal)
    expect(view.prepareDraft).toHaveBeenLastCalledWith(prompt, expect.objectContaining({
      ownerId, research: true, quote, target: { ownerId, itemId: training.id, version: training.version },
      quoteSummary: expect.objectContaining({ body: title }),
    }))
    expect(view.modal.textContent).toContain(title)
    expect(prompt).not.toMatch(/input\.csv|60|100|subset@|dddddd/u)
  }
  view.click(copy.cancel, view.modal)
  expect(view.confirm).not.toHaveBeenCalled()
  view.click(copy.checkDirections)
  view.click(copy.ideaHoldout + copy.ideaHoldoutPrompt, view.modal)
  view.click(copy.exampleAppend, view.modal)
  expect(view.confirm).toHaveBeenCalledOnce()
  expect(view.modal.querySelector('[role=dialog]')).toBeNull()
  expect(view.compare).not.toHaveBeenCalled()
  expect(view.select).not.toHaveBeenCalled()
  view.sent(quote, record)
  view.click(workTitles(record, t).get(selected.key)!)
  expect(view.openResearch).toHaveBeenCalledExactlyOnceWith(selected, citation)
})

it('drops a selected question on version, publication, comparison or access changes', () => {
  const view = mount()
  const fewer = { ...check, version: 2, measurements: [{ name: 'rows', value: 27 }] }
  const record = { ...plan, observations: [{ ...check, version: 3 }, fewer, check, training], items: [task] }
  const selected = { key: 'table@1' }
  const open = () => {
    view.render(record, { selected })
    expect(view.modal.querySelector('[role=dialog]')).toBeNull()
    view.click(zh.checkDirections)
    expect(view.modal.textContent).toContain(t('researchOrdinal', { name: check.title, number: 1 }))
    view.click(zh.ideaCoverage + zh.ideaCoveragePrompt, view.modal)
  }
  open()
  view.render(record, { selected: { key: 'table@3' } })
  expect(view.modal.querySelector('[role=dialog]')).toBeNull()
  view.click(zh.checkDirections)
  expect(view.modal.textContent).toContain(t('researchOrdinal', { name: check.title, number: 2 }))
  expect(view.button(zh.exampleAppend, view.modal)?.disabled).toBe(true)
  view.click(zh.ideaCoverage + zh.ideaCoveragePrompt, view.modal)
  expect(view.modal.textContent).toContain(t('researchOrdinal', { name: 'input.csv · 整表统计 · 100 行', number: 2 }))
  view.click(zh.cancel, view.modal)
  open()
  view.render(record, { selected, head: { ...head, revision: 9 } })
  expect(view.modal.querySelector('[role=dialog]')).toBeNull()
  for (const first of [selected, { key: 'subset@1' }]) {
    open()
    view.render(record, { first, selected })
    expect(view.button(zh.checkDirections)).toBeUndefined()
    expect(view.modal.querySelector('[role=dialog]')).toBeNull()
    expect(view.button(zh.cancelCompare)).toBeDefined()
  }
  open()
  view.render(undefined, { selected })
  expect(view.modal.querySelector('[role=dialog]')).toBeNull()
  expect(view.host.textContent).not.toContain(check.title)
  view.render(record, { selected })
  expect(view.modal.querySelector('[role=dialog]')).toBeNull()
  expect(view.confirm).not.toHaveBeenCalled()
})

it('keeps checks without scope or row counts and ordinary work on the existing actions', () => {
  const view = mount()
  for (const observation of [{ ...check, inspection: undefined }, { ...check, measurements: [{ name: 'columns', value: 3 }] }]) {
    view.render({ ...plan, observations: [observation, training] }, { selected: { key: 'table@1' } })
    expect(view.button(zh.checkDirections)).toBeUndefined()
    expect(view.button(zh.branchHere)).toBeDefined()
  }
  view.render({ ...plan, items: [task], observations: [training] }, { selected: { key: 'trial@1' } })
  expect(view.button(zh.checkDirections)).toBeUndefined()
  expect(view.button(zh.redoHere)).toBeDefined()
  expect(view.prepareDraft).not.toHaveBeenCalled()
})

it('closes the check preview for a pending interaction and requires a new choice when it clears', () => {
  const view = mount()
  const interaction = createSnapshotStore<string | undefined>(undefined)
  const prepareDraft = Object.assign(view.prepareDraft, { interaction })
  view.render({ ...plan, observations: [check] }, { selected: { key: 'table@1' }, prepareDraft })
  for (const kind of ['approval', 'question']) {
    view.click(zh.checkDirections)
    expect(view.button(zh.exampleAppend, view.modal)?.disabled).toBe(true)
    view.click(zh.ideaCoverage + zh.ideaCoveragePrompt, view.modal)
    act(() => { interaction.set(kind) })
    expect(view.modal.querySelector('[role=dialog]')).toBeNull()
    expect(view.button(zh.checkDirections)).toBeUndefined()
    act(() => { interaction.set(undefined) })
    expect(view.modal.querySelector('[role=dialog]')).toBeNull()
  }
  expect(view.confirm).not.toHaveBeenCalled()
})

it('reviews both checks in order, cancels locally and never reopens a revoked draft', () => {
  const view = mount()
  const record = { ...plan, observations: [training, check] }
  const selection = { selected: { key: 'subset@1' }, first: { key: 'table@1' } }
  const first = 'input.csv · 整表统计 · 100 行'
  const second = 'input.csv · 仅统计训练行 · 60 行'
  const compare = zh.comparePreview
  const quote = '[train_plan table@1]\n[train_plan subset@1]'
  view.render(record, selection)
  view.click(compare)
  expect(view.prepareDraft).toHaveBeenCalledWith(t('compareDraft', { first, second }), expect.objectContaining({ quote }))
  expect(view.modal.textContent).toContain(t('researchPair', { first, second }))
  view.click(zh.cancel, view.modal)
  expect(view.confirm).not.toHaveBeenCalled()
  view.click(compare)
  view.render(undefined, selection)
  expect(view.host.textContent).not.toContain('input.csv')
  expect(view.modal.textContent).not.toContain(first)
  view.render(record, selection)
  expect(view.button(zh.append, view.modal)).toBeUndefined()
  expect(view.confirm).not.toHaveBeenCalled()
  view.click(compare)
  view.click(zh.append, view.modal)
  expect(view.confirm).toHaveBeenCalledOnce()
  expect(view.compare).toHaveBeenCalledWith()
  view.sent(quote, record)
  view.click(first)
  view.click(second)
  expect(view.openResearch.mock.calls).toEqual([[selection.first, citation], [selection.selected, citation]])
  view.sent(quote, { ...record, observations: [training] })
  expect(view.button(first)).toBeUndefined()
  expect(view.host.textContent).toContain(t('linkedSource', { index: 1 }))
  expect(view.button(second)).toBeDefined()
  view.sent(quote)
  expect(view.host.textContent).not.toContain('input.csv')
  expect(view.host.querySelector('button')).toBeNull()
  view.sent(quote, record)
  expect(view.button(first)).toBeDefined()
  expect(view.openResearch).toHaveBeenCalledTimes(2)
})

it('marks a single unavailable reference without a comparison label or a substitute attempt', () => {
  const view = mount()
  const quote = '[train_plan trial@1 run initial]'
  for (const record of [undefined, { ...plan, items: [{ ...task, attempts: [] }] }]) {
    view.sent(quote, record)
    expect(view.host.textContent).toBe(zh.researchLinkUnavailable)
    expect(view.host.querySelector('button')).toBeNull()
  }
  view.sent(quote, { ...plan, items: [task] })
  expect(view.openResearch).not.toHaveBeenCalled()
  view.click('Method · 第 1 次 · ' + zh.runFailed)
  expect(view.openResearch).toHaveBeenCalledExactlyOnceWith({ key: 'trial@1', run: 'initial' }, citation)
})

it.each([zh, en])('reports a blocked submission and verifies the original draft again on retry in $numberLocale', async copy => {
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const generation = createSnapshotStore({ id: 1, host: { home: '/home' } })
  const binding = { ctx, session: createSnapshotStore({ sessionId: ownerId, openState: 'open', removed: false }) }
  const chip = researchChip(ownerId, '[train_plan trial@1 run initial]', 'Method')
  const state = createSnapshotStore({ draft: 'Try again', draftRev: 1, occurrences: [chip] })
  const before = state.getSnapshot()
  const snapshot = vi.fn()
  ctx.provide('sidebarRight', { mounted: createSnapshotStore(ownerId) })
  ctx.provide('sessions', { binding: () => binding, retainInfo: () => createSnapshotStore({ retainedBy: { mainView: 1 } }) })
  const editor = { state }
  ctx.provide('conversation', { input: { for: () => editor } })
  ctx.provide('remote', { eidolonTraining: { snapshot } })
  ctx.provide('locale', { bind: () => translate(copy) })
  const directory = { refresh: vi.fn() }
  const codec = researchSource(ctx, generation, directory).codec!
  const submit = () => codec.serialize(chip.ref, new AbortController().signal)
  for (const frame of [
    { ok: true, value: { state: 'forbidden' } },
    { ok: false, error: { code: 'remote-access/denied' } },
  ]) {
    snapshot.mockResolvedValueOnce(frame)
    await expect(submit()).rejects.toThrow(copy.researchPinsDenied)
  }
  snapshot.mockResolvedValueOnce({ ok: true, value: { state: 'mismatch' } })
  await expect(submit()).rejects.toThrow(copy.researchPinsMismatch)
  expect(directory.refresh.mock.calls).toEqual([[ownerId], [ownerId], [ownerId]])
  expect(state.getSnapshot()).toBe(before)
  snapshot.mockResolvedValueOnce({ ok: true, value: { state: 'empty', plan: { ...plan, items: [task] } } })
  expect(snapshot).toHaveBeenCalledTimes(3)
  await expect(submit()).resolves.toBe(chip.clipboardText)
})

it('keeps a save instruction separate from field evidence and unavailable messages', () => {
  const view = mount()
  const selected = { key: 'trial@1' }
  const record: EidolonPlan = {
    ...plan, origins: [{ id: task.id, version: 1, revision: 3 }],
    items: [{ ...task, facts: [{ field: 'question', message: fact }], unavailableFacts: ['criteria'] }],
  }
  view.render(record, { selected })
  view.click(t('researchFact', { field: zh.researchQuestion }))
  view.click(zh.researchSaveRequest)
  expect(view.showRequest.mock.calls).toEqual([[fact], [request]])
  expect(view.host.textContent).toContain(t('researchFactMissing', { field: zh.criteria }))
  expect(view.button(t('researchFact', { field: zh.criteria }))).toBeUndefined()
  view.click(zh.researchOrigin)
  expect(view.reveal).toHaveBeenCalledWith(publication, 'plan')
  expect(view.prepareDraft).not.toHaveBeenCalled()
})

it.each(['alternative', 'continue'] as const)('keeps the %s origin, cited retry and prerequisite separate', intent => {
  const view = mount()
  const required = { id: task.id, version: 1 }
  const later: EidolonWorkItem = {
    ...task, id: brandString<EidolonWorkId>('later'), title: 'Another approach', dependsOn: [task.id],
    branch: { intent, from: { ...required, run: 'initial' } }, prerequisites: [required],
    sources: [{ ...required, relation: 'use', role: 'result', run: 'retry' }],
  }
  const newer = { ...task, version: 2, title: 'New method' }
  const selected = { key: 'later@1' }
  const record = { ...plan, items: [newer, later, task] }
  view.render(record, { selected })
  const section = (name: string) => [...view.host.querySelectorAll('span')].find(row => row.textContent === name)?.parentElement
  const origin = intent === 'alternative' ? zh.researchAlternative : zh.researchContinuation
  const start = section(origin)?.querySelector('button')
  const used = section(zh.researchFrom)?.querySelector('button')
  const prior = section(zh.researchPrerequisite)?.querySelector('button')
  expect(start?.textContent).toContain(zh.runFailed)
  expect(used?.textContent).toContain(zh.done)
  expect(prior?.textContent).toBe(task.title)
  act(() => { start!.click(); used!.click(); prior!.click() })
  expect(view.select.mock.calls).toEqual([
    [{ key: 'trial@1', run: 'initial' }], [{ key: 'trial@1', run: 'retry' }], [{ key: 'trial@1' }],
  ])
  view.render({ ...record, items: [newer, later] }, { selected })
  expect(view.host.textContent).toContain(zh.missingSource)
  expect(section(origin)).toBeUndefined()
  expect(section(zh.researchPrerequisite)).toBeUndefined()
  expect(view.prepareDraft).not.toHaveBeenCalled()
})

it('keeps one link when the same work is the starting point, prerequisite and evidence', () => {
  const view = mount()
  const from = { id: task.id, version: task.version }
  const later: EidolonWorkItem = {
    ...task, id: brandString<EidolonWorkId>('later'), title: 'Another approach',
    branch: { intent: 'continue', from }, dependsOn: [task.id], prerequisites: [from],
    sources: [{ ...from, relation: 'use', role: 'baseline' }],
  }
  view.render({ ...plan, items: [later, task] }, { selected: { key: 'later@1' } })
  const links = [...view.host.querySelectorAll('button')].filter(row => row.textContent?.includes(task.title))
  expect(links).toHaveLength(1)
  expect(links[0]!.textContent).toContain(zh.researchContinuation)
  expect(links[0]!.textContent).toContain(zh.researchPrerequisite)
  expect(links[0]!.textContent).toContain('baseline')
  act(() => { links[0]!.click() })
  expect(view.select).toHaveBeenCalledExactlyOnceWith({ key: 'trial@1' })
})

it.each(['alternative', 'continue'] as const)('links a shared %s origin and evidence once per attempt with all roles', intent => {
  const view = mount()
  const from = { id: task.id, version: task.version, run: 'initial' }
  const later: EidolonWorkItem = {
    ...task, id: brandString<EidolonWorkId>('later'), title: 'Another approach', branch: { intent, from },
    sources: [
      { ...from, relation: 'use', role: 'baseline' }, { ...from, relation: 'compare', role: 'example' },
      { ...from, run: 'retry', relation: 'use', role: 'outcome' },
    ],
  }
  view.render({ ...plan, items: [later, task] }, { selected: { key: 'later@1' } })
  const links = [...view.host.querySelectorAll('button')].filter(row => row.textContent?.includes(task.title))
  expect(links).toHaveLength(2)
  const origin = intent === 'alternative' ? zh.researchAlternative : zh.researchContinuation
  expect(links[0]!.textContent).toContain(origin)
  expect(links[0]!.textContent).toContain('baseline')
  expect(links[0]!.textContent).toContain('example')
  expect(links[1]!.textContent).not.toContain(origin)
  expect(links[1]!.textContent).toContain('outcome')
  act(() => { links.forEach(link => link.click()) })
  expect(view.select.mock.calls).toEqual([[{ key: 'trial@1', run: 'initial' }], [{ key: 'trial@1', run: 'retry' }]])
})

it('returns only from the cited attempt and never substitutes the successful retry for the failure', () => {
  const view = mount()
  const first = { key: 'trial@1', run: 'initial' }
  const second = { key: first.key, run: 'retry' }
  const failure = 'Method · 第 1 次 · ' + zh.runFailed
  const success = 'Method · 第 2 次 · ' + zh.done
  const record = { ...plan, items: [task] }
  const quote = '[train_plan trial@1 run initial]\n[train_plan trial@1 run retry]'
  view.render(record, { linked: first })
  expect(view.host.textContent).toContain(failure)
  expect(view.host.textContent).toContain(t('researchApproval', { count: 1 }))
  view.click(zh.linkedMessage)
  expect(view.back).toHaveBeenCalledOnce()
  view.click(zh.compareHere)
  expect(view.compare).toHaveBeenCalledWith(first)
  view.render(record, { linked: first, first })
  expect(view.host.textContent).toContain(t('compareChooseAttempt', { name: failure }))
  view.click(t('researchAttempt', { number: 2, state: zh.done }))
  expect(view.select).toHaveBeenCalledExactlyOnceWith(second)
  expect(view.prepareDraft).not.toHaveBeenCalled()
  view.render(record, { linked: first, first, selected: second })
  expect(view.button(zh.linkedMessage)).toBeUndefined()
  expect(view.host.textContent).not.toContain(t('researchApproval', { count: 1 }))
  view.click(zh.comparePreview)
  expect(view.prepareDraft).toHaveBeenCalledWith(t('compareDraft', { first: failure, second: success }),
    expect.objectContaining({ quote, attempt: second.run, compare: expect.objectContaining({ attempt: first.run }) }))
  view.click(zh.cancel, view.modal)
  view.sent(quote, record)
  view.click(failure)
  view.click(success)
  expect(view.openResearch.mock.calls).toEqual([[first, citation], [second, citation]])
  const missing = { ...record, items: [{ ...task, attempts: [] }] }
  view.sent(quote, missing)
  expect(view.button(failure)).toBeUndefined()
  const remaining = view.host.querySelectorAll('button')
  expect(remaining).toHaveLength(1)
  expect(remaining[0]!.textContent).toContain(zh.done)
  act(() => { remaining[0]!.click() })
  expect(view.openResearch).toHaveBeenLastCalledWith(second, citation)
  view.render(missing, { linked: first })
  expect(view.host.textContent).toContain(zh.canvasMissing)
  expect(view.host.textContent).not.toContain(success)
  expect(view.button(zh.redoHere)).toBeUndefined()
  expect(view.confirm).not.toHaveBeenCalled()
})

it('checks the exact original result before enabling its half of a mixed comparison', () => {
  const view = mount()
  const result: ArtifactOccurrence = { ...publication, kinds: ['data'], target: { ownerId, version: 3 } }
  const token = artifactReference(result, 'data')
  const quote = '[train_plan trial@1]\n' + token
  const record = { ...plan, items: [task] }
  const versions = [{ ...version, kind: 'brief' as const }]
  view.sent(quote, record, [result], versions)
  view.click(zh.artifactData)
  expect(view.openResearch).toHaveBeenCalledWith({ token, resultSeq: result.resultSeq, kind: 'data' }, citation)
  for (const changed of [
    { ...result, target: { ...result.target, ownerId: brandString<SessionId>('other') } },
    { ...result, citation }, { ...result, kinds: ['brief'] as const },
    { ...result, commitId: brandString<ArtifactOccurrence['commitId']>('00000000-0000-4000-8000-000000000002') },
  ]) {
    view.sent(quote, record, [changed], versions)
    expect(view.button(zh.artifactData)).toBeUndefined()
    expect(view.button(task.title)).toBeDefined()
  }
  view.sent(quote)
  expect(view.host.querySelector('button')).toBeNull()
})

it.each([zh.branchHere, zh.redoHere])('waits for draft review before adding %s', label => {
  const view = mount()
  view.render({ ...plan, items: [task] }, { selected: { key: 'trial@1' } })
  view.click(label)
  expect(view.modal.textContent).toContain(task.title)
  expect(view.modal.textContent).not.toContain('trial@1')
  view.click(zh.cancel, view.modal)
  expect(view.confirm).not.toHaveBeenCalled()
  view.click(label)
  view.click(zh.append, view.modal)
  expect(view.confirm).toHaveBeenCalledOnce()
})
