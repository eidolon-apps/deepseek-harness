/** Optional questions for the materials still present in the composer. */
import { useLayoutEffect, useRef, useState } from 'react'
import {
  Button, IconBranchOutlineRegular, IconChevronDownOutlineRegular, IconChevronUpOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { draftMaterial, type materialReader } from './Assets.tsx'
import { DirectionDialog } from './DirectionDialog.tsx'
import { assetDirections } from './directions.ts'
import type { PrepareDraft } from './draft.ts'
import { hasDraftText, materialQuestions } from './guidance.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'
import css from './MaterialDock.module.css'

type Dock = PropsRuntime<'conversation.input.dock'>
type Props = PropsLocale<typeof NS> & {
  input: Pick<Dock['input'], 'draft' | 'draftRev' | 'attachmentIds' | 'occurrences'> & { hasQuotes?: true }
  inputActions: Pick<Dock['inputActions'], 'captureInsertion' | 'insertText'>
  prepareDraft: PrepareDraft
  readMaterial: ReturnType<typeof materialReader>
}
type Questions = ReturnType<typeof materialQuestions>
type RecordPreview = Awaited<ReturnType<Props['readMaterial']>>

/** @param props - eligible Session and its current input.
 * @returns prompts based on known material types or attachment count, hidden for unrecognized references.
 */
export function MaterialDock({ t, input, inputActions, prepareDraft, readMaterial }: Props) {
  const { draftRev, attachmentIds, occurrences } = input
  if ('hasQuotes' in input && input.hasQuotes) return null
  const kinds = occurrences.map(draftMaterial).filter(kind => !!kind)
  if (kinds.length !== occurrences.length) return null
  const questions = materialQuestions(kinds, attachmentIds.length)
  if (!questions.length) return null
  const occurrenceId = !attachmentIds.length && kinds.length === 1 && kinds[0] !== 'model'
    ? occurrences[0]!.occurrenceId : undefined
  return <QuestionsRow key={JSON.stringify([draftRev, attachmentIds, occurrenceId])}
    t={t} questions={questions} expanded={!attachmentIds.length && !hasDraftText(input)}
    occurrenceId={occurrenceId} readMaterial={readMaterial}
    prepareDraft={prepareDraft} material={{ draftRev, attachmentIds, inputActions }} />
}

function QuestionsRow({ t, questions, expanded, prepareDraft, material, occurrenceId, readMaterial }: Pick<Props, 't' | 'prepareDraft' | 'readMaterial'> & {
  questions: Questions
  expanded: boolean
  occurrenceId: number | undefined
  material: NonNullable<Parameters<PrepareDraft>[2]>
}) {
  const [open, setOpen] = useState(expanded)
  const [review, setReview] = useState<{ key: Questions[number]; draft: ReturnType<PrepareDraft> }>()
  const [record, show] = useState<RecordPreview | 'loading' | 'materialUnavailable' | 'materialNoSummary'>()
  const request = useRef<AbortController>(undefined)
  useLayoutEffect(() => () => { request.current?.abort() }, [])
  const close = (message?: 'materialUnavailable' | 'materialNoSummary') => {
    request.current?.abort()
    request.current = undefined
    show(message)
  }
  const discover = async () => {
    if (occurrenceId === undefined || request.current) return
    const controller = new AbortController()
    request.current = controller
    show('loading')
    let result: RecordPreview
    try {
      result = await readMaterial(material.draftRev, occurrenceId, controller.signal)
    } catch (_unavailable) {
      result = undefined
    }
    if (controller.signal.aborted) return
    if (!result) return close('materialUnavailable')
    if (!assetDirections(t, result.summary)) {
      setOpen(true)
      return close('materialNoSummary')
    }
    show(result)
  }
  const directions = typeof record === 'object' && assetDirections(t, record.summary)
  const files = material.attachmentIds.length
  const preview = (key: Questions[number]) => {
    close()
    setReview({ key, draft: prepareDraft(t(`${key}Prompt`), undefined, material) })
  }
  return <div className={css.dock}>
    {occurrenceId !== undefined && <Button size="sm" className={css.discover} aria-haspopup="dialog"
      disabled={record === 'loading'} onClick={() => { void discover() }}>
      <IconBranchOutlineRegular size={14} />
      {t(record === 'loading' ? 'materialChecking' : 'materialDiscover')}
    </Button>}
    <Button size="sm" className={css.toggle} aria-expanded={open} onClick={() => setOpen(!open)}>
      {files ? t('materialFileIdeas', { count: files }) : t('materialIdeas')}
      {open ? <IconChevronUpOutlineRegular size={14} /> : <IconChevronDownOutlineRegular size={14} />}
    </Button>
    {open && <div className={css.choices} data-count={questions.length} role="group" aria-label={t('questionIdeas')}>
      {questions.map(key => <Button key={key} size="sm" variant="outline" aria-haspopup="dialog"
        onClick={() => preview(key)}>{t(key)}</Button>)}
    </div>}
    {typeof record === 'string' && record !== 'loading' &&
      <div className={css.notice} role="status">{t(record)}</div>}
    {typeof record === 'object' && directions &&
      <DirectionDialog t={t} source={record.source} directions={directions} verify={record.verify}
        prepare={prompt => prepareDraft(prompt, undefined, material)}
        close={() => close()} expired={() => close('materialUnavailable')} />}
    {review && <DraftReview t={t} draft={review.draft} inChat
      report={draft => setReview(draft && { key: review.key, draft })}
      choices={questions.map(key => ({
        key, label: t(key), prompt: t(`${key}Prompt`), selected: review.key === key, onSelect: () => preview(key),
      }))} />}
  </div>
}
