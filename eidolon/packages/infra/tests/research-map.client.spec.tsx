// @vitest-environment jsdom
/** Exercise the read-only graph through React Flow's public viewport and navigation APIs. */
import { act, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { ReactFlowProvider, useReactFlow, type ReactFlowInstance } from '@xyflow/react'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { en, zh } from '../src/client/locales.ts'
import { ResearchMap } from '../src/client/ResearchMap.tsx'
import { workTitles } from '../src/client/ResearchReference.ts'
import { researchGraph } from '../src/client/research-graph.ts'
import { researchKey } from '../src/shared/research.ts'
import type { EidolonPlan, EidolonWorkId, EidolonWorkItem } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

function work(id: string, title: string, fields: Partial<EidolonWorkItem> = {}): EidolonWorkItem {
  return {
    id: brandString<EidolonWorkId>(id), version: 1, title, question: 'Which approach?', files: [],
    dependsOn: [], missing: [], selected: false, deliverable: 'proposal', status: 'proposed', ...fields,
  }
}

function mount(copy = zh, width = 390) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const measured = new Map<HTMLElement, () => void>()
  vi.stubGlobal('ResizeObserver', class {
    constructor(readonly notify: (entries: { target: HTMLElement }[]) => void) {}
    observe(target: HTMLElement) {
      if (target.dataset.id) measured.set(target, () => this.notify([{ target }]))
    }
    unobserve(target: HTMLElement) { measured.delete(target) }
    disconnect() {}
  })
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(width)
  const height = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  onTestFinished(() => {
    act(() => { root.unmount() })
    container.remove()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })
  const dictionary: Record<string, string> = copy
  const t = (key: string, params: Record<string, unknown> = {}) =>
    dictionary[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))
  const choose = vi.fn()
  let flow: ReactFlowInstance
  function ReadViewport() {
    const instance = useReactFlow()
    useEffect(() => { flow = instance }, [instance])
    return null
  }
  const render = (selected: EidolonWorkItem, ...items: EidolonWorkItem[]) => {
    const plan: EidolonPlan = { ownerId: brandString<SessionId>('main'), goal: 'Compare', revision: 4, items }
    act(() => {
      root.render(<ReactFlowProvider>
        <ReadViewport />
        <ResearchMap graph={researchGraph(plan, [])} selected={researchKey(selected)} choose={choose}
          titles={workTitles(plan, t)} t={t} />
      </ReactFlowProvider>)
    })
    return flow
  }
  const node = (item: EidolonWorkItem) => container.querySelector<HTMLElement>('[data-id="' + researchKey(item) + '"]')!
  const resize = () => {
    const diagram = container.querySelector<HTMLElement>(':scope > div')!
    const next = Math.min(Number.parseFloat(diagram.style.height), 400)
    height.mockReturnValue(next)
    act(() => { window.dispatchEvent(new Event('resize')) })
    return next
  }
  // jsdom does not measure the standard handles. Place them at the top and bottom centres of each real node.
  const measureEdges = () => {
    vi.stubGlobal('DOMMatrixReadOnly', class { m22 = 1 })
    act(() => {
      for (const [element, notify] of measured) {
        const { width, height } = flow.getNodesBounds([element.dataset.id!])
        Object.defineProperties(element, { offsetWidth: { value: width }, offsetHeight: { value: height } })
        for (const handle of element.querySelectorAll<HTMLElement>('[data-handlepos]')) {
          Object.defineProperties(handle, { offsetWidth: { value: 0 }, offsetHeight: { value: 0 } })
          const y = handle.dataset.handlepos === 'bottom' ? height : 0
          vi.spyOn(handle, 'getBoundingClientRect').mockReturnValue(new DOMRect(width / 2, y, 0, 0))
        }
        notify()
      }
    })
  }
  return { render, node, choose, t, container, measureEdges, resize }
}

const original = work('original', 'Estimate', { method: 'Direct' })
const from = { id: original.id, version: original.version }
const alternative = work('alternative', 'Estimate', { method: 'Indirect', branch: { from, intent: 'alternative' } })

it('sizes the overview by the occupied rows and keeps newly selected work clear of the controls', async () => {
  const { render, resize, node } = mount(zh, 358)
  const flow = render(original, original)
  const single = resize()
  expect(single).toBeGreaterThan(82)
  expect(single).toBeLessThan(160)
  const visible = (item: EidolonWorkItem, height: number) => {
    const { x, y, zoom } = flow.getViewport()
    const box = flow.getNodesBounds([researchKey(item)])
    expect(x + box.x * zoom).toBeGreaterThanOrEqual(0)
    expect(y + box.y * zoom).toBeGreaterThanOrEqual(0)
    expect(x + (box.x + box.width) * zoom).toBeLessThanOrEqual(358)
    expect(y + (box.y + box.height) * zoom).toBeLessThanOrEqual(height - 34)
  }
  visible(original, single)
  const first = node(original)
  render(alternative, original, alternative)
  const parallel = resize()
  expect(parallel).toBeLessThan(170)
  visible(original, parallel)
  visible(alternative, parallel)
  const next = work('next', 'Check inputs', { branch: { from, intent: 'continue' } })
  render(next, original, next)
  const pair = resize()
  expect(pair).toBeGreaterThan(parallel)
  expect(pair).toBeLessThan(300)
  visible(original, pair)
  visible(next, pair)
  const result = work('result', 'Check result', { branch: { from: { id: next.id, version: 1 }, intent: 'continue' } })
  const manual = { x: 48, y: 14, zoom: 0.8 }
  await act(async () => { await flow.setViewport(manual) })
  render(next, original, next, result)
  const expanded = resize()
  expect(expanded).toBeGreaterThan(pair)
  expect(flow.getViewport()).toEqual(manual)
  render(result, original, alternative, next, result)
  resize()
  visible(result, expanded)
  expect(flow.getViewport().zoom).toBeCloseTo(0.8)
  expect(node(original)).toBe(first)
  expect(node(result).getAttribute('aria-current')).toBe('true')
  render(original, original)
  expect(resize()).toBe(single)
  visible(original, single)
})

it.each([zh, en])('identifies an unconnected $nodeAlternative by its verified origin and keeps execution state visible', copy => {
  const { render, node, t } = mount(copy)
  const trial = work('trial', 'Trial', {
    deliverable: 'experiment', status: 'blocked', files: ['input.csv'], inputBlock: { fileIndex: 0, reason: 'reserved' },
    branch: { intent: 'continue', from: { id: alternative.id, version: 1 } },
    dependsOn: [original.id], prerequisites: [from],
  })
  const flow = render(alternative, trial, alternative, original)
  expect(node(alternative).textContent).toContain('Estimate · Indirect')
  expect(node(alternative).textContent).toContain(copy.nodeAlternative)
  expect(node(alternative).textContent).toContain(t('nodeOrigin', { name: 'Estimate · Direct' }))
  expect(node(alternative).getAttribute('aria-current')).toBe('true')
  expect(node(trial).textContent).toContain(copy.nodeContinuation)
  expect(node(trial).textContent).toContain(copy.requestBlocked)
  expect(flow.getEdges().map(edge => edge.ariaLabel)).toEqual([t('nodeLink', { source: 'Estimate · Indirect', target: trial.title })])
  render(alternative, { ...trial, status: 'failed' }, alternative, { ...original, version: 2 })
  expect(node(trial).textContent).toContain(copy.runFailed)
  expect(node(alternative).textContent).toContain(copy.nodeUnknownOrigin)
  expect(node(alternative).getAttribute('aria-label')).not.toContain('Estimate · Direct')
})

it('names the failed attempt that started a branch even when the same record supplies a later successful result', () => {
  const { render, node, t } = mount()
  const trial = work('trial', 'Pilot', {
    deliverable: 'experiment', status: 'done', run: 'private-retry',
    attempts: [{ run: 'private-first', status: 'failed' }],
  })
  const prior = { id: trial.id, version: 1 }
  const branch = work('change', 'Try a different input', {
    branch: { intent: 'alternative', from: { ...prior, run: 'private-first' } },
    sources: [{ ...prior, run: 'private-retry', role: 'result', relation: 'use' }],
  })
  render(branch, branch, trial)
  expect(node(branch).textContent).toContain(t('researchAttempt', { number: 1, state: zh.runFailed }))
  expect(node(branch).textContent).not.toContain(zh.done)
  expect(node(branch).getAttribute('aria-label')).not.toContain('private-')
  render(branch, branch, { ...trial, attempts: [] })
  expect(node(branch).textContent).toContain(zh.nodeUnknownOrigin)
  expect(node(branch).textContent).not.toContain('Pilot')
})

it('keeps a replacement parallel and joins the revised and replacement inputs at the comparison', () => {
  const { render, node, t } = mount()
  const material = work('file', 'Shared examples')
  const input = { id: material.id, version: 1, relation: 'use', role: 'examples' } as const
  const base = { ...original, sources: [input] }
  const replacement = work('new', 'Other method', { sources: [input, { ...from, relation: 'replace', role: 'discarded' }] })
  const edit = work('original', 'Correction', { version: 2, sources: [{ ...from, relation: 'revise', role: 'earlier' }] })
  const join = work('decision', 'Compare outcomes', { sources: [
    { id: replacement.id, version: 1, relation: 'compare', role: 'candidate' },
    { id: edit.id, version: 2, relation: 'compare', role: 'control' },
  ] })
  const flow = render(join, join, edit, material, replacement, base)
  expect(node(replacement).textContent).toContain(zh.nodeReplace)
  expect(node(replacement).textContent).toContain(t('nodePrevious', { name: base.title }))
  expect(node(edit).textContent).toContain(zh.nodeRevise)
  expect(node(join).textContent).toContain(zh.nodeCompare)
  const parents = (item: EidolonWorkItem) => flow.getEdges().filter(edge => edge.target === researchKey(item)).map(edge => edge.source)
  expect(parents(replacement)).toEqual([researchKey(material)])
  expect(parents(edit)).toEqual([researchKey(base)])
  expect(parents(join)).toEqual([researchKey(replacement), researchKey(edit)])
  const row = (item: EidolonWorkItem) => {
    const { y, height } = flow.getNodesBounds([researchKey(item)])
    return y + height / 2
  }
  expect(row(base)).toBe(row(replacement))
  expect(row(edit)).toBeGreaterThan(row(base))
  expect(row(join)).toBeGreaterThan(row(edit))
})

it.each([1, 2])('routes a comparison from a parallel option around %i intervening rows', depth => {
  const { render, container, measureEdges, t } = mount()
  const first = work('first', 'First method', { branch: { intent: 'continue', from } })
  const other = work('other', 'Other method', { branch: { intent: 'alternative', from } })
  const revised = work('original', 'Revised input', { version: 2, sources: [{ ...from, relation: 'revise', role: 'input' }] })
  const later = work('original', 'Later correction', {
    version: 3, sources: [{ ...from, version: 2, relation: 'revise', role: 'input' }],
  })
  const check = work('check', 'First result', { branch: { intent: 'continue', from: { id: first.id, version: 1 } } })
  const compared = depth === 1 ? first : check
  const extra = depth === 1 ? [] : [check, later]
  const join = work('join', 'Compare', { sources: [
    { id: compared.id, version: 1, relation: 'compare', role: 'first' },
    { id: other.id, version: 1, relation: 'compare', role: 'alternative' },
  ] })
  const flow = render(join, original, first, other, revised, join, ...extra)
  measureEdges()
  const label = t('nodeLink', { source: other.title, target: join.title })
  expect(flow.getEdges().find(edge => edge.ariaLabel === label)?.selected).toBe(true)
  const edge = [...container.querySelectorAll('[role="img"]')].find(row => row.getAttribute('aria-label') === label)!
  const path = edge.querySelector('path[marker-end]')!.getAttribute('d')!
  const points = Array.from(path.matchAll(/(-?[\d.]+)[ ,]+(-?[\d.]+)/gu), match => ({ x: Number(match[1]), y: Number(match[2]) }))
  const start = flow.getNodesBounds([researchKey(other)])
  const end = flow.getNodesBounds([researchKey(join)])
  expect(points[0]).toEqual({ x: start.x + start.width / 2, y: start.y + start.height })
  expect(points.at(-1)).toEqual({ x: end.x + end.width / 2, y: end.y })
  for (const item of [first, revised, ...extra]) {
    const box = flow.getNodesBounds([researchKey(item)])
    const before = points.findLast(point => point.y <= box.y)!
    const after = points.find(point => point.y >= box.y + box.height)!
    expect(before.x).toBe(after.x)
    expect(before.x < box.x || before.x > box.x + box.width).toBe(true)
  }
})

it('keeps the chosen branch in place after zoom and new records without taking keyboard focus from chat', async () => {
  const { render, node, choose, container } = mount()
  const unrelated = Array.from({ length: 12 }, (_, index) => work('other' + index, 'Independent check ' + index))
  const flow = render(alternative, original, alternative, ...unrelated)
  const position = (item: EidolonWorkItem) => {
    const { x, y, zoom } = flow.getViewport()
    const bounds = flow.getNodesBounds([researchKey(item)])
    return { x: x + zoom * bounds.x, y: y + zoom * bounds.y, right: x + zoom * (bounds.x + bounds.width), zoom }
  }
  for (const item of [original, alternative]) {
    expect(position(item).zoom).toBeGreaterThanOrEqual(0.75)
    expect(position(item).x).toBeGreaterThanOrEqual(0)
    expect(position(item).right).toBeLessThanOrEqual(390)
  }
  const peer = node(original)
  act(() => { peer.focus() })
  for (const key of ['Enter', ' ']) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    act(() => { peer.dispatchEvent(event) })
    expect(event.defaultPrevented).toBe(true)
    expect(choose).toHaveBeenLastCalledWith(researchKey(original))
  }
  render(original, original, alternative, ...unrelated)
  expect(document.activeElement).toBe(peer)
  const chat = container.appendChild(document.createElement('textarea'))
  chat.focus()
  await act(async () => { await flow.setViewport({ x: 12, y: 37, zoom: 1.3 }) })
  const before = position(original)
  render(original, work('incoming', 'New result'), original, alternative, ...unrelated)
  expect(position(original)).toEqual(expect.objectContaining({ x: expect.closeTo(before.x), y: expect.closeTo(before.y), zoom: 1.3 }))
  expect(node(original)).toBe(peer)
  expect(node(original).getAttribute('aria-current')).toBe('true')
  expect(document.activeElement).toBe(chat)
  expect(choose).toHaveBeenCalledTimes(2)
})
