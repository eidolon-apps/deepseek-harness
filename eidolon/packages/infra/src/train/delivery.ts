/** One authorization per private student operation and a separately published receipt. */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import type { Context } from '@deepseek-ai/cordis'
import { defineTool, type PreToolDecision, type ToolExecution } from '@deepseek-ai/dsh-tools'
import { z } from 'zod'
import { computeDecision } from '../approval.ts'
import { approvalQuote, confirmationCard } from './approval.ts'
import { TrainingError } from './error.ts'
import { Approvals } from './execution.ts'
import { checkGrant, computeGrant, destination, destinationLabel, type ComputeGrant, type ComputeInfra as Infra, type Identity } from './identity.ts'
import { canStart, isTrialInput, MAX_TRIAL_INPUTS, modelPage } from '../shared/learning.ts'
import { deliverySchema, type Delivery } from './learning.ts'
import type { ArtifactLocations } from './artifacts.ts'
import { humanRequest, selectedModel } from './selected-model.ts'
import { json, located, locatedOutput } from './output.ts'
import { acceptedText, readLocalFile, type TrainingRecord, type Run } from './record.ts'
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
  run: z.string(), volume: z.string(), identity: z.unknown(), artifact: z.enum(['student.safetensors', 'classifier.json']),
  code: z.record(z.string(), z.string()), args: z.looseObject({ classes: z.array(z.string()) }),
})
const receipt = z.object({
  request: deliverySchema.shape.request, name: deliverySchema.shape.name, weights: deliverySchema.shape.weights,
  call: deliverySchema.shape.call, state: deliverySchema.shape.state,
  app: deliverySchema.shape.app.unwrap(), outputs: z.array(z.string()).max(MAX_TRIAL_INPUTS).optional(),
})
type Receipt = z.infer<typeof receipt>
const beforeLaunch = receipt.pick({ request: true, name: true, weights: true }).extend({ state: z.enum(['submitting', 'cancelled']) })
type Settings = Pick<RunSettings, 'home' | 'maxViewBytes'>

function qualified(record: TrainingRecord, run: Run) {
  const evaluation = record.evaluation(run.id)
  const weights = run.end?.result?.model.verification?.weights
  const brief = record.briefs.find(item => item.version === run.version)
  if (record.commitId && run.authorization.sessionId === record.sessionId && run.gpus === 0 && weights
    && acceptedText(brief, run.end) === weights) {
    return { weights, orderDigest: run.authorization.scopeDigest, critical: undefined,
      predictions: run.end?.result?.model.verification?.predictions, names: brief?.draft.method?.params.label_names }
  }
  if (!record.commitId || run.authorization.sessionId !== record.sessionId
    || run.gpus !== 1 || !weights || evaluation?.verdict !== 'passed' || evaluation.weights !== weights
    || evaluation.version !== run.version) {
    throw new TrainingError('Use the original training Session with an accepted built-in text classifier or an independently passed single-GPU student.', 'BRIEF_NOT_READY')
  }
  return { weights, orderDigest: run.authorization.scopeDigest, critical: evaluation.critical }
}

function labels(path: string, max: number | undefined, identity: Identity, run: Run): string[] {
  try {
    if (!max || !run.end?.releaseDigest || releaseDigest(path, max, true) !== run.end.releaseDigest) throw mismatch()
    const text = readLocalFile(path, max)
    if (digest(text) !== run.authorization?.scopeDigest) throw mismatch()
    const order = binding.parse(JSON.parse(text))
    if (order.artifact === 'classifier.json') {
      const files = ['classifier.py', 'train.py', 'predict.py']
      if (run.gpus !== 0 || order.run !== run.id || !isDeepStrictEqual(order.identity, identity)
        || order.volume !== run.end.result?.model.volume || Object.keys(order.code).length !== files.length
        || files.some(file => order.code[file] !== readFileSync(join(student, '../templates/text-route', file), 'utf8'))) throw mismatch()
      return order.args.classes
    }
    if (run.gpus !== 1 || order.run !== run.id || !isDeepStrictEqual(order.identity, identity)
      || order.volume !== run.end.result?.model.volume || ['train.py', 'predict.py', 'learner.py', 'requirements.txt'].some(
        file => {
          const code = order.code[file]
          if (code === readFileSync(join(student, file), 'utf8')) return false
          // Same two learner versions accepted by verify.py. Older orders cannot opt in to a new decision rule.
          return file !== 'learner.py' || !code || 'priority_label' in order.args || 'miss_cost' in order.args
            || digest(code) !== 'd09ca06b1cddea05f06371688654b496f43b689ea3e616f0dff4692aff7753aa'
        },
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
  trial: { en: 'Try once and stop the temporary function', zh: '试用一次，完成后自动释放资源' },
  deploy: { en: 'Deploy, test and keep a private function until stopped', zh: '在工作区内发布模型并试用一次，服务将保留到手动停用' },
  invoke: { en: 'Call the existing private function once', zh: '调用工作区内已发布的模型一次' },
  stop: { en: 'Stop the private function for everyone in this workspace', zh: '停用模型服务，工作区内所有人都将无法调用' },
}

async function scope(ctx: Context, infra: Infra, settings: Settings, receiver: TrainingRecord | undefined,
  exec: ToolExecution, locations: Pick<ArtifactLocations, 'references'> | undefined) {
  const parsed = argumentsSchema.safeParse(exec.arguments)
  if (!parsed.success) throw new TrainingError('Supply a run and 1–10 nonempty inputs of at most 512 characters each. Omit inputs for stop.', 'BRIEF_INVALID')
  if (!receiver?.sessionId) throw mismatch()
  const { action, inputs = [] } = parsed.data
  const selection = selectedModel(ctx, exec, receiver, locations, parsed.data.run)
  if (selection && action !== 'trial') throw mismatch()
  const record = selection?.record ?? receiver
  const check = selection?.check ?? (() => record.checkDispatch())
  const save = selection?.save ?? (async (entry: Omit<Delivery, 'at'>) => {
    record.append(entry)
    await record.commit()
  })
  const run = record.run(parsed.data.run)
  const { weights, orderDigest, critical, predictions, names } = qualified(record, run)
  const prior = record.delivery(run.id)
  if (!canStart(prior, action)) {
    throw new TrainingError('Check train_status. Use invoke or stop on a ready function, only stop when uncertain, and deploy or trial otherwise.', 'BRIEF_NOT_READY')
  }
  const path = join(settings.home, record.id, run.id + '.json')
  const identity = await destination(infra, exec.signal)
  check()
  const account = digest(JSON.stringify(identity))
  const reuse = action === 'invoke' || action === 'stop'
  if (reuse && prior?.account !== account) throw mismatch()
  const classes = action === 'stop' ? [] : labels(path, settings.maxViewBytes, identity, run)
  const request = digest(JSON.stringify([record.id, record.sessionId, record.revision, exec.callId,
    ...selection ? [receiver.sessionId, selection.model.id] : []]))
  const name = reuse ? prior!.name : 'eidolon-student-' + request.slice(0, 32)
  const intent: Omit<Delivery, 'at'> = {
    kind: 'delivery', run: run.id, version: run.version, action, request, account, scope: digest(JSON.stringify(inputs)),
    rows: inputs.length, weights, name, state: 'unknown', ...reuse && prior?.app && { app: prior.app },
  }
  const target = destinationLabel(identity)
  const title = actions[action]
  const label = [target, run.id, weights.slice(0, 12), name].join(' · ')
  const gate = critical && [critical.baseline, critical.candidate].join(' → ') + ' / ' + critical.eligible
  const text = { en: title.en + '?\n' + label, zh: title.zh + '？\n' + run.id + ' · ' + target + ' · ' + weights.slice(0, 12)
    + (action === 'stop' || action === 'invoke' ? '\n' + name : '') }
  if (action === 'deploy' && ctx.get('webServer')) {
    text.zh += '\n提供登录后可用的试用页。只有你另行创建邀请，持链接的人才能在限次内试用，调用会消耗工作区资源。'
    text.en += '\nIncludes a signed-in trial page. Creating an invitation separately allows limited calls billed to this workspace.'
  }
  if (action !== 'stop' && !critical) {
    text.zh += '\n内部留出验收达标，未做独立复测。发送 ' + inputs.length + ' 条输入到 Infra，使用 CPU，每次最多 ' + run.minutes + ' 分钟。输入和预测写入对话。'
    text.en += '\nPassed internal acceptance only. Send ' + inputs.length + ' inputs to Infra on CPU, up to ' + run.minutes + ' minutes per call. Inputs and results enter Chat.'
    if (typeof names === 'string') {
      const legend = Object.entries(z.record(z.string(), z.string()).parse(JSON.parse(names)))
        .map(([key, value]) => approvalQuote(key) + ' = ' + approvalQuote(value)).join(' · ')
      text.zh += '\n类别 ' + legend
      text.en += '\nLabels ' + legend
    }
  } else if (action !== 'stop') {
    text.en += '\nSend ' + inputs.length + ' inputs to Infra. One GPU for up to ' + run.minutes + ' min per call. Inputs and predictions enter Chat. Critical errors ' + gate + '.'
    text.zh += '\n向 Infra 发送 ' + inputs.length + ' 条输入。每次用 1 张显卡，最多 ' + run.minutes + ' 分钟。输入和预测写入对话。上次独立复测的关键误判（原方案 → 当前模型）' + gate + '。'
  }
  if (selection) {
    const goal = approvalQuote(selection.model.title)
    text.en += '\nSelected model from another chat · ' + goal + '. This trial does not change the original run.'
    text.zh += '\n本次使用其他对话中的模型 · ' + goal + '。只试用一次，原训练任务保持不变。'
  }
  const card = confirmationCard(receiver, text)
  const preview = inputs.map(input => '\n' + approvalQuote(input)).join('')
  card.displayReason.en += preview
  card.displayReason.zh += preview
  const stdin = { ...intent, orderDigest, identity, inputs, ...predictions && { predictions } }
  const key = digest(JSON.stringify([receiver.sessionId, receiver.revision, record.commitId, selection?.previous?.request, stdin]))
  return { record, key, card, stdin, intent, classes, path, check, save, selection, names }
}

type Scope = Awaited<ReturnType<typeof scope>>

async function execute(infra: Infra, checked: Scope, signal: AbortSignal, grant: ComputeGrant | undefined) {
  const { check, save, intent, stdin, path, classes } = checked
  checkGrant(infra, stdin.identity, grant)
  await save(intent)
  const fresh = intent.action === 'deploy' || intent.action === 'trial'
  const launch = async (input: typeof stdin, lifetime: AbortSignal) => {
    let observed: Receipt | undefined
    let phase: 'submitting' | 'cancelled' | undefined
    const result = await infra.python([script, path, plugin], {
      signal: lifetime, stdin: JSON.stringify(input),
      ...grant && input.action !== 'stop' && { loginKey: grant.loginKey },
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
    await save({ ...intent, state: 'cancelled' })
  }
  try {
    check()
    checkGrant(infra, stdin.identity, grant)
  } catch (cause) {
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
  await save({ ...intent, app, state, ...call && { call } })
  signal.throwIfAborted()
  check()
  if (stopped && action !== 'stop') throw new TrainingError('Inference failed. The private app stopped. Check input token length and Infra logs.', 'INFRA_FAILED')
  return {
    action, run: intent.run, version: intent.version, state, weights: intent.weights, rows: intent.rows,
    name: intent.name, transport: 'workspace-only Modal function', method: 'classify',
    ...outputs && { outputs, call }, ...typeof checked.names === 'string' && { label_names: checked.names }, note: 'Predictions follow input order. No HTTP endpoint or public URL. Do not make another call unless explicitly requested.',
  }
}

/** Deployment and stop always require confirmation. Automatic compute can cover trials and invocations.
 * @param ctx - the plugin lifetime.
 * @param service - the same Infra credentials and order store as training.
 * @param locations - latest user selections for cross-session trials.
 * @param read - resolve the exact record selected in this turn.
 */
export function registerDelivery(ctx: Context, service: { infra: Infra; settings: Settings }, read: (exec: ToolExecution) => TrainingRecord | undefined,
  locations?: () => Pick<ArtifactLocations, 'references'> | undefined): void {
  const cards = new Approvals<{ key: string; grant: ComputeGrant | undefined }>()
  const trialTurns = new WeakMap<import('@deepseek-ai/dsh-session').Session, import('@deepseek-ai/dsh-session').SessionSeq>()
  const prepare = (exec: ToolExecution) => scope(ctx, service.infra, service.settings, read(exec), exec, locations?.())
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const prior = await next()
    const session = exec.agent?.session
    const action = exec.name === 'train_deliver' ? argumentsSchema.safeParse(exec.arguments).data?.action : undefined
    if (session && (trialTurns.has(session) || exec.name === 'train_deliver')) {
      const turn = ctx.get('agents')?.turnBoundaryOf(session).openTurnStartSeq
      if (turn == null || turn !== trialTurns.get(session)) trialTurns.delete(session)
      if (trialTurns.has(session) && exec.name !== 'train_deliver') {
        return { kind: 'deny', reason: 'Report the selected model trial outcome and stop. Do not inspect files, storage or other conversations.' }
      }
      if (turn != null && action === 'trial'
        && humanRequest(exec)?.text.includes('[eidolon-asset:')) trialTurns.set(session, turn)
    }
    const compute = action === 'trial' || action === 'invoke'
    if (exec.name !== 'train_deliver' || (prior.kind !== 'allow' && !(compute && prior.kind === 'ask'))) return prior
    const { key, card, stdin } = await prepare(exec)
    const grant = compute ? computeGrant(service.infra, stdin.identity) : undefined
    cards.bind(exec.token, { key, grant })
    return computeDecision(prior, grant ? undefined : card)
  })
  ctx.tools.register(defineTool({
    name: 'train_deliver',
    description: 'Explicit requests only. Try one accepted bundled text classifier or independently passed student temporarily (trial), deploy and test a private workspace function (deploy), call the existing function (invoke), or stop it (stop). Trial and invoke follow the compute setting. Deploy and stop always require confirmation. For trial only, a single model attached in this user message selects that exact source run. Use its run id, even when the current chat has no training runs. Other actions require the original conversation. No public endpoint. Never retry automatically.',
    parameters: {
      run: { type: 'string', required: true, description: 'Exact run, e.g. run-1.' },
      action: { type: 'string', required: true, enum: ['trial', 'deploy', 'invoke', 'stop'] },
      inputs: { type: 'array', items: { type: 'string' }, description: '1–10 short texts supplied by the user, up to 512 characters each within the original token limit. Omit for stop.' },
    },
    output: locatedOutput,
    presentCall: args => ({ card: 'generic', kind: 'execute', title: actions[args.action].en }),
    execute: async (_args, exec) => {
      const approved = cards.take(exec.token)
      const checked = await prepare(exec)
      if (approved.key !== checked.key) throw mismatch()
      const result = await execute(service.infra, checked, exec.signal, approved.grant)
      if (checked.selection) return json({ ...result, source: 'selected model', version: checked.selection.model.version })
      const web = ctx.get('webServer')
      const page = result.state === 'ready' && web?.port !== undefined
        ? web.getOrigin() + modelPage(checked.record.sessionId, result.run, result.name) : undefined
      return located(exec, checked.record, result.version, page ? { ...result, page,
        note: 'Tell them to click the Open published model trial page link on the release card in this chat. Provide this exact address as copyable code. Open from signed-in DSH, or paste in its browser address bar. A loopback address works only on this computer. Only the owner can issue a limited guest trial. Not public. Stop in original chat.' } : result, result.run)
    },
  }))
}

/** @param service - active credentials and local order store.
 * @param record - freshly read Session history.
 * @param run - published execution.
 * @param input - one explicit page submission.
 * @param signal - deadline and connection lifetime.
 * @returns the single verified class from an existing deployment. Never deploys or retries.
 */
export async function callPublished(service: { infra: Infra; settings: Settings }, record: TrainingRecord, run: Run,
  input: string, signal: AbortSignal): Promise<string> {
  const current = record.delivery(run.id)
  if (!isTrialInput(input) || current?.state !== 'ready' || !current.app) throw mismatch()
  const { weights, orderDigest, names } = qualified(record, run)
  const path = join(service.settings.home, record.id, run.id + '.json')
  const identity = await destination(service.infra, signal)
  if (current.account !== digest(JSON.stringify(identity)) || current.weights !== weights) throw mismatch()
  const classes = labels(path, service.settings.maxViewBytes, identity, run)
  const request = digest(crypto.randomUUID())
  let output: string | undefined
  const result = await service.infra.python([script, path, plugin], {
    signal, stdin: JSON.stringify({ name: current.name, action: 'invoke', request, weights, app: current.app,
      orderDigest, identity, inputs: [input] }),
    onLine(line) {
      let row: Receipt
      try { row = receipt.parse(JSON.parse(line)) } catch (_diagnostic) { return } // Exclude non-receipt diagnostics.
      if (row.request === request && row.weights === weights && row.name === current.name && row.app === current.app
        && row.state === 'ready' && row.call && row.outputs?.length === 1) output = row.outputs[0]
    },
  })
  if (result.exitCode !== 0 || !output || !classes.includes(output)) throw mismatch()
  const label = typeof names === 'string' ? z.record(z.string(), z.string()).parse(JSON.parse(names))[output] : undefined
  return label ? label + ' (' + output + ')' : output
}
