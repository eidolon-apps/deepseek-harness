/** What is happening now, or who acts next, in one message with at most one action. */
import type { ReactNode } from 'react'
import { Button, type StateDotState } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { TrialObjective } from '../shared/trials.ts'
import type { useAsk } from './ask.tsx'
import type { NS } from './locales.ts'
import { RunProgress } from './RunProgress.tsx'
import { crossingText, failureText, gapText, isPreparing, isRepeatable } from './trial-text.ts'
import { currentMoment, type Figures, isReached, shortfallOf, type TrialRow } from './trial-view.ts'
import type { Waiting } from './waiting.ts'
import css from './Trials.module.css'

type T = PropsLocale<typeof NS>['t']

/** The message of the overview. */
export interface Turn {
  readonly state: StateDotState
  readonly title: string
  readonly subject?: string | undefined
  /** Opens the trial the message is about. */
  readonly locate?: (() => void) | undefined
  readonly detail?: ReactNode
  /** What the newest result misses, so that nobody takes the end of a run for a success. */
  readonly warning?: string | undefined
  readonly action?: ReactNode
}

/** What the message is derived from. */
interface Situation {
  /** Oldest first. */
  readonly rows: readonly TrialRow[]
  readonly objective: TrialObjective | undefined
  /** The AI works in this conversation. */
  readonly busy: boolean
  /** The open request in chat, if any. */
  readonly waiting: Waiting | undefined
  /** Files were read and nothing else is recorded. */
  readonly reading: boolean
}

function approval(t: T, { rows, waiting }: Situation, figures: Figures, locate: (key: string) => void): Turn {
  // A repeated attempt keeps its failed row until it starts.
  const asked = waiting === 'trial' ? rows.findLast(({ outcome }) => outcome === 'approval')
    ?? rows.findLast(({ trial: { status } }) => status === 'failed' || status === 'stopped') : undefined
  if (!asked) return { state: 'warning', title: t('momentApprovalOther') }
  const { trial: { title, limit, gpus }, outcome, key } = asked
  const action = t(outcome === 'approval' ? 'approveTrial' : 'approveTrialAgain', { title })
  const limits = [limit !== undefined && t('detailMost', { time: figures.duration(limit) }), gpus !== undefined && (gpus ? t('gpu', { count: gpus }) : t('cpu'))]
  return { state: 'warning', title: [t('momentApproval', { action }), ...limits].filter(Boolean).join(' · '),
    subject: t('momentApprovalOpen'), locate: () => { locate(key) } }
}

function warningOf(t: T, { rows, objective }: Situation, figures: Figures): string | undefined {
  const short = shortfallOf(rows, objective)
  if (!short) return
  const { number } = short.row.trial
  return short.kind === 'limit'
    ? t('momentCrossed', { number, reasons: short.row.crossed.map(crossing => crossingText(t, crossing, figures)).join(' · ') })
    : t('momentMissed', { number, gap: gapText(t, short.gap, short.value, objective?.unit, figures) })
}

/**
 * @param t - active locale.
 * @param situation - trials and the state of the conversation.
 * @param figures - number formats of the active locale.
 * @param locate - opens a trial of the list.
 * @param asking - puts a request into the composer and reports the outcome.
 * @returns the message, or nothing when no step is waiting.
 */
export function turnOf(t: T, situation: Situation, figures: Figures, locate: (key: string) => void, asking: ReturnType<typeof useAsk>): Turn | undefined {
  const { rows, objective, busy, waiting, reading } = situation
  if (waiting === 'question') return { state: 'warning', title: t('momentQuestion') }
  if (waiting) return approval(t, situation, figures, locate)
  if (reading) return busy ? { state: 'ongoing', title: t('momentReading') } : { state: 'done', title: t('momentRead'), detail: t('momentReadHint') }
  const moment = currentMoment(rows, objective)
  if (!moment) return
  const { kind, row: { trial, key } } = moment
  const name = t('trialsNamed', { number: trial.number, title: trial.title })
  const about = { subject: name, locate: () => { locate(key) } }
  // The AI may already be doing what the button would ask for.
  const action = (label: string, text: string, starts?: true) => !busy && <div className={css.actions}>
    <Button size="sm" variant="outline" onClick={() => { asking.ask({ text, trial, starts }) }}>{label}</Button>{asking.notice}
  </div>
  switch (kind) {
    case 'running': return { state: 'ongoing', title: t(isPreparing(trial) ? 'momentPreparing' : 'momentRunning'), ...about,
      detail: <RunProgress t={t} trial={trial} figures={figures} /> }
    case 'pending': return { state: 'warning', title: t('momentPending'), ...about, action: action(t('askFollow'), t('askFollowPrompt', { name })) }
    case 'ready': return { state: 'warning', title: t('momentReady'), ...about, action: action(t('askStart'), t('askStartPrompt', { name }), true) }
    case 'blocked': return { state: 'warning', title: t('momentBlocked'), ...about }
    case 'review': return { ...busy ? { state: 'ongoing', title: t('momentConcluding') } : { state: 'done', title: t('momentReview') }, ...about,
      warning: warningOf(t, situation, figures), action: action(t('askConclude'), t('askConcludePrompt', { name })) }
    case 'failed': {
      const { cause } = failureText(t, trial)
      if (busy) return { state: 'ongoing', title: t('momentFixing'), ...about, detail: cause }
      if (isRepeatable(trial)) return { state: 'warning', title: t('momentFailed'), ...about, detail: cause,
        action: action(t('askRetry'), t('askRetryPrompt', { name }), true) }
      return { state: 'error', title: t('momentFailed'), ...about, detail: cause,
        action: action(t('askDiagnose'), t('askDiagnosePrompt', { name, reason: cause })) }
    }
    case 'ended':
      if (isReached(rows, objective)) return { state: 'done', title: t('momentReached'), detail: t('momentEndedHint') }
      return { state: 'idle', title: t('momentEnded'), detail: t('momentEndedHint'), warning: warningOf(t, situation, figures) }
    case 'next': {
      const next = trial.review?.next ?? ''
      return { state: 'warning', title: t('trialsNext'), subject: next, warning: warningOf(t, situation, figures),
        action: action(t('trialsProceed'), t('trialsProceedPrompt', { name, next })) }
    }
  }
}
