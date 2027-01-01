/** What the agent can ask of `train_trial`, with the limits of this workspace in the descriptions. */

import type { InferArgs } from '@deepseek-ai/dsh-tools'
import { MOST_FILES } from './folders.ts'
import { OTHER_PYTHONS, PYTHON } from './program.ts'
import { SMALL_BYTES } from './trial-files.ts'

/** Longest run nobody estimated, so that a forgotten estimate never asks the user to approve hours. */
const UNESTIMATED_SECONDS = 1800

/** Workspace limits of one trial, named in the tool definition so that the first request fits. */
export interface TrialLimits {
  readonly seconds: number
  readonly gpus: number
  readonly cpus: number
  readonly memoryGiB: number
  /** What a run gets without a request of its own. A GPU brings its share for each. */
  readonly cpuCores: number
  readonly cpuMemoryMiB: number
  readonly gpuCores: number
  readonly gpuMemoryMiB: number
  readonly bytes: number
  /** Most bytes of saved results that one request copies into the working directory. */
  readonly fetch: number
  /** Preinstalled packages of a run without a GPU and of one with a GPU. */
  readonly cpuPackages: readonly string[]
  readonly gpuPackages: readonly string[]
}

const strings = { type: 'array', items: { type: 'string' } } as const

/** @param limits - limits of this workspace. @returns the time limit of a new trial without an estimate. */
export const unestimated = (limits: TrialLimits): number => Math.min(UNESTIMATED_SECONDS, limits.seconds)

const PURPOSES = ['compare', 'check', 'final', 'try'] as const
/** A recorded result has only numbers, so there are no answers to show for a try. */
const REPORTED = ['compare', 'check', 'final'] as const
const VERDICTS = ['keep', 'discard', 'inconclusive'] as const

/** @param limits - limits of this workspace. @returns the parameters of the tool. */
export function trialParameters(limits: TrialLimits) {
  const mebibytes = (bytes: number) => `${String(Math.floor(bytes / 1024 / 1024))} MiB`
  const { cpuPackages, gpuPackages } = limits
  const names = (packages: readonly string[]) => packages.map(name => name.replace('==', ' ')).join(', ') || 'none'
  const extra = gpuPackages.filter(name => !cpuPackages.includes(name))
  const installed = cpuPackages.every(name => gpuPackages.includes(name))
    ? `Preinstalled: ${names(cpuPackages)}${extra.length ? `, with a GPU also ${names(extra)}` : ''}.`
    : `Preinstalled without a GPU: ${names(cpuPackages)}. With a GPU: ${names(gpuPackages)}.`
  return {
    action: {
      type: 'string', required: true, enum: ['start', 'save', 'record', 'read', 'get', 'follow', 'stop', 'retry', 'conclude'],
      description: 'start saves the trial and runs it on Eidolon Infra. save only prepares it. record adds finished results that were measured without start, with your conclusions. read without id lists all trials, with id shows one with its output and samples. get copies saved results into results/<id>/ in the working directory, without compute. follow reconnects to an unconfirmed run. retry repeats a failed or stopped run unchanged. conclude writes the verdict.',
    },
    id: { type: 'string', description: 'Short name such as "baseline" or "lr-3e-4". A new name adds a trial. With start, an existing name alone runs the saved trial with its files as they are now, for example after a fix.' },
    title: { type: 'string', description: 'New trial: a few words for people, without a number. Playground numbers the trials.' },
    hypothesis: { type: 'string', description: 'New trial: what this run should find out.' },
    change: { type: 'string', description: 'The one thing that differs from basedOn or from the earlier trials. start needs it for every trial after the first.' },
    purpose: {
      type: 'string', enum: PURPOSES,
      description: 'compare (default): a trial ranked with the others. check: only shows that the program works, for example with few rows, steps or seeds. Its numbers are never ranked or called progress. Run it once or twice, then compare. final: measures the chosen trial in basedOn once on the test data kept apart, and writes that result, not the validation score, under the same metric names. It is shown as the result of that trial and never ranked. try: answers a few inputs that the user gives, whose outcome nobody measured, with what the trial in basedOn made, such as its model in uses. It writes one line per input to samples.jsonl, with the current solution beside it, and has no score. For more inputs, change the input file and start the same id.',
    },
    basedOn: { type: 'string', description: 'Id of the trial this one starts from.' },
    files: { ...strings, description: `New trial: every program and data file to send, by path in the working directory. A folder such as "src/" sends all files below it except hidden ones and caches. Together at most ${mebibytes(limits.bytes)} and ${String(MOST_FILES)} files. The program sees them under the same paths and nothing else.` },
    entry: { type: 'string', description: 'Python file to run. Omit when files has only one .py file.' },
    outputs: { ...strings, description: 'Results to keep from outputs/, relative to that folder. End a folder with "/". Default: ["metrics.json"], which is read in any case, and ["samples.jsonl"] for purpose try. A missing one fails the trial.' },
    packages: { ...strings, description: `Packages the program needs beyond the preinstalled ones, as "name==version". Choose versions with a ready-made wheel for the Python version, because building from source has a short time limit. Code that is only in a public repository: "name @ git+https://host/owner/repo@<full commit>". Each new list has to be installed first, which can take minutes. ${installed}` },
    python: { type: 'string', enum: [...OTHER_PYTHONS, PYTHON], description: `Python version, when a package or repository does not support ${PYTHON}. Default: that of the same trial, else ${PYTHON}. The first run with another version installs everything again, with a GPU this can take most of an hour.` },
    system: { ...strings, description: 'Debian packages the program needs, such as "ffmpeg", "libgl1" or "libosmesa6". Default: those of the same trial.' },
    seconds: { type: 'integer', description: `Time limit. Estimate what this run needs, with a margin. The user sees it before approving. At most ${String(limits.seconds)}. Default: that of the same trial, else ${String(unestimated(limits))}.` },
    gpus: { type: 'integer', description: `GPU count, at most ${String(limits.gpus)}. Default: that of the same trial, else 0. Give 0 to move a trial to the CPU.` },
    cpus: { type: 'integer', description: `CPU cores of the whole run, at most ${String(limits.cpus)}, for work that uses them in parallel, such as simulations. Default: that of the same trial, else ${String(limits.cpuCores)}, or ${String(limits.gpuCores)} for each GPU.` },
    memoryGiB: { type: 'integer', description: `Memory of the whole run, at most ${String(limits.memoryGiB)}. Raise it after a run ended for lack of memory. Default: that of the same trial, else ${String(Math.floor(limits.cpuMemoryMiB / 1024))}, or ${String(Math.floor(limits.gpuMemoryMiB / 1024))} for each GPU.` },
    network: { type: 'boolean', description: 'Allow downloads during the run, for example of a public model or dataset. Default: that of the same trial, else false.' },
    uses: {
      type: 'array', description: 'Saved results of earlier trials to copy below inputs/, such as a checkpoint.',
      items: { type: 'object', additionalProperties: false, properties: {
        id: { type: 'string', required: true, description: 'Trial that produced it.' },
        path: { type: 'string', required: true, description: 'Its output file, or a folder ending in "/".' },
        as: { type: 'string', description: 'Name below inputs/. Default: the last part of path.' },
      } },
    },
    paths: { ...strings, description: `get: results to copy, such as "predictions.csv", or a folder ending in "/". Default: every file up to ${mebibytes(SMALL_BYTES)}. Together at most ${mebibytes(limits.fetch)}.` },
    results: {
      type: 'array', description: 'record: one or more results, oldest first, saved together. An existing id corrects that result. Another run needs another id.',
      items: { type: 'object', additionalProperties: false, properties: {
        id: { type: 'string', required: true },
        source: { type: 'string', required: true, enum: ['local', 'user'], description: 'local: you ran it on this computer because the user asked for that. user: the user gave you the numbers.' },
        title: { type: 'string', description: 'New result: a few words for people, without a number.' },
        hypothesis: { type: 'string', description: 'New result: what the run should find out.' },
        change: { type: 'string', description: 'The one thing that differs from basedOn or from the earlier trials. A local result needs it after the first.' },
        basedOn: { type: 'string', description: 'Id of the trial or result this one starts from.' },
        purpose: { type: 'string', enum: REPORTED, description: 'As for a trial.' },
        metrics: { type: 'object', additionalProperties: true, description: 'Every measured number by name, for example {"accuracy": 91.2, "cost": 3}. Omit to correct only the words.' },
        verdict: { type: 'string', enum: VERDICTS, description: 'A new local result needs verdict and note. The values mean the same as for conclude.' }, note: { type: 'string', description: 'The reason for the verdict in one sentence.' },
        next: { type: 'string', description: 'The one thing to try next, if any.' },
        done: { type: 'boolean', description: 'true when the work ends here.' },
      } },
    },
    conclusions: {
      type: 'array', description: 'start: your conclusions on finished trials that have none yet, saved together with the new trial. start needs one for each.',
      items: { type: 'object', additionalProperties: false, properties: {
        id: { type: 'string', required: true }, verdict: { type: 'string', required: true, enum: VERDICTS, description: 'As for conclude.' },
        note: { type: 'string', required: true, description: 'The reason in one sentence. For a check, what it showed.' },
      } },
    },
    goal: { type: 'string', description: 'What the user wants to achieve, in their words. Give it once, then only when it changes. A further request within the same work, such as one more table, a final test or an explanation, does not change it. Once trials are ranked, only save without a trial replaces it.' },
    objective: {
      type: 'object', additionalProperties: false, description: 'The measure that ranks trials. Give it once. It stays for all later trials, because results are comparable only under one measure. Change it only when the user agrees or it proved wrong for the goal, and tell the user. Another metric needs its own baseline and target, and trials without it are no longer ranked. Once trials are ranked, only save without a trial replaces the metric.',
      properties: {
        metric: { type: 'string', required: true, description: 'Its name in metrics.json or in the recorded metrics. Leave out the part of the data, so "error" and not "error_val", because a final test reports under the same name. Use a new name when the kind of test question or the rule for a right answer changes, not for more examples of the same kind.' },
        direction: { type: 'string', required: true, enum: ['max', 'min'] },
        label: { type: 'string', description: 'Plain words that the user sees instead of the metric name.' },
        unit: { type: 'string', description: 'For example "%" or "ms". The program reports the metric in this unit, so 94.2 for "%" and not 0.942.' },
        baseline: { type: 'number', description: 'Measured value of the current solution under the same conditions.' },
        target: { type: 'number', description: 'Value at which the work is done.' },
        guards: {
          type: 'array', description: 'Limits a trial must keep to be the best, such as latency or critical errors. They stay when omitted, also under another metric. A list replaces the earlier one.',
          items: { type: 'object', additionalProperties: false, properties: {
            metric: { type: 'string', required: true, description: 'Its name in metrics.json or in the recorded metrics.' },
            label: { type: 'string', description: 'Plain words for the quantity alone, such as "Answer time", that the user sees instead of the metric name. Playground adds the limit.' },
            unit: { type: 'string', description: 'As for the metric.' }, min: { type: 'number' }, max: { type: 'number' },
          } },
        },
      },
    },
    run: { type: 'string', description: 'One exact attempt from read, for follow, stop, read, get or conclude. Default: the latest, for get the latest successful one.' },
    offset: { type: 'integer', description: 'read: first sample row to show. Default 0.' },
    verdict: { type: 'string', enum: VERDICTS, description: 'conclude: keep when the next step builds on this trial, also when it is better but misses the target. discard when it is no better or crosses a limit. inconclusive when the evidence cannot decide. Only a kept or not yet concluded trial can be the best.' },
    note: { type: 'string', description: 'conclude: the reason in one sentence. Concluding again corrects it.' },
    next: { type: 'string', description: 'conclude: the one thing to try next, if any.' },
    done: { type: 'boolean', description: 'conclude: true when the work ends here, because the target is met or nothing more is worth trying. next is then not kept.' },
  } as const
}
/** Arguments of one call. */
export type TrialArgs = InferArgs<ReturnType<typeof trialParameters>>
/** One result measured without a run of this plugin. */
export type ReportedResult = NonNullable<TrialArgs['results']>[number]
