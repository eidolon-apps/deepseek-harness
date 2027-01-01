// @vitest-environment jsdom
/** Read the goal, the results and the evidence of every trial, and keep the reader's place while new results arrive. */
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import { act, useRef, useState, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import type { AddRequest } from '../src/client/composer.ts'
import { en, zh } from '../src/client/locales.ts'
import { currentMoment, figuresFor, trialRows } from '../src/client/trial-view.ts'
import { TrialsView } from '../src/client/TrialsView.tsx'
import type { PlaygroundLink } from '../src/shared/links.ts'
import type { TrialMedia } from '../src/shared/media.ts'
import type { DataLook, TrainingSnapshot } from '../src/shared/training.ts'
import type { Trial, TrialEvidence, TrialFailure, TrialMediaContent, TrialSample } from '../src/shared/trials.ts'
import type { clientModules } from './client-modules.ts'
import { history, objective, ref, sessionId, trial, verdict } from './trials.client.fixture.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

type Evidence = (input: string) => { status: 'loading' | 'live' | 'failed'; value?: TrialEvidence | TrialMediaContent }

type Ready = Extract<TrainingSnapshot, { state: 'ready' }>
type ViewProps = Partial<Pick<ComponentProps<typeof TrialsView>, 'busy' | 'waiting' | 'link' | 'addRequest'>>

function mount(copy: Record<string, string> = zh, evidence: Evidence = () => ({ status: 'loading' })) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('CSS', { escape: (text: string) => text.replace(/[^\w-]/gu, '\\$&') })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  const scroll = vi.fn()
  Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scroll, configurable: true })
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => { root.unmount() })
    host.remove()
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
    vi.unstubAllGlobals()
  })
  const t = (key: string, params: Record<string, unknown> = {}) =>
    copy[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))
  const addRequest = vi.fn<AddRequest>(() => 'added')
  const refresh = vi.fn()
  const useResource = ((address: string) => ({ failure: undefined, value: undefined, ...evidence(address) })) as UseResource
  function View({ snapshot, waiting, ...props }: { snapshot: Ready } & ViewProps) {
    const [opened, change] = useState<ReadonlySet<string>>(new Set())
    const landed = useRef<PlaygroundLink>(undefined)
    return <TrialsView t={t} snapshot={snapshot} rows={trialRows(snapshot.trials, snapshot.objective, waiting === 'trial')}
      figures={figuresFor(copy.numberLocale!)} sessionId={sessionId} useResource={useResource} refresh={refresh} addRequest={addRequest}
      busy={false} waiting={waiting} link={undefined} reading={{ opened, change, landed }} {...props} />
  }
  const render = (trials: Trial[], extra: Partial<Ready> = {}, props: ViewProps = {}) => {
    act(() => { root.render(<View {...props} snapshot={{ state: 'ready', revision: 1, goal: 'Answer refunds correctly', trials, looks: [], ...extra }} />) })
  }
  const row = (number: number) => host.querySelector<HTMLElement>(`[data-trial="t${number}@1"]`)!
  const button = (text: string, scope: HTMLElement = host) => [...scope.querySelectorAll('button')].find(el => el.textContent === text)!
  const click = (element: HTMLElement) => act(() => { element.click() })
  const toggle = (number: number) => { click(row(number).querySelector<HTMLElement>('button[aria-expanded]')!) }
  const points = () => [...host.querySelectorAll<HTMLButtonElement>('figure [role=group] button')]
  return { host, root, t, render, row, button, click, toggle, points, scroll, addRequest }
}

it.each([zh, en])('answers what the goal is, how close the result is and what runs now under $trialsConclusion', copy => {
  const { host, t, render } = mount(copy)
  render([...history, trial(4, { status: 'running', seconds: 120, basedOn: { id: history[2]!.id, version: 1 } })], { objective })
  const text = host.textContent!
  expect(text).toContain('Answer refunds correctly')
  expect(text).toContain('75%')
  expect(text).toContain(t('trialsAbove', { delta: t('trialsPoints', { value: 15 }) }))
  expect(text).toContain(t('trialsGap', { gap: t('trialsPoints', { value: 5 }) }))
  expect(host.querySelector('[role=status]')!.textContent).toBe(copy.momentRunning)
  expect(text).toContain(t('trialsElapsed', { time: figuresFor(copy.numberLocale).duration(120) }))
  expect(text).toContain(copy.trialsConclusion)
  expect(text).toContain('Better.')
})

it('shows only the goal and the latest progress when no measure was agreed', () => {
  const { host, render } = mount()
  render([trial(1, { value: 3, review: verdict('inconclusive', 'Too few rows.') }), trial(2, { value: 4 })])
  expect(host.querySelector('figure')).toBeNull()
  expect(host.textContent).toContain('Answer refunds correctly')
  expect(host.textContent).toContain('Too few rows.')
  expect(host.textContent).not.toContain(zh.trialsBest)
  expect(host.textContent).not.toContain(zh.trialsNoBest)
})

it('draws a chart from the second measured trial and keeps failed trials visible without a value', () => {
  const { host, render, points, t } = mount()
  render(history.slice(0, 2), { objective })
  expect(host.querySelector('figure')).toBeNull()
  render(history, { objective })
  expect(points()).toHaveLength(3)
  expect(points()[1]!.getAttribute('aria-label')).toBe(['第 2 次 · Trial 2', zh.trialFailed].join(' · '))
  expect(points()[2]!.getAttribute('aria-label')).toContain(t('trialsBeyondBest', { delta: t('trialsPoints', { value: 5 }) }))
  expect(host.querySelector('figure')!.textContent).toContain(zh.chartNoValue)
})

it('moves between points with the arrow keys and opens the matching trial', () => {
  const { render, points, row, click, scroll } = mount()
  render(history, { objective })
  expect(points().map(point => point.tabIndex)).toEqual([-1, -1, 0])
  act(() => {
    points()[2]!.focus()
    points()[2]!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
  })
  expect(document.activeElement).toBe(points()[0])
  expect(points().map(point => point.tabIndex)).toEqual([0, -1, -1])
  click(points()[0]!)
  expect(row(1).dataset.open).toBe('true')
  expect(scroll).toHaveBeenCalledWith({ block: 'start', behavior: 'auto' })
  expect(row(1).contains(document.activeElement)).toBe(true)
})

it('keeps open rows, focus and their elements when a running trial finishes', () => {
  const { render, row, toggle } = mount()
  const running = trial(4, { status: 'running', stage: 'train', basedOn: { id: history[2]!.id, version: 1 } })
  render([...history, running], { objective })
  toggle(3)
  const element = row(3)
  const title = element.querySelector('button')!
  title.focus()
  render([...history.map(({ best: _best, ...rest }) => rest), { ...running, status: 'done', value: 81, best: true }], { objective, revision: 2 })
  expect(row(3)).toBe(element)
  expect(element.dataset.open).toBe('true')
  expect(document.activeElement).toBe(title)
  expect(row(4).textContent).toContain(zh.trialsBest)
  expect(row(3).textContent).not.toContain(zh.trialsBest)
})

it.each([zh, en])('explains a failure in plain words and offers one request under $askDiagnose', copy => {
  const { row, render, toggle, button, click, addRequest, t } = mount(copy, () => ({
    status: 'live', value: { state: 'ready', log: 'KeyError: price' },
  }))
  render(history, { objective })
  expect(row(2).textContent).toContain(t('failProgramCode', { code: 1 }))
  toggle(2)
  expect(row(2).textContent).toContain(copy.failProgramNext)
  expect(row(2).querySelector('pre')!.textContent).toBe('KeyError: price')
  expect(button(copy.askContinue, row(2))).toBeUndefined()
  click(button(copy.askDiagnose, row(2)))
  expect(addRequest).toHaveBeenCalledExactlyOnceWith({
    text: t('askDiagnosePrompt', { name: t('trialsNamed', { number: 2, title: 'Trial 2' }), reason: t('failProgramCode', { code: 1 }) }), trial: history[1],
  })
})

it.each([
  ['KeyError: price\n[Eidolon] No model download address is configured for this site.', true],
  ['[Eidolon] The program was stopped at its time limit.\n', true],
  ['reading [Eidolon] rows\nKeyError: price', false],
])('tells the notes at the end of %j from program output: %s', (log, noted) => {
  const { row, render, toggle } = mount(zh, () => ({ status: 'live', value: { state: 'ready', log } }))
  render(history, { objective })
  toggle(2)
  expect(row(2).textContent!.includes(zh.detailOutputNotes)).toBe(noted)
})

it.each([zh, en])('names the trial of every request and says which ones start a run ($askStart)', copy => {
  const { row, render, toggle, button, click, addRequest, t } = mount(copy)
  const name = t('trialsNamed', { number: 1, title: 'Trial 1' })
  const ready = trial(1, { status: 'ready', run: undefined, limit: 1_800, gpus: 1 })
  const request = (label: string, prompt: string, about: Trial, starts?: true) => {
    click(button(label, row(1)))
    expect(addRequest.mock.lastCall![0]).toEqual({ text: t(prompt, { name }), trial: about, starts })
  }
  render([ready])
  toggle(1)
  expect(row(1).textContent).toContain(t('detailMost', { time: figuresFor(copy.numberLocale).duration(1_800) }))
  expect(button(copy.askStop, row(1))).toBeUndefined()
  request(copy.askStart, 'askStartPrompt', ready, true)
  const running = trial(1, { status: 'running' })
  render([running])
  expect(button(copy.askStart, row(1))).toBeUndefined()
  request(copy.askStop, 'askStopPrompt', running)
  const pending = trial(1, { status: 'pending' })
  render([pending])
  request(copy.askFollow, 'askFollowPrompt', pending)
  const done = trial(1, { value: 70 })
  render([done], { objective })
  request(copy.askContinue, 'askContinuePrompt', done)
})

it('says why a request could not be added', () => {
  const { host, render, button, click, addRequest } = mount()
  render([trial(1)])
  for (const reason of ['approvalInChat', 'draftBlocked', 'duplicate'] as const) {
    addRequest.mockReturnValueOnce(reason)
    click(button(zh.askConclude))
    expect(host.textContent).toContain(zh[reason])
  }
  click(button(zh.askConclude))
  expect(host.textContent).not.toContain(zh.duplicate)
  expect(page.current!.document.body.textContent).toContain(zh.added)
})

it.each([zh, en])('ranks a provided result with the others and says where the best one comes from ($trialReported)', copy => {
  const reported = trial(1, { value: 78, origin: 'reported', run: undefined, best: true })
  const measured = trial(2, { value: 70 })
  const { host, row, render } = mount(copy)
  const standing = () => host.querySelector('section section')!.textContent
  render([reported, measured], { objective })
  expect(standing()).toContain('78%')
  expect(standing()).toContain(copy.trialReported)
  expect(standing()).toContain(copy.trialsMixed)
  expect(row(1).textContent).toContain(copy.trialsBest)
  expect(row(1).textContent).toContain(copy.trialReported)
  expect(row(1).textContent).not.toContain(copy.trialDone)
  expect(document.querySelector('figure')!.textContent).toContain(copy.trialUnverified + ' / ' + copy.trialDone)
  expect(row(2).textContent).not.toContain(copy.trialReported)
  expect(trialRows([reported, measured], objective)[1]).toMatchObject({ best: 78, change: { from: 'best', delta: -8, better: false } })
  render([trial(1, { value: 70, best: true }), trial(2, { value: 65 })], { objective })
  expect(standing()).not.toContain(copy.trialReported)
  expect(standing()).not.toContain(copy.trialsMixed)
})

it.each([zh, en])('tells a run on this computer ($trialLocal) from a provided result', copy => {
  const local = trial(1, { value: 70, origin: 'local', run: undefined, best: true, review: verdict('keep', 'Works.') })
  const { host, row, render } = mount(copy)
  render([local, trial(2, { value: 66, origin: 'reported', run: undefined })], { objective })
  expect(row(1).textContent).toContain(copy.trialLocal)
  expect(row(1).textContent).toContain(copy.trialsBest)
  expect(row(1).textContent).not.toContain(copy.trialReported)
  expect(row(2).textContent).toContain(copy.trialReported)
  expect(row(2).textContent).not.toContain(copy.trialLocal)
  expect(host.querySelector('section')!.textContent).toContain('70%')
  expect(trialRows([local], objective)[0]!.best).toBe(70)
  // The AI ran it, so a conclusion is still due. Nobody here ran a provided one.
  expect(currentMoment(trialRows([{ ...local, review: undefined }], objective), objective)?.kind).toBe('review')
})

it.each([zh, en])('shows a corrected result once and what it said before in its details ($detailReplaced)', copy => {
  const { host, row, render, toggle, t } = mount(copy)
  const corrected = trial(2, { version: 2, value: 72, origin: 'local', run: undefined, best: true, replaced: [
    { version: 1, at: '2027-01-02T07:00:00.000Z', metrics: [{ name: 'quality', value: 91 }, { name: 'errors', value: 3 }], review: verdict('keep', 'Counted twice.', 2) },
  ] })
  render([trial(1, { value: 70 }), corrected], { objective })
  const line = host.querySelector<HTMLElement>('[data-trial="t2@2"]')!
  expect(host.querySelectorAll('[data-trial]')).toHaveLength(2)
  expect(host.querySelectorAll('figure [role=group] button')).toHaveLength(2)
  expect(line.textContent).toContain(t('trialRevised', { count: 1 }))
  expect(host.textContent).not.toContain('91%')
  act(() => { line.querySelector('button')!.click() })
  expect(line.textContent).toContain(copy.detailReplaced)
  expect(line.textContent).toContain('Pass rate 91% · Policy errors 3')
  expect(line.textContent).toContain('Counted twice.')
  toggle(1)
  expect(row(1).textContent).not.toContain(copy.detailReplaced)
})

it.each([zh, en])('names the measure in full in the title of the chart even when it is cut short ($chartHigher)', copy => {
  const { host, render, t } = mount(copy)
  const label = 'Share of days on which a store runs out of goods, measured by actual sales and averaged over all stores'
  render([trial(1, { value: 70 }), trial(2, { value: 72 })], { objective: { ...objective, label } })
  const title = host.querySelector('figcaption span')!
  expect(title.textContent).toBe(t('chartTitle', { name: label }))
  expect(title.getAttribute('title')).toBe(title.textContent)
})

it.each([zh, en])('shows the final check beside the best result and judges the target by it ($trialFinal)', copy => {
  const { host, row, render, toggle, points, t } = mount(copy)
  const standing = () => host.querySelector('section section')!.textContent
  const best = trial(2, { value: 81, best: true, review: verdict('keep', 'Better.', 2) })
  const check = trial(3, { purpose: 'final', basedOn: ref(2), metrics: [{ name: 'quality', value: 68.5 }, { name: 'errors', value: 0 }] })
  render([trial(1, { value: 70 }), best], { objective })
  expect(standing()).toContain(copy.trialsReached)
  expect(host.textContent).not.toContain(copy.trialsFinalHint)
  render([trial(1, { value: 70 }), { ...best, final: { ...ref(3), value: 68.5 } }, check], { objective })
  expect(host.querySelector('section section strong')!.textContent).toBe('81%')
  expect(standing()).toContain(t('trialsFinal', { value: '68.5%' }))
  expect(standing()).toContain(t('trialsNumber', { number: 3 }) + copy.trialsFinalHint)
  expect(standing()).toContain(t('trialsGap', { gap: t('trialsPoints', { value: '11.5' }) }))
  expect(standing()).not.toContain(copy.trialsReached)
  // It has its own line, which names what it tested and still needs a conclusion, but no place in the comparison.
  expect(points()).toHaveLength(2)
  expect(row(3).textContent).toContain('68.5%')
  expect(row(3).textContent).toContain(copy.trialFinal)
  expect(row(3).textContent).toContain(t('trialsTests', { number: 2 }))
  expect(host.querySelector('[role=status]')!.textContent).toBe(copy.momentReview)
  toggle(2)
  expect(row(2).textContent).toContain('68.5%' + t('trialsNamed', { number: 3, title: 'Trial 3' }))
  toggle(3)
  expect(row(3).textContent).toContain(copy.detailTested + t('trialsNamed', { number: 2, title: 'Trial 2' }))
  expect(row(3).textContent).not.toContain(copy.askContinue)
})

it.each([zh, en])('never says that a final check used other data when it gave exactly the figures the trial was chosen by ($trialFinal)', copy => {
  const { host, row, render, toggle } = mount(copy)
  const best = trial(1, { value: 81.4, best: true, final: { ...ref(2), value: 81.4, unchanged: true }, review: verdict('keep', 'Better.') })
  const check = trial(2, { purpose: 'final', basedOn: ref(1), metrics: [{ name: 'quality', value: 81.4 }, { name: 'errors', value: 0 }] })
  render([best, check], { objective })
  expect(host.querySelector('section section')!.textContent).toContain(copy.trialsFinalSame)
  toggle(1)
  expect(row(1).textContent).toContain(copy.trialsFinalSame)
  toggle(2)
  expect(row(2).textContent).toContain(copy.detailFinalSame)
  expect(host.textContent).not.toContain(copy.trialsFinalHint)
  expect(host.textContent).not.toContain(copy.detailFinal)
})

it.each([zh, en])('puts the final check first when the solution it tested was chosen by another measure ($trialFinal)', copy => {
  const { host, row, render, t } = mount(copy)
  const standing = () => host.querySelector('section section')!.textContent
  const figures = [{ name: 'quality', value: 93.3 }, { name: 'errors', value: 0 }]
  const measured = trial(1, { value: 68.9, review: verdict('keep', 'The present way.') })
  const chosen = trial(2, { best: true, final: { ...ref(3), value: 93.3 }, metrics: [{ name: 'practice', value: 100 }], breaches: ['errors'], review: verdict('keep', 'Best in practice.', 2) })
  const check = trial(3, { purpose: 'final', basedOn: ref(2), metrics: figures, review: { ...verdict('keep', 'It holds.', 3), done: true } })
  render([measured, chosen, check], { objective })
  expect(host.querySelector('section section strong')!.textContent).toBe('93.3%')
  expect(standing()).toContain(copy.trialsBest + ' · ' + t('trialsNumber', { number: 2 }))
  expect(standing()).toContain(t('trialsNumber', { number: 3 }) + copy.trialsFinalHint)
  expect(standing()).toContain(copy.trialsReached)
  expect(standing()).not.toContain('68.9')
  expect(host.querySelector('[role=status]')!.textContent).toBe(copy.momentReached)
  // A later trial is compared with that figure, not with the one it beat.
  render([measured, chosen, check, trial(4, { value: 90 })], { objective })
  expect(row(4).textContent).not.toContain('21.1')
  expect(row(4).textContent).toContain('3.3')
})

it.each([
  [[{ name: 'errors', value: 3 }]], [[]],
])('never calls the goal reached when the final check did not keep a limit: %j', measured => {
  const { host, render, t } = mount()
  const best = trial(1, { value: 81, best: true, final: { ...ref(2), value: 82 }, review: { ...verdict('keep', 'Good.'), done: true },
    metrics: [{ name: 'quality', value: 81 }, { name: 'errors', value: 0 }] })
  render([best, trial(2, { purpose: 'final', basedOn: ref(1), breaches: ['errors'], review: { ...verdict('discard', 'Too many errors.', 2), done: true },
    metrics: [{ name: 'quality', value: 82 }, ...measured] })], { objective })
  const text = host.querySelector('section section')!.textContent
  expect(text).toContain(!measured.length ? t('crossedUnknown', { name: 'Policy errors' }) : t('crossedOver', { name: 'Policy errors', value: '3', max: '1' }))
  expect(text).toContain(zh.trialsLimits + ' · ' + zh.trialFinal)
  // The figure of the best trial kept the limit, so it would contradict the check.
  expect(text).not.toContain(t('trialsNow', { value: '0' }))
  expect(text).not.toContain(zh.trialsReached)
  expect(host.querySelector('[role=status]')!.textContent).toBe(zh.momentEnded)
})

it.each([zh, en])('shows a test run in the list and the chart without ranking it ($trialCheck)', copy => {
  const { host, row, render, toggle, points } = mount(copy)
  const check = (number: number, value = 12, more: object = {}) => trial(number, { purpose: 'check', metrics: [{ name: 'quality', value }], ...more })
  render([check(1)], { objective })
  expect(host.querySelector('[role=status]')).toBeNull()
  expect(host.textContent).toContain(copy.trialsNoResult)
  expect(row(1).textContent).toContain(copy.trialCheck)
  expect(row(1).textContent).not.toContain(copy.trialDone)
  // The figure of a check is better than every trial, which changes neither the best line nor the best result.
  render([
    check(1, 99, { review: verdict('keep', 'Runs in a second.') }), trial(2, { value: 70, review: verdict('keep', 'Works.', 2) }),
    trial(3, { value: 72, best: true, review: verdict('keep', 'Better.', 3) }), check(4),
  ], { objective })
  expect(points()).toHaveLength(4)
  expect(host.querySelector('details')).toBeNull()
  expect(row(1).textContent).toContain('99')
  expect(row(1).textContent).toContain(copy.trialsApart)
  expect(row(1).textContent).toContain('Runs in a second.')
  expect(row(1).textContent).not.toContain(copy.trialKeep)
  expect(points()[0]!.getAttribute('aria-label')).toContain(copy.trialCheck)
  expect(points()[0]!.getAttribute('aria-label')).toContain(copy.trialsApart)
  expect(points().map(point => point.dataset.best)).toEqual([undefined, undefined, 'true', undefined])
  expect(host.querySelector('[role=status]')).toBeNull()
  toggle(4)
  expect(row(4).textContent).toContain(copy.detailCheck)
})

it('keeps every test run of a long exploration in view when none of them reported the goal', () => {
  const { host, row, render, points, t } = mount()
  const explored = Array.from({ length: 6 }, (_, index) => trial(index + 1, {
    purpose: 'check', metrics: [{ name: 'dummy', value: 0 }], ...index < 5 && { review: verdict('inconclusive', `Finding ${String(index + 1)}.`) },
  }))
  const rows = [...explored, trial(7, { value: 70, review: verdict('keep', 'Starting point.') }), trial(8, { value: 75, best: true, review: verdict('keep', 'Better.') })]
  expect(trialRows(rows, objective).map(({ best }) => best)).toEqual([undefined, undefined, undefined, undefined, undefined, undefined, 70, 75])
  render(rows, { objective })
  expect(points()).toHaveLength(8)
  expect(points()[0]!.getAttribute('aria-label')).not.toContain(zh.trialsApart)
  expect(host.textContent).toContain(zh.chartNoValue)
  for (const number of [1, 2, 3, 4, 5]) expect(row(number).textContent).toContain(`Finding ${String(number)}.`)
  expect(row(6).textContent).toContain(t('trialsNumber', { number: 6 }))
  // An invented measure is no figure for the goal.
  expect(row(1).querySelector('strong')).toBeNull()
})

it.each([zh, en])('offers to check a result that answers single cases, takes feedback on each answer and keeps what the user said ($askVerify)', copy => {
  const samples: TrialSample[] = [{ input: 'Can I return it?', outputs: [{ name: 'Rules', text: 'Ask a person' }, { name: 'New model', text: 'Yes' }] }]
  const { host, row, render, toggle, button, click, addRequest, points, t } = mount(copy, () => ({ status: 'live', value: { state: 'ready', samples: { total: 1, offset: 0, rows: samples } } }))
  const model = trial(1, { value: 70, samples: 5, review: verdict('keep', 'Better than the rules.') })
  const best = trial(2, { value: 75, best: true, files: [{ path: 'model/weights.bin', bytes: 10 }], review: { ...verdict('keep', 'Best so far.', 2), next: 'Add short questions' } })
  const mine = trial(3, { purpose: 'try', samples: 1, title: 'Own questions', basedOn: { id: best.id, version: 1 } })
  const study = trial(4, { value: 60, files: [{ path: 'summary.json', bytes: 10 }] })
  render([model, best, mine], { objective })
  // The research stands where it was: the next step and the last conclusion are those of the trial before.
  expect(host.querySelector('[role=status]')!.textContent).toBe(copy.trialsNext)
  expect(points()).toHaveLength(2)
  expect(row(3).textContent).toContain(copy.trialTry)
  expect(row(3).textContent).toContain(t('trialsTried', { count: 1 }))
  expect(row(3).textContent).toContain(t('trialsTries', { number: 2 }))
  click(button(copy.askVerify))
  expect(addRequest.mock.lastCall![0].text).toBe(t('askVerifyPrompt', { name: t('trialsNamed', { number: 2, title: best.title }) }))
  toggle(3)
  expect(row(3).textContent).toContain('Can I return it?')
  expect(row(3).textContent).toContain(copy.detailTry)
  expect(button(copy.askWhy, row(3))).toBeUndefined()
  expect(button(copy.askVerify, row(3))).toBeUndefined()
  click(button(copy.askFeedback, row(3)))
  expect(addRequest.mock.lastCall![0].text).toBe(t('askFeedbackPrompt', { name: t('trialsNamed', { number: 3, title: 'Own questions' }), number: 1, input: 'Can I return it?' }))
  render([model, best, { ...mine, review: verdict('discard', 'It should be exchanged.', 4) }, study], { objective })
  expect(row(3).textContent).toContain(copy.detailSaid)
  expect(row(3).textContent).not.toContain(copy.trialDiscard)
  expect(host.querySelector('section section')!.parentElement!.textContent).not.toContain('It should be exchanged.')
  for (const number of [1, 4]) toggle(number)
  expect(button(copy.askVerify, row(1))).toBeDefined()
  // Wrong answers of an ordinary trial are the most common source of feedback.
  click(button(copy.askFeedback, row(1)))
  expect(addRequest.mock.lastCall![0].text).toContain(t('trialsNamed', { number: 1, title: model.title }))
  expect(button(copy.askVerify, row(4))).toBeUndefined()
  render([model, best], { objective }, { busy: true })
  expect(button(copy.askVerify, host.querySelector('section')!)).toBeUndefined()
})

it.each([zh, en])('ends the work without a button and says whether the goal is reached ($momentReached)', copy => {
  const { host, render, row, toggle } = mount(copy)
  const over = (day: number) => ({ ...verdict('keep', 'Enough.', day), done: true as const })
  const status = () => host.querySelector('[role=status]')!
  render([trial(1, { value: 85, best: true, review: over(1) })], { objective })
  expect(status().textContent).toBe(copy.momentReached)
  expect(status().parentElement!.querySelector('button')).toBeNull()
  render([trial(1, { value: 75, best: true, review: over(1) })], { objective })
  expect(status().textContent).toBe(copy.momentEnded)
  expect(host.textContent).not.toContain(copy.trialsProceed)
  toggle(1)
  expect(row(1).textContent).toContain(copy.detailEnded)
  render([trial(1, { value: 85, best: true, review: over(1) })])
  expect(status().textContent).toBe(copy.momentEnded)
  // The measure changed after the conclusion, so this trial has no figure for the present one.
  render([trial(1, { review: over(1) })], { objective: { ...objective, metric: 'strict', label: 'New questions' } })
  expect(status()).toBeNull()
  expect(host.textContent).not.toContain(copy.momentEnded)
  expect(host.textContent).toContain('Enough.')
})

it('names the guard that a trial crossed and shows its limit beside the measurement', () => {
  const { row, render, toggle, t } = mount()
  render([history[0]!, trial(2, { value: 78, breaches: ['errors'], metrics: [{ name: 'errors', value: 4 }, { name: 'quality', value: 78 }] })], { objective })
  toggle(2)
  expect(row(2).textContent).toContain(zh.crossedTitle)
  expect(row(2).textContent).toContain(t('crossedOver', { name: 'Policy errors', value: 4, max: 1 }))
  expect(row(2).textContent).toContain(t('detailLimit', { limit: t('detailLimitMax', { max: 1 }) }))
  expect(row(2).querySelectorAll('[data-crossed=true]')).toHaveLength(1)
  expect(row(2).querySelector('tbody th')!.textContent).toBe('Pass rate')
})

it.each([zh, en])('says why a better result was not adopted, with the actual figure and the $trialCrossed limit', copy => {
  const { host, row, render, points, button, click, t } = mount(copy)
  const better = trial(4, { value: 78, breaches: ['errors', 'latency'], metrics: [{ name: 'quality', value: 78 }, { name: 'errors', value: 3 }] })
  render([...history, better], { objective: { ...objective, guards: [...objective.guards!, { metric: 'latency', label: 'Delay', max: 2 }] } })
  const refused = t('refusedTitle', { number: 4, value: '78%' })
  const reasons = [t('crossedOver', { name: 'Policy errors', value: 3, max: 1 }), t('crossedUnknown', { name: 'Delay' })]
  expect(host.textContent).toContain(refused)
  for (const reason of reasons) {
    expect(row(4).textContent).toContain(reason)
    expect(points()[3]!.getAttribute('aria-label')).toContain(reason)
  }
  expect(points()[3]!.querySelector('[data-outcome=crossed]')).not.toBeNull()
  expect(host.querySelector('figure')!.textContent).toContain(copy.chartCrossed)
  expect(row(4).textContent).not.toContain(copy.trialsBest)
  expect(row(3).textContent).toContain(copy.trialsBest)
  click(button(refused))
  expect(row(4).dataset.open).toBe('true')
  expect(row(4).textContent).toContain(copy.crossedTitle)
})

it.each([zh, en])('compares nothing in $refusedOnly while no result was adopted', copy => {
  const { host, render, button, t } = mount(copy)
  const { baseline: _start, ...unstarted } = objective
  render([trial(1, { value: 95.13, breaches: ['errors'], metrics: [{ name: 'quality', value: 95.13 }, { name: 'errors', value: 3 }] })], { objective: unstarted })
  expect(button(t('refusedOnly', { number: 1, value: '95.13%' }))).toBeDefined()
  expect(host.textContent).toContain(t('crossedOver', { name: 'Policy errors', value: 3, max: 1 }))
  expect(host.textContent).not.toContain(t('refusedTitle', { number: 1, value: '95.13%' }))
})

it('lets one line stand for a trial that failed and was then fixed, and keeps every try in its details', () => {
  const { host, row, render, toggle, click, t } = mount()
  const { id } = ref(2)
  const first = trial(2, { status: 'failed', failure: { reason: 'program', exitCode: 1 },
    earlier: [{ run: 'run-0', status: 'failed', failure: { reason: 'setup' } }] })
  const fixed = trial(3, { id, version: 2, title: 'Fixed', value: 72 })
  render([history[0]!, first, fixed], { objective })
  expect(row(2)).toBeNull()
  const line = host.querySelector<HTMLElement>('[data-trial="t2@2"]')!
  expect(line.textContent).toContain(t('priorFixed', { count: 2 }))
  expect(host.querySelectorAll('[data-trial]')).toHaveLength(2)
  click(line.querySelector('button')!)
  expect(line.textContent).toContain(zh.failSetup)
  expect(line.textContent).toContain(t('failProgramCode', { code: 1 }))
  const rows = (...trials: Trial[]) => trialRows(trials, objective).map(({ key, prior }) => [key, prior.length])
  expect(rows(first, trial(3, { id, version: 2, status: 'failed' }))).toEqual([['t2@2', 1]])
  expect(rows(trial(2, { value: 71 }), fixed), 'a changed design after a result keeps both').toEqual([['t2@1', 0], ['t2@2', 0]])
  toggle(1)
  expect(row(1).textContent).not.toContain(zh.detailAttempts)
})

it.each([zh, en])('tells tries that were stopped on request from tries that failed ($priorStopped)', copy => {
  const { row, render, t } = mount(copy)
  const tries = (...status: ('failed' | 'stopped')[]) => {
    render([trial(1, { value: 72, earlier: status.map((status, index) => ({ run: 'run-0' + String(index), status })) })], { objective })
    return row(1).textContent
  }
  expect(tries('stopped')).toContain(t('priorStopped', { count: 1 }))
  expect(tries('failed', 'stopped', 'failed')).toContain(t('priorMixed', { count: 3, failed: 2, stopped: 1 }))
  expect(tries('failed')).toContain(t('priorFixed', { count: 1 }))
})

it.each([zh, en])('offers a retry instead of a diagnosis when $failInterrupted', copy => {
  const failure: TrialFailure = { reason: 'interrupted' }
  const { host, row, render, toggle, button, click, addRequest, t } = mount(copy)
  render([history[0]!, trial(2, { status: 'failed', failure })], { objective })
  expect(host.textContent).not.toContain(copy.failPlatform)
  expect(row(2).textContent).toContain(copy.failInterrupted)
  toggle(2)
  expect(row(2).textContent).toContain(copy.failInterruptedNext)
  expect(button(copy.askDiagnose)).toBeUndefined()
  expect([...host.querySelectorAll('button')].filter(entry => entry.textContent === copy.askRetry)).toHaveLength(2)
  click(button(copy.askRetry, row(2)))
  expect(addRequest.mock.calls[0]![0].text).toBe(t('askRetryPrompt', { name: t('trialsNamed', { number: 2, title: 'Trial 2' }) }))
  toggle(2)
  render([trial(2, { value: 72, earlier: [{ run: 'run-1', status: 'failed', failure }] })], { objective })
  expect(row(2).textContent).toContain(t('priorFailed', { count: 1 }))
  expect(row(2).textContent, 'nothing was repaired').not.toContain(t('priorFixed', { count: 1 }))
})

it.each([zh, en])('explains a second line of the same trial by its conclusion, or as $trialUpdated', copy => {
  const { host, render, click, t } = mount(copy)
  const same = { title: 'Fine-tune', change: 'Use LoRA' }
  const first = trial(1, { ...same, value: 72, review: verdict('inconclusive', 'Too few rows.') })
  const again = (extra: Partial<Trial>) => trial(2, { ...same, id: first.id, version: 2, ...extra })
  const line = () => host.querySelector<HTMLElement>('[data-trial="t1@2"]')!
  const change = t('trialsChange', { change: 'Use LoRA' })
  render([first, again({ status: 'ready', run: undefined })], { objective })
  expect(host.querySelector('[data-trial="t1@1"]')!.textContent).toContain(change)
  expect(host.querySelector('[data-trial="t1@1"]')!.textContent).not.toContain(copy.trialUpdated)
  expect(line().textContent).toContain(copy.trialUpdated)
  expect(line().textContent).not.toContain(change)
  click(line().querySelector<HTMLElement>('button[aria-expanded]')!)
  expect(line().textContent).toContain('Use LoRA')
  expect(line().textContent).toContain(copy.trialUpdated)
  click(line().querySelector<HTMLElement>('button[aria-expanded]')!)
  render([first, again({ value: 74, review: verdict('keep', 'Better with more rows.', 2) })], { objective })
  expect(line().textContent).toContain('Better with more rows.')
  expect(line().textContent).not.toContain(copy.trialUpdated)
  expect(line().textContent).not.toContain(change)
  render([first, again({ status: 'ready', run: undefined, change: 'Use more rows' })], { objective })
  expect(line().textContent).toContain(t('trialsChange', { change: 'Use more rows' }))
  expect(line().textContent).not.toContain(copy.trialUpdated)
})

it.each([['个百分点', 0, false], ['pp', 0, false], ['percentage points', 0, false], ['%', 0, true], ['个百分点', 2, true]])(
  'shows a start in %s of %d: %s', (unit, baseline, shown) => {
    const { host, render } = mount()
    const trials = [trial(1, { value: 3 }), trial(2, { value: 5, best: true })]
    render(trials, { objective: { ...objective, unit, baseline, target: 8, guards: [] } })
    expect(host.textContent!.includes(zh.trialsStart + ' ' + String(baseline)), 'overview and chart').toBe(shown)
    expect(host.querySelector('figure')).not.toBeNull()
    expect(host.textContent).toContain(zh.trialsTarget + ' 8')
  })

it('follows a link to a try that a later form replaced', () => {
  const { host, render } = mount()
  const id = ref(2).id
  render([history[0]!, history[1]!, trial(3, { id, version: 2, value: 72 })], { objective }, { link: { trial: ref(2) } })
  expect(host.querySelector<HTMLElement>('[data-trial="t2@2"]')!.dataset.open).toBe('true')
})

it('opens the trial named by a link in chat once and leaves it closed afterwards', () => {
  const { render, row, toggle, scroll } = mount()
  const link = { trial: ref(1) }
  render(history, { objective }, { link })
  expect(row(1).dataset.open).toBe('true')
  expect(row(3).dataset.open).toBe('false')
  expect(scroll).toHaveBeenCalledOnce()
  toggle(1)
  render(history, { objective, revision: 2 }, { link })
  expect(row(1).dataset.open).toBe('false')
  expect(scroll).toHaveBeenCalledOnce()
  // The same trial can be opened from chat again.
  render(history, { objective, revision: 2 }, { link: { trial: ref(1) } })
  expect(row(1).dataset.open).toBe('true')
  expect(scroll).toHaveBeenCalledTimes(2)
})

it('waits for a linked trial that is not recorded yet', () => {
  const { render, row } = mount()
  const link = { trial: ref(3) }
  render(history.slice(0, 2), { objective }, { link })
  render(history, { objective, revision: 2 }, { link })
  expect(row(3).dataset.open).toBe('true')
})

it.each([zh, en])('shows $trialFixing instead of a request the AI is already working on', copy => {
  const { host, row, render, toggle, button } = mount(copy)
  const failed = history.slice(0, 2)
  render(failed, { objective })
  toggle(2)
  expect(host.textContent).toContain(copy.momentFailed)
  expect([...host.querySelectorAll('button')].filter(entry => entry.textContent === copy.askDiagnose)).toHaveLength(2)
  render(failed, { objective }, { busy: true })
  expect(button(copy.askDiagnose)).toBeUndefined()
  expect(host.textContent).toContain(copy.momentFixing)
  expect(row(2).textContent).toContain(copy.trialFixing)
  expect(row(2).dataset.open).toBe('true')
  render([trial(1, { value: 70 })], { objective }, { busy: true })
  expect(host.textContent).toContain(copy.momentConcluding)
  expect(button(copy.askConclude)).toBeUndefined()
  render([trial(1, { value: 70 })], { objective })
  expect(button(copy.askConclude)).toBeDefined()
})

it.each([zh, en])('names the trial, its time limit and compute in one line while it waits for approval ($trialApproval)', copy => {
  const { host, row, render, toggle, button, t } = mount(copy)
  const ready = trial(4, { status: 'ready', run: undefined, title: 'Lower rate', limit: 1_800, gpus: 1 })
  const asks = (waiting: ViewProps['waiting'], trials: Trial[] = [...history, ready]) => {
    render(trials, { objective }, { busy: true, waiting })
    return host.querySelector('[role=status]')!.textContent
  }
  const time = t('detailMost', { time: figuresFor(copy.numberLocale).duration(1_800) })
  const action = (key: string, title: string) => t('momentApproval', { action: t(key, { title }) })
  expect(asks('trial')).toBe([action('approveTrial', 'Lower rate'), time, t('gpu', { count: 1 })].join(' · '))
  expect(row(4).textContent).toContain(copy.trialApproval)
  toggle(4)
  expect(button(copy.askStart, row(4)), 'the card in chat already asks for this').toBeUndefined()
  const { limit: _limit, ...open } = ready
  expect(asks('trial', [...history, { ...open, gpus: 0 }])).toBe([action('approveTrial', 'Lower rate'), copy.cpu].join(' · '))
  expect(asks('trial', history.slice(0, 2))).toBe(action('approveTrialAgain', 'Trial 2'))
  expect(asks('approval')).toBe(copy.momentApprovalOther)
  expect(row(4).textContent).not.toContain(copy.trialApproval)
  expect(asks('question')).toBe(copy.momentQuestion)
})

it.each([zh, en])('says plainly what the newest result misses and never calls the end a success ($momentEnded)', copy => {
  const { host, render, t } = mount(copy)
  const overview = () => host.querySelector('section')!.textContent
  const missed = (number: number, gap: number) => t('momentMissed', { number, gap: t('trialsPoints', { value: gap }) })
  const over = { ...verdict('keep', 'Enough.', 2), done: true as const }
  render([trial(1, { value: 85, best: true }), trial(2, { value: 70 })], { objective })
  expect(overview()).toContain(missed(2, 10))
  render([trial(1, { value: 75, best: true, review: over })], { objective })
  expect(host.querySelector('[role=status]')!.textContent).toBe(copy.momentEnded)
  expect(overview()).toContain(missed(1, 5))
  render([trial(1, { value: 90, breaches: ['errors'], metrics: [{ name: 'quality', value: 90 }, { name: 'errors', value: 3 }], review: over })], { objective })
  expect(overview()).toContain(t('momentCrossed', { number: 1, reasons: t('crossedOver', { name: 'Policy errors', value: 3, max: 1 }) }))
  render([trial(1, { value: 85, best: true, review: over })], { objective })
  expect(host.querySelector('[role=status]')!.textContent).toBe(copy.momentReached)
  expect(overview()).not.toContain(missed(1, 5))
})

it.each([zh, en])('lists the files being read before anything else exists ($momentReading)', copy => {
  const { host, render, t } = mount(copy)
  const look = (scope: string, file: string, rows: number, extra: Partial<DataLook> = {}): DataLook => ({
    scope, file, digest: 'a'.repeat(64), filters: 0, measurements: [{ name: 'rows', value: rows }], at: '2027-01-01T08:00:00.000Z', ...extra,
  })
  const looks = [
    look('orders filtered', 'orders.csv', 12, { filters: 1 }), look('chats', 'chats.jsonl', 400),
    look('orders', 'orders.csv', 1_600, { measurements: [{ name: 'rows', value: 1_600 }, { name: 'emptyCells', value: 0 }, { name: 'conflicts', value: 3 }] }),
    look('orders against', 'orders.csv', 1_600, { measurements: [{ name: 'rows', value: 1_600 }, { name: 'sharedRows', value: 20 }] }),
    look('orders before', 'orders.csv', 900, { digest: 'b'.repeat(64), measurements: [{ name: 'rows', value: 900 }, { name: 'emptyCells', value: 7 }] }),
  ]
  const seen = () => host.querySelector<HTMLDetailsElement>('details[open], details')!
  render([], { goal: undefined, looks }, { busy: true })
  expect(host.textContent).toContain(copy.momentReading)
  expect(seen().open).toBe(true)
  expect([...seen().querySelectorAll('li')].map(file => [...file.children].slice(0, 2).map(part => part.textContent))).toEqual([
    ['orders.csv', [t('seenRows', { count: '1,600' }), t('seenConflicts', { count: 3 }), t('seenShared', { count: 20 })].join(' · ')], ['chats.jsonl', t('seenRows', { count: 400 })],
  ])
  render([], { goal: undefined, looks })
  expect(host.textContent).toContain(copy.momentRead)
  // Files with the same name in two folders stay apart.
  render([], { goal: undefined, looks: [look('new', 'new/orders.csv', 5), look('old', 'old/orders.csv', 4), look('chats', 'raw/chats.jsonl', 3)] })
  expect([...seen().querySelectorAll('li')].map(file => file.children[0]!.textContent)).toEqual(['new/orders.csv', 'old/orders.csv', 'chats.jsonl'])
  render(history, { objective, looks }, { busy: true })
  expect(seen().open).toBe(false)
  expect(host.textContent).not.toContain(copy.momentReading)
  render(history, { objective, looks }, { link: { look: 'chats' } })
  expect(seen().open).toBe(true)
  expect(document.activeElement!.textContent).toContain('chats.jsonl')
})

it('updates the curve and the last printed line in place while a trial runs and shows printed text as text', () => {
  const { row, render, toggle } = mount()
  const running = (points: { step: number; value: number }[], line: string) =>
    trial(4, { status: 'running', stage: 'train', seconds: points.length * 10, line, series: [{ name: 'loss', points }] })
  render([...history, running([{ step: 1, value: 3 }, { step: 2, value: 2 }], '<b>step 2</b>')], { objective })
  expect(row(4).textContent).not.toContain('step 2')
  toggle(4)
  const curve = row(4).querySelector('svg')
  const chart = row(4).querySelector<HTMLElement>('[data-wide]')!
  expect(curve).not.toBeNull()
  expect(row(4).textContent).toContain('<b>step 2</b>')
  expect(row(4).querySelector('code b')).toBeNull()
  render([...history, running([{ step: 1, value: 3 }, { step: 2, value: 2 }, { step: 3, value: 1 }], 'step 3')], { objective, revision: 2 })
  expect(row(4).querySelector('[data-wide]')).toBe(chart)
  expect(row(4).textContent).toContain('step 3')
  render([...history, { ...running([{ step: 1, value: 3 }], 'step 3'), status: 'done', value: 80 }], { objective, revision: 3 })
  expect(row(4).dataset.open).toBe('true')
  expect(row(4).textContent).not.toContain(zh.detailLine)
})

it('keeps a corrected conclusion folded and names files without their folders', () => {
  const { row, render, toggle } = mount()
  render([trial(1, { value: 70, review: verdict('discard', 'It leaked the answers.', 2), corrected: [verdict('keep', 'It works.')],
    files: [{ path: 'outputs/final/model.bin', bytes: 2_048 }, { path: 'a/report.json', bytes: 10 }, { path: 'b/report.json', bytes: 10 }] })], { objective })
  expect(row(1).textContent).toContain('It leaked the answers.')
  expect(row(1).textContent).not.toContain('It works.')
  toggle(1)
  const folded = [...row(1).querySelectorAll('details')]
  const corrected = folded.find(entry => entry.textContent.includes(zh.detailCorrected))!
  expect(corrected.open).toBe(false)
  expect(corrected.textContent).toContain('It works.')
  expect(row(1).textContent).toContain('model.bin')
  expect(row(1).textContent).not.toContain('outputs/final')
  expect(row(1).querySelector('[title="outputs/final/model.bin"]')).not.toBeNull()
  expect(row(1).textContent).toContain('a/report.json')
  expect(row(1).textContent).toContain('b/report.json')
})

it('says there is no result yet until a trial finishes, then that none can be used', () => {
  const { host, render } = mount()
  render([trial(1, { status: 'running' })], { objective })
  expect(host.textContent).toContain(zh.trialsNoResult)
  render([trial(1, { value: 78, breaches: ['errors'] })], { objective })
  expect(host.textContent).toContain(zh.trialsNoBest)
})

it('pages through paired answers and keeps the last page readable while the next one loads or fails', () => {
  const sample = (index: number): TrialSample => ({
    input: 'Question ' + String(index), reference: 'Reference ' + String(index),
    outputs: [{ name: 'Current', text: 'Old ' + String(index) }, { name: 'New', text: 'New ' + String(index) }],
  })
  let next: ReturnType<Evidence> = { status: 'loading' }
  const { row, render, toggle, button, click, t } = mount(zh, address => address.includes('/0/final')
    ? { status: 'live', value: { state: 'ready', samples: { total: 3, offset: 0, rows: [sample(0), sample(1)] } } } : next)
  const trials = [trial(1, { value: 70, samples: 3 })]
  render(trials)
  toggle(1)
  expect(row(1).textContent).toContain('Old 0')
  expect(row(1).textContent).toContain('New 1')
  expect(row(1).textContent).toContain(t('detailRange', { from: 1, to: 2, total: 3 }))
  expect(button(zh.detailPrevious, row(1)).disabled).toBe(true)
  click(button(zh.detailFollowing, row(1)))
  expect(row(1).querySelector('ol')!.getAttribute('aria-busy')).toBe('true')
  expect(row(1).textContent).toContain('Question 0')
  next = { status: 'live', value: { state: 'ready', samples: { total: 3, offset: 2, rows: [sample(2)] } } }
  render(trials)
  expect(row(1).textContent).toContain('Question 2')
  expect(row(1).textContent).not.toContain('Question 0')
  expect(button(zh.detailFollowing, row(1)).disabled).toBe(true)
  click(button(zh.detailPrevious, row(1)))
  expect(row(1).textContent).toContain('Question 0')
})

it.each([zh, en])('shows the picture, sound and video of an answer, enlarges a picture and says why one is missing ($mediaClose)', copy => {
  const made = vi.fn((_blob: Blob) => 'blob:' + String(made.mock.calls.length))
  const revoked = vi.fn()
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: made, revokeObjectURL: revoked }))
  const media = (path: string, type: TrialMedia['type'], stored = true) => ({ name: path, text: path, media: { path, type, stored } })
  const samples: TrialSample[] = [{
    input: 'start.png', inputMedia: { path: 'start.png', type: 'image/png', stored: true },
    outputs: [media('runs/walk.mp4', 'video/mp4'), media('voice.wav', 'audio/wav'), media('long.mp4', 'video/mp4', false), media('gone.gif', 'image/gif'), media('wait.png', 'image/png'), { name: 'plain', text: 'fell' }],
  }]
  const asked = new Set<string>()
  const files = new Map<string, TrialMediaContent>([
    ['start.png', { state: 'ready', type: 'image/png', data: new Uint8Array([1]) }], ['runs/walk.mp4', { state: 'ready', type: 'video/mp4', data: new Uint8Array([2]) }],
    ['voice.wav', { state: 'ready', type: 'audio/wav', data: new Uint8Array([3]) }], ['gone.gif', { state: 'unavailable' }],
  ])
  const { root, row, render, toggle, click, t } = mount(copy, address => {
    if (!address.includes('eidolon-media')) return { status: 'live', value: { state: 'ready', samples: { total: 1, offset: 0, rows: samples } } }
    const path = decodeURIComponent(address.split('/').at(-1)!)
    asked.add(path)
    const value = files.get(path)
    return value ? { status: 'live', value } : { status: 'loading' }
  })
  render([trial(1, { value: 70, samples: 1 })])
  toggle(1)
  const named = (label: string, name = label) => t('mediaNamed', { label, name: name.split('/').at(-1) })
  const picture = row(1).querySelector('img')!
  expect(picture.alt).toBe(named(copy.detailInput!, 'start.png'))
  expect(row(1).querySelector('video')!.getAttribute('aria-label')).toBe(named('runs/walk.mp4'))
  expect(row(1).querySelector('video')!.controls && row(1).querySelector('audio')!.controls).toBe(true)
  expect(made.mock.calls.map(([blob]) => blob.type)).toEqual(['image/png', 'video/mp4', 'audio/wav'])
  expect(row(1).textContent).toContain('long.mp4' + copy.mediaLarge!)
  expect(row(1).textContent).toContain('gone.gif' + copy.detailUnavailable!)
  expect(row(1).textContent).toContain('fell')
  expect(row(1).querySelectorAll('ol [role=status]')).toHaveLength(1)
  // A file that stayed on the site is not requested.
  expect([...asked].sort()).toEqual(['gone.gif', 'runs/walk.mp4', 'start.png', 'voice.wav', 'wait.png'])
  click(picture.closest('button')!)
  const dialog = () => page.current!.document.querySelector('[role=dialog]')
  expect(dialog()!.querySelector('img')!.src).toBe(picture.src)
  click(dialog()!.querySelector('button')!)
  expect(dialog()).toBeNull()
  act(() => { row(1).querySelector('video')!.dispatchEvent(new Event('error')) })
  expect(row(1).textContent).toContain('walk.mp4' + copy.mediaBroken!)
  act(() => { root.render(null) })
  expect(revoked).toHaveBeenCalledTimes(made.mock.calls.length)
})

/** Refusal of the approval card, as the Host records it on a prepared trial. */
const refused = (number: number): Trial =>
  trial(number, { status: 'ready', run: undefined, change: 'Another base', declined: '2027-01-05T08:00:00.000Z' })

it.each([zh, en])('marks a trial the user refused as $trialDeclined and asks for nothing again', copy => {
  const { host, row, render, toggle, button } = mount(copy)
  const next = { ...verdict('keep', 'Better.', 3), next: 'Try another base' }
  render([trial(1, { value: 75, best: true, review: next }), refused(2)], { objective })
  expect(row(2).textContent).toContain(copy.trialDeclined)
  expect(row(2).textContent).not.toContain(copy.trialReady)
  expect(row(2).dataset.quiet).toBe('true')
  expect(host.querySelector('[role=status]')).toBeNull()
  toggle(2)
  expect(row(2).textContent).toContain(copy.detailDeclined)
  expect(button(copy.askStart, row(2))).toBeDefined()
  expect(currentMoment(trialRows([refused(1)], undefined), undefined)).toBeUndefined()
  // Only a card for the same trial can turn a refusal into an open question.
  expect(trialRows([trial(1, { status: 'ready' }), refused(2)], undefined, true).map(entry => entry.outcome)).toEqual(['approval', 'declined'])
})

it.each([zh, en])('counts the wait while $installing, then the time of the program', copy => {
  vi.useFakeTimers({ now: new Date('2027-01-01T08:01:20.000Z') })
  onTestFinished(() => { vi.useRealTimers() })
  const { host, row, render, toggle, t } = mount(copy)
  const time = (seconds: number) => figuresFor(copy.numberLocale).duration(seconds)
  const at = (stage: string, seconds?: number) => { render([trial(1, { status: 'running', stage, seconds })]) }
  render([trial(1, { status: 'running', stage: 'uploading', percent: 40 })])
  expect(host.querySelector('[role=status]')!.textContent).toBe(copy.momentPreparing)
  expect(row(1).textContent).toContain(t('stageUploading', { percent: 40 }) + ' · ' + t('trialsWaited', { time: time(80) }))
  expect(row(1).textContent).toContain(copy.trialPreparing)
  at('submitting')
  expect(row(1).textContent).toContain(copy.submitting)
  at('installing')
  expect(row(1).textContent).toContain(copy.stageInstalling)
  act(() => { vi.advanceTimersByTime(5_000) })
  expect(row(1).textContent).toContain(t('trialsWaited', { time: time(85) }))
  at('queued')
  expect(row(1).textContent).toContain(copy.queued)
  render([trial(1, { status: 'running', stage: 'queued', gpus: 1 })])
  expect(row(1).textContent).toContain(copy.stageGpuQueue + ' · ' + t('trialsWaited', { time: time(85) }))
  at('executing', 5)
  expect(host.querySelector('[role=status]')!.textContent).toBe(copy.momentRunning)
  expect(row(1).textContent).toContain(copy.executing + ' · ' + t('trialsElapsed', { time: time(5) }))
  expect(row(1).textContent).toContain(copy.trialRunning)
  toggle(1)
  expect(row(1).textContent).toContain(copy.executing)
  // A Host clock ahead of the browser never gives a negative time.
  render([trial(1, { status: 'running', stage: 'preparing', at: '2027-01-02T08:00:00.000Z' })])
  expect(row(1).textContent).toContain(t('trialsWaited', { time: time(0) }))
})

it('keeps a trial without a figure or a conclusion in the list, quieter than the others, and opens the one a link names', () => {
  const guarded = { breaches: ['errors'] }
  const read = trial(1, guarded)
  const measured = trial(2, { value: 75, best: true, review: verdict('keep', 'Better.') })
  const { host, row, render, t } = mount()
  render([read, measured, trial(3, guarded)], { objective })
  expect(host.querySelector('details')).toBeNull()
  expect([1, 2, 3].map(number => row(number).dataset.quiet)).toEqual(['true', 'false', 'true'])
  // It never measured the goal, so a limit it left out is no finding and no conclusion is due.
  expect(row(3).textContent).not.toContain(t('crossedUnknown', { name: 'Policy errors' }))
  expect(row(3).textContent).toContain(zh.trialEnded)
  expect(host.querySelector('[role=status]')).toBeNull()
  render([read, measured, trial(3, guarded), trial(4, { value: 70 })], { objective }, { link: { trial: ref(1) } })
  expect(row(1).dataset.open).toBe('true')
  expect(document.activeElement).toBe(row(1).querySelector('button'))
  render([trial(1), trial(2)], { objective })
  expect(row(1).textContent).toContain(zh.trialDone)
})
