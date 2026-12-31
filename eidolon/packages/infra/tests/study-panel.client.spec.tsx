// @vitest-environment jsdom
/** Navigate a live research trail between the relationship map and its review without a transport. */
import { brandNumber, brandString } from '@deepseek-ai/dsh-brand'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { MessageId } from '@deepseek-ai/dsh-llm'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import type { PrepareDraft } from '../src/client/draft.ts'
import { en, zh } from '../src/client/locales.ts'
import { ResearchTrail, type ResearchSelection, type ResearchView } from '../src/client/ResearchTrail.tsx'
import type { EidolonPlan, EidolonWorkId, EidolonWorkItem, ExperimentResult, ResearchObservation } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

const ownerId = brandString<SessionId>('main')
const message = { turnSeq: brandNumber<SessionSeq>(1), messageSeq: brandNumber<SessionSeq>(2), messageId: brandString<MessageId>('m') }
const proposal: EidolonWorkItem = {
  id: brandString<EidolonWorkId>('estimate'), title: 'Estimate', question: 'Can we estimate demand a week ahead?',
  version: 1, deliverable: 'proposal', status: 'proposed', dependsOn: [], selected: false, files: [], missing: [],
}
const plan: EidolonPlan = { ownerId, goal: 'Estimate demand', revision: 1, items: [proposal] }
const original: EidolonWorkItem = {
  ...proposal, why: 'The operator described a report.', criteria: 'Review only.',
  facts: [{ field: 'decision.conclusion', message }], unavailableFacts: ['criteria'],
  decision: { action: 'stop', conclusion: 'The report suggests a gain.', uncertainty: 'The inputs are unverified.' },
}

function mount(copy: Record<string, string> = zh) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => { root.unmount() })
    host.remove()
    vi.unstubAllGlobals()
  })
  const t = (key: string, params: Record<string, unknown> = {}) =>
    copy[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))
  const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
  const showRequest = vi.fn()
  const select = vi.fn()
  function Trail({ useResource }: { useResource: UseResource }) {
    const [selected, choose] = useState<ResearchSelection>()
    const [first, compare] = useState<ResearchSelection>()
    const [view, setView] = useState<ResearchView>('map')
    return <ResearchTrail view={view} setView={setView} sessionId={ownerId} head={{ ownerId, title: 'Study', revision: 3 }} directory="local"
      pinned={undefined} requested={false} linked={undefined} back={undefined} resume={() => choose(undefined)}
      t={t} useResource={useResource} selected={selected} select={target => { select(target); choose(target) }}
      first={first} compare={compare} cards={[]} occurrences={[]} fallback={null} receipt={() => null}
      prepareDraft={prepareDraft} showRequest={showRequest} reveal={vi.fn()} />
  }
  function render(record?: EidolonPlan, status = 'live') {
    const useResource = ((address: string) => {
      if (address.includes('eidolon-history')) return { status: 'live', value: { state: 'ready', versions: [] } }
      const value = record ? { state: 'empty', plan: record } : { state: 'forbidden' }
      return { status, value, failure: undefined }
    }) as UseResource
    act(() => { root.render(<Trail useResource={useResource} />) })
  }
  const panel = () => host.querySelector<HTMLElement>('[role=tabpanel]:not([hidden])')!
  const button = (text: string, scope: HTMLElement = host) => [...scope.querySelectorAll('button')].find(el => el.textContent === text)!
  const click = (text: string, scope = panel()) => act(() => { button(text, scope).click() })
  const review = () => act(() => {
    const tabs = host.querySelectorAll<HTMLButtonElement>('[role=tab]')
    Array.from(tabs).find(tab => tab.textContent?.startsWith(t('studyReview')))!.click()
  })
  const row = (text: string) => [...panel().querySelectorAll('li')].find(item => item.textContent?.includes(text))!
  const expand = (text: string) => act(() => { row(text).querySelector<HTMLButtonElement>('button[aria-expanded]')!.click() })
  return { host, t, render, panel, button, click, row, expand, review, prepareDraft, showRequest, select }
}

it.each([zh, en])('opens $studyReview from the keyboard for one question without code, metrics or a run', copy => {
  const { host, panel, button, render, expand, click, select, prepareDraft } = mount(copy)
  render(plan)
  const tab = button(copy.studyMap)
  expect(tab.getAttribute('aria-selected')).toBe('true')
  act(() => { tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) })
  expect(document.activeElement).toBe(button(copy.studyReview))
  expect(panel().textContent).toContain(proposal.question)
  expect(panel().textContent).not.toContain(copy.studyJudgments)
  expect(panel().textContent).not.toContain(copy.branchHere)
  expand(proposal.question)
  expect(panel().textContent).not.toContain(copy.attempts)
  expect(panel().textContent).not.toContain(copy.studyNoReceipt)
  expect(panel().textContent).not.toContain(copy.researchStop)
  expect(select).not.toHaveBeenCalled()
  click(copy.studyOpen)
  expect(document.activeElement).toBe(button(copy.studyMap, host))
  expect(select).toHaveBeenCalledWith({ key: 'estimate@1' })
  expect(panel().textContent).toContain(copy.branchHere)
  expect(prepareDraft).not.toHaveBeenCalled()
})

it.each([zh, en])('shows $studyGoal once and prioritizes recorded gaps over a long hypothesis until expanded', copy => {
  const item = {
    ...proposal, title: 'Delivery coverage', question: 'Which service intervals should we compare? '.repeat(8),
    missing: ['Delivery history', 'Opening hours'], criteria: 'Only discuss the available records.',
  }
  const { t, render, review, row, panel, expand, prepareDraft } = mount(copy)
  render({ ...plan, goal: 'Shorten queues', items: [item] })
  review()
  expect(panel().textContent).toContain(copy.studyGoal)
  expect(panel().textContent).toContain('Shorten queues')
  const work = row(item.title)
  expect(work.textContent).not.toContain('Shorten queues')
  expect(work.textContent).not.toContain(item.question)
  expect(work.textContent).toContain(t('needs', { items: item.missing.join(' · ') }))
  expand(item.title)
  expect(work.textContent).toContain(item.question)
  expect(work.textContent).toContain(item.criteria)
  expect(work.textContent).toContain(copy.studyMissing)
  for (const missing of item.missing) expect(work.textContent).toContain(missing)
  render({ ...plan, goal: '', items: [item] })
  expect(panel().textContent).not.toContain(copy.studyGoal)
  expect(panel().textContent).not.toContain('Shorten queues')
  expect(prepareDraft).not.toHaveBeenCalled()
})

it.each([zh, en])('keeps the original conclusion visible beside a correction in $studyReview', copy => {
  const correction: EidolonWorkItem = {
    ...proposal, id: brandString<EidolonWorkId>('timing'), title: 'Timing', why: 'The inputs arrived after the forecast.',
    sources: [{ id: original.id, version: 1, relation: 'revise', role: 'Correct the time' }],
    decision: { verdict: 'refuted', action: 'revise', conclusion: 'The gain cannot be reproduced.',
      uncertainty: 'True performance is unknown.', next: 'Use only data known before the forecast.' },
  }
  const { t, render, review, panel, expand, click, select, showRequest, prepareDraft, row } = mount(copy)
  render({ ...plan, revision: 2, items: [original, correction] })
  review()
  const old = row(original.decision!.conclusion)
  expect(old.textContent).toContain(copy.researchCorrections)
  expect(old.textContent).toContain(copy.studyReported)
  expect(old.textContent).toContain(copy.researchStop)
  expect(old.textContent).not.toContain(copy.researchSupported)
  expect(panel().textContent).toContain(correction.decision!.conclusion)
  expect(panel().textContent).toContain(copy.researchRefuted)
  expand(original.decision!.conclusion)
  expect(old.textContent).toContain(original.question)
  expect(old.textContent).toContain(copy.studyStop)
  expect(old.textContent).toContain(original.why)
  expect(old.textContent).toContain(original.criteria)
  expect(old.textContent).toContain(original.decision!.uncertainty)
  expect(old.textContent).toContain(t('researchFactMissing', { field: copy.criteria }))
  click(t('researchFact', { field: copy.researchConclusion }), old)
  expect(showRequest).toHaveBeenCalledWith(message)
  click(copy.revisedTo + ' · ' + correction.title, old)
  expect(select).toHaveBeenLastCalledWith({ key: 'timing@1' })
  review()
  expand(correction.decision!.conclusion)
  click(original.title)
  expect(select).toHaveBeenLastCalledWith({ key: 'estimate@1' })
  expect(prepareDraft).not.toHaveBeenCalled()
  click(copy.branchHere)
  expect(prepareDraft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ quote: '[train_plan estimate@1]' }))
})

it.each([zh, en])('warns about missing conclusion messages before opening $studyReview details', copy => {
  const { t, render, review, row, expand, click, showRequest, prepareDraft } = mount(copy)
  const { facts, ...rest } = original
  const unverified: EidolonWorkItem = { ...rest, unavailableFacts: ['decision.conclusion'] }
  render({ ...plan, items: [unverified] })
  review()
  const entry = row(original.title)
  expect(entry.textContent).toContain(copy.studyMessageMissing)
  expect(entry.textContent).not.toContain(copy.studyReported)
  render({ ...plan, items: [{ ...unverified, facts: facts! }] })
  expect(entry.textContent).toContain(copy.studyMessagePartial)
  expect(entry.textContent).not.toContain(copy.studyMessageMissing)
  expect(entry.textContent).not.toContain(copy.studyReported)
  expand(original.title)
  click(t('researchFact', { field: copy.researchConclusion }), entry)
  expect(showRequest).toHaveBeenCalledWith(message)
  expand(original.title)
  render({ ...plan, items: [original] })
  expect(entry.textContent).toContain(copy.studyReported)
  expect(entry.textContent).not.toContain(copy.studyMessagePartial)
  expect(prepareDraft).not.toHaveBeenCalled()
})

const partial: ExperimentResult = {
  run: 'initial', volume: 'test', seconds: 8, files: [], digest: 'd'.repeat(64),
  metrics: [{ name: 'delay', value: 0 }], missing: ['summary.csv'],
}
const trial: EidolonWorkItem = {
  ...proposal, id: brandString<EidolonWorkId>('trial'), title: 'Attempt comparison', question: 'What is the delay?',
  deliverable: 'experiment', experiment: { entry: 'measure.py', outputs: ['summary.csv'], seconds: 10, gpus: 0 },
  attempts: [{ run: partial.run, result: partial, status: 'failed' }], run: 'retry', status: 'done',
  result: { ...partial, run: 'retry', missing: [], metrics: [], files: [{ path: 'summary.csv', bytes: 20, digest: 'f'.repeat(64) }] },
}
const check: ResearchObservation = {
  id: brandString<EidolonWorkId>('sample'), version: 2, title: 'Subset', digest: 'e'.repeat(64),
  inspection: { on: 'training', filters: 1, briefVersion: 1, trainingDigest: 'b'.repeat(64) },
  measurements: [{ name: 'conflicts', value: 0 }],
}

it.each([zh, en])('browses $studyJudgments by publication and keeps the selected evidence during updates', copy => {
  const { render, review, panel, row, select, prepareDraft, t, expand } = mount(copy)
  const earlier: EidolonWorkItem = {
    ...original, title: 'Queues', sources: [
      { id: trial.id, version: 1, relation: 'compare', role: 'Unfinished output', run: partial.run },
      { id: check.id, version: 2, relation: 'use', role: 'Restricted group' },
    ],
  }
  const revised: EidolonWorkItem = {
    ...proposal, title: 'Counterexample', id: brandString<EidolonWorkId>('revised'),
    decision: { verdict: 'refuted', action: 'revise', conclusion: 'The queue grew.', uncertainty: 'Few samples.' },
    sources: [{ id: earlier.id, version: 1, relation: 'revise', role: 'Different hours' }],
  }
  const last: EidolonWorkItem = {
    ...proposal, title: 'Later shift', id: brandString<EidolonWorkId>('last'),
    decision: { verdict: 'unresolved', action: 'wait', conclusion: 'No readings yet.', uncertainty: 'Missing evidence.' },
  }
  function update(items: EidolonWorkItem[]) {
    const origins = items.map(({ id, version }, index) => ({ id, version, revision: index + 1 }))
    render({ ...plan, revision: items.length, items: [trial, ...items.toReversed()], observations: [check], origins })
  }
  update([earlier, revised])
  review()
  const choices = () => Array.from(panel().querySelectorAll<HTMLButtonElement>('button[aria-pressed]'))
  const first = () => panel().querySelector('li')
  const [prior, current] = choices()
  expect(current!.getAttribute('aria-label')).toContain(copy.studyLatest)
  expect(current!.getAttribute('aria-label')).toContain(copy.researchRefuted)
  expect(first()).toBe(row(revised.title))
  expect(prior!.getAttribute('aria-label')).toContain(copy.studyUnrated)
  expand(trial.question)
  act(() => { prior!.focus(); prior!.click() })
  const browsing = first()!
  expect(browsing).toBe(row(earlier.title))
  expect(browsing.textContent).toContain(copy.researchCorrections)
  expect(browsing.textContent).toContain(copy.checkFilteredTraining)
  expect(browsing.textContent).toContain('delay · 0')
  expect(browsing.textContent).toContain('summary.csv')
  expect(browsing.textContent).not.toContain(t('researchAttempt', { number: 2, state: copy.done }))
  update([earlier, revised, last])
  expect(first()).toBe(browsing)
  expect(document.activeElement).toBe(prior)
  expect(prior!.getAttribute('aria-pressed')).toBe('true')
  expect(choices()[2]!.getAttribute('aria-label')).toContain(copy.studyLatest)
  expect(choices()[2]!.getAttribute('aria-label')).toContain(copy.researchUnresolved)
  act(() => { choices()[2]!.click() })
  expect(first()).toBe(row(last.title))
  expect(first()!.textContent).toContain(last.decision!.uncertainty)
  expect(browsing.textContent).not.toContain('delay · 0')
  expect(row(trial.question).textContent).toContain('delay · 0')
  expect(panel().querySelectorAll('li')).toHaveLength(4)
  expect(select).not.toHaveBeenCalled()
  expect(prepareDraft).not.toHaveBeenCalled()
})

it('follows new publications until the reader opens a judgment, even when titles match', () => {
  const { render, review, panel, row, expand } = mount(en)
  const newer = { ...original, id: trial.id, decision: { ...original.decision!, conclusion: 'Need to replicate.' } }
  const third = { ...original, id: check.id, decision: { ...original.decision!, conclusion: 'Scope changed.' } }
  function publish(items: EidolonWorkItem[]) {
    const origins = items.map(({ id, version }, index) => ({ id, version, revision: index + 1 }))
    render({ ...plan, items, origins, revision: items.length })
  }
  publish([original])
  review()
  publish([original, newer])
  const entry = row(newer.decision.conclusion)
  expect(panel().querySelector('li')).toBe(entry)
  expand(newer.decision.conclusion)
  publish([original, newer, third])
  expect(panel().querySelector('li')).toBe(entry)
  expect(entry.textContent).toContain(newer.decision.uncertainty)
  const active = panel().querySelector('button[aria-pressed=true]')
  expect(active?.getAttribute('aria-label')).not.toContain(en.studyLatest)
  expect(panel().textContent).toContain(third.decision.conclusion)
})

it.each([zh, en])('keeps judgments with their recorded goals when the user changes direction in $studyReview', copy => {
  const { render, review, row, panel, prepareDraft, select, host, t } = mount(copy)
  const goal = 'Shorten waiting time'
  const other = 'Reduce storage cost'
  const second = { ...original, id: check.id, decision: { ...original.decision!, conclusion: 'No further delay.' } }
  const third = { ...original, id: brandString<EidolonWorkId>('cost'), decision: { ...original.decision!, conclusion: 'Cost is unknown.' } }
  const design = { ...proposal, id: trial.id, title: 'Sampling plan' }
  const items = [design, original, second]
  const origins = items.map(({ id, version }, index) => ({ id, version, revision: index + 1 }))
  render({ ...plan, goal, revision: 3, items, origins })
  const count = () => host.querySelector('[role=tab] [role=img]')?.getAttribute('aria-label')
  expect(count()).toBe(t('studyJudgmentCount', { count: 2 }))
  review()
  const choices = () => Array.from(panel().querySelectorAll<HTMLButtonElement>('button[aria-pressed]'))
  const first = () => panel().querySelector('li')
  expect(first()).toBe(row(second.decision.conclusion))
  expect(choices()[1]!.textContent).toContain(copy.studyLatest)
  const changed = {
    ...plan, goal: other, revision: 4, items: [{ ...design, version: 2 }, original, second, design],
    origins: [...origins.map(origin => ({ ...origin, originalGoal: goal })), { id: design.id, version: 2, revision: 4 }],
  }
  render(changed)
  expect(count()).toBe(t('studyJudgmentCount', { count: 2 }))
  expect(panel().textContent).toContain(other)
  expect(panel().textContent).toContain(copy.studyNoCurrentJudgment)
  expect(panel().textContent).not.toContain(copy.studyLatest)
  expect(panel().querySelector('button[aria-pressed=true]')).toBeNull()
  expect(first()?.textContent).not.toContain(goal)
  expect(row(second.decision.conclusion).textContent).toContain(copy.studyEarlierGoal + ' · ' + goal)
  const earlier = choices()[0]!
  expect(earlier.getAttribute('aria-label')).toContain(goal)
  act(() => { earlier.focus(); earlier.click() })
  const reading = first()
  expect(reading?.textContent).toContain(original.decision!.uncertainty)
  render({ ...changed, revision: 5, items: [...changed.items, third],
    origins: [...changed.origins, { id: third.id, version: 1, revision: 5 }] })
  expect(document.activeElement).toBe(earlier)
  expect(first()).toBe(reading)
  expect(reading?.textContent).toContain(goal)
  expect(earlier.getAttribute('aria-pressed')).toBe('true')
  expect(earlier.textContent).not.toContain(copy.studyLatest)
  expect(choices()[2]!.textContent).toContain(copy.studyLatest)
  expect(panel().textContent).not.toContain(copy.studyNoCurrentJudgment)
  act(() => { choices()[2]!.click() })
  expect(first()).toBe(row(third.decision.conclusion))
  expect(first()?.textContent).not.toContain(goal)
  expect(prepareDraft).not.toHaveBeenCalled()
  expect(select).not.toHaveBeenCalled()
})

it('keeps an open judgment and its keyboard focus when a goal change makes it historical', () => {
  const { render, review, row, panel } = mount(en)
  const second = { ...original, id: trial.id, decision: { ...original.decision!, conclusion: 'Needs review.' } }
  const items = [original, second]
  const origins = items.map(({ id, version }, index) => ({ id, version, revision: index + 1 }))
  render({ ...plan, items, origins, revision: 2 })
  review()
  const selected = panel().querySelector<HTMLButtonElement>('button[aria-pressed=true]')!
  act(() => { selected.focus(); selected.click() })
  const reading = row(second.decision.conclusion)
  render({ ...plan, revision: 3, goal: 'Manage costs', items: [...items, { ...proposal, id: check.id }],
    origins: [...origins.map(origin => ({ ...origin, originalGoal: plan.goal })), { id: check.id, version: 1, revision: 3 }] })
  expect(document.activeElement).toBe(selected)
  expect(selected.getAttribute('aria-label')).toContain(plan.goal)
  expect(panel().querySelector('li')).toBe(reading)
  expect(reading.textContent).toContain(second.decision.uncertainty)
  expect(reading.textContent).toContain(en.studyEarlierGoal + ' · ' + plan.goal)
  expect(panel().textContent).not.toContain(en.studyLatest)
  expect(panel().textContent).toContain(en.studyNoCurrentJudgment)
})

it('does not name a latest judgment when a publication is shared or an origin is unavailable', () => {
  const { render, review, panel } = mount(en)
  const second = { ...original, id: trial.id, title: 'Another assessment' }
  const items = [original, second]
  const origins = items.map(({ id, version }) => ({ id, version, revision: 1 }))
  render({ ...plan, items, origins })
  review()
  expect(panel().textContent).toContain(en.studyJudgments)
  expect(panel().textContent).not.toContain(en.studyLatest)
  render({ ...plan, items, origins: origins.slice(0, 1) })
  expect(panel().textContent).not.toContain(en.studyLatest)
})

it.each([zh, en])('distinguishes matching trials with the same display names as the map in $studyReview', copy => {
  const { t, render, review, row, expand, click, select, prepareDraft } = mount(copy)
  const twin = {
    ...trial, id: brandString<EidolonWorkId>('twin'), run: 'repeat', result: { ...trial.result!, run: 'repeat' },
    attempts: [{ run: 'first', result: { ...partial, run: 'first' }, status: 'failed' as const }],
  }
  render({ ...plan, items: [trial, twin] })
  for (const [number, key] of [[1, 'twin@1'], [2, 'trial@1']] as const) {
    review()
    const name = t('researchOrdinal', { name: trial.title, number })
    expand(name)
    click(copy.studyOpen, row(name))
    expect(select).toHaveBeenLastCalledWith({ key })
  }
  expect(prepareDraft).not.toHaveBeenCalled()
})

it('names missing inputs and resolves a prerequisite only through its recorded version', () => {
  const { render, panel, review, row, expand, prepareDraft } = mount(en)
  const prior = { ...proposal, deliverable: 'standard' as const, title: 'Original criteria' }
  const latest = { ...prior, version: 2, title: 'New criteria' }
  const baseline: EidolonWorkItem = {
    ...proposal, id: trial.id, title: 'Baseline check', status: 'blocked', deliverable: 'baseline',
    dependsOn: [prior.id], prerequisites: [{ id: prior.id, version: 1 }],
    missing: ['files', prior.id, 'answer', 'current'],
  }
  render({ ...plan, items: [baseline, latest, prior] })
  review()
  const work = row(baseline.title)
  expect(work.textContent).toContain(prior.title)
  expect(work.textContent).not.toContain(latest.title)
  expand(baseline.title)
  for (const name of [en.sourceData, en.answerColumn, en.predictionColumn]) expect(work.textContent).toContain(name)
  render({ ...plan, items: [baseline, latest] })
  expect(panel().textContent).not.toContain(prior.title)
  expect(work.textContent).toContain(en.canvasMissing)
  expect(work.textContent).not.toContain(latest.title)
  expect(prepareDraft).not.toHaveBeenCalled()
})

it.each([
  ['files', en.sourceData], ['answer', en.answerColumn], ['current', en.predictionColumn], ['deliverable', en.deliverable],
] as const)('keeps an unfinished prerequisite named %s distinct from a missing field', (id, field) => {
  const { render, review, row, expand, click, panel, t } = mount(en)
  const prior: EidolonWorkItem = {
    ...proposal, id: brandString<EidolonWorkId>(id), title: 'Sampling rule', deliverable: 'standard',
    criteria: 'One observation per day', unit: 'Day',
  }
  const baseline: EidolonWorkItem = {
    ...proposal, title: 'Baseline check', status: 'blocked', selected: true, deliverable: 'baseline',
    files: ['samples.csv'], answer: 'truth', current: 'estimated', unit: 'Day', criteria: 'Same days only',
    dependsOn: [prior.id], prerequisites: [{ id: prior.id, version: 1 }], missing: [id],
  }
  render({ ...plan, items: [prior, baseline] })
  review()
  const work = row(baseline.title)
  const expected = t('needs', { items: prior.title })
  expect(work.textContent).toContain(expected)
  expand(baseline.title)
  expect(work.textContent).toContain(prior.title)
  expect(work.textContent).not.toContain(field)
  click(en.studyOpen, work)
  expect(panel().textContent).toContain(expected)
  expect(panel().textContent).not.toContain(t('needs', { items: field }))
})

it('shows both gaps when the work and the identically named field are missing', () => {
  const { render, review, row, t, expand, click, panel } = mount(en)
  const prior: EidolonWorkItem = {
    ...proposal, id: brandString<EidolonWorkId>('files'), title: 'Sampling rule', deliverable: 'standard',
    criteria: 'One observation per day', unit: 'Day',
  }
  const data: EidolonWorkItem = {
    ...proposal, title: 'Data preparation', deliverable: 'data', dependsOn: [prior.id],
    prerequisites: [{ id: prior.id, version: 1 }], missing: ['files', 'files'], criteria: 'Keep complete rows', unit: 'Day',
  }
  render({ ...plan, items: [prior, data] })
  review()
  const both = t('needs', { items: prior.title + ' · ' + en.sourceData })
  expect(row(data.title).textContent).toContain(both)
  expand(data.title)
  click(en.studyOpen)
  expect(panel().textContent).toContain(both)
  review()
  render({ ...plan, items: [{ ...prior, status: 'done' }, { ...data, missing: ['files'] }] })
  expect(row(data.title).textContent).toContain(en.sourceData)
  expect(row(data.title).textContent).not.toContain(prior.title)
  expand(data.title)
  click(en.studyOpen)
  expect(panel().textContent).toContain(t('needs', { items: en.sourceData }))
  expect(panel().textContent).not.toContain(both)
})

it('distinguishes a check, a design, a partial attempt and an unverified citation on the same judgment', () => {
  const summary: EidolonWorkItem = { ...original, sources: [
    { id: check.id, version: check.version, relation: 'use', role: 'Checked rows' },
    { id: trial.id, version: 1, relation: 'compare', role: 'Initial run', run: partial.run },
    { id: trial.id, version: 1, relation: 'use', role: 'Original protocol' },
    { id: trial.id, version: 1, relation: 'compare', role: 'Unknown run', run: 'absent' },
  ] }
  const { render, review, expand, t, row, select, prepareDraft, click } = mount()
  render({ ...plan, items: [summary, trial], observations: [check] })
  review()
  expand(summary.title)
  const cited = row(summary.title)
  expect(cited.textContent).toContain(zh.studyMessage)
  expect(cited.textContent).not.toContain(zh.studyReported)
  expect(cited.textContent).toContain(zh.checkFilteredTraining)
  expect(cited.textContent).toContain(zh.canvasConflicts + ' · 0')
  expect(cited.textContent).toContain(zh.studyUnverified)
  expect(cited.textContent).toContain(zh.studyDesign)
  expect(cited.textContent).toContain(zh.programMetrics)
  expect(cited.textContent).toContain('delay · 0')
  expect(cited.textContent).toContain('summary.csv')
  const later = t('researchAttempt', { number: 2, state: zh.done })
  expect(cited.textContent).not.toContain(later)
  expand(trial.question)
  expect(row(trial.question).textContent).toContain(later)
  expect(row(trial.question).textContent).toContain(t('experimentFiles', { files: 1, metrics: 0 }))
  expect(row(trial.question).textContent).toContain(t('studyIncomplete', { count: 1 }))
  click(zh.studyCheck, cited)
  expect(select).toHaveBeenLastCalledWith({ key: 'sample@2' })
  expect(prepareDraft).not.toHaveBeenCalled()
  review()
  expand(summary.title)
  click(t('researchAttempt', { number: 1, state: zh.runFailed }), row(summary.title))
  expect(select).toHaveBeenLastCalledWith({ key: 'trial@1', run: partial.run })
  click(zh.branchHere)
  expect(prepareDraft).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ quote: '[train_plan trial@1 run initial]' }))
})

it('shows the report on its attempt and keeps an open run out of citation actions', () => {
  const baseline: EidolonWorkItem = {
    ...proposal, deliverable: 'baseline', status: 'done', run: 'baseline',
    report: { run: 'baseline', volume: 'test', path: 'baseline/data.jsonl', digest: 'd'.repeat(64),
      rows: 8, kept: 8, duplicates: 0, conflicts: 0, missing: 0, reloaded: true, compared: 6, wrong: 0 },
  }
  const { render, review, panel, expand, click, t, select, prepareDraft } = mount()
  const { result, ...current } = trial
  render({ ...plan, items: [baseline, { ...current, status: 'pending' }] })
  review()
  expand(baseline.question)
  expect(panel().textContent).toContain(t('reportCounts', { compared: 6, wrong: 0 }))
  expand(trial.question)
  click(t('researchAttempt', { number: 2, state: zh.pendingWork }))
  expect(select).toHaveBeenLastCalledWith({ key: 'trial@1', run: 'retry' })
  expect(panel().textContent).not.toContain(zh.branchHere)
  expect(prepareDraft).not.toHaveBeenCalled()
})

it('removes the review for unavailable or foreign work and offers it for checks alone', () => {
  const { render, review, host, expand, button, select, prepareDraft } = mount()
  render({ ...plan, items: [original] })
  review()
  expand(original.title)
  render({ ...plan, items: [original] }, 'loading')
  expect(host.textContent).not.toContain(original.decision!.conclusion)
  render()
  expect(button(zh.studyReview)).toBeUndefined()
  render({ ...plan, ownerId: brandString<SessionId>('other') })
  expect(host.textContent).not.toContain(proposal.question)
  render({ ...plan, revision: 0, items: [], observations: [check] })
  expect(button(zh.studyReview)).toBeDefined()
  expect(host.textContent).toContain(check.title)
  expect(host.textContent).not.toContain(zh.studyJudgments)
  expect(select).not.toHaveBeenCalled()
  expect(prepareDraft).not.toHaveBeenCalled()
})
