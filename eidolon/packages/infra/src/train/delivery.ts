/** One approval, one private student operation and a separately published receipt. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type PreToolDecision, type ToolExecution } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import type { EidolonInfra } from '../service.ts'
import { approvalQuote, projectCard } from './approval.ts'
import { TrainingError } from './error.ts'
import { destination, destinationLabel, type Identity } from './identity.ts'
import { canStart, isTrialInput, MAX_TRIAL_INPUTS } from '../shared/learning.ts'
import { deliverySchema, type Delivery } from './learning.ts'
import { located, locatedOutput } from './output.ts'
import { projectParameters } from './project-target.ts'
import { readLocalFile, type Project, type Run } from './record.ts'
import { releaseDigest } from './release.ts'
import type { RunSettings } from './runs.ts'

const plugin = fileURLToPath(new URL('../../', import.meta.url))
const student = join(plugin, 'skills/eidolon-training/student')
const script = join(student, 'deliver.py')
const digest = (text: string) => createHash('sha256').update(text).digest('hex')
const argumentsSchema = z.object({
  action: deliverySchema.shape.action, run: deliverySchema.shape.run,
  inputs: z.array(z.string().refine(isTrialInput)).min(1).max(MAX_TRIAL_INPUTS).optional(),
}).refine(({ action, inputs }) => (action === 'stop') === !inputs)
const binding = z.object({
  run: z.string(), volume: z.string(), identity: z.unknown(), artifact: z.literal('student.safetensors'),
  code: z.record(z.string(), z.string()), args: z.object({ classes: z.array(z.string()) }),
})
const receipt = z.object({
  request: deliverySchema.shape.request, name: deliverySchema.shape.name, weights: deliverySchema.shape.weights,
  call: deliverySchema.shape.call, state: deliverySchema.shape.state,
  app: deliverySchema.shape.app.unwrap(), outputs: z.array(z.string()).max(MAX_TRIAL_INPUTS).optional(),
})
type Receipt = z.infer<typeof receipt>
const beforeLaunch = receipt.pick({ request: true, name: true, weights: true }).extend({ state: z.enum(['submitting', 'cancelled']) })
type Infra = Pick<EidolonInfra, 'available' | 'python'>
type Settings = Pick<RunSettings, 'home' | 'maxViewBytes'>

function qualified(project: Project, run: Run) {
  const evaluation = project.evaluation(run.id)
  const weights = run.end?.result?.model.verification?.weights
  if (!project.commitId || !project.sessionId || !run.authorization || run.authorization.sessionId !== project.sessionId
    || run.gpus !== 1 || !weights || evaluation?.verdict !== 'passed' || evaluation.weights !== weights
    || evaluation.version !== run.version) {
    throw new TrainingError('Use the original training Session and a single-GPU student that passed independent testing.', 'BRIEF_NOT_READY')
  }
  return { weights, orderDigest: run.authorization.scopeDigest, critical: evaluation.critical }
}

function labels(path: string, max: number | undefined, identity: Identity, run: Run): string[] {
  try {
    if (!max || !run.end?.releaseDigest || releaseDigest(path, max, true) !== run.end.releaseDigest) throw mismatch()
    const text = readLocalFile(path, max)
    if (digest(text) !== run.authorization?.scopeDigest) throw mismatch()
    const order = binding.parse(JSON.parse(text))
    if (order.run !== run.id || !isDeepStrictEqual(order.identity, identity)
      || order.volume !== run.end.result?.model.volume || ['train.py', 'predict.py', 'learner.py', 'requirements.txt'].some(
        file => order.code[file] !== readFileSync(join(student, file), 'utf8'),
      )) throw mismatch()
    return order.args.classes
  } catch (cause) {
    if (cause instanceof TrainingError) throw cause
    throw new TrainingError('Check the original training order and installed student.', 'RECORD_DAMAGED', { cause })
  }
}

function mismatch() {
  return new TrainingError('Reconnect to the original workspace and check the approved order, release and bundled student.', 'BRIEF_OUTDATED')
}

const actions = {
  trial: { en: 'Try once and stop the temporary function', zh: '试用一次并停止临时函数' },
  deploy: { en: 'Deploy, test and keep a private function until stopped', zh: '部署并试调工作区私有函数，保留至手动停止' },
  invoke: { en: 'Call the existing private function once', zh: '调用现有私有函数一次' },
  stop: { en: 'Stop the private function for everyone in this workspace', zh: '停止此工作区内所有用户对该函数的使用' },
}

async function scope(infra: Infra, settings: Settings, project: Project | undefined, exec: ToolExecution) {
  const parsed = argumentsSchema.safeParse(exec.arguments)
  if (!parsed.success) throw new TrainingError('Supply a run and 1–10 nonempty inputs of at most 512 characters each. Omit inputs for stop.', 'BRIEF_INVALID')
  if (!project?.sessionId) throw mismatch()
  const { action, inputs = [] } = parsed.data
  const run = project.run(parsed.data.run)
  const { weights, orderDigest, critical } = qualified(project, run)
  const prior = project.delivery(run.id)
  if (!canStart(prior, action)) {
    throw new TrainingError('Check train_status. Use invoke or stop on a ready function, only stop when uncertain, and deploy or trial otherwise.', 'BRIEF_NOT_READY')
  }
  const path = join(settings.home, project.id, run.id + '.json')
  const identity = await destination(infra, exec.signal)
  project.checkDispatch()
  const account = digest(JSON.stringify(identity))
  const reuse = action === 'invoke' || action === 'stop'
  if (reuse && prior?.account !== account) throw mismatch()
  const classes = action === 'stop' ? [] : labels(path, settings.maxViewBytes, identity, run)
  const request = digest(JSON.stringify([project.id, project.sessionId, project.projectRevision, exec.callId]))
  const name = reuse ? prior!.name : 'eidolon-student-' + request.slice(0, 32)
  const intent: Omit<Delivery, 'at'> = {
    kind: 'delivery', run: run.id, version: run.version, action, request, account, scope: digest(JSON.stringify(inputs)),
    rows: inputs.length, weights, name, state: 'unknown', ...reuse && prior?.app && { app: prior.app },
  }
  const target = destinationLabel(identity)
  const title = actions[action]
  const label = [target, run.id, 'v' + run.version, weights.slice(0, 12), name].join(' · ')
  const gate = [critical.baseline, critical.candidate].join(' → ') + ' / ' + critical.eligible
  const text = { en: title.en + '?\n' + label, zh: title.zh + '？\n' + label }
  if (action !== 'stop') {
    text.en += '\nSend ' + inputs.length + ' inputs to Infra. One GPU for up to ' + run.minutes + ' min per call. Inputs and predictions enter Chat. Critical errors ' + gate + '.'
    text.zh += '\n向 Infra 发送 ' + inputs.length + ' 条输入。每次用 1 张显卡，最多 ' + run.minutes + ' 分钟。输入和预测写入对话。关键误判 ' + gate + '。'
  }
  const card = projectCard(project, text)
  const preview = inputs.map(input => '\n' + approvalQuote(input)).join('')
  card.displayReason.en += preview
  card.displayReason.zh += preview
  const stdin = { ...intent, orderDigest, identity, inputs }
  const key = digest(JSON.stringify([project.projectRevision, stdin]))
  return { project, key, card, stdin, intent, classes, path }
}

type Scope = Awaited<ReturnType<typeof scope>>

async function execute(infra: Infra, checked: Scope, signal: AbortSignal) {
  const { project, intent, stdin, path, classes } = checked
  project.append(intent)
  await project.commit()
  const fresh = intent.action === 'deploy' || intent.action === 'trial'
  const launch = async (input: typeof stdin, lifetime: AbortSignal) => {
    let observed: Receipt | undefined
    let phase: 'submitting' | 'cancelled' | undefined
    const result = await infra.python([script, path, plugin], {
      signal: lifetime, stdin: JSON.stringify(input),
      onLine(line) {
        let value: unknown
        try { value = JSON.parse(line) } catch (_diagnostic) { return } // CLI diagnostics carry no evidence.
        const reply = receipt.or(beforeLaunch).safeParse(value)
        if (!reply.success) return
        const row = reply.data
        if (row.request !== intent.request || row.name !== intent.name || row.weights !== intent.weights) return
        if ('app' in row) {
          if (!intent.app || row.app === intent.app) observed = row
        } else if (!phase) phase = row.state
      },
    }).catch(() => undefined)
    if (result?.exitCode === 0 || observed?.state === 'stopped') return { observed, phase }
    return { observed: undefined, phase }
  }
  const cancelled = async () => {
    project.append({ ...intent, state: 'cancelled' })
    await project.commit()
  }
  try { project.checkDispatch() } catch (cause) {
    if (fresh) await cancelled()
    throw cause
  }
  const { action } = intent
  const { observed, phase } = await launch(stdin, signal)
  if (fresh && phase === 'cancelled') {
    await cancelled()
    throw new TrainingError('No function was submitted. Check the original connection, training files and model volume.', 'INFRA_FAILED')
  }
  let value = observed
  if (!value && fresh && phase === 'submitting') {
    const cleanup = await launch({ ...stdin, action: 'stop', inputs: [] }, AbortSignal.timeout(120_000))
    if (cleanup.observed?.state === 'stopped') value = cleanup.observed
  }
  const stopped = value?.state === 'stopped'
  if (!value || (stopped && (value.call || value.outputs || action === 'invoke'))
    || (!stopped && (action === 'stop' || value.state !== (action === 'trial' ? 'released' : 'ready')
      || !value.call || value.outputs?.length !== intent.rows || value.outputs.some(output => !classes.includes(output))))) {
    throw new TrainingError('Private function outcome unknown. Check the original app ' + intent.name + ' and request stop. Do not resubmit.', 'INFRA_FAILED')
  }
  const { app, state, call, outputs } = value
  project.append({ ...intent, app, state, ...call && { call } })
  await project.commit()
  signal.throwIfAborted()
  project.checkDispatch()
  if (stopped && action !== 'stop') throw new TrainingError('Inference failed. The private app stopped. Check input token length and GPU logs.', 'INFRA_FAILED')
  return {
    action, run: intent.run, version: intent.version, state, weights: intent.weights, rows: intent.rows,
    name: intent.name, transport: 'workspace-only Modal function', method: 'classify',
    ...outputs && { outputs, call }, note: 'Predictions follow input order. No HTTP endpoint or public URL. Do not make another call unless explicitly requested.',
  }
}

/** Register separate native approvals for every workspace-private operation.
 * @param ctx - the plugin lifetime.
 * @param service - the same Infra credentials and order store as training.
 * @param read - resolve the exact project selected in this turn.
 */
export function registerDelivery(ctx: Context, service: { infra: Infra; settings: Settings }, read: (exec: ToolExecution) => Project | undefined): void {
  const cards = new WeakMap<ToolExecution['token'], string>()
  const prepare = (exec: ToolExecution) => scope(service.infra, service.settings, read(exec), exec)
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const prior = await next()
    if (prior.kind !== 'allow' || exec.name !== 'train_deliver') return prior
    const { key, card } = await prepare(exec)
    cards.set(exec.token, key)
    return { kind: 'ask', ...card }
  })
  ctx.tools.register(defineTool({
    name: 'train_deliver',
    description: 'Explicit requests only. Try one independently passed student temporarily (trial), deploy and test a private workspace function (deploy), call the existing function (invoke), or stop it (stop). Each operation needs separate approval in the original training Session. No public endpoint. Never retry automatically.',
    parameters: {
      ...projectParameters, run: { type: 'string', required: true, description: 'Exact run, e.g. run-1.' },
      action: { type: 'string', required: true, enum: ['trial', 'deploy', 'invoke', 'stop'] },
      inputs: { type: 'array', items: { type: 'string' }, description: '1–10 short texts supplied by the user, up to 512 characters each within the original token limit. Omit for stop.' },
    },
    output: locatedOutput,
    presentCall: args => ({ card: 'generic', kind: 'execute', title: actions[args.action].en }),
    execute: async (_args, exec) => {
      const approved = cards.get(exec.token)
      cards.delete(exec.token)
      if (!approved) throw mismatch()
      const checked = await prepare(exec)
      if (approved !== checked.key) throw mismatch()
      const result = await execute(service.infra, checked, exec.signal)
      return located(exec, checked.project, result.version, result, result.run)
    },
  }))
}
