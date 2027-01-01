/** Two ways to begin, by problem and by training method, each pointing out what goes well with the other. Home and the empty Playground offer the same choices. */
import { useId, type MouseEvent, type ReactNode } from 'react'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import {
  Button, IconCheckOutlineRegular, IconChecklistOutlineRegular, IconClockOutlineRegular, IconMailUnreadOutlineRegular, IconQueueOutlineRegular,
  IconScreenshotOutlineRegular, IconSlidersTwoOutlineRegular,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { useAsk } from './ask.tsx'
import type { AddRequest } from './composer.ts'
import type { NS } from './locales.ts'
import { methods, problems, requestFor, type Start, startIn, suits } from './start.ts'
import { stateAddress } from './training-state.ts'
import type { PendingInteractions } from './waiting.ts'
import css from './Starter.module.css'

type Copy = PropsLocale<typeof NS>

const icons = {
  support: IconQueueOutlineRegular,
  sorting: IconMailUnreadOutlineRegular,
  review: IconChecklistOutlineRegular,
  forecast: IconClockOutlineRegular,
  inspection: IconScreenshotOutlineRegular,
  device: IconSlidersTwoOutlineRegular,
} as const

interface StarterProps extends Copy {
  /** Choice whose request the composer holds unchanged. */
  chosen: Start | undefined
  addRequest: AddRequest
  /** Smaller form for the space above the composer. */
  compact?: boolean
}

/** @param props - what the composer already holds and how to change it. @returns the problems and the methods. Selecting one writes the request and sends nothing, selecting it again takes it back. */
export function Starter({ t, chosen, addRequest, compact = false }: StarterProps) {
  const { ask, notice } = useAsk(t, addRequest)
  const { problem, method } = chosen ?? {}
  const choose = (start: Start, takesBack: boolean) => ({ nativeEvent, detail }: MouseEvent) => {
    // The first click of a double click can move the choices, so the second may land on another one.
    if (detail > 1) return
    const mouse = nativeEvent instanceof PointerEvent && nativeEvent.pointerType === 'mouse'
    ask({ text: requestFor(t, start), replaces: chosen && requestFor(t, chosen), keepFocus: !mouse }, compact || takesBack)
  }
  // Pressing the mouse again would take focus from the composer for a click that does nothing.
  const holdFocus = (event: MouseEvent) => { if (event.detail > 1) event.preventDefault() }
  return <div className={css.starter} data-compact={compact || undefined} onMouseDown={holdFocus}>
    <Group title={t('startProblem')} hint={t(method ? 'startProblemCommon' : 'startProblemHint')} className={css.problems}>
      {problems.map(name => {
        const Icon = icons[name]
        return <Choice key={name} t={t} className={css.problem} chosen={name === problem} common={method && suits(name, method)}
          onClick={choose({ problem: name === problem ? undefined : name, method }, name === problem)}>
          <Icon size={16} />
          <span className={css.name}>{t(name)}</span>
          <span className={css.pain}>{t(`${name}Pain`)}</span>
        </Choice>
      })}
    </Group>
    <Group title={t('startMethod')} hint={t(problem ? 'startMethodCommon' : 'startMethodHint')} className={css.methods}>
      {methods.map(name => <Choice key={name} t={t} className={css.method} chosen={name === method} common={problem && suits(problem, name)}
        onClick={choose({ problem, method: name === method ? undefined : name }, name === method)}>
        <span className={css.have}>{t(`${name}Have`)}</span>
        <span className={css.way}>{t(name)} <small>{t(`${name}Terms`)}</small></span>
      </Choice>)}
    </Group>
    {notice}
  </div>
}

function Group({ title, hint, className, children }: { title: string; hint: string; className: string | undefined; children: ReactNode }) {
  const id = useId()
  return <div role="group" aria-labelledby={id} className={css.group}>
    <div className={css.heading}><span id={id}>{title}</span><small>{hint}</small></div>
    <div className={className}>{children}</div>
  </div>
}

/** One choice. `common` is set once the other group has a choice: whether the two are often used together. */
function Choice({ t, className, chosen, common, onClick, children }: Copy & {
  className: string | undefined; chosen: boolean; common: boolean | undefined; onClick(event: MouseEvent): void; children: ReactNode
}) {
  return <Button className={className} aria-pressed={chosen} data-common={common} onClick={onClick}>
    {children}
    <span className={css.mark}>{chosen ? <IconCheckOutlineRegular size={16} /> : common && t('startCommon')}</span>
  </Button>
}

/** The composer action and the signals that decide whether the choices fit. */
export interface StarterDockInjected {
  hooks: {
    mounted: ObservableSnapshot<SessionId | undefined>
    pending: PendingInteractions
    /** Conversations whose Playground is showing the choices. */
    offered: ObservableSnapshot<readonly SessionId[]>
  }
  addRequest: AddRequest
}

type Dock = PropsRuntime<'conversation.input.dock'> & Copy & InjectFace<StarterDockInjected>

/** @param props - live Session, native composer state and the composer action. @returns the choices above the composer of a new conversation until its first message is sent, unless its Playground is showing them. */
export function StarterDock({ t, sessionId, session, input, addRequest, useResource, useMounted, usePending, useOffered, useSessionRetainInfo }: Dock) {
  const mounted = useMounted(id => id === sessionId)
  const main = useSessionRetainInfo(info => (info?.retainedBy.mainView ?? 0) > 0)
  const pending = usePending(interactions => interactions.has(sessionId))
  const offered = useOffered(sessions => sessions.includes(sessionId))
  const { status, value } = useResource<'eidolon-state'>(stateAddress(sessionId))
  const visible = mounted && main && session.sessionId === sessionId && !session.subagent && !session.removed && session.openState === 'open'
  const untouched = session.blank && !session.promptAttempted && !session.running && !session.awaitingFirstTurn && !session.pendingSubmissions.length && !pending
  const ready = status === 'live' && value?.state === 'ready' && value.canTrain && value.revision === 0
  // They stay while the user writes, so the composer does not move under the caret.
  const editable = input.phase === 'plain' && !input.queue.length
  return visible && untouched && ready && editable && !offered ? <Starter t={t} chosen={startIn(t, input)} addRequest={addRequest} compact /> : null
}
