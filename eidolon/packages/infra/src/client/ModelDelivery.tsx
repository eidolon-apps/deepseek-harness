/** Model requests are editable drafts. Only the training Session can receive a delivery approval. */
import { useState } from 'react'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import { Button, FailureNotice, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { canStart, isTrialInput, MAX_TRIAL_INPUTS, type LearningSummary } from '../shared/learning.ts'
import type { EidolonTrainingRunDetail, PlaygroundProject } from '../shared/training.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'
import { trainingAddress } from './resource.ts'
import { matchesTarget } from './target.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
type Delivery = NonNullable<LearningSummary['delivery']>
type RunProps = Copy & {
  sessionId: SessionId; directory: string; project: PlaygroundProject; run: EidolonTrainingRunDetail
  initial: LearningSummary; focus: 'evaluation' | 'models'; useResource: UseResource; prepareDraft: PrepareDraft
  openModel(): void; refresh(address: string): void
}
const states = {
  ready: 'deliveryResponded', released: 'deliveryReleased', stopped: 'deliveryStopped', unknown: 'deliveryUnknown',
  cancelled: 'deliveryCancelled',
} as const
const actions = { trial: 'deliveryTrial', deploy: 'deliveryDeploy', invoke: 'deliveryInvoke', stop: 'deliveryStop' } as const

function modelAction(delivery: Delivery | undefined) {
  if (delivery?.state === 'unknown') return { entry: 'resolveVersion', heading: 'resolveService' } as const
  if (canStart(delivery, 'invoke')) return { entry: 'manageVersion', heading: 'manageService' } as const
  return { entry: 'tryVersion', heading: 'modelActions' } as const
}

const options = [
  { action: 'trial', label: 'previewTrial', prompt: 'trialPrompt', variant: 'primary' },
  { action: 'deploy', label: 'previewDeploy', prompt: 'deployPrompt', variant: 'outline' },
  { action: 'invoke', label: 'previewInvoke', prompt: 'invokePrompt', variant: 'primary' },
  { action: 'stop', label: 'previewStop', prompt: 'stopPrompt', variant: 'outline' },
] as const

/** @param receipt - one observation, including unsuccessful attempts with input counts.
 * @returns whether a successful call recorded predictions in its original Chat result.
 */
export function returnedPredictions(receipt: Delivery): boolean {
  return receipt.action !== 'stop' && receipt.rows > 0 && (receipt.state === 'ready' || receipt.state === 'released')
}

/** @param props - one published receipt, without inputs or predictions.
 * @returns a dated observation. Only the current run can offer follow-up actions.
 */
export function Receipt({ t, receipt, compact }: Copy & { receipt: Delivery; compact?: boolean }) {
  const { action, name, state, rows, at } = receipt
  const when = new Date(at)
  return <div className={compact ? css.group : css.highlight}>
    <div className={css.row}>
      <strong className={css.heading}>{t(actions[action])}</strong>
      <Tag tone={state === 'unknown' ? 'warning' : 'neutral'}>{t(states[state])}</Tag>
    </div>
    {returnedPredictions(receipt) && <div>{t('deliveryRows', { count: rows })}</div>}
    {!compact && <details className={css.details}>
      <summary>{t('privateFunctionName')}</summary>
      <bdi>{name}</bdi>
    </details>}
    <time className={css.label} dateTime={at}>{t('receiptTime', { time: when.toLocaleString() })}</time>
  </div>
}

/** @param props - originating record and active project membership.
 * @returns follow-up drafts scoped to the selected run, after rechecking its latest publication.
 */
export function RunActions(props: RunProps) {
  const { sessionId, directory, project, run, useResource, refresh, t, initial } = props
  const target = { projectId: project.projectId, version: run.version, runId: run.id }
  const address = trainingAddress(sessionId, directory, target, project)
  const { status, value } = useResource<'eidolon-training'>(address)
  if (status === 'loading') return <span role="status">{t('loading')}</span>
  const now = value?.state === 'ready' ? value.learning : undefined
  const evidence = now?.evaluation
  const before = initial.evaluation
  if (status !== 'live' || value?.state !== 'ready' || !matchesTarget(target, value) || !now
    || value.selected?.status !== 'done' || run.comparisonKey !== value.selected.comparisonKey
    || (before && (!evidence || before.run !== run.id || before.weights !== evidence.weights || before.scoring !== evidence.scoring))
    || (evidence && evidence.run !== run.id) || (now.delivery && now.delivery.run !== run.id)) {
    return <FailureNotice message={t('modelChanged')} onRetry={() => { refresh(address) }} retryLabel={t('retry')} />
  }
  const prepare = (text: string) => props.prepareDraft(text, { ...target, address, scoring: evidence?.scoring })
  const latest = value.project.version === value.project.latestVersion
  if (props.focus === 'evaluation') {
    return <NextSteps key={address} {...props} latest={latest} data={now} prepare={prepare} />
  }
  if (!before) return null
  return <>
    {now.delivery && (now.delivery.at !== initial.delivery?.at || now.delivery.state !== initial.delivery?.state) && <>
      <span className={css.label}>{t('lastReceipt')}</span>
      <Receipt t={t} receipt={now.delivery} />
    </>}
    {now.canDeliver && evidence?.verdict === 'passed'
      ? <Trial key={address} data={now} run={run} t={t} prepare={prepare} />
      : <span className={css.label}>{t('modelIneligible')}</span>}
  </>
}

type Form = Copy & { data: LearningSummary; run: EidolonTrainingRunDetail; prepare(text: string): ReturnType<PrepareDraft> }

function NextSteps({ t, run, data, initial, latest, openModel, prepare }: Form & {
  initial: LearningSummary; latest: boolean; openModel(): void
}) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const verified = initial.evaluation && data.canDeliver
  const source = { run: run.id, version: run.version }
  return <div className={css.group}>
    <div className={css.row} role="group" aria-label={t('run', { id: run.id, version: run.version })}>
      <Button variant="outline" size="sm" onClick={() => { report(prepare(t('reviseRunPrompt', source))) }}>
        {t('newIteration', source)}
      </Button>
      {verified && <Button variant="primary" size="sm" onClick={openModel}>
        {t(modelAction(data.delivery).entry, source)}
      </Button>}
      {latest && data.gate && !data.evaluation && <Button variant="primary" size="sm"
        onClick={() => { report(prepare(t('verifyPrompt', source))) }}>{t('checkVersion', source)}</Button>}
    </div>
    <DraftReview t={t} draft={draft} report={report} />
  </div>
}

function Trial({ t, run, data, prepare }: Form) {
  const [text, edit] = useState('')
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const allowed = options.filter(option => canStart(data.delivery, option.action))
  const uncertain = data.delivery?.state === 'unknown'
  const deployed = canStart(data.delivery, 'invoke')
  const action = modelAction(data.delivery)
  const inputs = text.split(/\r\n?|[\n\u2028\u2029]/u).filter(row => row.trim())
  const valid = inputs.length > 0 && inputs.length <= MAX_TRIAL_INPUTS && inputs.every(isTrialInput)
  const preview = (option: typeof options[number]) => {
    const source = { run: run.id, version: run.version }
    // A data prefix also keeps literal Artifact and proposal references out of the message's navigation.
    const prompt = option.action === 'stop' ? t(option.prompt, source)
      : t(option.prompt, { ...source, inputs: inputs.map(row => '│ ' + row).join('\n') })
    report(prepare(prompt))
  }
  const critical = data.evaluation?.critical
  return <section className={css.group}>
    <div className={css.row}>
      <h3 className={css.heading}>{t(action.heading)}</h3>
      <span className={css.label}>{t('run', { id: run.id, version: run.version })}</span>
    </div>
    {!uncertain && critical && critical.candidate > critical.baseline && <span className={css.warning}>{t('regression')}</span>}
    {uncertain ? <span className={css.warning}>{t('serviceUnknown')}</span> : <>
      <label className={css.editor}>
        {t(deployed ? 'invokeInputs' : 'trialInputs')}
        <textarea rows={3} autoComplete="off" value={text} placeholder={t('trialPlaceholder')} onChange={event => {
          edit(event.currentTarget.value); report(undefined)
        }} />
      </label>
      {text && !valid && <FailureNotice message={t('trialLimit')} />}
      <div className={css.label}>{t('trialPrivacy')}</div>
    </>}
    <div className={css.row}>
      {allowed.map(option => <Button size="sm" key={option.action} variant={option.variant} disabled={option.action !== 'stop' && !valid}
        onClick={() => { preview(option) }}>{t(option.label)}</Button>)}
    </div>
    <span className={css.label}>{t(canStart(data.delivery, 'stop') ? 'stopHint' : 'deployHint')}</span>
    <DraftReview t={t} draft={draft} report={report} />
  </section>
}
