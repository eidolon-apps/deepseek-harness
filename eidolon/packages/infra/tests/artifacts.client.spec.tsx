// @vitest-environment jsdom
/** A0 probes of the public Conversation and ZoomControls seams in the published DSH browser bundles. */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { ConversationNodeDefinition, ConversationViewDefinition, ConversationViewNode } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { readPublication } from '../src/shared/artifact-metadata.ts'
import { trainingTool } from '../src/shared/artifacts.ts'
import { clientModules } from './client-modules.ts'

interface Pair {
  name: string
  result?: {
    seq: number
    publication: NonNullable<ReturnType<typeof readPublication>>
  }
}

// Capture the extension point without installing a competing renderer beside the legacy turn tail.
const probe: ConversationNodeDefinition<Pair> = {
  kind: 'artifact-probe', target: 'chat',
  match(event) {
    if (event.type === 'tool/call' && trainingTool(event.data.name)) {
      return { id: event.data.callId, role: 'start' }
    }
    if (event.type === 'tool/result' && event.surfaceOp === 'append' && !event.data.message.isError) {
      return { id: event.data.message.source.callId, role: 'update' }
    }
    return null
  },
  start(_context, { event }) {
    if (event.type !== 'tool/call') throw new Error('Missing tool call')
    return { name: event.data.name }
  },
  update({ state }, { event }) {
    if (event.type !== 'tool/result') return state
    const publication = readPublication(state.name, event.data.meta)
    if (!publication) return state
    return { ...state, result: { seq: event.seq, publication } }
  },
  buildViewNode({ key, id, state, start }) {
    if (!state?.result || !start) return null
    return {
      key, id, kind: 'artifact-probe', target: 'chat', location: start.location, anchorSeq: state.result.seq,
      groupTree: 'turn', visibility: 'visible', data: state.result.publication,
    }
  },
}

it('restores both destinations on one Chat node when history loads the missing call', async () => {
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
  registry.register(probe)
  const model = new lib.ConversationNodeAssembler(registry, { entries: () => [definitions] })
  model.replaceWindow(entries.slice(end, end + 1), true)
  model.activateTarget('chat')
  expect(model.snapshot('chat')).toEqual([])
  model.prepend(entries.slice(0, end), false)
  model.flush()
  const restored = model.snapshot('chat')
  expect(restored).toMatchObject([{
    id: 'write', anchorSeq: end, groupTree: 'turn', visibility: 'visible',
    location: { kind: 'step' }, data: { kinds: ['brief', 'data'], target: { version: 1 } },
  }])
  model.replaceWindow(entries.slice(0, end), false)
  model.append(entries[end]!)
  model.flush()
  expect(model.snapshot('chat')).toEqual(restored)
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
