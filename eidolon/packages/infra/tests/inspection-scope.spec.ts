/** The same bytes can support different checks before and after a row reservation. */
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { expect, it, onTestFinished } from 'vitest'
import { checkSource, writeBrief } from '../src/train/operations.ts'
import { checkHistory, entry } from '../src/train/record.ts'
import { openRecord, playgroundHost } from './playground-host.ts'

it('distinguishes the source, verified training rows and filtered counts without publishing previews', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'inspection-'))
  const ctx = new Context()
  onTestFinished(async () => {
    await ctx.fiber.dispose()
    await rm(folder, { recursive: true, force: true })
  })
  const { store, workspaceId } = await playgroundHost(ctx, folder)
  const sessionId = brandString<SessionId>('inspection')
  const open = () => openRecord(store, workspaceId, sessionId, folder)
  const args = { file: 'source.csv', input: ['input'], answer: 'target' }
  const rows = Array.from({ length: 100 }, (_, i) => `private-${i},${i % 2},2026-01-${String(i % 28 + 1).padStart(2, '0')}`)
  await writeFile(join(folder, args.file), ['input,target,date', ...rows].join('\n'))
  const source = await checkSource(folder, args, open())
  expect(source.check.inspection).toEqual({ on: 'source', filters: 0 })
  expect(source.result.rows).toBe(rows.length)
  const record = open()
  writeBrief(record, {
    data: args.file, input: args.input, answer: args.answer, goal: 'Route synthetic requests',
    main: { metric: 'wrong' }, limits: [{ metric: 'wrong', max: 10, chosen_by: 'agent' }],
    minutes: 2, method: { summary: 'Synthetic classifier', template: 'text-classify-small' },
  })
  await record.commit()
  const brief = open().brief!
  const { check, result } = await checkSource(folder, { ...args, rows: [1] }, open())
  expect(check.digest).toBe(source.check.digest)
  expect(check.id).not.toBe(source.check.id)
  expect(check.inspection).toEqual({ on: 'training', briefVersion: brief.version, trainingDigest: brief.facts.digests.train, filters: 0 })
  expect(result.rows).toBe(brief.facts.train)
  expect(check.measurements).toContainEqual({ name: 'rows', value: result.rows })
  const revision = open().revision
  expect((await checkSource(folder, { ...args, rows: [2, 3] }, open())).check).toEqual(check)
  expect(open().revision).toBe(revision)
  const filtered = await checkSource(folder, { ...args, filters: [{ column: 'date', op: 'from', value: '2026-01-15' }] }, open())
  expect(filtered.check.id).not.toBe(check.id)
  expect(filtered.check.inspection).toMatchObject({ on: 'training', filters: 1 })
  expect(filtered.result.filtered).toBeGreaterThan(0)
  const observations = open().work.observations
  expect(observations.map(o => o.check)).toEqual([source.check, check, filtered.check])
  expect(JSON.stringify(observations)).not.toMatch(/private-|2026-01-15/u)
  const saved = store.get(sessionId)!.entries
  const last = saved.at(-1)!
  if (last.kind !== 'observation') throw new Error('Missing filtered check')
  for (const change of [{ briefVersion: 2 }, { trainingDigest: '0'.repeat(64) }]) {
    const wrong = entry.parse({ ...last, check: { ...last.check, inspection: { ...last.check.inspection, ...change } } })
    expect(() => checkHistory([...saved.slice(0, -1), wrong])).toThrow('recorded training rows')
  }
})
