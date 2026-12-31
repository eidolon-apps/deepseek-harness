// @vitest-environment jsdom
/** Independent observations and navigation in the current authorized review. */
import { brandNumber, brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import { en, zh } from '../src/client/locales.ts'
import { workTitles } from '../src/client/ResearchReference.ts'
import { StudyReview, type StudyReading } from '../src/client/StudyReview.tsx'
import type { ArtifactCitation, ArtifactOccurrence } from '../src/shared/artifacts.ts'
import type { EidolonPlan, EidolonWorkId, PlaygroundHistory, ResearchObservation } from '../src/shared/training.ts'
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
const first: ResearchObservation = {
  id: brandString<EidolonWorkId>('check-source'), version: 1, title: 'Dispatch records', digest: 'a'.repeat(64),
  inspection: { on: 'source', filters: 0 },
  measurements: [{ name: 'rows', value: 12 }, { name: 'conflicts', value: 3 }],
}
const second: ResearchObservation = {
  ...first, id: brandString<EidolonWorkId>('check-subset'), inspection: { on: 'source', filters: 1 },
  measurements: [{ name: 'rows', value: 4 }, { name: 'conflicts', value: 0 }],
}
const third: ResearchObservation = { ...second, version: 2, title: 'New sample', measurements: [{ name: 'rows', value: 0 }] }
const plan: EidolonPlan = { ownerId, revision: 0, goal: '', items: [], observations: [first] }
const seq = brandNumber<SessionSeq>
const location: ArtifactOccurrence = {
  target: { ownerId, version: first.version, itemId: first.id }, kinds: ['report'],
  commitId: brandString<ArtifactOccurrence['commitId']>('00000000-0000-4000-8000-000000000001'),
  turnSeq: seq(1), callSeq: seq(4), resultSeq: seq(5), callId: brandString<ArtifactOccurrence['callId']>('first'),
}
const publication = {
  kind: 'observation', commitId: location.commitId, taskId: first.id, version: first.version, created: '2026-07-12T15:00:00Z',
} as const
const history: PlaygroundHistory = { state: 'ready', versions: [publication] }

function mount(copy: Record<string, string> = zh) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => { root.unmount() })
    host.remove()
    vi.unstubAllGlobals()
  })
  const t = (key: string, params: Record<string, unknown> = {}) =>
    copy[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))
  const openRecord = vi.fn()
  const showRequest = vi.fn()
  const reveal = vi.fn()
  function Review({ study, source, occurrences }: { study: EidolonPlan; source: PlaygroundHistory; occurrences: ArtifactOccurrence[] }) {
    const [reading, change] = useState<StudyReading>({})
    return <StudyReview plan={study} t={t} titles={workTitles(study, t)} reading={reading} change={change}
      openRecord={openRecord} showRequest={showRequest} locations={{ history: source, occurrences, reveal }} />
  }
  function render(study: EidolonPlan, source: PlaygroundHistory = history, occurrences: ArtifactOccurrence[] = [location]) {
    act(() => { root.render(<Review study={study} source={source} occurrences={occurrences} />) })
  }
  function click(name: string) {
    const button = [...host.querySelectorAll('button')].find(entry => (entry.getAttribute('aria-label') ?? entry.textContent)?.includes(name))
    expect(button).toBeDefined()
    act(() => { button!.click() })
  }
  return { host, render, click, reveal, showRequest, openRecord, t }
}

it.each([zh, en])('previews the latest $studyChecks result beside the previous check until the reader chooses a scope', copy => {
  const { host, render, click, reveal, showRequest, openRecord, t } = mount(copy)
  render(plan)
  expect(host.textContent).toContain(t('researchRows', { count: 12 }))
  expect(host.textContent).not.toContain(copy.studyNoReceipt)
  expect(host.textContent).not.toContain(copy.researchDecision)
  expect(host.textContent).toContain(t('findingConflicts', { conflicts: 3 }))
  expect(host.textContent).not.toContain(copy.researchOrigin)
  click(copy.researchRelated)
  expect(reveal).toHaveBeenCalledWith(location, 'report')
  expect(host.textContent).not.toContain(copy.researchSaveRequest)
  const next = { ...plan, observations: [second, first] }
  render(next)
  expect(host.textContent).toContain(copy.checkFilteredSource)
  expect(host.textContent).toContain(copy.checkSource)
  expect(host.textContent).toContain(t('findingConflicts', { conflicts: 0 }))
  expect(host.textContent).toContain(copy.findingFiltered)
  expect(host.textContent).not.toContain(copy.studyMoreChecks)
  click(copy.checkSource)
  render({ ...plan, observations: [third, second, first] })
  expect(host.textContent).toContain(third.title)
  expect(host.textContent).toContain(t('findingConflicts', { conflicts: 3 }))
  click(copy.studyCheck)
  expect(openRecord).toHaveBeenLastCalledWith('check-source@1')
  click(t('researchRows', { count: 4 }))
  expect(host.textContent).toContain(t('findingConflicts', { conflicts: 0 }))
  expect(host.textContent).not.toContain(t('findingConflicts', { conflicts: 3 }))
  expect(host.textContent).not.toContain(copy.researchRelated)
  click(copy.studyCheck)
  expect(openRecord).toHaveBeenLastCalledWith('check-subset@1')
  expect(showRequest).not.toHaveBeenCalled()
})

it('respects an explicit collapse when a newer result arrives', () => {
  const { host, render, click } = mount()
  render(plan)
  click(zh.checkSource)
  const next = { ...plan, observations: [second, first] }
  render(next)
  expect(host.textContent).not.toContain(zh.studyCheck)
  expect(host.textContent).not.toContain(zh.findingFiltered)
  click(zh.checkFilteredSource)
  expect(host.textContent).toContain(zh.findingFiltered)
})

it('leaves a mixed study compact before any judgment', () => {
  const { host, render } = mount()
  render({ ...plan, observations: [second, first], revision: 1, items: [{
    id: brandString<EidolonWorkId>('routing'), version: 1, title: 'Routing', question: 'Why?',
    deliverable: 'proposal', status: 'proposed', selected: false, files: [], missing: [], dependsOn: [],
  }] })
  expect(host.textContent).toContain(zh.studyMoreChecks)
  expect(host.textContent).not.toContain(zh.checkSource)
  expect(host.textContent).not.toContain(zh.studyLatest)
  expect(host.textContent).not.toContain(zh.studyCheck)
})

it('keeps earlier checks reachable and withdraws links when history or the matching publication is unavailable', () => {
  const { host, render, click, reveal } = mount()
  const next = { ...plan, observations: [third, second, first] }
  render(next)
  expect(host.textContent).toContain(zh.findingNoRows)
  expect(host.textContent).not.toContain(zh.checkSource)
  click(zh.studyMoreChecks)
  click(zh.checkSource)
  expect(host.textContent).toContain(zh.researchRelated)
  render(next, { state: 'forbidden' })
  expect(host.textContent).not.toContain(zh.researchRelated)
  render(next, { state: 'ready', versions: [publication, publication] })
  expect(host.textContent).not.toContain(zh.researchRelated)
  render(next, history, [
    { ...location, target: { ...location.target, ownerId: brandString<SessionId>('other') } },
    { ...location, target: { ...location.target, version: 2 } },
    { ...location, kinds: ['plan'] },
  ])
  expect(host.textContent).not.toContain(zh.researchRelated)
  render(next)
  expect(reveal).not.toHaveBeenCalled()
  click(zh.studyFewerChecks)
  expect(host.textContent).not.toContain(zh.checkSource)
  expect(host.textContent).not.toContain(zh.researchRelated)
})

it('keeps a same-commit read distinct from the original save, its preceding message and a cited criterion', () => {
  const { render, click, reveal, showRequest, host, t } = mount()
  const request: ArtifactCitation = {
    turnSeq: seq(1), messageSeq: seq(2), messageId: brandString<ArtifactCitation['messageId']>('save'),
  }
  const fact = { ...request, turnSeq: seq(0), messageSeq: seq(1), messageId: brandString<ArtifactCitation['messageId']>('terms') }
  const id = brandString<EidolonWorkId>('scope')
  const design: EidolonPlan = {
    ownerId, goal: 'Scheduling', revision: 5, origins: [{ id, version: 1, revision: 3 }],
    items: [{
      id, version: 1, title: 'Dispatch', question: 'Are there any duplicates?', criteria: 'Inspect only',
      facts: [{ field: 'criteria', message: fact }],
      deliverable: 'proposal', dependsOn: [], missing: [], files: [], status: 'proposed', selected: false,
    }],
  }
  const saved: ArtifactOccurrence = { ...location, target: { ownerId, version: 3, plan: true }, kinds: ['plan'], request }
  const archived: PlaygroundHistory = {
    state: 'ready', versions: [{ kind: 'plan', commitId: saved.commitId, created: publication.created, version: 3 }],
  }
  const read: ArtifactOccurrence = {
    ...saved, request: undefined, callId: brandString<ArtifactOccurrence['callId']>('read'),
    turnSeq: seq(7), callSeq: seq(9), resultSeq: seq(10),
  }
  render(design, archived, [read])
  click('Dispatch')
  expect(host.textContent).not.toContain(zh.researchOrigin)
  expect(host.textContent).not.toContain(zh.researchSaveRequest)
  click(zh.researchRelated)
  expect(reveal).toHaveBeenLastCalledWith(read, 'plan')
  click(t('researchFact', { field: zh.criteria }))
  expect(showRequest).toHaveBeenLastCalledWith(fact)
  render(design, archived, [read, saved])
  expect(host.textContent).not.toContain(zh.researchRelated)
  click(zh.researchSaveRequest)
  expect(showRequest).toHaveBeenLastCalledWith(request)
  click(t('researchFact', { field: zh.criteria }))
  expect(showRequest).toHaveBeenLastCalledWith(fact)
  click(zh.researchOrigin)
  expect(reveal).toHaveBeenLastCalledWith(saved, 'plan')
  render(design, archived, [{ ...saved, citation: request }])
  expect(host.textContent).not.toContain(zh.researchSaveRequest)
  expect(host.textContent).not.toContain(zh.researchOrigin)
  expect(host.textContent).not.toContain(zh.researchRelated)
  expect(host.textContent).toContain(t('researchFact', { field: zh.criteria }))
})
