/** The conversation tool that saves, runs, reads and judges trials. The Host owns every version and revision number. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { defineTool, ToolContextUnavailableError, validateArgs, type ToolExecution } from '@deepseek-ai/dsh-tools'
import { computeDecision } from '../approval.ts'
import { TrainingError } from './error.ts'
import { readyTrial, type TrialVersion } from './history.ts'
import { json, linked, linkedOutput } from './output.ts'
import type { TrainingRecord } from './record.ts'
import type { Runs } from './runs.ts'
import { publishChange, toolRecord } from './tool-record.ts'
import { chooseFiles, copyFiles } from './trial-files.ts'
import { trialParameters, type TrialArgs, type TrialLimits } from './trial-parameters.ts'
import { finished, invalid, judge, locate, outputPath, resultsOf, retryOf, stageResults, stageTrial, trialVersions } from './trial-requests.ts'
import { overview, trialText } from './trial-text.ts'
import type { TrialFiles, TrialSource } from './trials.ts'

/** Name of the tool that owns trials. */
export const TRIAL_TOOL = 'train_trial'
/** Larger files named when a copy left them on the site. */
const LISTED = 20

/** One version the user is asked to run. */
interface Target { readonly id: string; readonly version: number; readonly retryOf?: string }

/**
 * @param ctx - plugin context owning the registration and the check before execution.
 * @param runs - approval, dispatch and tracking of runs.
 * @param results - output and saved files of ended runs.
 * @param limits - the workspace's limits per run.
 * @param folderOf - current local directory of the calling Agent.
 */
export function registerTrialTool(ctx: Context, runs: Runs, results: TrialFiles & TrialSource, limits: TrialLimits, folderOf: (agent: Agent) => string): void {
  const parameters = trialParameters(limits)
  const prepared = new WeakMap<ToolExecution['token'], Target>()
  const reader = { observer: (record: TrainingRecord) => runs.observer(record), results }
  const agentOf = (exec: ToolExecution): Agent => {
    if (!exec.agent) throw new ToolContextUnavailableError('Open this record in a local Session first.')
    return exec.agent
  }
  const read = (exec: ToolExecution) => toolRecord(ctx, exec, folderOf(agentOf(exec)))
  const publish = <T>(exec: ToolExecution, change: (record: TrainingRecord) => T) => publishChange(ctx, exec, folderOf(agentOf(exec)), change)
  const follower = (exec: ToolExecution) => ({ owner: agentOf(exec).id, toolCall: { callId: exec.callId, rootCallId: exec.rootCallId } })
  const show = async (exec: ToolExecution, record: TrainingRecord, value: TrialVersion, extra: object = {}, page?: Parameters<typeof trialText>[3]) => {
    const { id, version } = value.trial
    return linked(exec, { trial: { id, version } }, { ...extra, ...await trialText(record, value, reader, page) })
  }

  ctx.on('tools/pre-execute', async (exec, next) => {
    const decision = await next()
    if (exec.name !== TRIAL_TOOL || (decision.kind !== 'allow' && decision.kind !== 'ask')) return decision
    // Malformed arguments fail in the tool itself, with the violations listed.
    if (validateArgs(parameters, exec.arguments).length) return decision
    const args = exec.arguments as TrialArgs
    if (args.action !== 'start' && args.action !== 'retry') return decision
    let record: TrainingRecord
    let target: Target
    if (args.action === 'start') {
      // The trial outlives a declined card: the user can review it and start it later.
      const saved = await publish(exec, current => stageTrial(current, args, limits))
      ;({ record } = saved)
      const { trial: { id, version } } = trialVersions(record.work, saved.value)[0]
      target = { id, version }
    } else {
      record = read(exec)
      target = retryOf(record, args.id, limits.bytes)
    }
    const trial = readyTrial(record.work, target.id, target.version, target.retryOf)
    prepared.set(exec.token, target)
    return computeDecision(decision, await runs.forApproval(record, trial, exec, target.retryOf))
  })

  // Without this a reader sees a refused trial as one that still waits to run.
  ctx.on('tools/post-execute', async (exec, result, next) => {
    const target = exec.name === TRIAL_TOOL ? prepared.get(exec.token) : undefined
    if (!target || target.retryOf || result.error?.info?.code !== 'APPROVAL_REJECTED') return next()
    try {
      await publish(exec, record => {
        const value = record.work.latest.get(target.id)
        if (value?.trial.version === target.version && !value.start) record.append({ kind: 'answer', id: value.trial.id, version: target.version, declined: true })
      })
    } catch (error) {
      // The refusal itself stands and nothing ran. Only its display is missing.
      ctx.logger.warn(`The refusal of trial "${target.id}" was not recorded: ${error instanceof Error ? error.message : String(error)}`)
    }
    return next()
  })

  async function launch(exec: ToolExecution) {
    const target = prepared.get(exec.token)
    if (!target) throw new TrainingError('Request this run again. It was not prepared for approval.', 'TRIAL_OUTDATED')
    const destination = await runs.destination(exec.signal)
    const record = read(exec)
    const trial = readyTrial(record.work, target.id, target.version, target.retryOf)
    const job = await runs.start(record, trial, destination, exec, follower(exec))
    return show(exec, record, record.work.latest.get(target.id)!, { job })
  }

  /** Copy saved results into the working directory. */
  async function get(exec: ToolExecution, { id: name, run, paths }: TrialArgs) {
    const record = read(exec)
    const versions = trialVersions(record.work, name)
    const { id } = versions[0].trial
    const ended = finished(versions).filter(row => run === undefined || row.run === run)
    if (!ended.length && locate(versions, run).start) {
      throw new TrainingError(`"${id}" has not finished. Copy its results after the notification.`, 'RUN_ACTIVE')
    }
    const selection = chooseFiles(id, ended, paths?.map(path => outputPath(path, record.folder)), limits.fetch)
    const { attempt, left } = selection
    const { renamed, ...copied } = await copyFiles(ctx, exec, record, results, selection)
    const newest = versions.find(value => value.start)?.start?.run
    return json({
      id, run: attempt.run, status: attempt.outcome.status, ...newest !== attempt.run && { newerRun: newest }, ...copied,
      ...left.length && { notCopied: left.slice(0, LISTED).map(({ path, bytes }) => ({ path, bytes })) },
      ...renamed && { note: `results/${id} holds different files with these names. They were kept, and the copies went to ${copied.folder}.` },
    })
  }

  /** Follow or stop the named run. A finished one needs neither, so what is recorded is shown instead. */
  async function settleRun(exec: ToolExecution, { action, id: name, run }: TrialArgs) {
    const record = read(exec)
    const versions = trialVersions(record.work, name)
    const value = run === undefined ? versions.find(row => row.start && !row.outcome) ?? locate(versions, undefined) : locate(versions, run)
    const { trial: { id }, start, outcome } = value
    if (!start) throw new TrainingError(`"${id}" has not run yet.`, 'RUN_NOT_FOUND')
    if (run !== undefined && run !== start.run) {
      throw new TrainingError('That attempt already ended and a newer one exists. Read the trial and name the current run.', 'TRIAL_OUTDATED')
    }
    if (outcome) return show(exec, record, value)
    if (action === 'follow') return show(exec, record, value, { job: runs.resume(record, value, follower(exec)) })
    await runs.stop(record, value)
    const after = record.reopen()
    return show(exec, after, locate(trialVersions(after.work, id), start.run))
  }

  ctx.tools.register(defineTool({
    name: TRIAL_TOOL,
    description: 'Run and track experiments of any kind: evaluation, prompts, retrieval, classic models, fine-tuning or training from scratch. A trial is one program with one change and one question. The program runs on Eidolon Infra, reads its files from the working directory and writes results under outputs/. Numbers in outputs/metrics.json become the trial\'s metrics, as the program reports them. Trials are only added, never overwritten. Playground shows goal, title, hypothesis, change, labels, note and next to the user exactly as you write them, so write them in the language of the user and in everyday words. Runs that the user wants on this computer belong here too: use record after each one.',
    parameters,
    output: linkedOutput,
    presentCall: args => {
      const kind = args.action === 'read' ? 'read' : ['start', 'retry', 'follow', 'stop'].includes(args.action) ? 'execute' : 'edit'
      return { card: 'generic', kind, title: `Trial · ${args.title ?? args.id ?? args.results?.map(result => result.title ?? result.id).join(', ') ?? 'all'} · ${args.action}` }
    },
    execute: async (args, exec) => {
      switch (args.action) {
        case 'start': case 'retry': return launch(exec)
        case 'save': {
          const { record, value: id } = await publish(exec, current => stageTrial(current, args, limits))
          return id ? show(exec, record, trialVersions(record.work, id)[0]) : json(overview(record, runs.observer(record)))
        }
        case 'record': {
          const entries = resultsOf(args)
          const { record, value: id } = await publish(exec, current => stageResults(current, args, entries))
          const [value] = trialVersions(record.work, id)
          if (entries.length === 1) return show(exec, record, value)
          return linked(exec, { trial: { id: value.trial.id, version: value.trial.version } }, overview(record, runs.observer(record)))
        }
        case 'conclude': {
          const { verdict, note, next, done } = args
          if (!verdict || !note?.trim()) invalid('Give verdict as keep, discard or inconclusive, and note with the reason.')
          const { record, value: { trial } } = await publish(exec, current => judge(current, args.id, { verdict, note, next, done }, args.run))
          return show(exec, record, trialVersions(record.work, trial.id).find(row => row.trial.version === trial.version)!)
        }
        case 'read': {
          const record = read(exec)
          if (args.id === undefined && args.run === undefined) return json(overview(record, runs.observer(record)))
          const versions = args.id === undefined ? record.work.versions.toReversed() : trialVersions(record.work, args.id)
          const value = args.run === undefined ? versions[0]! : locate(versions, args.run)
          return show(exec, record, value, {}, { run: args.run, offset: Math.max(0, args.offset ?? 0) })
        }
        case 'get': return get(exec, args)
        case 'follow': case 'stop': return settleRun(exec, args)
      }
    },
  }))
}
