/** Keep a hypothetical question separate from requirements the user has supplied. */
import { Checkbox } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import css from './Exploration.module.css'
import style from './ExamplePreview.module.css'

type Options = PropsLocale<typeof NS> & {
  question: string
  alreadyAdded: boolean
  preferences: { current: string; addition: string } | undefined
  include: string | undefined
  onInclude(value: string | undefined): void
}

/**
 * @param options - Valid user requirements, the visible example and consent for that exact wording.
 * @returns The preview and its draft addition. Unchanged requirements are already in the composer.
 */
export function examplePreview({ t, question, preferences, include, onInclude, alreadyAdded }: Options) {
  const selected = !alreadyAdded && include === question
  const addition = preferences?.addition
  const includesQuestion = !alreadyAdded && (!preferences || selected)
  const text = [addition, includesQuestion && question].filter(Boolean).join('\n') || undefined
  let heading = t('examplePreview')
  if (preferences && addition) heading = t(selected ? 'exploreWithQuestion' : 'exploreOnlyMine')
  if (preferences && !addition) heading = t('exploreOnlyQuestion')
  const content = <>
    {alreadyAdded && <>
      <div className={css.exampleMeta}><span>{t('exploreSavedQuestion')}</span></div>
      <span className={css.question}>{question}</span>
    </>}
    {preferences && !alreadyAdded && <div className={style.option}>
      <Checkbox label={t('exploreIncludeQuestion')} checked={selected}
        onChange={active => { onInclude(active ? question : undefined) }} />
      {!selected && <span className={style.sample}>{question}</span>}
    </div>}
    {preferences && !addition && <>
      <div className={css.exampleMeta}>
        <span>{t('exploreInDraft')}</span>
        {!selected && !alreadyAdded && <span>{t('exploreOptIn')}</span>}
      </div>
      <span className={css.question}>{preferences.current}</span>
    </>}
    {preferences && addition && addition !== preferences.current && <details className={style.all}>
      <summary>{t('exploreAllChoices')}</summary>
      <span className={css.question}>{preferences.current}</span>
    </details>}
    {text && <>
      <div className={css.exampleMeta}>
        <span>{heading}</span>
        <span>{t('exampleNotice')}</span>
      </div>
      <span className={css.question}>{text}</span>
    </>}
  </>
  return { content, text, includesQuestion }
}
