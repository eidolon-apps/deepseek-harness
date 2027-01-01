/** Requests that go straight into the composer. The user edits and sends them there. */
import { useState, type ReactNode } from 'react'
import { Toast } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { AddRequest, Outcome, Request } from './composer.ts'
import type { NS } from './locales.ts'
import css from './Trials.module.css'

type Copy = PropsLocale<typeof NS>

/**
 * @param t - active locale.
 * @param addRequest - guarded composer action.
 * @returns the action and its outcome, to render beside the button. A `quiet` request reports only a failure, because the page already shows its success.
 */
export function useAsk(t: Copy['t'], addRequest: AddRequest): { ask(request: Request, quiet?: boolean): void; notice: ReactNode } {
  const [result, report] = useState<Outcome>()
  const ask = (request: Request, quiet = false) => {
    const outcome = addRequest(request)
    report(quiet && outcome === 'added' ? undefined : outcome)
  }
  if (!result) return { ask, notice: null }
  if (result !== 'added') return { ask, notice: <p role="status" className={css.quiet}>{t(result)}</p> }
  return { ask, notice: <Toast tone="success" text={t(result)} onDone={() => { report(undefined) }} /> }
}
