/** One mark per outcome, shared by the chart, its key and the list. Shape and color both carry the state. */
import { StateDot, Tag, type TagTone } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import type { TrialOutcome } from './trial-view.ts'
import css from './Trials.module.css'

type T = PropsLocale<typeof NS>['t']

const shapes: Record<Exclude<TrialOutcome, 'running'>, string> = {
  keep: 'M6 1.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9Z',
  done: 'M6 2a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z',
  check: 'M6 3.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5Z',
  try: 'M1.5 2.5h9v5.6H5.6L3.4 10.4V8.1H1.5Z',
  discard: 'M2.5 2.5h7v7h-7Z',
  inconclusive: 'M6 .8L11.2 6L6 11.2L.8 6Z',
  failed: 'M2.5 2.5l7 7M9.5 2.5l-7 7',
  stopped: 'M2 6h8',
  pending: 'M6 1.6L10.4 6L6 10.4L1.6 6Z',
  approval: 'M6 1.6L10.4 6L6 10.4L1.6 6Z',
  declined: 'M6 2a4 4 0 1 0 0 8a4 4 0 1 0 0-8ZM3.2 8.8l5.6-5.6',
  ready: 'M6 2a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z',
  blocked: 'M6 2a4 4 0 1 0 0 8a4 4 0 1 0 0-8Z',
}

/** A finished trial that did not keep every limit looks the same whatever its verdict, because it cannot be adopted. */
const crossedShape = 'M6 1.2L11 10.2H1Z'

/** @param props - state of one trial and whether it crossed a limit. @returns a decorative mark. Every use has the state in words beside it. */
export function TrialMark({ outcome, crossed }: { outcome: TrialOutcome; crossed?: boolean | undefined }) {
  if (outcome === 'running') return <StateDot state="ongoing" size={12} />
  return <svg className={css.mark} data-outcome={crossed ? 'crossed' : outcome} viewBox="0 0 12 12" width={12} height={12} aria-hidden="true">
    <path d={crossed ? crossedShape : shapes[outcome]} />
  </svg>
}

const labels = {
  keep: 'trialKeep', discard: 'trialDiscard', inconclusive: 'trialInconclusive', done: 'trialDone', check: 'trialCheck', try: 'trialTry', failed: 'trialFailed',
  stopped: 'trialStopped', running: 'trialRunning', pending: 'trialPending', approval: 'trialApproval', declined: 'trialDeclined', ready: 'trialReady', blocked: 'trialBlocked',
} as const satisfies Record<TrialOutcome, string>

const tones: Record<TrialOutcome, TagTone> = {
  keep: 'info', discard: 'neutral', inconclusive: 'warning', done: 'outline', check: 'outline', try: 'outline', failed: 'danger',
  stopped: 'neutral', running: 'info', pending: 'warning', approval: 'warning', declined: 'neutral', ready: 'outline', blocked: 'warning',
}

/** @param t - active locale. @param outcome - state of one trial. @returns the state in plain words. */
export function outcomeLabel(t: T, outcome: TrialOutcome): string {
  return t(labels[outcome])
}

/** @param props - state of one trial, whether it holds the best result and more exact words for the state. @returns that state in words. */
export function OutcomeTag({ t, outcome, best, label = outcomeLabel(t, outcome) }: { t: T; outcome: TrialOutcome; best?: boolean | undefined; label?: string }) {
  return <>
    {best && <Tag tone="info">{t('trialsBest')}</Tag>}
    {!(best && outcome === 'keep') && <Tag tone={tones[outcome]}>{label}</Tag>}
  </>
}
