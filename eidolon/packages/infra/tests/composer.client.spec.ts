// @vitest-environment jsdom
/** Put requests into the native composer without sending them, and never into another or a changed draft. */
import { Context } from '@deepseek-ai/cordis'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { expect, it, onTestFinished, vi } from 'vitest'
import { composerFor } from '../src/client/composer.ts'
import { zh } from '../src/client/locales.ts'
import { requestFor } from '../src/client/start.ts'
import { clientModules } from './client-modules.ts'
import { connection, observable } from './reads.client.fixture.ts'
import { sessionId, trial } from './trials.client.fixture.ts'

const OTHER = 'other' as SessionId
const CITED = '> [train_trial t2@1 run run-2]'

/** The published conversation input with one main Session on screen. */
async function setup() {
  const page = clientModules('@deepseek-ai/dsh-client-ui-slots/client', '@deepseek-ai/dsh-client-ui-conversation/client', '@deepseek-ai/dsh-client-resources/client')
  Object.defineProperty(page.document.defaultView!, 'localStorage', { value: window.localStorage })
  const lib = await page.modules.import('@deepseek-ai/dsh-client-ui-conversation/client') as
    typeof import('@deepseek-ai/dsh-client-ui-conversation/client')
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await page.dispose() })
  const generation = connection()
  const mounted = observable<SessionId | undefined>(sessionId)
  const pendingInteractions = observable(new Map<SessionId, { kind: string }>())
  const submit = vi.fn()
  const session = {
    ...observable({ openState: 'open', sessionId, removed: false, subagent: null, pendingSubmissions: [] }),
    sessionId, submit, projections: { faceOf: () => observable(undefined) },
  }
  const binding = { ctx, sessionId, session, eventSource: observable({ entries: [] }) }
  const noop = () => () => {}
  let fullscreen = false
  ctx.provide('remote', {})
  ctx.provide('resources', { source: () => observable({ status: 'none' }) })
  ctx.provide('sidebarRight', { mounted, isFullscreen: () => fullscreen, exitFullscreen: () => { fullscreen = false } })
  ctx.provide('sessions', {
    sessionOf: () => session, binding: () => binding, retainInfo: () => observable({ retainedBy: { mainView: 1 } }),
    subagentAddress: () => undefined, retain: () => ({ release() {} }), list: observable({ byId: {} }),
  })
  ctx.provide('slots', { registerFactory: noop, inject: noop, subscribe: noop, entries: () => [] })
  ctx.provide('uiSession', { provide: noop, pendingInteractions })
  ctx.provide('locale', { register: noop, bind: () => (key: keyof typeof zh, values: object = {}) =>
    Object.entries(values).reduce((text, [name, value]) => text.replace('{' + name + '}', String(value)), zh[key] ?? key), subscribe: noop })
  ctx.provide('configForms', { get: () => undefined, developerTools: { enabled: observable(false) } })
  lib.apply(ctx, { maxConcurrentFileUploads: observable(1) })
  await vi.waitFor(() => { expect(ctx.get('conversation')).toBeDefined() })
  const editor = ctx.get('conversation')!.input.for(ctx)
  const draft = () => editor.state.getSnapshot().draft
  return {
    editor, draft, generation, mounted, pendingInteractions, submit, addRequest: composerFor(ctx, sessionId, generation),
    fullscreen: (value?: boolean) => value === undefined ? fullscreen : fullscreen = value,
  }
}

it('cites the exact attempt, keeps what the user wrote and sends nothing', async () => {
  const { draft, editor, addRequest, submit, fullscreen } = await setup()
  editor.setDraft('先别训练。')
  fullscreen(true)
  expect(addRequest({ text: '请说明依据。', trial: trial(2) })).toBe('added')
  expect(draft()).toContain('先别训练。')
  expect(draft()).toContain(CITED)
  expect(draft().endsWith('请说明依据。')).toBe(true)
  expect(fullscreen(), 'the conversation is on screen again').toBe(false)
  expect(addRequest({ text: '请说明依据。', trial: trial(2) })).toBe('duplicate')
  expect(addRequest({ text: '再给下一步。', trial: trial(2) })).toBe('added')
  expect(draft().split(CITED)).toHaveLength(2)
  expect(addRequest({ text: '比一比。', trial: trial(3, { run: undefined }) })).toBe('added')
  expect(draft()).toContain('> [train_trial t3@1]')
  expect(submit).not.toHaveBeenCalled()
})

it('swaps its own unchanged request in place, keeps every word around it and adds to anything else', async () => {
  const { draft, editor, addRequest, submit } = await setup()
  const copy: Record<string, string> = zh
  const t = (key: string) => copy[key]!
  const [first, second, both] = [requestFor(t, { problem: 'support' }), requestFor(t, { problem: 'sorting' }), requestFor(t, { problem: 'sorting', method: 'distillation' })]
  expect(addRequest({ text: first })).toBe('added')
  expect(addRequest({ text: first })).toBe('duplicate')
  expect(addRequest({ text: second, replaces: first })).toBe('added')
  expect(draft()).toBe(second)
  editor.setDraft('先说一句。\n' + second + '三个月的工单')
  editor.addAttachments(['pairs' as Parameters<typeof editor.addAttachments>[0][number]])
  expect(addRequest({ text: both, replaces: second })).toBe('added')
  expect(draft()).toBe('先说一句。\n' + both + '三个月的工单')
  expect(editor.state.getSnapshot().attachmentIds).toEqual(['pairs'])
  expect(addRequest({ text: '', replaces: both })).toBe('added')
  expect(draft()).toBe('先说一句。\n三个月的工单')
  const changed = second.replace('工单', '退货单')
  editor.setDraft(changed)
  expect(addRequest({ text: first, replaces: second })).toBe('added')
  expect(draft()).toBe(changed + '\n' + first)
  expect(submit).not.toHaveBeenCalled()
})

it('adds to a draft with a file reference, which a swap would lose', async () => {
  const { draft, editor, addRequest } = await setup()
  editor.setDraft('请看看。')
  expect(editor.addReferences([{ source: 'file', ref: 'tickets.csv', label: 'tickets.csv', clipboardText: '@tickets.csv' }])).toBe(true)
  expect(addRequest({ text: '乙。', replaces: '请看看。' })).toBe('added')
  expect(draft()).toContain('请看看。')
  expect(draft()).toContain('@tickets.csv')
  expect(draft().endsWith('乙。')).toBe(true)
  expect(editor.state.getSnapshot().occurrences).toHaveLength(1)
})

it('moves the keyboard to the composer unless another choice may follow', async () => {
  const { editor, addRequest } = await setup()
  const focus = vi.spyOn(editor, 'focus')
  addRequest({ text: '甲。', keepFocus: true })
  expect(focus).not.toHaveBeenCalled()
  addRequest({ text: '乙。' })
  expect(focus).toHaveBeenCalledOnce()
})

it('leaves the composer alone while another Session is shown or the Host is away', async () => {
  const { draft, addRequest, mounted, generation } = await setup()
  mounted.set(OTHER)
  expect(addRequest({ text: 'A', trial: trial(1) })).toBe('draftBlocked')
  mounted.set(sessionId)
  generation.set(undefined)
  expect(addRequest({ text: 'A', trial: trial(1) })).toBe('draftBlocked')
  expect(draft()).toBe('')
})

it('holds a request to run while an approval is open and lets other requests through', async () => {
  const { draft, addRequest, pendingInteractions } = await setup()
  pendingInteractions.set(new Map([[sessionId, { kind: 'approval' }]]))
  expect(addRequest({ text: '开始吧。', trial: trial(1), starts: true })).toBe('approvalInChat')
  expect(draft()).toBe('')
  expect(addRequest({ text: '请停止。', trial: trial(1) })).toBe('added')
  pendingInteractions.set(new Map([[OTHER, { kind: 'approval' }]]))
  expect(addRequest({ text: '开始吧。', trial: trial(1), starts: true })).toBe('added')
})
