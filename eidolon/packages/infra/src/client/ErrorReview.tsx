/** Self-test examples stay in the open page. A draft consists of record numbers and a user's own suggestion. */
import { useState } from 'react'
import { Button, Checkbox, FailureNotice } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { EidolonTrainingErrorRow } from '../shared/training.ts'
import { errorsAddress, type AppendFeedback, type DraftResult, type MarkedRow, type RunTarget } from './feedback.ts'
import type { NS } from './locales.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
export interface ReviewActions {
  appendFeedback: AppendFeedback
  retryPage(address: string): void
}

type Props = Copy & ReviewActions & { recordAddress: string; sessionId: SessionId; target: RunTarget; useResource: UseResource }

const PAGE_SIZE = 10

/** Only mounting the open page acquires the resource. */
export function ErrorReview(props: Props) {
  const [open, setOpen] = useState(false)
  const { t } = props
  return <div className={css.group}>
    <div>
      <Button size="sm" variant="outline" aria-expanded={open} onClick={() => { setOpen(!open) }}>
        {t(open ? 'hideErrors' : 'showErrors')}
      </Button>
    </div>
    {open && <ErrorList {...props} />}
  </div>
}

function Example({ item, t, checked, disabled, toggle }: Copy & {
  item: EidolonTrainingErrorRow; checked: boolean; disabled: boolean; toggle(checked: boolean): void
}) {
  return <div className={css.example}>
    <Checkbox label={t('record', { number: item.row })} checked={checked} disabled={disabled} onChange={toggle} />
    <div className={css.goal} dir="auto">{item.input}</div>
    <div className={css.facts}>
      <span>{t('right')} <bdi>{item.right}</bdi></span>
      <span>{t('prediction')} <bdi>{item.model}</bdi></span>
      {item.confidence !== undefined && <span>{t('confidence', { value: Math.round(item.confidence * 1000) / 10 })}</span>}
    </div>
  </div>
}

function ErrorList({ t, recordAddress, sessionId, target, useResource, retryPage, appendFeedback }: Props) {
  const [offset, move] = useState(0)
  const [selected, select] = useState<readonly MarkedRow[]>([])
  const [text, edit] = useState('')
  const [result, report] = useState<DraftResult | 'checking'>()
  const address = errorsAddress(sessionId, target, offset)
  const { status, value } = useResource<'eidolon-training-errors'>(address)
  const busy = result === 'checking'
  const toggle = (row: number, checked: boolean) => {
    report(undefined)
    select(rows => checked ? [...rows, { row, offset }].sort((a, b) => a.row - b.row) : rows.filter(item => item.row !== row))
  }
  if (status === 'loading') return <div role="status">{t('loadingErrors')}</div>
  if (status !== 'live' || !value || value.state !== 'ready' || value.offset !== offset) {
    const message = value?.state === 'forbidden' || value?.state === 'mismatch' ? t(value.state) : t('errorsFailed')
    return <FailureNotice message={message} retryLabel={t('retry')} onRetry={() => { retryPage(address) }} />
  }
  const { rows, total } = value
  if (!rows.length) return <div className={css.label} role="status">{t('noErrors')}</div>
  const lead = t('feedbackRecord', { version: target.version, id: target.runId, rows: selected.map(item => item.row).join(', ') })
  const next = t('feedbackNext')
  const add = async () => {
    if (!selected.length || !text.trim() || busy) return
    report('checking')
    const outcome = await appendFeedback({ target, offset, recordAddress, selected, prompt: [lead, text.trim(), next].join('\n') })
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
      {rows.map(item => <Example key={item.row} item={item} t={t} disabled={busy}
        checked={selected.some(mark => mark.row === item.row)} toggle={checked => { toggle(item.row, checked) }} />)}
    </div>
    {selected.length === 0 ? <div className={css.label}>{t('pick')}</div> : <>
      <h4 className={css.heading}>{t('draftPreview')}</h4>
      <div>{lead}</div>
      <label className={css.editor}>
        {t('suggestion')}
        <textarea rows={3} value={text} disabled={busy} autoComplete="off" placeholder={t('suggestionHint')}
          onChange={event => { report(undefined); edit(event.currentTarget.value) }} />
      </label>
      <div>{next}</div>
      <div className={css.label}>{t('privacy')}</div>
      <div>
        <Button variant="primary" size="sm" disabled={busy || !text.trim() || result === 'added' || result === 'duplicate'}
          onClick={() => { void add() }}>{t(busy ? 'checkingDraft' : 'append')}</Button>
      </div>
      {(result === 'added' || result === 'duplicate') && <div role="status">{t(result)}</div>}
      {result && !['added', 'duplicate', 'checking'].includes(result) &&
        <FailureNotice message={t(result === 'failed' || result === 'blocked' ? 'draftBlocked' : result)} />}
    </>}
  </>
}
