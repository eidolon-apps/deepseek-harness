/** Ordinary message context providers share the composer's captured attempt, rejection and cancellation. */
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { expect, it, onTestFinished, vi } from 'vitest'
import type { DraftAttachmentId, SubmitOutcome } from '../src/client/contract/input.ts'
import { MessageContextRegistry, type MessageContextDefinition } from '../src/client/conversation/message-context.ts'
import { SessionInputShell } from '../src/client/input/facade.ts'

function setup() {
  const ctx = new Context()
  const sessionId = brandString<SessionId>('composer')
  const registry = new MessageContextRegistry(ctx)
  const sink = vi.fn(async (): Promise<SubmitOutcome> => ({ kind: 'success' }))
  const shell = new SessionInputShell({
    actx: ctx, defaultSink: sink,
    messageContext: (signal, hasQuotes) => registry.collect({ sessionId, signal, hasQuotes }),
    commandAttachments: { serialize: async () => [], release: () => {}, unsupportedNotice: () => '' },
  })
  onTestFinished(() => ctx.fiber.dispose())
  return { shell, registry, sink, sessionId }
}

it('appends the selected blocks in registration order without editing the draft or its attachments', async () => {
  const { shell, registry, sink, sessionId } = setup()
  const pending = Promise.withResolvers<string>()
  const capture = vi.fn<MessageContextDefinition['serialize']>(() => pending.promise)
  const detach = registry.register({ id: 'first', serialize: capture })
  registry.register({ id: 'second', serialize: () => 'second' })
  expect(() => registry.register({ id: 'second', serialize: () => '' })).toThrow('Duplicate')
  const file = brandString<DraftAttachmentId>('file')
  shell.setDraft('question')
  shell.addAttachments([file])
  shell.submit('steer')
  expect(capture.mock.calls[0]?.[0]).toMatchObject({ sessionId, hasQuotes: false })
  expect(capture.mock.calls[0]?.[0].signal).toBeInstanceOf(AbortSignal)
  expect(shell.snapshot.draft).toBe('question')
  expect(sink).not.toHaveBeenCalled()
  pending.resolve('first')
  await vi.waitFor(() => { expect(shell.snapshot.draft).toBe('') })
  expect(sink).toHaveBeenCalledWith('question\n\nfirst\nsecond', [file], 'steer', expect.any(AbortSignal), expect.any(Function))
  detach()
  detach()
  shell.setDraft('later')
  shell.submit()
  await vi.waitFor(() => { expect(shell.snapshot.draft).toBe('') })
  expect(sink).toHaveBeenLastCalledWith('later\n\nsecond', [], 'queue', expect.any(AbortSignal), expect.any(Function))
  shell.dispose()
})

it('keeps quotes and attachments on a refused contribution and aborts outstanding checks on disposal', async () => {
  const { shell, registry, sink } = setup()
  const pending = Promise.withResolvers<string>()
  let captured: AbortSignal | undefined
  const remove = registry.register({ id: 'stale', serialize: ({ hasQuotes }) => {
    if (hasQuotes) throw new Error('check the displayed source')
    return undefined
  } })
  const file = brandString<DraftAttachmentId>('file')
  shell.addAttachments([file])
  shell.insertQuote('source')
  const draft = shell.snapshot.draft
  expect(shell.snapshot.hasQuotes).toBe(true)
  shell.submit()
  await vi.waitFor(() => { expect(shell.snapshot.phase).toBe('plain') })
  expect(shell.notices.getSnapshot()?.text).toContain('check the displayed source')
  expect(shell.snapshot.draft).toBe(draft)
  expect(shell.snapshot.attachmentIds).toEqual([file])
  remove()
  registry.register({ id: 'pending', serialize: ({ signal }) => { captured = signal; return pending.promise } })
  shell.submit()
  shell.dispose()
  expect(captured?.aborted).toBe(true)
  pending.resolve('late')
  await Promise.resolve()
  expect(sink).not.toHaveBeenCalled()
})

it('does not annotate command lines, empty retries or attachment-only messages', async () => {
  const { shell, registry, sink } = setup()
  const capture = vi.fn(() => 'context')
  registry.register({ id: 'context', serialize: capture })
  shell.setDraft('  /unknown args')
  shell.submit()
  await vi.waitFor(() => { expect(shell.snapshot.phase).toBe('plain') })
  shell.submit('queue', 'click', true)
  await vi.waitFor(() => { expect(shell.snapshot.phase).toBe('plain') })
  shell.addAttachments([brandString<DraftAttachmentId>('file')])
  shell.submit()
  await vi.waitFor(() => { expect(shell.snapshot.phase).toBe('plain') })
  expect(capture).not.toHaveBeenCalled()
  expect(sink).toHaveBeenCalledTimes(3)
  shell.dispose()
})
