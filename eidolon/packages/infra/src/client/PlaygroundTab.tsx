/** The Playground beside the conversation: the list of trials, or the map of how they build on each other. */
import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Button, FailureNotice, IconRefreshOutlineRegular, IconThinkOutlineRegular, SegmentedTabs,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { PlaygroundLink } from '../shared/links.ts'
import type { TrainingSnapshot } from '../shared/training.ts'
import type { AddRequest } from './composer.ts'
import type { NS } from './locales.ts'
import { startIn } from './start.ts'
import { Starter } from './Starter.tsx'
import { snapshotAddress } from './training-snapshot.ts'
import { type FollowedState, stateAddress } from './training-state.ts'
import { TrialMap } from './TrialMap.tsx'
import { figuresFor, trialRows } from './trial-view.ts'
import { type Reading, TrialsView } from './TrialsView.tsx'
import { type PendingInteractions, waitingFor } from './waiting.ts'
import css from './Playground.module.css'

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    'eidolon-training': { readonly sessionId: SessionId; readonly link: PlaygroundLink }
  }
}

type Copy = PropsLocale<typeof NS>

/** Reads and composer edits. The tab cannot start, change or delete anything. */
export interface PlaygroundInjected {
  hooks: { pending: PendingInteractions }
  /** Reads the record of this conversation again. */
  refreshRecord(): void
  /** Reads the output or answers of a trial again. */
  refreshEvidence(address: string): void
  addRequest: AddRequest
  /** Says that the ways to begin are on screen here, so home need not repeat them. @returns takes it back. */
  offerStart(): () => void
}

type Props = PropsRuntime<'sidebar.right.pane.tab'> & Copy & InjectFace<PlaygroundInjected>
type View = 'list' | 'map'

/** @param props - dictionary bound by the title slot. @returns the icon and name of the tab. */
export function PlaygroundTitle({ t }: PropsRuntime<'sidebar.right.pane.tab.title'> & Copy) {
  return <><IconThinkOutlineRegular size={16} />{t('title')}</>
}

/** @param props - the active Session, its navigation and the injected actions. @returns the Playground of that Session, reading only while it is visible. */
export function PlaygroundTab(props: Props) {
  return <Playground key={props.sessionId} {...props} />
}

function Playground(props: Props) {
  const { sessionId, useTabInfo } = props
  const { tab: { visible, navigation: { params, revision } } } = useTabInfo()
  const requested = params && 'link' in params && params.sessionId === sessionId ? params.link : undefined
  const [place, move] = useState<{ revision: number; link: PlaygroundLink | undefined; view: View }>({ revision, link: requested, view: 'list' })
  // A link from chat opens the list. Showing the tab again leaves the reader where they were.
  if (place.revision !== revision) move({ revision, link: requested ?? place.link, view: requested ? 'list' : place.view })
  const [opened, change] = useState<ReadonlySet<string>>(new Set())
  const landed = useRef<PlaygroundLink>(undefined)
  const position = useRef(0)
  if (!visible) return null
  return <Followed {...props} view={place.view} link={place.link} position={position} reading={{ opened, change, landed }}
    show={(view, link) => { move({ revision, view, link: link ?? place.link }) }} />
}

type Placed = Props & {
  view: View; link: PlaygroundLink | undefined; reading: Reading; position: { current: number }
  show(view: View, link?: PlaygroundLink): void
}

function Followed(props: Placed) {
  const { t, sessionId, useResource, refreshRecord } = props
  const { status, value } = useResource<'eidolon-state'>(stateAddress(sessionId))
  if (status === 'loading') return <Waiting>{t('loading')}</Waiting>
  if (status !== 'live' || value?.state !== 'ready') return <Unreadable t={t} state={value?.state} retry={refreshRecord} />
  return <Recorded {...props} canTrain={value.canTrain} />
}

function Waiting({ children }: { children: ReactNode }) {
  return <div role="status" className={css.status}>{children}</div>
}

/** Says why nothing can be shown. A lost connection returns by itself, so it has no retry. */
function Unreadable({ t, state, retry }: Copy & { state: FollowedState['state'] | TrainingSnapshot['state'] | undefined; retry(): void }) {
  if (state === 'reconnecting' || state === 'disconnected') return <Waiting>{t(state)}</Waiting>
  const reason = state === 'forbidden' || state === 'mismatch' ? state : 'unavailable'
  return <FailureNotice message={t(reason)} onRetry={retry} retryLabel={t('retry')} />
}

function Recorded(props: Placed & { canTrain: boolean }) {
  const { t, sessionId, useResource, useSession, usePending, useInput, refreshRecord, refreshEvidence, addRequest, offerStart, canTrain, view, show, link, reading, position } = props
  const id = useId()
  const { status, value } = useResource<'eidolon-training'>(snapshotAddress(sessionId))
  const busy = useSession(state => state.running)
  const waiting = waitingFor(usePending(requests => requests.get(sessionId)))
  const chosen = useInput(input => startIn(t, input))
  const figures = useMemo(() => figuresFor(t('numberLocale')), [t])
  const snapshot = value?.state === 'ready' ? value : undefined
  const rows = useMemo(() => trialRows(snapshot?.trials ?? [], snapshot?.objective, waiting === 'trial'), [snapshot, waiting])
  const blank = !rows.length && !snapshot?.looks.length && !snapshot?.goal && !snapshot?.objective
  const starting = canTrain && !busy && !waiting && blank
  // While the record is being read the choices are about to appear. Announcing them already moves the composer once, together with the opening tab.
  const offers = starting && (!!snapshot || status === 'loading')
  useLayoutEffect(() => offers ? offerStart() : undefined, [offers, offerStart])
  const restore = useCallback((node: HTMLElement | null) => { if (node) node.scrollTop = position.current }, [position])
  if (!snapshot) return status === 'loading' ? <Waiting>{t('loading')}</Waiting> : <Unreadable t={t} state={value?.state} retry={refreshRecord} />
  const related = rows.length > 1 && rows.some(({ parent, uses }) => parent || uses.length)
  const shown = related ? view : 'list'
  const pane = (name: View) => ({ id: id + name + '-panel', ...related && { role: 'tabpanel', 'aria-labelledby': id + name } })
  const tab = (name: View) => ({ value: name, id: id + name, panelId: id + name + '-panel', label: t(name === 'list' ? 'viewList' : 'viewMap') })
  return <div className={css.panel}>
    <div className={css.bar}>
      {related && <SegmentedTabs size="sm" items={[tab('list'), tab('map')]} label={t('views')} value={shown} onChange={next => { show(next) }} />}
      <Button size="sm" className={css.refresh} icon={<IconRefreshOutlineRegular size={15} />} aria-label={t('refresh')} title={t('refresh')} onClick={refreshRecord} />
    </div>
    {status === 'failed' && <FailureNotice role="status" message={t('stale')} retryLabel={t('retry')} onRetry={refreshRecord} />}
    {shown === 'map' ? <div {...pane('map')} className={css.map}>
      <TrialMap t={t} rows={rows} objective={snapshot.objective} figures={figures} choose={({ id: trial, version }) => { show('list', { trial: { id: trial, version } }) }} />
    </div> : <div {...pane('list')} className={css.list} ref={restore} onScroll={event => { position.current = event.currentTarget.scrollTop }}>
      {blank ? <div className={css.empty}>
        <h2>{t('emptyTitle')}</h2>
        <p>{t(canTrain ? 'emptyHint' : 'emptyUnavailable')}</p>
        {starting && <Starter t={t} chosen={chosen} addRequest={addRequest} />}
      </div> : <TrialsView t={t} snapshot={snapshot} rows={rows} figures={figures} sessionId={sessionId} useResource={useResource}
        refresh={refreshEvidence} addRequest={addRequest} busy={busy} waiting={waiting} link={link} reading={reading} />}
    </div>}
  </div>
}
