/** The same question answered by each model, a page at a time. The text stays on this screen until the reader comments on a question. */
import { useId, useState } from 'react'
import { Button, FailureNotice, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TrialSample } from '../shared/trials.ts'
import type { TrialMedia } from '../shared/media.ts'
import type { NS } from './locales.ts'
import { Media } from './Media.tsx'
import { Passage } from './Passage.tsx'
import { useSettled } from './settled.ts'
import css from './Trials.module.css'

type Copy = PropsLocale<typeof NS>
/** Adds a comment on one question to the composer. */
type Comment = (number: number, input: string) => void

/** Characters of a question that identify it in a comment. The record holds the full text. */
const QUOTED = 80

function clipped(input: string): string {
  const characters = [...input.replace(/\s+/gu, ' ').trim()]
  return characters.length > QUOTED ? characters.slice(0, QUOTED).join('') + '…' : characters.join('')
}

interface Files { readonly useResource: UseResource; file(path: string): string }

function Sample({ t, sample: { input, inputMedia, outputs, reference, referenceMedia }, number, comment, useResource, file }: Copy & Files & {
  sample: TrialSample; number: number; comment: Comment
}) {
  const id = useId()
  const cell = (label: string, text: string, media: TrialMedia | undefined) => media
    ? <Media t={t} useResource={useResource} address={file(media.path)} media={media} label={label} /> : <Passage t={t} text={text} />
  return <li className={css.sample} aria-labelledby={id}>
    <div className={css.question}>
      <div className={css.questionHead}>
        <span id={id} className={css.quiet}>{t('detailInput')} {number}</span>
        <Button size="sm" aria-describedby={id} onClick={() => { comment(number, clipped(input)) }}>{t('askFeedback')}</Button>
      </div>
      {cell(t('detailInput'), input, inputMedia)}
    </div>
    <div className={css.answers}>
      {outputs.map(({ name, text, media }) => <section key={name} aria-label={name}>
        <h5>{name}</h5>
        {cell(name, text, media)}
      </section>)}
    </div>
    {reference !== undefined && <div className={css.answerKey}>
      <span className={css.quiet}>{t('detailReference')}</span>
      {cell(t('detailReference'), reference, referenceMedia)}
    </div>}
  </li>
}

/**
 * @param props - page and file addresses for one attempt, a retry for a failed page and the action behind a comment on one question.
 * @returns the current page. The previous page stays readable while the next one loads.
 */
export function TrialSamples({ t, useResource, page, file, refresh, comment }: Copy & Files & {
  page(offset: number): string; refresh(address: string): void; comment: Comment
}) {
  // Page sizes belong to the Host, so going back needs the offsets that were visited.
  const [visited, visit] = useState<readonly number[]>([0])
  const address = page(visited.at(-1)!)
  const { status, value, pending } = useSettled<'eidolon-trial'>(useResource, address, evidence => evidence.state === 'ready')
  if (status === 'loading') return <div role="status" className={css.quiet}>{t('loading')}</div>
  const samples = value?.state === 'ready' ? value.samples : undefined
  if (!samples) return <FailureNotice message={t('detailUnavailable')} retryLabel={t('retry')} onRetry={() => { refresh(address) }} />
  const { total, offset, rows } = samples
  const next = offset + rows.length
  return <>
    <ol className={css.samples} aria-busy={pending}>
      {rows.map((sample, index) => <Sample key={offset + index} t={t} sample={sample} number={offset + index + 1} comment={comment}
        useResource={useResource} file={file} />)}
    </ol>
    {(offset > 0 || next < total) && <nav className={css.pager} aria-label={t('detailSamples')}>
      <Button size="sm" disabled={visited.length < 2 || pending} icon={<IconChevronLeftOutlineRegular size={14} />}
        onClick={() => { visit(visited.slice(0, -1)) }}>{t('detailPrevious')}</Button>
      <span className={css.quiet} role="status">{t('detailRange', { from: offset + 1, to: next, total })}</span>
      <Button size="sm" disabled={next >= total || !rows.length || pending} onClick={() => { visit([...visited, next]) }}>
        {t('detailFollowing')}<IconChevronRightOutlineRegular size={14} />
      </Button>
    </nav>}
  </>
}
