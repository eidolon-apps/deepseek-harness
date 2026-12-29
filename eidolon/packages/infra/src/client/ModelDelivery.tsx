/** Model requests are editable drafts. Only the training Session can receive a delivery approval. */
import { useState } from 'react'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import { Button, FailureNotice, IconChevronRightOutlineRegular, IconListPenOutlineRegular, Tag } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { canStart, modelPage, type LearningSummary, type TextRelease } from '../shared/learning.ts'
import type { EidolonTrainingRunDetail, TrainingHead } from '../shared/training.ts'
import { deliveryActions, deliveryStates, returnedPredictions, type Delivery } from './delivery.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'
import { trainingAddress } from './resource.ts'
import { matchesTarget } from './target.ts'
import canvas from './Canvas.module.css'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
type Release = TextRelease | LearningSummary
type RunProps = Copy & {
  sessionId: SessionId; directory: string; record: TrainingHead; run: EidolonTrainingRunDetail
  initial: Release; focus: 'evaluation' | 'models'; useResource: UseResource; prepareDraft: PrepareDraft
  openModel(): void; refresh(address: string): void
}

function modelAction(delivery: Delivery | undefined) {
  if (delivery?.state === 'unknown') return { entry: 'resolveVersion', heading: 'resolveService' } as const
  if (canStart(delivery, 'invoke')) return { entry: 'manageVersion', heading: 'manageService' } as const
  return { entry: 'tryVersion', heading: 'modelActions' } as const
}

const options = [
  { action: 'trial', label: 'previewTrial', prompt: 'trialPrompt' },
  { action: 'deploy', label: 'previewDeploy', prompt: 'deployPrompt' },
  { action: 'invoke', label: 'previewInvoke', prompt: 'invokePrompt' },
  { action: 'stop', label: 'previewStop', prompt: 'stopPrompt' },
] as const

/** @param props - one published receipt, without inputs or predictions.
 * @returns a dated observation. Only the current run can offer follow-up actions.
 */
export function Receipt({ t, receipt, latest }: Copy & { receipt: Delivery; latest?: boolean }) {
  const { action, name, state, rows, at } = receipt
  const when = new Date(at)
  const time = <time dateTime={at}>{t('receiptTime', { time: when.toLocaleString() })}</time>
  const count = returnedPredictions(receipt) && t('deliveryRows', { count: rows })
  if (!latest) return <details className={css.details}>
    <summary>{t('originalReceipt')} · {t(deliveryActions[action])} · {t(deliveryStates[state])}</summary>
    <div className={css.facts}>{count && <span>{count}</span>}{time}</div>
    <div>{t('privateFunctionName')} <bdi>{name}</bdi></div>
  </details>
  return <section className={css.report}>
    <div className={css.reportTitle}>
      <strong className={css.heading}>{t('lastReceipt')} · {t(deliveryActions[action])}</strong>
      <Tag tone={state === 'unknown' ? 'warning' : 'neutral'}>{t(deliveryStates[state])}</Tag>
    </div>
    <div className={css.facts}>{count && <span>{count}</span>}{time}</div>
    <details className={css.details}>
      <summary>{t('privateFunctionName')}</summary>
      <bdi>{name}</bdi>
    </details>
  </section>
}

/** @param props - originating record and current Session.
 * @returns follow-up drafts scoped to the selected run, after rechecking its latest publication.
 */
export function RunActions(props: RunProps) {
  const { sessionId, directory, record, run, useResource, refresh, t, initial } = props
  const target = { ownerId: record.ownerId, version: run.version, runId: run.id }
  const address = trainingAddress(sessionId, directory, target, record)
  const { status, value } = useResource<'eidolon-training'>(address)
  const source = props.focus === 'models' && initial.delivery?.run === run.id && <Receipt t={t} receipt={initial.delivery} />
  if (status === 'loading') return <>{source}<span role="status">{t('loading')}</span></>
  const now = value?.state === 'ready' ? value.learning ?? value.textRelease : undefined
  const evidence = now && 'model' in now ? now.evaluation : undefined
  const before = 'model' in initial ? initial.evaluation : undefined
  if (status !== 'live' || value?.state !== 'ready' || !matchesTarget(target, value) || !now
    || ('run' in initial && (!('run' in now) || initial.run !== run.id || now.run !== run.id || initial.weights !== now.weights))
    || value.selected?.status !== 'done' || run.comparisonKey !== value.selected.comparisonKey
    || (before && (!evidence || before.run !== run.id || before.weights !== evidence.weights || before.scoring !== evidence.scoring))
    || (evidence && evidence.run !== run.id) || (now.delivery && now.delivery.run !== run.id)) {
    return <>{source}<FailureNotice message={t('modelChanged')} onRetry={() => { refresh(address) }} retryLabel={t('retry')} /></>
  }
  const prepare = (text: string) => props.prepareDraft(text, { ...target, address, scoring: evidence?.scoring })
  const latest = value.record.version === value.record.latestVersion
  if (props.focus === 'evaluation') {
    return <NextSteps key={address} {...props} latest={latest} data={now} prepare={prepare} />
  }
  if (!before && !("run" in initial)) return source
  const previous = initial.delivery
  const last = now.delivery
  const same = previous && last && last.at === previous.at && last.action === previous.action
    && last.state === previous.state && last.name === previous.name && last.rows === previous.rows
  return <>
    {!same && source}
    {last && <Receipt t={t} receipt={last} latest />}
    {last?.state === 'ready' && now.canDeliver && <a target="_blank" rel="noopener noreferrer"
      href={modelPage(sessionId, run.id, last.name)}>{t('openService')}</a>}
    {now.canDeliver && ('run' in now || evidence?.verdict === 'passed')
      ? <Trial key={address} data={now} run={run} t={t} prepare={prepare} />
      : <span className={css.label}>{t('run' in now ? 'internalBlocked' : 'modelIneligible')}</span>}
  </>
}

type Form = Copy & { data: Release; run: EidolonTrainingRunDetail; prepare(text: string): ReturnType<PrepareDraft> }

function NextSteps({ t, run, data, initial, latest, openModel, prepare }: Form & {
  initial: Release; latest: boolean; openModel(): void
}) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const verified = ('run' in initial || initial.evaluation) && data.canDeliver
  const source = { run: run.id, version: run.version }
  return <div className={css.group}>
    <div className={css.nextSteps} role="group" aria-label={t('run', { id: run.id, version: run.version })}>
      <span className={css.label}>{t('versionNext')}</span>
      <Button variant="outline" size="sm" icon={<IconListPenOutlineRegular size={15} />}
        onClick={() => { report(prepare(t('reviseRunPrompt', source))) }}>
        {t('newIteration', source)}
      </Button>
      {verified && <Button variant="outline" className={canvas.inspect} size="sm" onClick={openModel}>
        {t(modelAction(data.delivery).entry, source)}<IconChevronRightOutlineRegular size={14} />
      </Button>}
      {latest && 'model' in data && data.gate && !data.evaluation && <Button variant="outline" className={canvas.inspect} size="sm"
        onClick={() => { report(prepare(t('verifyPrompt', source))) }}>{t('checkVersion', source)}</Button>}
    </div>
    <DraftReview t={t} draft={draft} report={report} />
  </div>
}

function Trial({ t, run, data, prepare }: Form) {
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const allowed = options.filter(option => canStart(data.delivery, option.action))
  const uncertain = data.delivery?.state === 'unknown'
  const action = modelAction(data.delivery)
  const preview = (option: typeof options[number]) => {
    const source = { run: run.id, version: run.version }
    const prompt = option.action === 'stop' ? t(option.prompt, source)
      : t(option.prompt, { ...source, missingInput: t('trialMissing') })
    report(prepare(prompt))
  }
  const critical = 'model' in data ? data.evaluation?.critical : undefined
  return <section className={css.report}>
    <div className={css.reportTitle}>
      <h3 className={css.heading}>{t(action.heading)}</h3>
      <span className={css.label} title={run.id}>{t('canvasVersion', { version: run.version })}</span>
    </div>
    {!uncertain && critical && critical.candidate > critical.baseline && <span className={css.warning}>{t('regression')}</span>}
    {uncertain ? <span className={css.warning}>{t('serviceUnknown')}</span> : <span>{t('trialInChat')}</span>}
    <span>{t(canStart(data.delivery, 'stop') ? 'stopHint' : 'deployHint')}</span>
    <div className={css.nextSteps}>
      {allowed.map(option => <Button size="sm" key={option.action} variant="outline"
        className={option.action === 'trial' || option.action === 'invoke' ? canvas.inspect : undefined}
        onClick={() => { preview(option) }}>{t(option.label)}</Button>)}
    </div>
    {!uncertain && <span className={css.label}>{t('trialPrivacy')}</span>}
    <DraftReview t={t} draft={draft} report={report} />
  </section>
}
