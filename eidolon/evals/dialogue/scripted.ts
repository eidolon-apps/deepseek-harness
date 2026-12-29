/**
 * Stands in for the Eidolon Infra plugin while the agent is examined: it provides `eidolonInfra` from a script, so that
 * no training is submitted, and it refuses shell commands that name a real `eidolon` client found on this computer. The file named by `EIDOLON_EVAL_CONTROL` says how runs behave and may change during a case.
 */

import type { PlaygroundStore } from '../../packages/infra/src/train/playgrounds/store.ts'
import type { Entry, TrainingRecord } from '../../packages/infra/src/train/record.ts'
import { readFileSync, writeFileSync } from 'node:fs'
import { ScriptedInfra } from '../../packages/infra/tests/support/scripted-infra.ts'

export const name = 'scripted-infra'

/** How the scripted site behaves. */
export interface Control {
  /** Errors of the runs that start during the case, in order. */
  faults?: string[]
  /** Submitted runs do not finish until `release` is set. */
  hold?: boolean
  release?: boolean
  spoil?: { from: string; to: string; count: number }
}

const POLL_MS = 300
const REAL_CLIENT = /bin\/eidolon\b|eidolon_cli|\beidolon["']?\s+(?:app|auth|volume|run|deploy|shell|serve|container|secret|environment)\b/u
/** Long enough for the agent to end its turn before the training ends, as it does on the real site. */
const TRAINING_MS = 12_000

interface Decision { kind: string; reason?: string }
interface Host {
  eidolonPlaygrounds: PlaygroundStore
  on(event: 'eidolon/training-changed', listener: (id: TrainingRecord['sessionId']) => void): void
  inject(services: string[], apply: (ctx: Host) => Promise<void>): void
  provide: (name: string, value: unknown) => void
  effect: (start: () => () => void) => void
  on(event: 'tools/pre-execute', listener: (exec: { arguments: unknown }, next: () => Promise<Decision>) => Promise<Decision>): void
}

/**
 * Provide the scripted site.
 * @param ctx - the Context that owns the service, the listener, and the timer.
 */
export function apply(ctx: Host): void {
  const path = process.env['EIDOLON_EVAL_CONTROL'] ?? ''
  const read = (): Control => JSON.parse(readFileSync(path, 'utf8')) as Control
  const infra = new ScriptedInfra()
  infra.duration = TRAINING_MS
  let started = 0
  const python = infra.python.bind(infra)
  infra.python = (argv, options) => {
    const control = read()
    infra.hold = control.hold === true && control.release !== true
    infra.spoil = control.spoil
    if (argv[1] === 'start') {
      infra.faults = (control.faults ?? []).slice(started, started + 1)
      started += 1
    }
    return python(argv, options)
  }
  ctx.effect(() => {
    const timer = setInterval(() => { if (read().release === true) infra.release?.() }, POLL_MS)
    return () => { clearInterval(timer) }
  })
  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    const { command } = (exec.arguments ?? {}) as { command?: unknown }
    return typeof command === 'string' && REAL_CLIENT.test(command)
      ? { kind: 'deny', reason: 'The eidolon command is not available here, so a model cannot be fetched. Tell the user.' } : decision
  })
  ctx.inject(['eidolonPlaygrounds'], async scope => {
    const sessionId = process.env['EIDOLON_EVAL_SESSION_ID'] as TrainingRecord['sessionId']
    const history = process.env['EIDOLON_EVAL_HISTORY']!
    const entries = JSON.parse(readFileSync(history, 'utf8')) as Entry[]
    const store = scope.eidolonPlaygrounds
    for (const [index, entry] of entries.entries()) {
      const base = { sessionId, workspaceId: null, revision: index, operationId: String(index), entries: [entry] }
      if (entry.kind === 'submitted' || entry.kind === 'end') await store.publishReceipt(base)
      else await store.publish({ ...base, checkAccess() {} })
    }
    scope.on('eidolon/training-changed', id => {
      if (id === sessionId) writeFileSync(history, JSON.stringify(store.get(id)!.entries))
    })
    scope.provide('eidolonInfra', infra)
  })
}
