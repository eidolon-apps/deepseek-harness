// @vitest-environment jsdom
/** Follow the state of one Session and read its trials again through reconnects, plugin reloads and job changes. */
import type { JobsSnapshot, JobView } from '@deepseek-ai/dsh-api-job-controller/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { RemoteError, type RemoteResult } from '@deepseek-ai/dsh-typert-protocol'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { RUNNING_INTERVAL } from '../src/client/refresh.ts'
import { snapshotAddress, TrainingSnapshots } from '../src/client/training-snapshot.ts'
import { stateAddress, TrainingFeed } from '../src/client/training-state.ts'
import type { TrainingSnapshot, TrainingState } from '../src/shared/training.ts'
import { connection, observable } from './reads.client.fixture.ts'
import { trial } from './trials.client.fixture.ts'

const SESSION = 'session/1' as SessionId
const OTHER = 'session/2' as SessionId
const state = (revision: number): TrainingState => ({ state: 'ready', revision, canTrain: true })

describe('State of a Session', () => {
  const wait = { ok: true, value: { state: 'reconnecting' } } as const

  /** One open feed whose Host stream is controlled by the test. */
  function followed(followTraining: (input: { sessionId: SessionId }) => AsyncIterable<TrainingState>) {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const generation = connection()
    const published = vi.fn()
    const feed = new TrainingFeed({ followTraining }, generation, published)
    const controller = new AbortController()
    const stream = feed.open(stateAddress(SESSION), controller)[Symbol.asyncIterator]()
    return { generation, feed, published, controller, stream, frame: async () => (await stream.next()).value }
  }

  it.each(['end', 'reject'])('shows the latest content after every plugin reload within one connection (%s)', async interruption => {
    let revision = 0
    let interrupt = Promise.withResolvers<void>()
    const follow = vi.fn(async function* () {
      interrupt = Promise.withResolvers<void>()
      yield state(++revision)
      await interrupt.promise
    })
    const { controller, frame, stream, generation, published } = followed(follow)
    expect(await frame()).toEqual({ ok: true, value: state(1) })
    for (let round = 2; round < 12; round++) {
      const next = frame()
      // The content was on screen for a while, so the first attempt needs no delay.
      await vi.advanceTimersByTimeAsync(60_000)
      if (interruption === 'reject') interrupt.reject(new Error('Stream released'))
      else interrupt.resolve()
      expect(await next).toEqual(wait)
      expect(await frame()).toEqual({ ok: true, value: state(round) })
    }
    expect(follow).toHaveBeenCalledTimes(11)
    controller.abort()
    interrupt.resolve()
    expect((await stream.next()).done).toBe(true)
    // The first revision is what the reader opened. Only later ones are news.
    expect(published).toHaveBeenCalledTimes(10)
    expect(published).toHaveBeenCalledWith(SESSION)
    expect(generation.listeners.size).toBe(0)
  })

  it('reopens at growing intervals while the plugin is off, then leaves the next attempt to the user', async () => {
    let on = false
    const follow = vi.fn(async function* () {
      if (!on) throw new Error('Not available')
      yield state(1)
    })
    const { feed, controller, frame, stream } = followed(follow)
    const attempt = async (spacing: number, expected: object) => {
      const calls = follow.mock.calls.length
      const next = frame()
      await vi.advanceTimersByTimeAsync(spacing - 1)
      expect(follow).toHaveBeenCalledTimes(calls)
      await vi.advanceTimersByTimeAsync(1)
      expect(await next).toEqual(expected)
      expect(follow).toHaveBeenCalledTimes(calls + 1)
    }
    expect(await frame()).toEqual(wait)
    for (const spacing of [500, 500, 1_000, 2_000, 4_000]) await attempt(spacing, wait)
    await attempt(8_000, { ok: true, value: { state: 'unavailable' } })
    const retried = frame()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(follow).toHaveBeenCalledTimes(7)
    feed.refresh(SESSION)
    expect(await retried).toEqual(wait)
    on = true
    await attempt(500, { ok: true, value: state(1) })
    // Content restores every attempt. A stream that ends at once still waits before the next one.
    expect(await frame()).toEqual(wait)
    await attempt(500, { ok: true, value: state(1) })
    controller.abort()
    expect((await stream.next()).done).toBe(true)
  })

  it('reopens a stream that ended after a failed read but not after a denial', async () => {
    const states: TrainingState[] = [{ state: 'unavailable' }, state(1), { state: 'forbidden' }]
    const follow = vi.fn(async function* () { yield states.shift()! })
    const { controller, frame, stream } = followed(follow)
    const seen: unknown[] = []
    for (let count = 0; count < 5; count++) {
      const next = frame()
      await vi.advanceTimersByTimeAsync(500)
      seen.push((await next).value.state)
    }
    expect(seen).toEqual(['unavailable', 'reconnecting', 'ready', 'reconnecting', 'forbidden'])
    const idle = stream.next()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(follow).toHaveBeenCalledTimes(3)
    controller.abort()
    expect((await idle).done).toBe(true)
  })

  it('drops the previous connection and asks the next Host', async () => {
    const follow = vi.fn(async function* (): AsyncIterable<TrainingState> { yield { state: 'forbidden' } })
    const { controller, frame, stream, generation } = followed(follow)
    expect(await frame()).toEqual({ ok: true, value: { state: 'forbidden' } })
    const offline = frame()
    await Promise.resolve()
    generation.set(undefined)
    expect(await offline).toEqual({ ok: true, value: { state: 'disconnected' } })
    expect(follow).toHaveBeenCalledOnce()
    generation.set({ id: 2, host: { home: '/next' } })
    expect(await frame()).toEqual({ ok: true, value: { state: 'forbidden' } })
    controller.abort()
    expect((await stream.next()).done).toBe(true)
    expect(follow).toHaveBeenCalledTimes(2)
  })

  it('cancels a pending recovery when the reader leaves, and reads nothing for an address of another form', async () => {
    const follow = vi.fn(async function* () { yield state(0) })
    const { controller, frame, stream, feed } = followed(follow)
    await frame()
    expect(await frame()).toEqual(wait)
    controller.abort()
    expect((await stream.next()).done).toBe(true)
    for (const address of ['dsh-resource://other/session/1', stateAddress(SESSION) + '/more', stateAddress(SESSION) + '%']) {
      const wrong = feed.open(address, new AbortController())[Symbol.asyncIterator]()
      expect((await wrong.next()).value, address).toEqual({ ok: true, value: { state: 'unavailable' } })
    }
    expect(follow).toHaveBeenCalledOnce()
  })
})

describe('Trials of a Session', () => {
  const ready = (...trials: ReturnType<typeof trial>[]): RemoteResult<TrainingSnapshot> =>
    ({ ok: true, value: { state: 'ready', revision: 1, trials, looks: [] } })
  const job: JobView = { id: 'trial-7' as JobView['id'], kind: 'trial', label: 'Trial', startedAt: 5,
    status: 'running', output: { total: 0, earliest: 0 } }

  function reading(...results: RemoteResult<TrainingSnapshot>[]) {
    const snapshot = vi.fn(async (_input: { sessionId: SessionId }) => results.shift() ?? ready())
    const generation = connection()
    const source = new TrainingSnapshots({ snapshot }, generation)
    const controller = new AbortController()
    const stream = source.open(snapshotAddress(SESSION), controller)[Symbol.asyncIterator]()
    return { snapshot, generation, source, controller, stream, frame: async () => (await stream.next()).value }
  }

  it('drops a late result after a disconnect, reads again after reconnect and releases everything on close', async () => {
    const { snapshot, generation, controller, stream, frame } = reading()
    const late = Promise.withResolvers<RemoteResult<TrainingSnapshot>>()
    snapshot.mockImplementationOnce(() => late.promise)
    const first = frame()
    generation.set(undefined)
    late.resolve(ready(trial(1)))
    expect(await first).toEqual({ ok: true, value: { state: 'disconnected' } })
    generation.set({ id: 2, host: { home: '/new-home' } })
    expect(await frame()).toEqual(ready())
    expect(snapshot).toHaveBeenLastCalledWith({ sessionId: SESSION }, expect.any(AbortSignal))
    controller.abort()
    expect((await stream.next()).done).toBe(true)
    expect(generation.listeners.size).toBe(0)
  })

  it('replaces what it showed after a denial and watches jobs only while it may read', async () => {
    const error = new RemoteError('remote-access/denied', 'private', { action: 'eidolonTraining/snapshot', reason: 'no-allow' })
    const { source, frame, controller, stream } = reading(ready(trial(1)), { ok: false, error })
    const release = vi.fn()
    const watchRows = vi.fn(() => release)
    const dispose = source.watch({ state: observable<JobsSnapshot>({ rows: {}, observed: {} }), watchRows })
    expect(await frame()).toEqual(ready(trial(1)))
    expect(watchRows).toHaveBeenCalledWith(SESSION)
    source.refresh(SESSION)
    expect(await frame()).toEqual({ ok: true, value: { state: 'forbidden' } })
    expect(release).toHaveBeenCalledOnce()
    dispose()
    controller.abort()
    await stream.next()
  })

  it('reads again when a trial job of this Session changes, and for no other job or Session', async () => {
    const { snapshot, source, frame, controller, stream } = reading()
    const roster = observable<JobsSnapshot>({ rows: {}, observed: {} })
    const release = vi.fn()
    const dispose = source.watch({ state: roster, watchRows: () => release })
    await frame()
    const change = frame()
    roster.set({ rows: { [OTHER]: [job], [SESSION]: [{ ...job, kind: 'bash' }] }, observed: {} })
    source.refresh(OTHER)
    await Promise.resolve()
    expect(snapshot).toHaveBeenCalledOnce()
    roster.set({ rows: { [SESSION]: [job] }, observed: {} })
    await change
    const next = frame()
    roster.set({ rows: { [SESSION]: [{ ...job, progress: 'private log line' }] }, observed: {} })
    await next
    expect(snapshot).toHaveBeenCalledTimes(3)
    dispose()
    expect(release).toHaveBeenCalledOnce()
    expect(roster.listeners.size).toBe(0)
    controller.abort()
    await stream.next()
  })

  it('reads again at intervals only while a trial runs', async () => {
    vi.useFakeTimers()
    onTestFinished(() => { vi.useRealTimers() })
    const { snapshot, frame, controller, stream } = reading(ready(trial(1, { status: 'running' })), ready(trial(1)))
    await frame()
    const next = frame()
    await vi.advanceTimersByTimeAsync(RUNNING_INTERVAL)
    expect(await next).toEqual(ready(trial(1)))
    const idle = stream.next()
    await vi.advanceTimersByTimeAsync(RUNNING_INTERVAL * 4)
    expect(snapshot).toHaveBeenCalledTimes(2)
    controller.abort()
    expect((await idle).done).toBe(true)
  })

  it('reports an unmounted Host plugin and an address of another form as unavailable', async () => {
    const { snapshot, source, frame, controller } = reading()
    snapshot.mockRejectedValueOnce(new Error('released'))
    expect(await frame()).toEqual({ ok: true, value: { state: 'unavailable' } })
    controller.abort()
    const wrong = source.open(snapshotAddress(SESSION) + '?x', new AbortController())[Symbol.asyncIterator]()
    expect((await wrong.next()).value).toEqual({ ok: true, value: { state: 'unavailable' } })
    expect(snapshot).toHaveBeenCalledOnce()
  })
})
