/** A retry after the plugin or its settings changed: what only needs a new card, and what is refused by name. */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { laboratory } from './support/lab.ts'
import { failed, success } from './support/site.ts'

const upgrade = vi.hoisted(() => ({ text: '' }))
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>()
  const readFileSync = (...args: Parameters<typeof fs.readFileSync>) => {
    const data = fs.readFileSync(...args)
    return String(args[0]).endsWith('launch.py') ? Buffer.concat([Buffer.from(data), Buffer.from(upgrade.text)]) : data
  }
  return { ...fs, readFileSync }
})

it('asks with a new card after an upgrade and does not continue from the checkpoints of the older version', async () => {
  const lab = await laboratory()
  upgrade.text = ''
  const first = await lab.run('first', failed('program'))
  const second = await lab.run('first', failed('program'), undefined, true)
  expect(second.card).toBeUndefined()
  expect(lab.site.orders[1]!.checkpointsOf).toEqual([first.value.start!.run])
  upgrade.text = '# next version'
  const third = await lab.run('first', failed('program'), undefined, true)
  expect(third.card.displayReason.zh).toContain('重新运行')
  expect(third.card.displayReason.zh).not.toContain('接着运行')
  expect(lab.site.orders[2]).toMatchObject({ checkpointsOf: [] })
  expect(lab.site.orders[2]).not.toHaveProperty('approval')
  expect(third.value.start!.implementation).not.toBe(second.value.start!.implementation)
  expect(third.value.previous).toHaveLength(2)
  await lab.run('first', success(), undefined, true)
  expect(lab.site.orders[3]!.checkpointsOf).toEqual([third.value.start!.run])
})

it('asks with a new card after other worker sizes were set and keeps the checkpoints', async () => {
  const lab = await laboratory()
  const first = await lab.run('first', failed('timeout'))
  lab.site.script = success()
  const card = await lab.launch('first', {}, true, lab.restarted({ cpuCores: 2, cpuMemoryMiB: 2048 }))
  expect((await lab.jobs.outcomes.at(-1)!).status).toBe('completed')
  expect(card.reason).toContain('Worker: 2 CPU · 2048 MiB')
  expect(lab.site.orders[1]).toMatchObject({ cpu: 2, memory: 2048, checkpointsOf: [first.value.start!.run] })
})

it('names the changed files or the other workspace when a retry is refused', async () => {
  const lab = await laboratory()
  await lab.run('first', failed('platform'))
  writeFileSync(join(lab.folder, 'main.py'), 'print("changed")')
  await expect(lab.launch('first', {}, true)).rejects.toThrow('These files changed since "first" last ran: "main.py". Use start with the same id')
  writeFileSync(join(lab.folder, 'main.py'), 'print("first")')
  lab.site.account.workspace = 'elsewhere'
  await expect(lab.launch('first', {}, true)).rejects.toThrow('another Eidolon Infra workspace. Reconnect to it')
})
