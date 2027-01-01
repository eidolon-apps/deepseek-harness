// @vitest-environment jsdom
/** Read the output, the answers and the files of a trial, again while it runs and never for an address that was not issued. */
import type { Context } from '@deepseek-ai/cordis'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import { rereadLater, RUNNING_INTERVAL } from '../src/client/refresh.ts'
import { useSettled } from '../src/client/settled.ts'
import { evidenceAddress, TrialEvidenceReader } from '../src/client/trial-evidence.ts'
import { mediaAddress, TrialMediaReader } from '../src/client/trial-media.ts'
import type { TrialEvidence, TrialEvidenceInput } from '../src/shared/trials.ts'
import { sessionId, trial } from './trials.client.fixture.ts'

it('reads a shown file once, keeps it while it is on screen and rejects an address it did not issue', async () => {
  const remote = vi.fn<Context['remote']['eidolonTraining']['trialMedia']>(async () => ({ ok: true, value: { state: 'ready', type: 'image/png', data: new Uint8Array([1]) } }))
  const reader = new TrialMediaReader({ trialMedia: remote })
  const scope = new AbortController()
  const open = (address: string) => reader.open(address, { signal: scope.signal })[Symbol.asyncIterator]()
  const address = mediaAddress(sessionId, { ...trial(1), run: 'run-1' }, 'runs/图 1.png')
  const shown = open(address)
  expect(await shown.next()).toMatchObject({ value: { ok: true, value: { state: 'ready' } } })
  expect(remote).toHaveBeenCalledExactlyOnceWith({ sessionId, id: 't1', version: 1, run: 'run-1', path: 'runs/图 1.png' }, scope.signal)
  for (const wrong of [address + '/more', address.replace('/1/', '/0/'), 'dsh-resource://eidolon-media/session/main', address + '%']) {
    expect(await open(wrong).next(), wrong).toMatchObject({ value: { value: { state: 'unavailable' } } })
  }
  remote.mockRejectedValueOnce(new Error('released'))
  expect(await open(address).next()).toMatchObject({ value: { value: { state: 'unavailable' } } })
  expect(remote).toHaveBeenCalledTimes(2)
  const ended = shown.next()
  scope.abort()
  expect((await ended).done).toBe(true)
})

const visibility = { hidden: false }
beforeEach(() => {
  visibility.hidden = false
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => visibility.hidden)
})
const show = (visible: boolean) => {
  visibility.hidden = !visible
  document.dispatchEvent(new Event('visibilitychange'))
}

it('stops timed rereads while the page is hidden and reads once when it returns', () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const refresh = vi.fn()
  const cancel = rereadLater(RUNNING_INTERVAL, refresh)
  show(false)
  vi.advanceTimersByTime(RUNNING_INTERVAL * 10)
  expect(refresh).not.toHaveBeenCalled()
  show(true)
  expect(refresh).toHaveBeenCalledOnce()
  cancel()
  show(false)
  show(true)
  vi.advanceTimersByTime(RUNNING_INTERVAL)
  expect(refresh).toHaveBeenCalledOnce()
})

it('rereads the output of a running trial, stops after it ended and rejects an address it did not issue', async () => {
  vi.useFakeTimers()
  onTestFinished(() => { vi.useRealTimers() })
  const remote = vi.fn(async (_input: TrialEvidenceInput): Promise<RemoteResult<TrialEvidence>> =>
    ({ ok: true, value: { state: 'ready', log: 'step' } }))
  const reader = new TrialEvidenceReader({ trialEvidence: remote })
  const scope = new AbortController()
  const open = (address: string) => reader.open(address, { signal: scope.signal })[Symbol.asyncIterator]()
  const running = { ...trial(1, { status: 'running' }), run: 'run-1' }
  const live = open(evidenceAddress(sessionId, running))
  expect(await live.next()).toMatchObject({ value: { ok: true, value: { log: 'step' } } })
  expect(remote).toHaveBeenLastCalledWith({ sessionId, id: running.id, version: 1, run: 'run-1' }, scope.signal)
  const second = live.next()
  await vi.advanceTimersByTimeAsync(RUNNING_INTERVAL)
  await second
  expect(remote).toHaveBeenCalledTimes(2)
  const address = evidenceAddress(sessionId, { ...running, status: 'done' }, 20)
  const final = open(address)
  await final.next()
  expect(remote).toHaveBeenLastCalledWith(expect.objectContaining({ offset: 20 }), scope.signal)
  const retried = final.next()
  await vi.advanceTimersByTimeAsync(RUNNING_INTERVAL * 4)
  expect(remote).toHaveBeenCalledTimes(3)
  reader.retry(address)
  await retried
  expect(remote).toHaveBeenCalledTimes(4)
  expect(await open(address + '/more').next()).toMatchObject({ value: { value: { state: 'unavailable' } } })
  expect(remote).toHaveBeenCalledTimes(4)
  const ended = Promise.all([live.next(), final.next()])
  scope.abort()
  expect((await ended).every(row => row.done)).toBe(true)
})

it('keeps earlier content through loading and failure but removes it after a denial', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  onTestFinished(() => { vi.unstubAllGlobals() })
  const states = new Map<string, { status: string; value?: TrialEvidence }>()
  const useResource = ((address: string) => ({ value: undefined, failure: undefined, ...states.get(address) ?? { status: 'loading' } })) as UseResource
  let seen: ReturnType<typeof useSettled<'eidolon-trial'>>
  function Probe({ address }: { address: string }) {
    seen = useSettled<'eidolon-trial'>(useResource, address, value => value.state === 'ready')
    return null
  }
  const root = createRoot(document.createElement('div'))
  onTestFinished(() => { act(() => { root.unmount() }) })
  const read = (address: string) => {
    act(() => { root.render(<Probe address={address} />) })
    return { log: seen.value?.state === 'ready' ? seen.value.log : seen.value?.state, pending: seen.pending, failed: seen.failed }
  }
  states.set('one', { status: 'live', value: { state: 'ready', log: 'first' } })
  expect(read('one')).toEqual({ log: 'first', pending: false, failed: false })
  expect(read('two')).toEqual({ log: 'first', pending: true, failed: false })
  states.set('two', { status: 'failed' })
  expect(read('two')).toEqual({ log: 'first', pending: false, failed: true })
  states.set('two', { status: 'live', value: { state: 'ready', log: 'second' } })
  expect(read('two')).toEqual({ log: 'second', pending: false, failed: false })
  states.set('three', { status: 'live', value: { state: 'forbidden' } })
  expect(read('three')).toEqual({ log: 'forbidden', pending: false, failed: false })
})
