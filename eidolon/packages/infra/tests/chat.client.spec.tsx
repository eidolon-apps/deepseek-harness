// @vitest-environment jsdom
/** Place results and refused requests in the conversation, and open the trial a message is about. */
import { Context } from '@deepseek-ai/cordis'
import type { ConversationViewDefinition, ConversationViewNode, UserTextFacts } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import { APPROVAL_NODE, ApprovalResult, approvalResult, linkedResult, RESULT_NODE, ResultLink } from '../src/client/ChatResult.tsx'
import { approvalAudit, trainingTurn } from '../src/client/chat-turn.ts'
import { en, zh } from '../src/client/locales.ts'
import { citationRule, SentCitation } from '../src/client/SentCitation.tsx'
import { LINK, type PlaygroundLink, trialCitation } from '../src/shared/links.ts'
import { clientModules } from './client-modules.ts'
import { history, ref, sessionId, trial } from './trials.client.fixture.ts'

const runtime = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  runtime.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await runtime.current?.dispose() })

type Entry = { type: 'event'; event: SessionEvent }
type Node = ConversationViewNode & { kind: string; anchorSeq: number; data: object }

/** Events of one turn with consecutive sequence numbers. */
function turn() {
  const entries: Entry[] = []
  const add = (type: string, data: object, more: object = {}) => {
    const seq = entries.length
    entries.push({ type: 'event', event: { type, seq, time: seq, data, ...more } as SessionEvent })
    return seq
  }
  add('turn/start', { turn: 1 })
  add('step/start', { turn: 1, step: 1 })
  const call = (callId: string, name: string, args: object) =>
    add('tool/call', { turn: 1, step: 1, callId, name, arguments: JSON.stringify(args) })
  const result = (callId: string, callSeq: number, { meta, error, isError = !!error, step = 1, source = callSeq }: {
    meta?: object; error?: { name: string; code: string } | undefined; isError?: boolean; step?: number; source?: number
  } = {}) => add('tool/result', {
    turn: 1, step, ...meta && { meta }, ...error && { error },
    message: { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, id: 'message-' + callId, isError, content: [{ type: 'text', text: 'Rejected, TRIAL_OUTDATED' }] },
  }, { surfaceOp: 'append', sourceEventSeqs: [source] })
  return { entries, add, call, result }
}

async function conversation() {
  const page = clientModules('@deepseek-ai/dsh-client-ui-slots/client', '@deepseek-ai/dsh-client-ui-conversation/client', '@deepseek-ai/dsh-client-resources/client')
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await page.dispose() })
  Object.defineProperty(page.document.defaultView!, 'localStorage', { value: window.localStorage })
  const lib = await page.modules.import('@deepseek-ai/dsh-client-ui-conversation/client') as
    typeof import('@deepseek-ai/dsh-client-ui-conversation/client')
  const registry = new lib.ConversationEventRegistry(ctx)
  const chat: ConversationViewDefinition<ConversationViewNode, readonly ConversationViewNode[]> = {
    target: 'chat', create: () => ({ empty: [], replace: ({ nodes }) => nodes, apply: ({ upserts }) => upserts }),
  }
  registry.register(trainingTurn)
  registry.register(approvalAudit)
  registry.register(approvalResult)
  registry.register(linkedResult)
  const model = new lib.ConversationNodeAssembler(registry, { entries: () => [chat] })
  const nodes = () => {
    model.activateTarget('chat')
    model.flush()
    return model.snapshot('chat') as readonly Node[]
  }
  const show = (entries: readonly Entry[]) => {
    model.replaceWindow([...entries], false)
    return nodes()
  }
  return { model, nodes, show }
}

function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => { root.unmount() })
    host.remove()
    vi.unstubAllGlobals()
  })
  return { host, root }
}

const translate = (copy: Record<string, string>) => (key: string, values: Record<string, unknown> = {}) =>
  copy[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(values[name]))
const link = (number: number, version = 1) => ({ meta: { [LINK]: { trial: { ...ref(number), version } } } })

it('shows one button per trial and turn at its first result, which opens the newest version', async () => {
  const { show } = await conversation()
  const { entries, call, result } = turn()
  const first = result('create', call('create', 'train_trial', { action: 'create' }), link(1))
  result('start', call('start', 'train_trial', { action: 'start' }), link(1))
  const other = result('other', call('other', 'train_trial', { action: 'create' }), link(2))
  result('fix', call('fix', 'train_trial', { action: 'create' }), link(1, 2))
  const look = result('look', call('look', 'train_inspect', {}), { meta: { [LINK]: { look: 'orders' } } })
  result('again', call('again', 'train_inspect', {}), { meta: { [LINK]: { look: 'chats' } } })
  result('plain', call('plain', 'train_trial', { action: 'read' }))
  result('foreign', call('foreign', 'bash', {}), link(3))
  expect(show(entries)).toMatchObject([
    { kind: RESULT_NODE, anchorSeq: first, groupTree: 'turn', visibility: 'visible', data: { trial: { id: 't1', version: 2 } } },
    { kind: RESULT_NODE, anchorSeq: other, data: { trial: { id: 't2', version: 1 } } },
    { kind: RESULT_NODE, anchorSeq: look, data: { look: 'chats' } },
  ])
})

it('finds the button again when history loads the call after the result', async () => {
  const { model, nodes } = await conversation()
  const { entries, call, result } = turn()
  const end = result('create', call('create', 'train_trial', { action: 'create' }), link(1))
  model.replaceWindow(entries.slice(end), true)
  expect(nodes()).toEqual([])
  model.prepend(entries.slice(0, end), false)
  const restored = nodes()
  expect(restored).toMatchObject([{ kind: RESULT_NODE, anchorSeq: end }])
  model.replaceWindow(entries.slice(0, end), false)
  nodes()
  model.append(entries[end]!)
  expect(nodes()).toEqual(restored)
})

it.each([zh, en])('names the trial on its button and opens exactly that one ($openInPlayground)', copy => {
  const { host, root } = mount()
  const openLink = vi.fn()
  const render = (data: PlaygroundLink, value: object | undefined) => {
    const props = {
      node: { data } as ComponentProps<typeof ResultLink>['node'], t: translate(copy), sessionId, openLink,
      useResource: () => ({ status: 'live', value, failure: undefined }),
    } as Partial<ComponentProps<typeof ResultLink>> as ComponentProps<typeof ResultLink>
    act(() => { root.render(<ResultLink {...props} />) })
    return host.querySelector('button')!
  }
  const target = { trial: ref(1) }
  expect(render(target, undefined).textContent).toBe(copy.openInPlayground)
  const button = render(target, { state: 'ready', trials: history })
  expect(button.textContent).toBe(translate(copy)('trialsNamed', { number: 1, title: 'Trial 1' }))
  act(() => { button.click() })
  expect(openLink).toHaveBeenCalledExactlyOnceWith(target)
  expect(render({ trial: ref(9) }, { state: 'ready', trials: history }).textContent).toBe(copy.openInPlayground)
  expect(render({ look: 'orders' }, { state: 'ready', trials: history }).textContent).toBe(copy.openFiles)
})

function notice(nodes: readonly Node[], copy: Record<string, string> = zh) {
  const { host, root } = mount()
  act(() => {
    root.render(nodes.filter(node => node.kind === APPROVAL_NODE).map(node =>
      <ApprovalResult key={node.key} {...{ node, t: translate(copy) } as ComponentProps<typeof ApprovalResult>} />))
  })
  return host.textContent
}

interface Refused {
  name?: string; args?: object; outcome?: string; error?: { name: string; code: string }
  ask?: object; decisionId?: string; step?: number; source?: number; isError?: boolean
}

function refused({ name = 'train_trial', args = { action: 'start', title: 'Lower rate' }, outcome = 'allowed-once', error, ask, decisionId = 'approval', isError = true, ...more }: Refused = {}) {
  const { entries, add, call, result } = turn()
  const seq = call('request', name, args)
  add('approval/asked', { id: 'approval', toolName: name, callId: 'request', reason: 'private details', ...ask })
  add('approval/decided', { id: decisionId, outcome })
  result('request', seq, { error, isError, ...more })
  return entries
}

it('says what became of a request to run and whether compute was used', async () => {
  const { show } = await conversation()
  const said = (options: Refused, copy = zh) => notice(show(refused(options)), copy)
  const denied = { name: 'ApprovalError', code: 'APPROVAL_REJECTED' }
  const abort = { name: 'AbortError', code: 'ABORTED_BEFORE_DISPATCH' }
  const outdated = { name: 'TrainingError', code: 'TRIAL_OUTDATED' }
  const run = (decision: string) => zh.approvalTrial + ' · ' + decision + ' ' + zh.approvalNoSubmission
  expect(said({ outcome: 'rejected', error: denied })).toBe(run(zh.approvalRejected))
  expect(said({ outcome: 'cancelled', error: abort })).toBe(run(zh.approvalCancelled))
  expect(said({ outcome: 'unavailable' })).toBe(run(zh.approvalUnavailable))
  expect(said({ error: abort })).toBe(run(zh.approvalInterrupted))
  expect(said({ error: outdated })).toBe(run(zh.approvalOutdated))
  expect(said({})).toBe([zh.approvalTrial, '·', zh.approvalFailed, zh.approvalSubmissionUnknown].join(' '))
  expect(said({ error: { name: 'AbortError', code: 'ABORTED' } }, en)).toBe([en.approvalTrial, '·', en.approvalFailed, en.approvalSubmissionUnknown].join(' '))
  expect(said({ args: { action: 'retry', id: 't1' }, outcome: 'rejected' })).toContain(zh.approvalTrialAgain)
  for (const options of [
    { error: denied }, { outcome: 'rejected', error: outdated }, { ask: { callId: 'other' } }, { ask: { toolName: 'bash' } },
    { decisionId: 'another' }, { step: 2 }, { source: 1 }, { isError: false }, { outcome: 'unexpected' },
    { args: { action: 'conclude' } }, { args: {} }, { name: 'train_inspect' }, { name: 'bash', outcome: 'rejected' },
  ]) expect(show(refused(options)), JSON.stringify(options)).toEqual([])
})

it('keeps the notice at the refused call when it streams in, reopens or loads earlier history', async () => {
  const { model, nodes } = await conversation()
  const entries = refused({ outcome: 'rejected' })
  const end = entries.length - 1
  model.replaceWindow(entries.slice(0, end), false)
  expect(nodes()).toEqual([])
  model.append(entries[end]!)
  const live = nodes()
  expect(live).toMatchObject([{ kind: APPROVAL_NODE, anchorSeq: end, visibility: 'visible', groupTree: 'turn', data: { action: 'start', outcome: 'rejected' } }])
  model.replaceWindow(entries.slice(end), true)
  expect(nodes()).toEqual([])
  model.prepend(entries.slice(0, end), false)
  expect(nodes()).toEqual(live)
})

it('uses an explicit refusal of the tool when the conversation has no approval events', async () => {
  const { show } = await conversation()
  for (const [code, outcome] of [['APPROVAL_REJECTED', 'rejected'], ['APPROVAL_CANCELLED', 'cancelled'], ['APPROVAL_UNAVAILABLE', 'unavailable'], ['TRIAL_OUTDATED', undefined]]) {
    const { entries, call, result } = turn()
    result('request', call('request', 'train_trial', { action: 'start' }), { error: { name: 'ApprovalError', code: code! } })
    expect(show(entries).map(({ data }) => data)).toEqual(outcome ? [{ action: 'start', outcome }] : [])
  }
})

const match = (text: string, from = 0) => citationRule.match(text, from, { read: (_key: keyof UserTextFacts) => undefined })

it('recognizes the whole line that the composer writes and nothing else', () => {
  const cited = trial(2)
  const line = '> ' + trialCitation(cited)
  const text = '先看这个\n\n' + line + '\n\n请说明依据。'
  expect(match(text)).toEqual({ id: citationRule.id, start: 6, end: 6 + line.length, data: ref(2) })
  expect(match(text, 7)).toBeUndefined()
  expect(match('> ' + trialCitation({ ...cited, run: undefined }))).toMatchObject({ data: ref(2) })
  for (const other of [trialCitation(cited), '> ' + trialCitation(cited) + ' why', '> [train_trial T2@1]', '> [train_trial t2@0]', '> quoted text']) {
    expect(match(other), other).toBeUndefined()
  }
})

it('shows a sent citation by the name of its trial, and as it was written where nothing opens', () => {
  const { host, root } = mount()
  const openLink = vi.fn()
  const raw = '> ' + trialCitation(trial(1))
  const render = (interactive: boolean) => {
    const props = { node: match(raw), raw, interactive, t: translate(zh), sessionId, openLink,
      useResource: () => ({ status: 'live', value: { state: 'ready', trials: history } }) } as ComponentProps<typeof SentCitation>
    act(() => { root.render(<SentCitation {...props} />) })
  }
  render(true)
  expect(host.textContent).toBe('第 1 次 · Trial 1')
  act(() => { host.querySelector('button')!.click() })
  expect(openLink).toHaveBeenCalledExactlyOnceWith({ trial: ref(1) })
  render(false)
  expect(host.querySelector('button')).toBeNull()
  expect(host.textContent).toBe(raw)
})
