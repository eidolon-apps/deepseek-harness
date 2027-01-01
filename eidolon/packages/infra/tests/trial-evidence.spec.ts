/** Owner access to the private output of one exact attempt, and live progress in the snapshot. */

import * as Connection from '@deepseek-ai/dsh-client-connection'
import { SessionId } from '@deepseek-ai/dsh-session/types'
import { expect, it, vi } from 'vitest'
import type { TrialEvidenceInput, TrialMediaInput } from '../src/shared/trials.ts'
import { EidolonTraining } from '../src/train/remote.ts'
import { Results } from '../src/train/results.ts'
import { Runs } from '../src/train/runs.ts'
import type { TrialSource } from '../src/train/trials.ts'
import { done, host, inputs, partial, program, write } from './support/host.ts'
import { sessionId } from './support/lab.ts'
import { endless } from './support/site.ts'

const start = { action: 'start', ...program }

async function viewer(source: Partial<TrialSource> = {}) {
  const work = await host()
  const { ctx, runs, results, trials } = work
  await ctx.plugin(Connection).await()
  const peer = ctx.connection.createPeer({ principal: { kind: 'owner' } })
  const denied = new Set<string>()
  ctx.provide('sessions', { get: (id: string) => id === sessionId ? { id, header: { id } } : undefined })
  ctx.provide('remoteAccess', { allows: ({ id }: { id: string }) => !denied.has(id) })
  /** Replaced to read the record as a Host that does not follow the run. */
  const observer = vi.fn(runs.observer.bind(runs))
  new EidolonTraining(ctx, { observer }, Object.assign(Object.create(results) as TrialSource, source))
  const remote = ctx.extend({ invocation: {
    service: 'eidolonTraining', request: { namespace: 'eidolonTraining', method: 'trialEvidence', args: {} },
    peer, signal: peer.signal, uplink: () => { throw new Error('Unexpected uplink') },
  } }).eidolonTraining
  const target = (edit: Partial<TrialEvidenceInput> = {}): TrialEvidenceInput => {
    const { id, version, run } = trials()[0]!
    return { sessionId, id, version, run: run!, ...edit }
  }
  return { ...work, denied, observer, target,
    read: (input: TrialEvidenceInput) => remote.trialEvidence(input, peer.signal), show: (input: TrialMediaInput) => remote.trialMedia(input, peer.signal),
    snapshot: async () => {
      const state = await remote.snapshot({ sessionId }, peer.signal)
      if (state.state !== 'ready') throw new Error(state.state)
      return state
    } }
}

it('returns the output of the named attempt only, to an owner with current access', async () => {
  const evidence = vi.fn(async (_record: unknown, _value: unknown, run: string, { offset }: { offset: number }) => ({
    log: `output of ${run}`, samples: { total: 1, offset, rows: [{ input: 'question', outputs: [{ name: 'trained', text: 'answer' }] }] },
  }))
  const { site, jobs, tried, read, target, denied } = await viewer({ evidence })
  inputs()
  site.script = partial
  await tried(start)
  await jobs.outcomes[0]
  const first = target()
  site.script = done
  await tried({ action: 'retry', id: 'policy' })
  await jobs.outcomes[1]
  expect(target().run).not.toBe(first.run)
  expect(await read(first)).toMatchObject({ state: 'ready', log: `output of ${first.run}` })
  expect(await read(target({ offset: 3 }))).toMatchObject({ state: 'ready', samples: { offset: 3 } })
  const calls = evidence.mock.calls.length
  for (const edit of [{ run: 'trial-unknown' }, { version: 2 }, { offset: -1 }, { offset: 0.5 }]) {
    expect(await read(target(edit))).toEqual({ state: 'mismatch' })
  }
  expect(await read(target({ sessionId: SessionId('another') }))).toEqual({ state: 'unavailable' })
  denied.add(sessionId)
  expect(await read(target())).toEqual({ state: 'forbidden' })
  expect(evidence).toHaveBeenCalledTimes(calls)
  denied.clear()
  evidence.mockImplementationOnce(async () => { denied.add(sessionId); return { log: 'private', samples: { total: 0, offset: 0, rows: [] } } })
  expect(await read(target())).toEqual({ state: 'forbidden' })
})

it('returns a shown file of the named attempt only, to an owner with current access', async () => {
  const media = vi.fn((_record: unknown, _value: unknown, _run: string, path: string) => path === 'walk.mp4' ? { type: 'video/mp4' as const, data: new Uint8Array([1, 2]) } : undefined)
  const { jobs, tried, show, target, denied } = await viewer({ media })
  inputs()
  await tried(start)
  await jobs.outcomes[0]
  const file = { ...target(), path: 'walk.mp4' }
  expect(await show(file)).toEqual({ state: 'ready', type: 'video/mp4', data: new Uint8Array([1, 2]) })
  expect(media).toHaveBeenLastCalledWith(expect.anything(), expect.anything(), file.run, 'walk.mp4')
  expect(await show({ ...file, path: 'other.mp4' })).toEqual({ state: 'unavailable' })
  const calls = media.mock.calls.length
  expect(await show({ ...file, run: 'trial-unknown' })).toEqual({ state: 'mismatch' })
  denied.add(sessionId)
  expect(await show(file)).toEqual({ state: 'forbidden' })
  expect(media).toHaveBeenCalledTimes(calls)
})

it('says that nothing is stored when this Host has no output or cannot read it', async () => {
  const evidence = vi.fn<TrialSource['evidence']>(async () => undefined)
  const { jobs, tried, read, target } = await viewer({ evidence })
  inputs()
  await tried(start)
  await jobs.outcomes[0]
  expect(await read(target())).toEqual({ state: 'unavailable' })
  evidence.mockRejectedValueOnce(new Error('/private/order/path'))
  expect(await read(target())).toEqual({ state: 'unavailable' })
})

it('shows the goal, the measure and the looks, and the live stage and curve of a run that this Host follows', async () => {
  const { site, jobs, settings, tried, inspected, observer, snapshot } = await viewer()
  inputs()
  const objective = { metric: 'gain', direction: 'max' }
  const series = [{ name: 'loss', points: [{ step: 1, value: 2 }] }]
  site.script = { ...endless, progress: [{ stage: 'executing', seconds: 4, line: 'epoch 1', series }] }
  await tried({ ...start, goal: 'Answer sooner', objective })
  await vi.waitFor(() => { expect(jobs.progress.at(-1)).toContain('executing') })
  const live = await snapshot()
  expect(live).toMatchObject({ goal: 'Answer sooner', objective, looks: [], trials: [{ status: 'running', stage: 'executing', seconds: 4, series }] })
  const other = new Runs(site.infra, jobs, settings, new Results(site.infra, settings))
  observer.mockImplementation(other.observer.bind(other))
  const [later] = (await snapshot()).trials
  expect(later).toMatchObject({ status: 'pending', stage: 'submitted' })
  for (const field of ['series', 'seconds']) expect(later).not.toHaveProperty(field)
  write('questions.csv', 'text\nhello\n')
  await inspected({ file: 'questions.csv' })
  expect(await snapshot()).toMatchObject({ revision: live.revision + 1, looks: [{ file: 'questions.csv' }] })
})
