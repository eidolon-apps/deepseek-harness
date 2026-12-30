/** Conversation inputs and navigation. All commands leave submission to the user. */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import {
  Button, FailureNotice, IconListPenOutlineRegular, IconThinkOutlineRegular,
  IconLayersOutlineRegular, Modal, Toast, Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { stateAddress } from './training-state.ts'
import { AssetPicker, type AssetActions } from './Assets.tsx'
import type { ExplorationAction, ExplorationEdit } from './exploration-draft.ts'
import type { ExplorationAxis } from '../shared/exploration-catalog.ts'
import { ExplorationDialog } from './Exploration.tsx'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import css from './TrainingTab.module.css'
import starter from './Starter.module.css'

type Copy = PropsLocale<typeof NS>
type Draft = ReturnType<PrepareDraft>
type Home = PropsRuntime<'conversation.hero.options'>

/** @param props - DSH home layer. @returns a layout-neutral frame that leaves workspace setup visible. */
export function HomeFrame({ hero, children }: PropsRuntime<'conversation.hero.frame'> & { children: ReactNode }) {
  return <div className={hero ? starter.home : starter.frame}>{children}</div>
}

export interface ExploreActions extends ExplorationAction {
  prepareDraft: PrepareDraft
}

/** @param props - active main Session. @returns two ways to explore the same editable draft. */
export function ExploreMenu({ t, beginExploration, prepareDraft }: Copy & ExploreActions) {
  const { explore, dialog, draft, report } = useExplorer(t, prepareDraft, beginExploration)
  return <>
    <Button size="sm" aria-haspopup="dialog" icon={<IconListPenOutlineRegular size={15} />}
      onClick={() => { explore('scenario') }}>{t('explore')}</Button>
    {dialog}
    <DraftReview t={t} draft={draft} report={report} inChat />
  </>
}

/** Home and board use the same receiving editor as the native composer commands. */
export interface PlaygroundNavigation {
  openPlayground(): void
  chooseAsset(): void
}

/** @param props - home options. @returns shortcuts without requiring a training mode. */
export function HomeOptions(props: Home & Copy & InjectFace<ExploreActions & PlaygroundNavigation>) {
  const { sessionId, useResource, t } = props
  const { status, value } = useResource<'eidolon-playgrounds'>(stateAddress(sessionId))
  return <div className={starter.shortcuts}>
    <PlaygroundLauncher t={t} openPlayground={props.openPlayground} side="top" />
    {status === 'live' && value?.state === 'ready' && value.canTrain && <>
      <Tooltip label={t('reuseDescription')} side="top">
        <Button size="sm" aria-haspopup="dialog" icon={<IconLayersOutlineRegular size={15} />} onClick={props.chooseAsset}>{t('reuse')}</Button>
      </Tooltip>
      <ExploreMenu key={sessionId} t={t} prepareDraft={props.prepareDraft} beginExploration={props.beginExploration} />
    </>}
  </div>
}

/** @param props - header utility. @returns a stable route even before a record exists or when a read fails. */
export function PlaygroundButton({ t, openPlayground }:
  PropsRuntime<'conversation.session.header.utilities'> & Copy & InjectFace<Pick<PlaygroundNavigation, 'openPlayground'>>) {
  return <PlaygroundLauncher t={t} openPlayground={openPlayground} side="bottom" />
}

function PlaygroundLauncher({ t, openPlayground, side }: Copy & Pick<PlaygroundNavigation, 'openPlayground'> & { side: 'top' | 'bottom' }) {
  return <Tooltip label={t('openPlayground')} side={side} portal>
    <Button className={starter.launcher} size="sm" aria-label={t('openPlayground')} onClick={openPlayground}
      icon={<IconThinkOutlineRegular size={16} />} />
  </Tooltip>
}

export interface ComposerCommand {
  sessionId: SessionId
  action: 'assets' | 'explore'
}
export interface OverlayActions extends AssetActions, ExploreActions {
  hooks: { trainingCommand: ObservableSnapshot<ComposerCommand | undefined> }
  dismiss(command: ComposerCommand): void
  revealFirstResult(): void
}

type Overlay = PropsRuntime<'conversation.input.overlay'> & Copy & InjectFace<OverlayActions>

/** @param props - resident composer overlay. @returns a dialog only for the requesting Session. */
export function ComposerOverlay(props: Overlay) {
  const { sessionId, t, useResource, useTrainingCommand, dismiss, addAsset, revealFirstResult } = props
  const command = useTrainingCommand(state => state?.sessionId === sessionId ? state : undefined)
  const { status, value } = useResource<'eidolon-playgrounds'>(stateAddress(sessionId))
  const record = status === 'live' && value?.state === 'ready' ? value : undefined
  const previousEmpty = useRef<SessionId | undefined>(undefined)
  useEffect(() => {
    const first = previousEmpty.current === sessionId && record && record.head.revision > 0
    previousEmpty.current = record && !record.hasContent ? sessionId : undefined
    if (first) revealFirstResult()
  }, [record, sessionId, revealFirstResult])
  const { explore, dialog, draft, report } = useExplorer(t, props.prepareDraft, props.beginExploration)
  useEffect(() => {
    if (command?.action === 'explore') {
      dismiss(command)
      explore('scenario')
    }
  }, [command, dismiss, explore])
  return <>
    {command?.action === 'assets' && <AssetPicker key={sessionId} t={t} sessionId={sessionId} useResource={useResource}
      addAsset={addAsset} sourceTitle={props.sourceTitle} close={() => { dismiss(command) }} />}
    {dialog}
    <DraftReview t={t} draft={draft} report={report} inChat />
  </>
}

/**
 * Show the readable reference and editable request. Cancelling never calls the editor.
 * @param props - prepared edit or the outcome of applying it.
 * @returns a confirmation dialog, a transient success notice or actionable feedback.
 */
export function DraftReview({ t, draft, report, inChat }: Copy & {
  draft: Draft | undefined
  report(value: Draft | undefined): void
  inChat?: boolean
}) {
  const dismiss = () => { report(undefined) }
  if (!draft || (inChat && draft === 'added')) return null
  if (draft === 'added') return <Toast tone="success" text={t(draft)} onDone={dismiss} />
  if (typeof draft === 'string') {
    if (inChat) return <Modal open title={t('draftPreview')} closeLabel={t('cancel')} onClose={dismiss}>
      {t(draft)}
    </Modal>
    if (draft === 'draftBlocked' || draft === 'finishDiscussion') return <FailureNotice message={t(draft)} />
    return <div role="status" className={css.label}>{t(draft)}</div>
  }
  let description = t('appendHint')
  if (draft.reference) description = t('referenceDraftHint')
  else if (draft.sourceTitle) description = t('quoteSource', { title: draft.sourceTitle })
  return <Modal open title={t('draftPreview')}
    description={draft.proposalRevision ? t('proposalDraftHint') : description} closeLabel={t('cancel')} onClose={dismiss}
    footer={<>
      <Button data-modal-autofocus onClick={dismiss}>{t('cancel')}</Button>
      <Button variant="primary" onClick={() => { report(draft.confirm()) }}>{t('append')}</Button>
    </>}>
    {(draft.reference || draft.prompt) && <div className={css.prompt}>
      {draft.reference && <div className={css.label}>{draft.reference}</div>}
      {draft.reportSummary && <div>{draft.reportSummary}</div>}
      {draft.prompt}
    </div>}
  </Modal>
}

function useExplorer(t: Copy['t'], prepareDraft: PrepareDraft, begin: ExplorationAction['beginExploration']) {
  const [active, show] = useState<{ axis: ExplorationAxis; edit: ExplorationEdit }>()
  const [draft, report] = useState<Draft>()
  const explore = (axis: ExplorationAxis) => {
    const edit = begin()
    if (edit) show({ axis, edit })
    else report('draftBlocked')
  }
  const close = () => { show(undefined) }
  const dialog = active && <ExplorationDialog initial={active.axis} previous={active.edit.previous} editor={active.edit.proposal} t={t} close={close}
    append={(choices, text) => {
      close()
      report(active.edit.append(choices, text, prepareDraft))
    }} />
  return { dialog, explore, draft, report }
}
