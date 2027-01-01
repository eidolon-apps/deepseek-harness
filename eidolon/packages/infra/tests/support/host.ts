/** The conversation of {@link laboratory} with the tools of the plugin, an approval service and DSH's tool pipeline. */

import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { SessionEventMap } from '@deepseek-ai/dsh-session/types'
import Tools, { type ToolExecution } from '@deepseek-ai/dsh-tools'
import { NativeToolRegistry } from '@deepseek-ai/dsh-tools/pipeline'
import { expect, vi } from 'vitest'
import { registerInspectTool } from '../../src/train/inspect-tool.ts'
import type { RunSettings } from '../../src/train/order.ts'
import { registerTrialTool } from '../../src/train/trial-tools.ts'
import type { TrialSource } from '../../src/train/trials.ts'
import { laboratory, sessionId, world } from './lab.ts'
import { saved, success } from './site.ts'

/** A trial with every usual field. Tests drop what they do not need. */
export const program = {
  id: 'policy', title: 'Compare variants', hypothesis: 'Which change helps?', files: ['main.py', 'src/model.py'],
  entry: 'main.py', seconds: 45, gpus: 1, outputs: ['metrics.json', 'model.bin'], packages: ['example==1.2'],
}
const metrics = [{ name: 'gain', value: 0.25 }]
/** {@link program} wrote both results. */
export const done = success({ files: [saved('metrics.json'), saved('model.bin', 'b')], metrics })
/** {@link program} ended without its model. */
export const partial = success({ files: [saved('metrics.json')], missing: ['model.bin'], metrics })

/** Write one file in the working directory. */
export function write(name: string, text = 'raise RuntimeError("private-do-not-run")') {
  const path = join(world.folder, name)
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
/** Write the files of {@link program}. */
export const inputs = () => { for (const name of program.files) write(name) }

/** What the approval service shows. */
export interface Card { readonly reason: string; readonly displayReason: Readonly<Record<string, string>> }

/**
 * @param limits - settings that differ from the usual ones. Every run asks unless a test sets `repairs`.
 * @param stored - replaces reading the private output of attempts.
 * @returns the conversation with both tools. Runs end with {@link done} until a test changes the site's script.
 */
export async function host(limits: Partial<RunSettings> = {}, stored: Partial<TrialSource> = {}) {
  const lab = await laboratory({ maxSeconds: 300, maxArtifactBytes: 1024 * 1024, repairs: 0, ...limits })
  const { ctx, settings, runs, results, site } = lab
  site.script = done
  const logs: SessionEventMap['tool/result'][] = []
  const session = {
    id: sessionId, header: {}, deriveMessages: () => [],
    append(type: string, event: SessionEventMap['tool/result']) {
      if (type === 'tool/result') logs.push(event)
      return { seq: logs.length }
    },
  }
  const agent = Object.assign({} as Agent, { id: sessionId, ctx, session })
  const ask = vi.fn(async (_card: Card): Promise<string> => 'allowed-once')
  ctx.provide('workingDirectory', { get: () => world.folder, host: () => undefined })
  ctx.provide('approval', { request: ask })
  ctx.provide('systemPrompt', { tools: () => {} })
  await ctx.plugin(Tools).await()
  ctx.tools.setRoot(new NativeToolRegistry())
  const folderOf = () => world.folder
  registerInspectTool(ctx, folderOf)
  registerTrialTool(ctx, runs, Object.assign(results, stored), {
    ...settings, seconds: settings.maxSeconds, gpus: settings.maxGpus, cpus: settings.maxCpus, memoryGiB: settings.maxMemoryMiB / 1024,
    bytes: settings.maxInputBytes, fetch: settings.maxFetchBytes,
  }, folderOf)
  const call = async (name: string, args: object) => {
    const { results: [only] } = await ctx.tools.execute({
      agent, calls: [{ type: 'tool-call', id: randomUUID() as ToolExecution['callId'], name, arguments: JSON.stringify(args) }],
      signal: new AbortController().signal, log: { turn: 1, step: logs.length },
    })
    return only!.result
  }
  /** Expect success and read the answer as the agent does. */
  const answer = async (name: string, args: object) => {
    const { isError, content: [part] } = await call(name, args)
    if (part?.type !== 'text') throw new Error('Expected a text result')
    expect(isError, part.text).toBeFalsy()
    return JSON.parse(part.text)
  }
  const trial = (args: object) => call('train_trial', args)
  const tried = (args: object) => answer('train_trial', args)
  /** Expect a refusal and read its text. */
  const refused = async (args: object) => {
    const { isError, content } = await trial(args)
    expect(isError).toBe(true)
    return content.map(part => part.type === 'text' ? part.text : '').join('')
  }
  const inspected = (args: object) => answer('train_inspect', args)
  /** The newest row of one trial. */
  const row = (id: string) => lab.trials().findLast(value => value.id === id)
  return { ...lab, commands: site.commands, session, agent, ask, logs, call, trial, tried, refused, inspected, row }
}
