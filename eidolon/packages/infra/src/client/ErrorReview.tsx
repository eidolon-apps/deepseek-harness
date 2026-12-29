/** Self-test selection lives only while the review is open. Excerpts require an explicit opt-in before quoting. */
import { useEffect, useRef, useState } from 'react'
import { Button, Checkbox, FailureNotice, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonTrainingErrorRow } from '../shared/training.ts'
import { errorSummary, PAGE_SIZE } from './ErrorReference.ts'
import { errorsAddress, type ErrorOrigin, type AppendFeedback, type DraftResult, type MarkedRow, type RunTarget } from './feedback.ts'
import type { NS } from './locales.ts'
import canvas from './Canvas.module.css'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
export interface ReviewActions {
  appendFeedback: AppendFeedback
  retryPage(address: string): void
}

type Props = Copy & ReviewActions & { recordAddress: string; sessionId: SessionId; target: RunTarget; useResource: UseResource; origin?: ErrorOrigin | undefined }

/** Only mounting the open page acquires the resource. */
export function ErrorReview(props: Props) {
  const [open, setOpen] = useState(!!props.origin?.row)
  const { t } = props
  return <div className={css.group}>
    <div className={css.reviewLine}>
      <Button size="sm" variant="outline" className={canvas.inspect} aria-expanded={open} onClick={() => { setOpen(!open) }}>
        {t(open ? 'hideErrors' : 'showErrors')}
        {open ? <IconChevronUpOutlineRegular size={14} /> : <IconChevronDownOutlineRegular size={14} />}
      </Button>
      {!open && <span className={css.label}>{t('selfTestInfo')}</span>}
    </div>
    {open && <ErrorList {...props} />}
  </div>
}

function Example({ item, t, checked, disabled, toggle, focused }: Copy & {
  item: EidolonTrainingErrorRow; checked: boolean; disabled: boolean; focused: boolean; toggle(checked: boolean): void
}) {
  const record = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!focused || !record.current) return
    record.current.focus({ preventScroll: true })
    record.current.scrollIntoView({ block: 'nearest' })
  }, [focused])
  return <div className={css.example} ref={record} tabIndex={focused ? -1 : undefined}
    aria-current={focused || undefined}>
    <Checkbox label={t('record', { number: item.row })} checked={checked} disabled={disabled} onChange={toggle} />
    <div className={css.goal} dir="auto">{item.input}</div>
    <div className={css.facts}>
      <span>{t('right')} <strong><bdi>{item.right}</bdi></strong></span>
      <span>{t('prediction')} <strong><bdi>{item.model}</bdi></strong></span>
      {item.confidence !== undefined && <span>{t('confidence', { value: Math.round(item.confidence * 1000) / 10 })}</span>}
    </div>
  </div>
}

function ErrorList({ t, origin, recordAddress, sessionId, target, useResource, retryPage, appendFeedback }: Props) {
  const [offset, move] = useState(origin?.row?.offset ?? 0)
  const [choices, select] = useState<readonly (MarkedRow & { example: EidolonTrainingErrorRow })[]>([])
  const [include, share] = useState(false)
  const [question, choose] = useState<'errorQuestion' | 'errorStrategy'>('errorQuestion')
  const text = t(question)
  const selected = choices.map(({ offset, row }) => ({ offset, row }))
  const examples = include ? choices.map(item => item.example) : undefined
  const [result, report] = useState<DraftResult | 'checking'>()
  const address = errorsAddress(sessionId, target, offset)
  const { status, value } = useResource<'eidolon-training-errors'>(address)
  const busy = result === 'checking'
  const toggle = (example: EidolonTrainingErrorRow, checked: boolean) => {
    report(undefined)
    share(false)
    const row = example.row
    select(rows => checked ? [...rows, { row, offset, example }].sort((a, b) => a.row - b.row) : rows.filter(item => item.row !== row))
  }
  if (status === 'loading') return <div role="status">{t('loadingErrors')}</div>
  if (status !== 'live' || !value || value.state !== 'ready' || value.offset !== offset) {
    const message = value?.state === 'forbidden' || value?.state === 'mismatch' ? t(value.state) : t('errorsFailed')
    return <FailureNotice message={message} retryLabel={t('retry')} onRetry={() => { retryPage(address) }} />
  }
  const { rows, total } = value
  const focused = origin?.row?.offset === offset ? origin.row.row : undefined
  if (focused && !rows.some(item => item.row === focused)) return <FailureNotice message={t('errorExpired')} />
  if (!rows.length) return <div className={css.label} role="status">{t('noErrors')}</div>
  const full = !!origin && selected.length >= PAGE_SIZE
  const lead = origin ? errorSummary(t, origin.occurrence, selected, examples) : t('feedbackRecord', { version: target.version, id: target.runId, rows: selected.map(item => item.row).join(', ') })
  const next = t('feedbackNext')
  const add = async () => {
    if (!selected.length || busy) return
    report('checking')
    const prompt = origin ? text : [lead, next].join('\n')
    const outcome = await appendFeedback({ target, offset, recordAddress, selected, prompt, ...origin && { origin }, ...examples && { examples } })
    report(outcome)
  }
  return <>
    <div className={css.row}>
      <span role="status">{t('pageCount', { from: offset + 1, to: offset + rows.length, total })}</span>
      {total > PAGE_SIZE && <div className={css.facts}>
        <Button size="sm" disabled={busy || offset === 0} onClick={() => { move(offset - PAGE_SIZE) }}>{t('previous')}</Button>
        <Button size="sm" disabled={busy || offset + rows.length >= total}
          onClick={() => { move(offset + PAGE_SIZE) }}>{t('next')}</Button>
      </div>}
    </div>
    <div className={css.examples} key={offset}>
      {rows.map(item => {
        const checked = selected.some(mark => mark.row === item.row)
        return <Example key={item.row} item={item} t={t} disabled={busy || (full && !checked)} focused={item.row === focused}
          checked={checked} toggle={checked => { toggle(item, checked) }} />
      })}
    </div>
    {selected.length === 0 ? <div className={css.label}>{t(origin ? 'errorPick' : 'pick')}</div> : <>
      <h4 className={css.heading}>{t('draftPreview')}</h4>
      {origin && <>
        <div className={css.label}>{origin.record.title}</div>
        {full && <div className={css.label}>{t('errorLimit', { count: PAGE_SIZE })}</div>}
        <Checkbox label={t('errorInclude')} disabled={busy} checked={include}
          onChange={checked => { share(checked); report(undefined) }} />
      </>}
      <div className={css.goal} dir="auto">{lead}</div>
      {origin && <div className={css.actions}>
        <Button size="sm" disabled={busy} aria-pressed={question === 'errorQuestion'} onClick={() => {
          report(undefined); choose('errorQuestion')
        }}>{t('analyzeCauses')}</Button>
        <Button size="sm" disabled={busy} aria-pressed={question === 'errorStrategy'} onClick={() => {
          report(undefined); choose('errorStrategy')
        }}>{t('planImprovement')}</Button>
      </div>}
      <div>{origin ? text : next}</div>
      <div className={css.label}>{t('reviseInChat')}</div>
      <div className={css.label}>{t(origin ? 'errorPrivacy' : 'privacy')}</div>
      <div>
        <Button variant="primary" size="sm" disabled={busy || result === 'added' || result === 'duplicate' || result === 'quoteOnly'}
          onClick={() => { void add() }}>{t(busy ? 'checkingDraft' : 'append')}</Button>
      </div>
      {(result === 'added' || result === 'duplicate') && <div role="status">{t(result)}</div>}
      {result && !['added', 'duplicate', 'checking'].includes(result) &&
        <FailureNotice message={t(result === 'failed' || result === 'blocked' ? 'draftBlocked' : result)} />}
    </>}
  </>
}
