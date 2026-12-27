// @vitest-environment jsdom
/** Result placement and native browser navigation through DSH's published Conversation and primitive APIs. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ConversationViewDefinition, ConversationViewNode, UserTextFacts } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEvent, SessionId } from '@deepseek-ai/dsh-session/types'
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { REVISION_NODE, revisionAction } from '../src/client/ProposalSuggestion.tsx'
import { REVISION_TOOL } from '../src/shared/revision.ts'
import { ArtifactAction, artifactAction } from '../src/client/ArtifactAction.tsx'
import { trainingTurn } from '../src/client/TrainingAction.tsx'
import { openArtifact } from '../src/client/canvas.ts'
import { RESULT_NODE, returnToMessage } from '../src/client/artifact-navigation.ts'
import { referenceRule, SentArtifact } from '../src/client/SentArtifact.tsx'
import { zh } from '../src/client/locales.ts'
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
    .replaceAll('{{project:1}}', '00000000-0000-4000-8000-000000000001')
    .replace(/\{\{id:(\d+)\}\}/gu, (_, n: string) => '00000000-0000-4000-8000-' + n.padStart(12, '0'))
  const entries = fixture.trim().split('\n').slice(1).map((line, seq) => ({
    type: 'event' as const, event: { ...JSON.parse(line), seq, time: seq } as SessionEvent,
  }))
  const start = entries.findIndex(({ event }) => event.type === 'tool/call')
  const end = entries.findIndex(({ event }) => event.type === 'tool/result')
  expect(end).toBeGreaterThan(start)
  registry.register(trainingTurn)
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
  expect(buttons.map(button => button.dataset.chatFocusKey)).toEqual(['brief', 'data'])
  expect(buttons.map(button => button.textContent)).toEqual(['训练目标 第 1 版', '数据概览 第 1 版'])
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
  const projectId = '00000000-0000-4000-8000-000000000001'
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
        eidolonTraining: { projectId, runId: 'run-1', version: 1 },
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
    '训练结果 run-1 · 第 1 版', '内部验收 run-1 · 第 1 版', '独立复测 run-1 · 第 1 版',
    '训练结果 run-1 · 第 1 版', '内部验收 run-1 · 第 1 版',
    '试用与交付 run-1 · 第 1 版',
  ])
})

it('shows predictions only on the original authorized delivery result and keeps them out of navigation', async () => {
  const { model, entries, start } = await conversation()
  const sessionId = 'main' as SessionId
  const projectId = '00000000-0000-4000-8000-000000000001'
  const commitId = '00000000-0000-4000-8000-000000000002'
  const target = { projectId, version: 1, runId: 'run-1' }
  const delivery = { run: target.runId, name: 'test', action: 'trial', state: 'released', rows: 2 }
  const body = { ...delivery, version: 1, weights: 'weights', call: 'a'.repeat(64), outputs: ['negative', 'positive'] }
  const stream = entries.slice(0, start)
  const callId = 'trial'
  stream.push({ type: 'event', event: { type: 'tool/call', seq: start, time: start,
    data: { turn: 1, step: 1, name: 'train_deliver', callId, arguments: '{}' } } as SessionEvent })
  const { root, host, t } = mount()
  const openArtifact = vi.fn()
  function render(text: string, linked = true, canDeliver = true) {
    const message = { id: callId, role: 'tool', toolCallId: callId, source: { kind: 'tool', callId }, content: [{ type: 'text', text }] }
    const meta = { eidolonTraining: target, eidolonArtifacts: { format: 1, commitId, kinds: ['delivery'] } }
    const data: object = { turn: 1, step: 1, message, meta }
    model.replaceWindow([...stream, { type: 'event', event: { type: 'tool/result', seq: start + 1, time: start + 1,
      surfaceOp: 'append', data } as SessionEvent }], false)
    model.activateTarget('chat')
    model.flush()
    const [node] = model.snapshot('chat') as readonly ConversationViewNode[]
    const useResource = (address: string): object => {
      if (address.startsWith('dsh-resource://eidolon-projects/')) return { status: 'live', value: { state: 'ready', projects:
        linked ? [{ projectId, linkedSessionIds: [sessionId], archived: false }] : [] } }
      expect(address).toContain('/commit/' + commitId + '/1/run-1')
      return { status: 'live', value: { state: 'ready', project: { id: projectId, version: 1 }, selected: { id: 'run-1', version: 1 },
        learning: { delivery, canDeliver, evaluation: { run: 'run-1', weights: body.weights, verdict: 'passed' } } } }
    }
    type Props = ComponentProps<typeof ArtifactAction>
    const props: Pick<Props, 'node' | 'sessionId' | 't' | 'useResource' | 'openArtifact'> =
      { node: node as Props['node'], sessionId, t, useResource: useResource as Props['useResource'], openArtifact }
    act(() => { root.render(<ArtifactAction {...props as Props} />) })
  }
  const input = JSON.stringify(body)
  render(input)
  expect(host.querySelector('details')?.open).toBe(false)
  act(() => { host.querySelector('summary')!.click() })
  expect([...host.querySelectorAll('ol li')].map(row => row.textContent)).toEqual(body.outputs)
  act(() => { host.querySelector('button')!.click() })
  expect(openArtifact).toHaveBeenCalledWith(expect.objectContaining({ commitId, target }), 'delivery')
  expect(JSON.stringify(openArtifact.mock.calls)).not.toContain('negative')
  render(input, false)
  expect(host.querySelector('details')).toBeNull()
  render(input, true, false)
  expect(host.querySelector('details')).toBeNull()
  for (const invalid of ['truncated', JSON.stringify({ ...body, version: 2 }), JSON.stringify({ ...body, outputs: ['one'] })]) {
    render(invalid)
    expect(host.querySelector('details')).toBeNull()
  }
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
  expect(reveal).not.toHaveBeenCalled()
  expect(await returnToMessage(ctx, sessionId, source, 'data')).toBe('landed')
  expect(reveal.mock.calls[0]![1]).toEqual({
    id: 'write', kind: RESULT_NODE, turnSeq: source.turnSeq, eventSeq: end, part: 'data',
  })
  expect(exitFullscreen).not.toHaveBeenCalled()
  openArtifact(ctx, sessionId, source, 'data')
  expect(openTab).toHaveBeenCalledWith('eidolon-training', { params: { sessionId, occurrence: source, kind: 'data' } })
  const citation = { turnSeq: end + 5, messageSeq: end + 6, messageId: 'quote' } as ArtifactCitation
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
  expect(reveal.mock.calls[1]![1]).toEqual({ id: 'quote', eventSeq: end + 6, turnSeq: end + 5 })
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
  const project = { ...source.target, linkedSessionIds: [sessionId], archived: false, revision: 1 }
  const openArtifact = vi.fn()
  function render(authorized: boolean, current: ArtifactOccurrence) {
    const useResource = (address: string) => {
      if (address.startsWith('dsh-resource://eidolon-projects/')) {
        return { status: 'live', value: { state: 'ready', projects: authorized ? [project] : [] } }
      }
      return { status: 'live', value: { state: 'ready', occurrences: [current] } }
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
  const project = { ...source.target, linkedSessionIds: [sessionId], archived: false, revision: 1 }
  const openArtifact = vi.fn()
  const render = (current: ArtifactOccurrence, selection: string, authorized = true) => {
    const raw = '> ' + artifactReference(source, current.kinds[0]!) + '\n> [self-test:rows:' + selection + ']\n> Mistakes'
    const node = referenceRule.match(raw, 0, {
      read<K extends keyof UserTextFacts>(key: K) { return facts[key] as UserTextFacts[K] | undefined },
    })
    if (!node || node.id === 'text') throw new Error('Expected a matched reference')
    expect(node.end).toBe(raw.length)
    const useResource = (address: string) => {
      if (address.startsWith('dsh-resource://eidolon-projects/')) {
        return { status: 'live', value: { state: 'ready', projects: authorized ? [project] : [] } }
      }
      return { status: 'live', value: { state: 'ready', occurrences: [current] } }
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
