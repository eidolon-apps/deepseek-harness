// @vitest-environment jsdom
/** Playground with the published chat editor and no remote transport. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import { BoardPanel } from '../src/client/BoardPanel.tsx'
import { draftFor } from '../src/client/draft.ts'
import { en, zh } from '../src/client/locales.ts'
import type { EidolonPlan, EidolonWorkId } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules('@deepseek-ai/dsh-client-ui-slots/client', '@deepseek-ai/dsh-client-ui-conversation/client')
  Object.defineProperty(ui.document.defaultView!, 'localStorage', { value: window.localStorage })
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

const sessionId = brandString<SessionId>('prior-results')
const plan: EidolonPlan = {
  ownerId: sessionId, revision: 1, goal: 'Queue times', items: [{
    id: brandString<EidolonWorkId>('queue'), title: 'Waiting time', question: 'Can we shorten the wait?',
    version: 1, deliverable: 'proposal', status: 'proposed', dependsOn: [], selected: false, files: [], missing: [],
  }],
}
const noop = () => () => {}
const fixed = <T,>(value: T) => ({ get: () => value, getSnapshot: () => value, subscribe: noop })

async function setup(copy = zh) {
  const ui = page.current!
  const conversation = await ui.modules.import('@deepseek-ai/dsh-client-ui-conversation/client') as
    typeof import('@deepseek-ai/dsh-client-ui-conversation/client')
  const ctx = new Context()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  onTestFinished(async () => {
    act(() => { root.unmount() })
    container.remove()
    vi.unstubAllGlobals()
    await ctx.fiber.dispose()
  })
  const state = { sessionId, openState: 'open', blank: true, running: false, removed: false, subagent: null }
  const session = { ...fixed(state), sessionId, projections: { faceOf: () => fixed(undefined) } }
  const binding = { ctx, sessionId, session, eventSource: fixed({ entries: [] }) }
  ctx.provide('sessions', {
    sessionOf: () => session, binding: () => binding, retainInfo: () => fixed({ retainedBy: { mainView: 1 } }),
    subagentAddress: () => undefined, retain: () => ({ release() {} }), list: fixed({ byId: {} }),
  })
  ctx.provide('sidebarRight', { mounted: fixed(sessionId), isFullscreen: () => false })
  ctx.provide('slots', { registerFactory: noop, inject: noop, subscribe: noop, entries: () => [] })
  const pending = new Map<SessionId, { kind: string }>()
  ctx.provide('uiSession', { provide: noop, pendingInteractions: fixed(pending) })
  ctx.provide('locale', { register: noop, bind: () => String, subscribe: noop })
  ctx.provide('configForms', { get: () => undefined, developerTools: { enabled: fixed(false) } })
  conversation.apply(ctx, { maxConcurrentFileUploads: fixed(1), busyEnter: fixed('queue' as const) })
  await vi.waitFor(() => { expect(ctx.get('conversation')).toBeDefined() })
  const editor = ctx.get('conversation')!.input.for(ctx)
  const submit = vi.spyOn(editor, 'submit')
  const connection = { id: 1, host: { home: '/home' } }
  const prepareDraft = draftFor(ctx, sessionId, { subscribe: noop, getSnapshot: () => ({ ...connection }) })
  const head = { ownerId: sessionId, title: '', revision: 0 }
  const playground = { state: 'ready', head, canTrain: true }
  const read = (address: string) => {
    if (address.startsWith('dsh-resource://eidolon-playgrounds/')) return playground
    if (address.startsWith('dsh-resource://eidolon-training/')) return { state: 'empty', plan }
    return { state: 'ready', versions: [], occurrences: [], more: false }
  }
  const props = {
    sessionId, prepareDraft, children: null, directory: '/home', request: undefined,
    refreshBoard: vi.fn(), refreshTraining: vi.fn(), refresh: vi.fn(), revealResult: vi.fn(), revealCitation: vi.fn(),
    detail: vi.fn(), chooseAsset: vi.fn(), addAsset: vi.fn(), beginExploration: vi.fn(),
    useInput: vi.fn(select => select(editor.state.getSnapshot())),
    useSession: vi.fn(select => select(state)),
    useResource: (address: string) => ({ status: 'live', value: read(address), failure: undefined }),
    t: (key: keyof typeof zh, params: Record<string, string> = {}) =>
      copy[key].replace(/\{(\w+)\}/gu, (_, name: string) => params[name]!),
  } as ComponentProps<typeof BoardPanel>
  const render = () => act(() => { root.render(<BoardPanel {...props} />) })
  const dialog = () => ui.document.querySelector<HTMLElement>('[role="dialog"]')
  const click = (text: string) => {
    const button = [...(dialog() ?? container).querySelectorAll('button')].find(row => row.textContent === text)
    if (!button) throw new Error('Missing button ' + text)
    act(() => { button.click() })
  }
  return { render, dialog, click, container, playground, state, pending, connection, editor, submit }
}

it.each([zh, en])('offers a draft only after a question or conversation and defaults to discussion ($priorResults)', async copy => {
  const { render, dialog, click, container, state, editor, submit } = await setup(copy)
  render()
  expect(container.textContent).toContain(copy.canvasIntro)
  expect(container.textContent).not.toContain(copy.priorResults)
  state.blank = false
  render()
  expect(container.textContent).toContain(copy.guideChat)
  expect(dialog()).toBeNull()
  click(copy.priorResults)
  const prompt = copy.priorRequest.replace('{scope}', copy.priorDiscussScope)
  expect(dialog()?.textContent).toContain(prompt)
  expect(dialog()?.querySelector('[aria-pressed="true"]')?.textContent).toBe(copy.priorDiscuss)
  expect(editor.state.getSnapshot().draft).toBe('')
  click(copy.exampleAppend)
  expect(dialog()).toBeNull()
  expect(editor.state.getSnapshot().draft).toBe(prompt)
  expect(submit).not.toHaveBeenCalled()
})

it.each([zh, en])('keeps original text through cancellation and appends only the reviewed request ($priorRecord)', async copy => {
  const { render, dialog, click, container, editor, submit } = await setup(copy)
  const original = 'Earlier report, unconfirmed. No data access.'
  editor.setDraft(original)
  render()
  expect(container.textContent).toContain(copy.guideDraft)
  expect(container.textContent).not.toContain(original)
  click(copy.priorResults)
  click(copy.priorRecord)
  const prompt = copy.priorRequest.replace('{scope}', copy.priorRecordScope)
  expect(dialog()?.textContent).toContain(prompt)
  expect(dialog()?.textContent).not.toContain(copy.priorDiscussScope)
  click(copy.cancel)
  expect(editor.state.getSnapshot().draft).toBe(original)
  click(copy.priorResults)
  click(copy.priorRecord)
  click(copy.exampleAppend)
  const after = editor.state.getSnapshot()
  expect(after.draft).toBe(original + '\n' + prompt)
  expect(after.occurrences).toEqual([])
  render()
  click(copy.priorResults)
  expect(dialog()?.textContent).toContain(copy.duplicate)
  expect(dialog()?.textContent).not.toContain(copy.exampleAppend)
  expect(editor.state.getSnapshot()).toBe(after)
  expect(submit).not.toHaveBeenCalled()
})

it.each([zh, en])('keeps one review action on the map and study review after the first record ($priorResults)', async copy => {
  const { render, dialog, click, container, playground, state, editor, submit } = await setup(copy)
  const buttons = () => [...container.querySelectorAll('button')].filter(button => button.textContent === copy.priorResults)
  state.blank = false
  render()
  expect(buttons()).toHaveLength(1)
  playground.head.revision = 1
  render()
  expect(container.textContent).toContain(copy.trainingRecord)
  expect(container.textContent).not.toContain(copy.guideChat)
  expect(buttons()).toHaveLength(1)
  click(copy.priorResults)
  expect(dialog()?.textContent).toContain(copy.priorDiscussScope)
  click(copy.cancel)
  click(copy.studyReview)
  const result = 'The old notes say the wait fell by two minutes. No new trial.'
  editor.setDraft(result)
  render()
  expect(container.textContent).toContain(plan.items[0]!.question)
  expect(buttons()).toHaveLength(1)
  click(copy.priorResults)
  click(copy.priorRecord)
  const prompt = copy.priorRequest.replace('{scope}', copy.priorRecordScope)
  expect(dialog()?.textContent).toContain(prompt)
  click(copy.exampleAppend)
  expect(editor.state.getSnapshot().draft).toBe(result + '\n' + prompt)
  expect(editor.state.getSnapshot().occurrences).toEqual([])
  expect(submit).not.toHaveBeenCalled()
})

it.each(['forbidden', 'disabled'])('drops a pending review when Playground becomes %s and never reopens it on recovery', async reason => {
  const { render, dialog, click, container, playground, state, editor, submit } = await setup()
  state.blank = false
  playground.head.revision = 1
  render()
  const before = editor.state.getSnapshot()
  click(zh.priorResults)
  click(zh.priorRecord)
  if (reason === 'forbidden') playground.state = 'forbidden'
  else playground.canTrain = false
  render()
  expect(container.textContent).not.toContain(zh.priorResults)
  expect(dialog()).toBeNull()
  playground.state = 'ready'
  playground.canTrain = true
  render()
  expect(container.textContent).toContain(zh.priorResults)
  expect(dialog()).toBeNull()
  expect(editor.state.getSnapshot()).toBe(before)
  expect(submit).not.toHaveBeenCalled()
})

it.each(['question', 'approval', 'running', 'connection', 'edit', 'attachment', 'reference', 'closed'])(
  'does not renew a preview after a change to %s, even when the user switches options', async change => {
    const { render, dialog, click, container, playground, state, pending, editor, connection, submit } = await setup()
    state.blank = false
    playground.head.revision = 1
    editor.setDraft('No new experiments.')
    render()
    click(zh.priorResults)
    if (change === 'question' || change === 'approval') pending.set(sessionId, { kind: change })
    if (change === 'running') state.running = true
    if (change === 'closed') state.openState = 'closed'
    if (change === 'connection') connection.id++
    if (change === 'edit') editor.setDraft('My revised request.')
    if (change === 'attachment') editor.addAttachments([brandString<Parameters<typeof editor.addAttachments>[0][number]>('file')])
    if (change === 'reference') editor.addReferences([{ source: 'reference', ref: 'notes', label: 'Notes', clipboardText: '@notes' }])
    const before = editor.state.getSnapshot()
    click(zh.priorRecord)
    click(zh.exampleAppend)
    expect(dialog()?.textContent).toContain(zh.draftBlocked)
    if (['question', 'approval', 'running', 'attachment', 'reference'].includes(change)) {
      render()
      expect(container.textContent).not.toContain(zh.priorResults)
      expect(dialog()).toBeNull()
    }
    pending.clear()
    state.running = false
    state.openState = 'open'
    render()
    expect(editor.state.getSnapshot()).toBe(before)
    expect(submit).not.toHaveBeenCalled()
  },
)
