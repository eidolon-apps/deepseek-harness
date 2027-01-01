/** What a running trial is doing now. Preparation has no figures of its own, so its waiting time is counted here. */
import { useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { Trial } from '../shared/trials.ts'
import type { NS } from './locales.ts'
import { isPreparing, progressText } from './trial-text.ts'
import type { Figures } from './trial-view.ts'
import css from './Trials.module.css'

/** @param props - a running trial and number formats. @returns its stage and elapsed time, counted every second until the program starts. */
export function RunProgress({ t, trial, figures }: PropsLocale<typeof NS> & { trial: Trial; figures: Figures }) {
  const [now, tick] = useState(() => Date.now())
  const counting = isPreparing(trial)
  useEffect(() => {
    if (!counting) return
    const timer = setInterval(() => { tick(Date.now()) }, 1_000)
    return () => { clearInterval(timer) }
  }, [counting])
  const { stage, time } = progressText(t, trial, figures, now)
  return <>{stage}{stage && time && ' · '}{time && <span className={css.whole}>{time}</span>}</>
}
