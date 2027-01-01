/** Ways into the Playground from the home screen, the conversation header and the first result. */
import { useEffect, useRef } from 'react'
import { Button, IconThinkOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'
import { stateAddress } from './training-state.ts'
import css from './Starter.module.css'

type Copy = PropsLocale<typeof NS>

/** Navigation only. */
export interface LauncherInjected { openPlayground(): void }

/** @param props - navigation of the active Session. @returns the button among the home options. */
export function HomeLauncher(props: PropsRuntime<'conversation.hero.options'> & Copy & InjectFace<LauncherInjected>) {
  return <Launcher {...props} side="top" />
}

/** @param props - navigation of the active Session. @returns the header button. It stays even before anything is recorded or when a read fails. */
export function HeaderLauncher(props: PropsRuntime<'conversation.session.header.utilities'> & Copy & InjectFace<LauncherInjected>) {
  return <Launcher {...props} side="bottom" />
}

function Launcher({ t, openPlayground, side }: Copy & LauncherInjected & { side: 'top' | 'bottom' }) {
  return <Tooltip label={t('openPlayground')} side={side} portal>
    <Button className={css.launcher} size="sm" aria-label={t('openPlayground')} onClick={openPlayground}
      icon={<IconThinkOutlineRegular size={16} />} />
  </Tooltip>
}

/** Opens the Playground beside the conversation. */
export interface FirstResultInjected { revealFirstResult(): void }

/** @param props - Session of the resident composer. @returns nothing. The first publication of a conversation that is on screen opens the Playground once. */
export function FirstResult({ sessionId, useResource, revealFirstResult }: PropsRuntime<'conversation.input.overlay'> & InjectFace<FirstResultInjected>) {
  const { status, value } = useResource<'eidolon-state'>(stateAddress(sessionId))
  const revision = status === 'live' && value?.state === 'ready' ? value.revision : undefined
  const empty = useRef<SessionId>(undefined)
  useEffect(() => {
    // A conversation that already has results stays as the user left it.
    const first = empty.current === sessionId && revision
    if (revision !== undefined) empty.current = revision ? undefined : sessionId
    if (first) revealFirstResult()
  }, [revision, sessionId, revealFirstResult])
  return null
}
