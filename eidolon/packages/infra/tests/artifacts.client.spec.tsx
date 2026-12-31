// @vitest-environment jsdom
/** Result placement and native browser navigation through DSH's published Conversation and primitive APIs. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ConnectionGeneration } from '@deepseek-ai/dsh-client-connection/client'
import type { ConversationViewDefinition, ConversationViewNode, UserTextFacts } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types'
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { REVISION_NODE, revisionAction } from '../src/client/ProposalSuggestion.tsx'
import { REVISION_TOOL } from '../src/shared/revision.ts'
import { APPROVAL_NODE, ApprovalResult, approvalAction, ArtifactAction, artifactAction } from '../src/client/ArtifactAction.tsx'
import { assetActions } from '../src/client/Assets.tsx'
import { assetBody, type ReusableAsset } from '../src/shared/assets.ts'
import { approvalAudit, trainingTurn } from '../src/client/training-turn.ts'
import { openArtifact } from '../src/client/canvas.ts'
import { RESULT_NODE, returnToMessage } from '../src/client/artifact-navigation.ts'
import { referenceRule, SentArtifact } from '../src/client/SentArtifact.tsx'
import { en, zh } from '../src/client/locales.ts'
import { artifactReference, type ArtifactCitation, type ArtifactOccurrence } from '../src/shared/artifacts.ts'
import { clientModules } from './client-modules.ts'

const runtime = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  runtime.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await runtime.current?.dispose() })

async function conversation() {
  const page = clientModules('@deepseek-ai/dsh-client-ui-slots/client', '@deepseek-ai/dsh-client-ui-conversation/client',
    '@deepseek-ai/dsh-client-resources/client')
  const ctx = new Context()
  onTestFinished(async () => { await ctx.fiber.dispose(); await page.dispose() })
  Object.defineProperty(page.document.defaultView!, 'localStorage', { value: window.localStorage })
  const lib = await page.modules.import('@deepseek-ai/dsh-client-ui-conversation/client') as
    typeof import('@deepseek-ai/dsh-client-ui-conversation/client')
  const registry = new lib.ConversationEventRegistry(ctx)
  const definitions: ConversationViewDefinition<ConversationViewNode, readonly ConversationViewNode[]> = {
    target: 'chat',
    create: () => ({ empty: [], replace: ({ nodes }) => nodes, apply: ({ upserts }) => upserts }),
  }
  const fixture = readFileSync(resolve(import.meta.dirname, '../../../evals/replay/teacher/session.v4.jsonl'), 'utf8')
    .replaceAll('{{session:1}}', 'main')
    .replace(/\{\{id:(\d+)\}\}/gu, (_, n: string) => '00000000-0000-4000-8000-' + n.padStart(12, '0'))
  const entries = fixture.trim().split('\n').slice(1).map((line, seq) => ({
    type: 'event' as const, event: { ...JSON.parse(line), seq, time: seq } as SessionEvent,
  }))
  const start = entries.findIndex(({ event }) => event.type === 'tool/call')
  const end = entries.findIndex(({ event }) => event.type === 'tool/result')
  expect(end).toBeGreaterThan(start)
  registry.register(trainingTurn)
  registry.register(approvalAudit)
  registry.register(approvalAction)
  registry.register(artifactAction)
  registry.register(revisionAction)
  const model = new lib.ConversationNodeAssembler(registry, { entries: () => [definitions] })
  return { model, entries, end, ctx, start }
}

function mount() {
  const host = document.createElement('div')
  document.body.append(host)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => { root.unmount() })
    host.remove()
    vi.unstubAllGlobals()
  })
  const copy: Record<string, string> = zh
  const t: ComponentProps<typeof ArtifactAction>['t'] = (key, values) => copy[key]!.replace('{version}', String(values?.version))
  return { t, host, root }
}

function actions(nodes: readonly ConversationViewNode[]) {
  type Props = ComponentProps<typeof ArtifactAction>
  const { t, root, host } = mount()
  const openArtifact = vi.fn<Props['openArtifact']>()
  act(() => {
    root.render(nodes.map(node => {
      const props: Pick<Props, 'node' | 't' | 'openArtifact'> = { node: node as Props['node'], t, openArtifact }
      return <ArtifactAction key={node.key} {...props as Props} />
    }))
  })
  return { openArtifact, buttons: [...host.querySelectorAll<HTMLButtonElement>('[data-chat-focus-key]')] }
}

function noticeText(nodes: readonly ConversationViewNode[], copy: Record<string, string> = zh) {
  type Props = ComponentProps<typeof ApprovalResult>
  const { root, host } = mount()
  const t: Props['t'] = key => copy[key]!
  act(() => {
    root.render(nodes.filter(node => node.kind === APPROVAL_NODE).map(node =>
      <ApprovalResult key={node.key} {...{ node, t } as Props} />))
  })
  expect(host.querySelector('button,details')).toBeNull()
  return host.textContent
}

it('keeps the label and training refusals visible at their own positions alongside later results', async () => {
  const { model, entries } = await conversation()
  model.replaceWindow(entries, false)
  model.activateTarget('chat')
  const nodes = model.snapshot('chat') as readonly ConversationViewNode[]
  expect(nodes.filter(node => node.kind === APPROVAL_NODE)).toMatchObject([
    { data: { name: 'train_review', outcome: 'rejected' }, groupTree: 'turn', visibility: 'visible' },
    { data: { name: 'train_run', outcome: 'rejected' }, groupTree: 'turn', visibility: 'visible' },
  ])
  const text = noticeText(nodes)
  expect(text).toContain('标注审核 · 本次申请未获批准。 本次未记录标注决定。')
  expect(text).toContain('模型训练 · 本次申请未获批准。 未提交新作业。')
  expect(nodes.filter(node => node.kind === RESULT_NODE).map(node => node.id)).toEqual(['write', 'reject', 'accept'])
})

function failedRequest(seq: number, {
  name = 'train_report', args = { id: 'batch', version: 2, action: 'start' }, outcome = 'allowed-once',
  error, ask, decisionId = 'approval', source = seq, step = 1, isError = true,
}: {
  name?: string; args?: object; outcome?: string; error?: { name: string; code: string }; ask?: object
  decisionId?: string; source?: number; step?: number; isError?: boolean
} = {}) {
  const callId = 'request'
  const message = { role: 'tool', source: { kind: 'tool', callId }, toolCallId: callId, id: 'message', isError,
    content: [{ type: 'text', text: 'Error: the user rejected tool or BRIEF_OUTDATED' }] }
  return [
    { type: 'tool/call', data: { turn: 1, step: 1, name, callId, arguments: JSON.stringify(args) } },
    { type: 'approval/asked', data: { id: 'approval', toolName: name, callId, reason: 'private details', ...ask } },
    { type: 'approval/decided', data: { id: decisionId, outcome } },
    { type: 'tool/result', surfaceOp: 'append', sourceEventSeqs: [source], data: { turn: 1, step, message, ...error && { error } } },
  ].map((event, i) => ({ type: 'event' as const, event: { ...event, seq: seq + i, time: seq + i } as SessionEvent }))
}

it('shows the same failed approval on live append, reopening and loading earlier history', async () => {
  const { model, entries, start } = await conversation()
  const stream = [...entries.slice(0, start), ...failedRequest(start)]
  const end = stream.length - 1
  model.replaceWindow(stream.slice(0, end), false)
  model.activateTarget('chat')
  expect(model.snapshot('chat')).toEqual([])
  model.append(stream[end]!)
  model.flush()
  const live = model.snapshot('chat') as readonly ConversationViewNode[]
  expect(live).toMatchObject([{ kind: APPROVAL_NODE, anchorSeq: end, visibility: 'visible', groupTree: 'turn', data: { outcome: 'unknown' } }])
  expect(noticeText(live)).toBe('执行任务 · 已允许一次，但本次操作报错。 提交情况未知，请先核对运行记录，避免重复提交。')
  expect(noticeText(live, en)).toBe('Run task · Approved once, but the operation returned an error. Submission is unconfirmed. Check the run history before submitting again.')
  model.replaceWindow(stream.slice(end), true)
  model.flush()
  expect(model.snapshot('chat')).toEqual([])
  model.prepend(stream.slice(0, end), false)
  model.flush()
  expect(model.snapshot('chat')).toEqual(live)
  model.replaceWindow(stream, false)
  model.flush()
  expect(model.snapshot('chat')).toEqual(live)
})

it('distinguishes decisions and rejects incomplete or conflicting evidence without reading tool text', async () => {
  const { model, entries, start } = await conversation()
  const show = (options: Parameters<typeof failedRequest>[1]) => {
    model.replaceWindow([...entries.slice(0, start), ...failedRequest(start, options)], false)
    model.activateTarget('chat')
    model.flush()
    return model.snapshot('chat') as readonly ConversationViewNode[]
  }
  const outdated = { name: 'TrainingError', code: 'BRIEF_OUTDATED' }
  const denied = { name: 'ApprovalError', code: 'APPROVAL_REJECTED' }
  const abort = { name: 'AbortError', code: 'ABORTED_BEFORE_DISPATCH' }
  expect(noticeText(show({ error: abort }))).toContain('已允许一次，随后在执行前取消。 未提交新作业。')
  expect(noticeText(show({ outcome: 'cancelled', error: abort }))).toContain('本次申请已取消。 未提交新作业。')
  expect(noticeText(show({ error: { name: 'AbortError', code: 'ABORTED' } }))).toContain('提交情况未知')
  expect(noticeText(show({ error: outdated }))).toContain('已允许一次，但申请已失效。 未提交新作业。')
  expect(noticeText(show({ outcome: 'rejected', error: denied }))).toContain('本次申请未获批准。 未提交新作业。')
  expect(noticeText(show({ outcome: 'cancelled', args: {
    id: 'batch', version: 2, action: 'retry', retryOf: 'report-00000000-0000-4000-8000-000000000001',
  } }))).toBe('重试任务 · 本次申请已取消。 未提交新作业。')
  const stop = show({ name: 'train_deliver', args: { action: 'stop', run: 'run-1' }, outcome: 'rejected' })
  expect(noticeText(stop)).toBe('停用服务 · 本次申请未获批准。 本次未执行该操作。')
  expect(noticeText(stop, en)).toBe('Stop service · This request was rejected. This operation did not run.')
  expect(noticeText(show({ name: 'train_verify', args: { action: 'evaluate', run: 'run-1' }, error: outdated })))
    .toContain('提交情况未知')
  for (const options of [
    { error: denied }, { outcome: 'rejected', error: outdated },
    { ask: { callId: 'other' } }, { ask: { toolName: 'train_run' } }, { decisionId: 'another' },
    { step: 2 }, { source: start - 1 }, { isError: false }, { outcome: 'unexpected' },
    { args: { id: 'batch', version: 2, action: 'retry' } }, { args: { id: 'batch', version: 2, action: 'read' } },
    { name: 'train_verify', args: { action: 'check', run: 'run-1' } },
  ]) expect(show(options), JSON.stringify(options)).toEqual([])
})

it('uses only an explicit native refusal for a root call without approval audit events', async () => {
  const { model, entries, start } = await conversation()
  for (const code of ['APPROVAL_REJECTED', 'APPROVAL_CANCELLED', 'APPROVAL_UNAVAILABLE', 'BRIEF_OUTDATED']) {
    const request = failedRequest(start, { error: { name: 'ApprovalError', code } })
    const event = { ...request.at(-1)!.event, seq: start + 1 } as SessionEvent
    model.replaceWindow([...entries.slice(0, start), request[0]!, { type: 'event', event }], false)
    model.activateTarget('chat')
    model.flush()
    const result = model.snapshot('chat')
    if (code === 'BRIEF_OUTDATED') expect(result).toEqual([])
    else expect(result).toMatchObject([{ data: { outcome: code.slice('APPROVAL_'.length).toLowerCase() } }])
  }
})

it('restores both destinations on one Chat node when history loads the missing call', async () => {
  const { model, entries, end } = await conversation()
  model.replaceWindow(entries.slice(end, end + 1), true)
  model.activateTarget('chat')
  expect(model.snapshot('chat')).toEqual([])
  model.prepend(entries.slice(0, end), false)
  model.flush()
  const restored = model.snapshot('chat') as readonly ConversationViewNode[]
  expect(restored).toMatchObject([{
    kind: RESULT_NODE, id: 'write', anchorSeq: end, groupTree: 'turn', visibility: 'visible',
    location: { kind: 'step' }, data: { kinds: ['brief', 'data'], target: { version: 1 } },
  }])
  model.replaceWindow(entries.slice(0, end), false)
  model.append(entries[end]!)
  model.flush()
  expect(model.snapshot('chat')).toEqual(restored)
  const { openArtifact, buttons } = actions(restored)
  expect(buttons[0]!.closest('[role="group"]')?.getAttribute('aria-label')).toBe('在训练场查看')
  expect(buttons.map(button => button.dataset.chatFocusKey)).toEqual(['brief', 'data'])
  expect(buttons.map(button => button.textContent)).toEqual(['训练目标', '训练数据'])
  act(() => { buttons[1]!.click() })
  expect(openArtifact).toHaveBeenCalledWith(restored[0]!.data, 'data')
})

it('collapses repeated reads without losing the retest or its location in the same turn', async () => {
  const { model, entries, start } = await conversation()
  const stream = entries.slice(0, start)
  function add(type: string, data: object) {
    stream.push({ type: 'event', event: {
      type, seq: stream.length, time: stream.length, data: { turn: 1, step: 1, ...data },
      ...type === 'tool/result' && { surfaceOp: 'append' },
    } as SessionEvent })
  }
  const ownerId = 'main'
  const first = '00000000-0000-4000-8000-000000000002'
  const next = '00000000-0000-4000-8000-000000000003'
  const receipt = '00000000-0000-4000-8000-000000000004'
  for (const [callId, name, commitId] of [
    ['status', 'train_status', first], ['errors', 'train_errors', first], ['poll', 'train_status', first],
    ['check', 'train_verify', next], ['refresh', 'train_status', next], ['second-check', 'train_verify', next],
    ['trial', 'train_deliver', receipt],
  ] as const) {
    const kinds = name === 'train_status' ? ['run', 'evaluation'] : ['evaluation']
    add('tool/call', { callId, name, arguments: '{}' })
    add('tool/result', {
      message: { id: callId, role: 'tool', toolCallId: callId, source: { kind: 'tool', callId }, content: [] },
      meta: {
        eidolonTraining: { ownerId, runId: 'run-1', version: 1 },
        eidolonArtifacts: { format: 1, commitId, kinds: name === 'train_deliver' ? ['delivery'] : kinds },
      },
    })
  }
  model.replaceWindow(stream, false)
  model.activateTarget('chat')
  const displayed = model.snapshot('chat') as readonly ConversationViewNode[]
  expect(displayed).toMatchObject([
    { id: 'status', anchorSeq: start + 1, data: { commitId: first, kinds: ['run', 'evaluation'] } },
    { id: 'check', anchorSeq: start + 7, data: { commitId: next, kinds: ['evaluation'] } },
    { id: 'refresh', anchorSeq: start + 9, data: { commitId: next, kinds: ['run', 'evaluation'] } },
    { id: 'trial', anchorSeq: start + 13, data: { commitId: receipt, kinds: ['delivery'] } },
  ])
  const { buttons } = actions(displayed)
  expect(buttons.map(button => button.textContent)).toEqual([
    '训练结果 run-1', '验收结果 run-1', '独立复测 run-1',
    '训练结果 run-1', '验收结果 run-1',
    '服务记录 run-1 查看记录',
  ])
})

it('shows predictions only on the original authorized delivery result and keeps them out of navigation', async () => {
  const { model, entries, start } = await conversation()
  const sessionId = 'main' as SessionId
  const ownerId = 'main'
  const commitId = '00000000-0000-4000-8000-000000000002'
  const target = { ownerId, version: 1, runId: 'run-1' }
  const delivery = { run: target.runId, name: 'test', action: 'trial', state: 'released', rows: 2 }
  const body = { ...delivery, version: 1, weights: 'weights', call: 'a'.repeat(64), outputs: ['negative', 'positive'] }
  const stream = entries.slice(0, start)
  const callId = 'trial'
  stream.push({ type: 'event', event: { type: 'tool/call', seq: start, time: start,
    data: { turn: 1, step: 1, name: 'train_deliver', callId, arguments: '{}' } } as SessionEvent })
  const { root, host, t } = mount()
  const openArtifact = vi.fn()
  function render(text: string, linked = true, canDeliver = true, recorded = delivery, current = recorded) {
    const message = { id: callId, role: 'tool', toolCallId: callId, source: { kind: 'tool', callId }, content: [{ type: 'text', text }] }
    const meta = { eidolonTraining: target, eidolonArtifacts: { format: 1, commitId, kinds: ['delivery'] } }
    const data: object = { turn: 1, step: 1, message, meta }
    model.replaceWindow([...stream, { type: 'event', event: { type: 'tool/result', seq: start + 1, time: start + 1,
      surfaceOp: 'append', data } as SessionEvent }], false)
    model.activateTarget('chat')
    model.flush()
    const [node] = model.snapshot('chat') as readonly ConversationViewNode[]
    const useResource = (address: string): object => {
      if (address.startsWith('dsh-resource://eidolon-playgrounds/')) return { status: 'live', value: linked ? { state: 'ready', head: { ownerId, revision: 1 } } : { state: 'forbidden' } }
      if (address.includes('/commit/')) expect(address).toContain('/commit/' + commitId + '/1/run-1')
      else recorded = current
      return { status: 'live', value: { state: 'ready', record: { id: ownerId, version: 1 }, selected: { id: 'run-1', version: 1 },
        learning: { delivery: recorded, canDeliver, evaluation: { run: 'run-1', weights: body.weights, verdict: 'passed' } } } }
    }
    type Props = ComponentProps<typeof ArtifactAction>
    const props: Pick<Props, 'node' | 'sessionId' | 't' | 'useResource' | 'openArtifact'> =
      { node: node as Props['node'], sessionId, t, useResource: useResource as Props['useResource'], openArtifact }
    act(() => { root.render(<ArtifactAction {...props as Props} />) })
  }
  const input = JSON.stringify(body)
  render(input)
  const label = () => host.querySelector('[data-chat-focus-key="delivery"]')?.textContent
  expect(label()).toBe('试用结果 run-1 查看记录')
  const results = host.querySelector<HTMLDetailsElement>('[data-chat-focus-key="predictions"]')!
  const summary = results.querySelector('summary')!
  expect(results.tabIndex).toBe(-1)
  act(() => { host.querySelector('button')!.focus() })
  expect(results.open).toBe(false)
  act(() => { summary.focus() })
  expect(results.open).toBe(false)
  act(() => { results.focus({ preventScroll: true }) })
  expect(document.activeElement).toBe(results)
  expect(results.open).toBe(true)
  expect([...host.querySelectorAll('ol li')].map(row => row.textContent)).toEqual(body.outputs)
  act(() => { summary.click() })
  expect(results.open).toBe(false)
  act(() => { host.querySelector('button')!.click() })
  expect(openArtifact).toHaveBeenCalledWith(expect.objectContaining({ commitId, target }), 'delivery')
  expect(JSON.stringify(openArtifact.mock.calls)).not.toContain('negative')
  render(input, false)
  expect(label()).toContain(zh.artifactDelivery)
  expect(host.querySelector('details')).toBeNull()
  render(input, true, false)
  expect(label()).toContain(zh.artifactDelivery)
  expect(host.querySelector('details')).toBeNull()
  for (const invalid of ['truncated', JSON.stringify({ ...body, version: 2 }), JSON.stringify({ ...body, outputs: ['one'] }),
    JSON.stringify({ ...body, action: 'invoke' }), JSON.stringify({ ...body, weights: 'other' })]) {
    render(invalid)
    expect(label()).toContain(zh.artifactDelivery)
    expect(host.querySelector('details')).toBeNull()
  }
  for (const [action, title] of [['deploy', '发布记录'], ['invoke', '调用结果']] as const) {
    const record = { ...delivery, action, state: 'ready' }
    render(JSON.stringify({ ...body, ...record }), true, true, record)
    expect(label()).toBe(title + ' run-1 查看记录')
    expect(host.querySelector('details')?.open).toBe(false)
  }
  const stop = { ...delivery, action: 'stop', state: 'stopped', rows: 0 }
  const published = { ...delivery, name: 'eidolon-student-' + 'a'.repeat(32), action: 'deploy', state: 'ready' }
  const publishedBody = JSON.stringify({ ...body, ...published, page: 'https://example.org/untrusted' })
  render(publishedBody, true, true, published)
  expect(host.querySelector('a')?.getAttribute('href')).toBe('/eidolon/models/main/run-1/' + published.name)
  render(publishedBody, true, true, published, stop)
  expect(host.querySelector('a')).toBeNull()
  render(JSON.stringify({ ...stop, version: 1, weights: body.weights }), true, true, stop)
  expect(label()).toMatchInlineSnapshot('"服务已停用 run-1 查看记录"')
  openArtifact.mockClear()
  act(() => { host.querySelector<HTMLButtonElement>('[data-chat-focus-key="delivery"]')!.click() })
  expect(openArtifact).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ commitId, target }), 'delivery')
  expect(host.querySelector('details')).toBeNull()
  render(JSON.stringify({ ...body, ...stop }), true, true, stop)
  expect(label()).toContain(zh.artifactDelivery)
  expect(host.querySelector('details')).toBeNull()
})

it('routes only to the exact result or quoted message, and stays in place without the native capability', async () => {
  const { model, ctx, entries, end } = await conversation()
  model.replaceWindow(entries.slice(0, end + 1), false)
  model.activateTarget('chat')
  const [node] = model.snapshot('chat') as readonly ConversationViewNode[]
  const source = node!.data as ArtifactOccurrence
  const sessionId = 'main' as SessionId
  const mounted = createSnapshotStore<SessionId | undefined>(sessionId)
  const binding = { ctx, session: createSnapshotStore({ sessionId, openState: 'open', removed: false }) }
  let fullscreen = false
  const exitFullscreen = vi.fn(() => { fullscreen = false })
  const openTab = vi.fn(() => { fullscreen = true })
  ctx.provide('sidebarRight', { mounted, isFullscreen: () => fullscreen, exitFullscreen, openTab })
  ctx.provide('sessions', { binding: () => binding, retainInfo: () => createSnapshotStore({ retainedBy: { mainView: 1 } }) })
  expect(await returnToMessage(ctx, sessionId, source, 'data')).toBe('unavailable')
  const reveal = vi.fn(async (_id: SessionId, _address: object, _signal: AbortSignal) => 'landed')
  ctx.provide('chatNavigation', { reveal })
  expect(await returnToMessage(ctx, sessionId, source, 'review')).toBe('missing')
  expect(await returnToMessage(ctx, sessionId, source, 'predictions')).toBe('missing')
  expect(reveal).not.toHaveBeenCalled()
  expect(await returnToMessage(ctx, sessionId, source, 'data')).toBe('landed')
  expect(reveal.mock.calls[0]![1]).toEqual({
    id: 'write', kind: RESULT_NODE, turnSeq: source.turnSeq, eventSeq: end, part: 'data',
  })
  expect(exitFullscreen).not.toHaveBeenCalled()
  openArtifact(ctx, sessionId, source, 'data')
  expect(openTab).toHaveBeenCalledWith('eidolon-training', { params: { sessionId, occurrence: source, kind: 'data' } })
  const citation = { turnSeq: end + 5, messageSeq: end + 6, messageId: 'quote' } as ArtifactCitation
  const delivered: ArtifactOccurrence = { ...source, kinds: ['delivery'] }
  expect(await returnToMessage(ctx, sessionId, { ...delivered, citation }, 'predictions')).toBe('missing')
  expect(await returnToMessage(ctx, sessionId, delivered, 'predictions')).toBe('landed')
  expect(reveal.mock.calls.at(-1)?.[1]).toMatchObject({ id: 'write', eventSeq: end, kind: RESULT_NODE, part: 'predictions' })
  const token = artifactReference(source, 'brief')
  expect(token).toBe('[artifact:' + source.commitId + '/' + String(end) + '/brief]')
  const legacy = 'eidolonArtifact=' + source.commitId + '/' + String(end) + '/brief'
  expect(referenceRule.match(legacy, 0, { read: () => undefined })).toMatchObject({ data: { token } })
  const first = '> ' + token
  const text = first + '\n> Training goal\n\nExplain this.'
  expect(referenceRule.match(text, 0, { read: () => undefined })).toMatchObject({
    start: 0, end: text.indexOf('\n\n'), data: { token, citation: null },
  })
  for (const proposal of ['eidolonProposal=' + source.commitId, '[proposal:' + source.commitId + ']']) {
    expect(referenceRule.match(proposal, 0, { read: () => undefined })).toMatchObject({
      data: { versionId: source.commitId, citation: null },
    })
  }
  expect(await returnToMessage(ctx, sessionId, { ...source, citation }, 'brief')).toBe('landed')
  expect(reveal.mock.calls.at(-1)?.[1]).toEqual({ id: 'quote', eventSeq: end + 6, turnSeq: end + 5 })
  expect(exitFullscreen).toHaveBeenCalledTimes(1)
  expect(fullscreen).toBe(false)
  openArtifact(ctx, sessionId, { ...source, citation }, 'brief')
  expect(fullscreen).toBe(true)
  reveal.mockResolvedValueOnce('missing')
  expect(await returnToMessage(ctx, sessionId, source, 'data')).toBe('missing')
  expect(fullscreen).toBe(true)
  expect(await returnToMessage(ctx, sessionId, source, 'data')).toBe('landed')
  expect(fullscreen).toBe(false)
  openArtifact(ctx, sessionId, source, 'data')
  reveal.mockImplementationOnce((_id, _address, signal) => new Promise(resolve => {
    signal.addEventListener('abort', () => { resolve('cancelled') })
  }))
  const wait = returnToMessage(ctx, sessionId, source, 'data')
  mounted.set(undefined)
  expect(await wait).toBe('cancelled')
  expect(fullscreen).toBe(true)
  expect(exitFullscreen).toHaveBeenCalledTimes(2)
  expect(await returnToMessage(ctx, sessionId, source, 'data')).toBe('unavailable')
})

it('keeps the quote readable and makes only a verified sent reference actionable', async () => {
  const { model, entries, end } = await conversation()
  model.replaceWindow(entries.slice(0, end + 1), false)
  model.activateTarget('chat')
  const [record] = model.snapshot('chat') as readonly ConversationViewNode[]
  const source = record!.data as ArtifactOccurrence
  const citation = { turnSeq: end + 5, messageSeq: end + 6, messageId: 'quote' } as ArtifactCitation
  const facts: Partial<UserTextFacts> & { chatMessage: ArtifactCitation } = { chatMessage: citation }
  const occurrence = { ...source, citation }
  const raw = '> ' + artifactReference(source, 'brief') + '\n> Training goal'
  const node = referenceRule.match(raw, 0, {
    read<K extends keyof UserTextFacts>(key: K) { return facts[key] as UserTextFacts[K] | undefined },
  })
  if (!node || node.id === 'text') throw new Error('Expected a linked result')
  expect(node.data.citation).toEqual(citation)
  const { host, root, t } = mount()
  const sessionId = 'main' as SessionId
  const head = { ...source.target, revision: 1 }
  const openArtifact = vi.fn()
  function render(authorized: boolean, current: ArtifactOccurrence) {
    const useResource = (address: string) => {
      if (address.startsWith('dsh-resource://eidolon-playgrounds/')) {
        return { status: 'live', value: authorized ? { state: 'ready', head } : { state: 'forbidden' } }
      }
      return { status: 'live', value: authorized ? { state: 'ready', occurrences: [current] } : { state: 'forbidden' } }
    }
    const props = { t, node, raw, sessionId, openArtifact, useResource, interactive: true } as ComponentProps<typeof SentArtifact>
    act(() => { root.render(<SentArtifact {...props} />) })
    expect(host.querySelector('[data-quote-preview-text]')?.textContent).toBe('Training goal')
    expect(host.textContent).not.toContain(source.commitId)
  }
  render(true, occurrence)
  act(() => { host.querySelector('button')!.click() })
  expect(openArtifact).toHaveBeenCalledWith(occurrence, 'brief')
  render(true, source)
  expect(host.querySelector('button')).toBeNull()
  render(false, occurrence)
  expect(host.querySelector('button')).toBeNull()
})

it('uses native zoom controls without changing the draft or moving keyboard focus on pointer down', async () => {
  const page = clientModules()
  const { ZoomControls, DOCUMENT_ZOOM } = await page.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as
    typeof import('@deepseek-ai/dsh-client-ui-primitives/client')
  const host = document.createElement('div')
  document.body.append(host)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(host)
  onTestFinished(async () => {
    act(() => { root.unmount() })
    host.remove()
    vi.unstubAllGlobals()
    await page.dispose()
  })
  const zoom = vi.fn()
  const labels = { controls: 'Scale', menu: 'Choose', into: 'In', out: 'Out', value: (percent: number) => String(percent) + '%' }
  act(() => { root.render(<>
    <textarea defaultValue="Inspect only" />
    <ZoomControls zoom={1} visible labels={labels} onZoom={zoom} onActiveChange={vi.fn()} />
  </>) })
  const draft = host.querySelector('textarea')!
  const plus = host.querySelector<HTMLButtonElement>('button[aria-label="In"]')!
  draft.focus()
  const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
  act(() => { plus.dispatchEvent(press); plus.click() })
  expect(press.defaultPrevented).toBe(true)
  expect(zoom).toHaveBeenCalledWith(1 + DOCUMENT_ZOOM.step)
  expect(document.activeElement).toBe(draft)
  expect(draft.value).toBe('Inspect only')
})

it('rebuilds a suggested edit only for its successful call, original turn and valid patch', async () => {
  const { model, entries, start } = await conversation()
  const stream = entries.slice(0, start)
  const turnSeq = stream.findIndex(row => row.event.type === 'turn/start')
  const messageSeq = stream.findIndex(row => row.event.type === 'user/message')
  expect(messageSeq).toBeGreaterThan(turnSeq)
  const citation = { turnSeq, messageSeq, messageId: 'original' }
  const proposed = {
    citation, versionId: crypto.randomUUID(), operationId: crypto.randomUUID(), patch: { method: 'sft' },
  }
  const add = (type: string, data: object) => {
    stream.push({ type: 'event', event: {
      type, seq: stream.length, time: stream.length, data: { turn: 1, step: 1, ...data },
      ...type === 'tool/result' && { surfaceOp: 'append' },
    } as SessionEvent })
  }
  for (const callId of ['denied', 'altered', 'unrelated', 'different', 'matched']) {
    add('tool/call', { callId, name: callId === 'unrelated' ? 'train_inspect' : REVISION_TOOL, arguments: '{}' })
    const eidolonRevision = { ...proposed }
    if (callId === 'different') eidolonRevision.citation = { ...citation, turnSeq: turnSeq + 1 }
    if (callId === 'altered') Object.assign(eidolonRevision, { patch: { locked: [] } })
    add('tool/result', {
      message: { id: callId, role: 'tool', isError: callId === 'denied', toolCallId: callId, source: { kind: 'tool', callId }, content: [] },
      meta: { eidolonRevision },
    })
  }
  model.replaceWindow(stream.slice(-1), true)
  model.activateTarget('chat')
  expect(model.snapshot('chat')).toEqual([])
  model.prepend(stream.slice(0, -1), false)
  model.flush()
  expect(model.snapshot('chat')).toMatchObject([{ id: 'matched', kind: REVISION_NODE, data: proposed, visibility: 'visible' }])
})

it('offers each quoted self-test row separately and leaves revoked, malformed or sealed requests inert', async () => {
  const { model, entries, end } = await conversation()
  model.replaceWindow(entries.slice(0, end + 1), false)
  model.activateTarget('chat')
  const [record] = model.snapshot('chat') as readonly ConversationViewNode[]
  const source = record!.data as ArtifactOccurrence
  const citation = { turnSeq: end + 5, messageSeq: end + 6, messageId: 'question' } as ArtifactCitation
  const facts: Partial<UserTextFacts> & { chatMessage: ArtifactCitation } = { chatMessage: citation }
  const entry: ArtifactOccurrence = { ...source, citation, target: { ...source.target, runId: 'run-1' }, kinds: ['evaluation'] }
  const { host, root, t } = mount()
  const sessionId = 'main' as SessionId
  const head = { ...source.target, revision: 1 }
  const openArtifact = vi.fn()
  const render = (current: ArtifactOccurrence, selection: string, authorized = true) => {
    const raw = '> ' + artifactReference(source, current.kinds[0]!) + '\n> [self-test:rows:' + selection + ']\n> Mistakes'
    const node = referenceRule.match(raw, 0, {
      read<K extends keyof UserTextFacts>(key: K) { return facts[key] as UserTextFacts[K] | undefined },
    })
    if (!node || node.id === 'text') throw new Error('Expected a matched reference')
    expect(node.end).toBe(raw.length)
    const useResource = (address: string) => {
      if (address.startsWith('dsh-resource://eidolon-playgrounds/')) {
        return { status: 'live', value: authorized ? { state: 'ready', head } : { state: 'forbidden' } }
      }
      return { status: 'live', value: authorized ? { state: 'ready', occurrences: [current] } : { state: 'forbidden' } }
    }
    const props = { t, node, raw, sessionId, openArtifact, useResource, interactive: true } as ComponentProps<typeof SentArtifact>
    act(() => { root.render(<SentArtifact {...props} />) })
    return host.querySelectorAll('button')
  }
  const buttons = render(entry, '0.3,10.47')
  expect(host.querySelector('[data-quote-preview-text]')?.textContent).toBe('Mistakes')
  expect(buttons).toHaveLength(2)
  act(() => { buttons[1]!.click() })
  expect(openArtifact).toHaveBeenCalledWith(entry, 'evaluation', { offset: 10, row: 47 })
  const run: ArtifactOccurrence = { ...entry, kinds: ['run'], assessment: 'independent' }
  const runButtons = render(run, '10.47')
  expect(runButtons).toHaveLength(1)
  act(() => { runButtons[0]!.click() })
  expect(openArtifact).toHaveBeenCalledWith(run, 'run', { offset: 10, row: 47 })
  expect(render({ ...entry, kinds: ['data'] }, '10.47')).toHaveLength(0)
  expect(render(entry, '10.47', false)).toHaveLength(0)
  expect(render({ ...entry, assessment: 'independent' }, '10.47')).toHaveLength(0)
  expect(render(entry, '0.0')).toHaveLength(0)
  expect(render(entry, '0.3,0.3')).toHaveLength(0)
  expect(render(entry, '5.4')).toHaveLength(0)
})

it('preserves ordinary user text and recognizes only complete history hints and delimited reference bodies', () => {
  const previous = '\n\n项目仅用于定位，远程任务需单独确认。\nprojectId=419c2292-9cb3-4a29-a328-db79835e0b77 projectRevision=7'
  const facts = { read: () => undefined }
  expect(referenceRule.match('Keep' + previous, 0, facts)).toMatchObject({ start: 4, data: { archived: true } })
  expect(referenceRule.match('Keep' + previous + ' extra', 0, facts)).toBeUndefined()
  const id = 'a'.repeat(64)
  const ref = '[eidolon-asset:' + id + ']\n{"kind":"model"}\n{"volume":"test"}'
  for (const hint of [zh.reuseEvidence, zh.modelContext, '我选了其他对话里的模型。请核对记录，只有在我明确要求试用并确认后才调用。']) {
    const withHint = 'Keep\n' + hint + '\n' + ref
    expect(referenceRule.match(withHint, 0, facts)).toMatchObject({ start: 5, end: withHint.length })
  }
  const raw = 'Keep\n' + ref + '\nmore'
  expect(referenceRule.match(raw, 0, facts)).toMatchObject({ start: 5, end: 5 + ref.length, data: { assetId: id } })
  expect(referenceRule.match(raw, 5 + ref.length, facts)).toBeUndefined()
})

it('disables a revoked material in chat without displaying its serialized body or opening it on recovery', () => {
  const { host, root, t } = mount()
  const id = 'a'.repeat(64) as ReusableAsset['id']
  const asset: ReusableAsset = { id, version: 3, created: '2026-10-30', title: 'Reviews', kind: 'dataset', content: '{"file":"private"}' }
  const citation = { messageSeq: 3, turnSeq: 2, messageId: 'material' } as ArtifactCitation
  const raw = zh.reuseEvidence + '\n[eidolon-asset:' + id + ']\n' + assetBody(asset)
  const facts: Partial<UserTextFacts> & { chatMessage: ArtifactCitation } = { chatMessage: citation }
  const node = referenceRule.match(raw, 0, {
    read<K extends keyof UserTextFacts>(key: K) { return facts[key] as UserTextFacts[K] | undefined },
  })
  const openEvidence = vi.fn()
  function render(visible: boolean) {
    const references = [{ id, citation, ...visible && { asset } }]
    const useResource = () => ({ status: 'live', value: { state: 'ready', references } })
    const props = { t, node, raw, sessionId: 'main' as SessionId, useResource, interactive: true, openEvidence } as ComponentProps<typeof SentArtifact>
    act(() => { root.render(<SentArtifact {...props} />) })
    expect(host.textContent).not.toContain('private')
  }
  render(true)
  expect(host.querySelector('button')?.textContent).toContain(asset.title)
  render(false)
  expect(host.querySelector('button')).toBeNull()
  expect(host.textContent).not.toContain(asset.title)
  render(true)
  expect(host.querySelector('button')?.textContent).toContain(asset.title)
  expect(openEvidence).not.toHaveBeenCalled()
})

it('opens the original conversation only after rechecking the version and both Sessions', async () => {
  const ctx = new Context()
  const sessionId = 'main' as SessionId
  const sourceSessionId = 'other' as SessionId
  const asset: ReusableAsset = {
    id: 'a'.repeat(64) as ReusableAsset['id'], version: 1, title: 'Reviews', created: '2026-10-30',
    sourceSessionId, content: '{}', kind: 'evaluation',
  }
  const mounted = createSnapshotStore<SessionId | undefined>(sessionId)
  const binding = { ctx, session: createSnapshotStore({ sessionId, openState: 'open', removed: false }) }
  const openSession = vi.fn()
  const assets = vi.fn(async () => ({ ok: true, value: { state: 'ready', assets: [asset] } }))
  ctx.provide('remote', { eidolonTraining: { assets } })
  ctx.provide('uiWorkspace', { openSession })
  ctx.provide('sidebarRight', { mounted })
  ctx.provide('sessions', {
    list: createSnapshotStore({ byId: { [sourceSessionId]: { displayTitle: 'Source' } } }),
    binding: () => binding, retainInfo: () => createSnapshotStore({ retainedBy: { mainView: 1 } }),
  })
  const generation = createSnapshotStore<ConnectionGeneration | undefined>({ id: 1, host: { home: '/home' } })
  const actions = assetActions(ctx, sessionId, generation)
  const signal = new AbortController().signal
  expect(actions.sourceTitle?.(asset)).toBe('Source')
  expect(await actions.openSource!(asset, signal)).toBe(true)
  expect(openSession).toHaveBeenCalledWith(sourceSessionId)
  expect(await actions.openSource!({ ...asset, content: '{"changed":true}' }, signal)).toBe(false)
  assets.mockResolvedValueOnce({ ok: true, value: { state: 'ready', assets: [] } })
  expect(await actions.openSource!(asset, signal)).toBe(false)
  const attempt = actions.openSource!(asset, signal)
  mounted.set(undefined)
  expect(await attempt).toBe(false)
  expect(openSession).toHaveBeenCalledOnce()
})

it('recognizes both sources in a sent comparison without converting ordinary code or discussion into links', () => {
  const facts = { read: () => undefined }
  const first = '> [train_plan input@1 run first]'
  const second = '> [train_plan sample@3]'
  const result = '[artifact:00000000-0000-4000-8000-000000000010/10/run]'
  for (const [a, b] of [[first, second], [first, '> ' + result], ['> ' + result, second]] as const) {
    const quote = a + '\n' + b
    expect(referenceRule.match(quote + '\n\nPlease compare.', 0, facts)).toMatchObject({
      start: 0, end: quote.length,
      data: { links: [a === first ? { key: 'input@1', run: 'first' } : { token: result },
        b === second ? { key: 'sample@3' } : { token: result }] },
    })
  }
  expect(referenceRule.match('[train_plan input@1]', 0, facts)).toBeUndefined()
  expect(referenceRule.match('> [train_plan input@0]', 0, facts)).toBeUndefined()
  expect(referenceRule.match(first + '\n' + first, 0, facts)).toBeUndefined()
  for (const marker of ['```', '~~~~']) {
    const example = [marker + 'md', first, '> ' + result, marker].join('\n')
    expect(referenceRule.match(example, 0, facts)).toBeUndefined()
    expect(referenceRule.match(example + '\n' + second, 0, facts)).toMatchObject({
      start: example.length + 1, data: { links: [{ key: 'sample@3' }] },
    })
  }
})
