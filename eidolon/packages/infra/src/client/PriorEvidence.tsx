/** Optional discussion or recording requests from Playground. Only the composer receives the edit. */
import { useState } from 'react'
import { Button, IconFlatListOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'

type Props = PropsLocale<typeof NS> & Pick<PropsRuntime<'sidebar.right.pane.tab'>, 'useInput'> & {
  prepareDraft: PrepareDraft
  toolbar: boolean
}
const options = ['priorDiscuss', 'priorRecord'] as const
type Choice = typeof options[number]
type Draft = ReturnType<PrepareDraft>
type Review = Extract<Draft, string> | { selected: Choice; drafts: Record<Choice, Exclude<Draft, string>> }

/**
 * @param props - the current composer and its guarded draft action.
 * @returns a preview button that never reads the conversation history or submits a request.
 */
export function PriorEvidence({ t, prepareDraft, useInput, toolbar }: Props) {
  const draftRev = useInput(state => state.draftRev)
  const attachmentIds = useInput(state => state.attachmentIds)
  const [review, show] = useState<Review>()
  const preview = () => {
    // Switching choices must not renew an expired editor or connection.
    const input = { draftRev, attachmentIds }
    const prepare = (key: Choice) => prepareDraft(t('priorRequest', { scope: t(`${key}Scope`) }), undefined, input)
    const priorDiscuss = prepare('priorDiscuss')
    if (typeof priorDiscuss === 'string') return show(priorDiscuss)
    const priorRecord = prepare('priorRecord')
    if (typeof priorRecord === 'string') return show(priorRecord)
    show({ selected: 'priorDiscuss', drafts: { priorDiscuss, priorRecord } })
  }
  const draft = typeof review === 'object' ? review.drafts[review.selected] : review
  const choices = typeof review === 'object' && options.map(key => ({
    key, label: t(key), prompt: review.drafts[key].prompt, selected: review.selected === key,
    onSelect: () => show({ ...review, selected: key }),
  }))
  return <>
    <Button size="sm" variant={toolbar ? 'ghost' : 'outline'} aria-haspopup="dialog" icon={<IconFlatListOutlineRegular size={15} />}
      onClick={preview}>{t('priorResults')}</Button>
    <DraftReview t={t} inChat draft={draft} {...choices && { choices }}
      report={result => show(typeof result === 'string' ? result : undefined)} />
  </>
}
