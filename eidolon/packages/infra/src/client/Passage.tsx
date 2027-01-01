/** Text written by people or models. Long passages start folded and open in place. */
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import css from './Trials.module.css'

/**
 * @param props - text, how many characters stay visible at first and an optional style for the paragraph.
 * @returns the text with its line breaks, or a note for an empty one.
 */
export function Passage({ t, text, limit = 320, className }: PropsLocale<typeof NS> & { text: string; limit?: number; className?: string }) {
  const [open, show] = useState(false)
  if (!text.trim()) return <p className={css.quiet}>{t('detailEmptyAnswer')}</p>
  const long = text.length > limit || text.split('\n').length > 8
  return <>
    <p className={className ? css.passage + ' ' + className : css.passage} data-folded={long && !open}>{text}</p>
    {long && <Button size="sm" className={css.fold} aria-expanded={open} onClick={() => { show(!open) }}>
      {t(open ? 'detailLess' : 'detailMore')}
    </Button>}
  </>
}
