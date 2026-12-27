/** Session hero and Playground share six optional, editable starting points. */
import { useRef, useState } from 'react'
import {
  Button, FailureNotice, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconCodeOutlineRegular,
  IconCompareSplitOutlineRegular, IconFolderOpenOutlineRegular, IconGaugeOutlineRegular, IconLayersOutlineRegular,
  IconListPenOutlineRegular, IconPlayOutlineRegular, Menu, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ExplorationAction, ExplorationEdit } from './exploration-draft.ts'
import type { ExplorationAxis } from '../shared/exploration-catalog.ts'
import { ExplorationDialog } from './Exploration.tsx'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import css from './TrainingTab.module.css'

type Copy = PropsLocale<typeof NS>
type Draft = ReturnType<PrepareDraft>
type StartProps = Copy & { prepareDraft: PrepareDraft }
const intents = [
  ['define', 'defineHint', 'definePrompt', IconListPenOutlineRegular],
  ['prepare', 'prepareHint', 'preparePrompt', IconLayersOutlineRegular],
  ['compare', 'compareHint', 'comparePrompt', IconCompareSplitOutlineRegular],
  ['improve', 'improveHint', 'improvePrompt', IconGaugeOutlineRegular],
  ['reproduce', 'reproduceHint', 'reproducePrompt', IconCodeOutlineRegular],
  ['deliver', 'deliverHint', 'deliverPrompt', IconPlayOutlineRegular],
] as const

/** Browser-only edits available in a bound hero. */
export interface HeroActions extends ExplorationAction {
  prepareDraft: PrepareDraft
  openWorkspace(): void
}

type HeroProps = PropsRuntime<'conversation.hero.options'> & Copy & InjectFace<HeroActions>

/**
 * Show one compact menu in the existing workspace row.
 * @param props - Session-bound draft and sidebar actions.
 * @returns the optional starter, without an eager project read.
 */
export function TrainingHero({ sessionId, t, prepareDraft, beginExploration, openWorkspace }: HeroProps) {
  return <StartMenu key={sessionId} t={t} prepareDraft={prepareDraft} beginExploration={beginExploration} openWorkspace={openWorkspace} />
}

/**
 * Offer the same starts on an existing project without replacing its current selection.
 * @param props - the hero alone supplies a link to the workspace.
 * @returns a keyboard-accessible action menu and any required draft review.
 */
export function StartMenu({ t, prepareDraft, openWorkspace, beginExploration }:
  StartProps & Partial<ExplorationAction> & { openWorkspace?: () => void }) {
  const [open, show] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const { explore, dialog, draft, report } = useExplorer(t, prepareDraft, beginExploration)
  const rows = intents.map(([id, , , Icon]) => ({ id, label: t(id), icon: <Icon size={14} /> }))
  const entries = openWorkspace ? [
    { id: 'scenario', label: t('exploreScenario'), icon: <IconLayersOutlineRegular size={14} /> },
    { id: 'method', label: t('exploreMethod'), icon: <IconGaugeOutlineRegular size={14} /> },
  ] : []
  return <>
    <Menu portal autoFocus open={open} onClose={() => { show(false) }}
      items={[...entries, ...rows]} footer={openWorkspace ? [
        { id: 'workspace', label: t('openPlayground'), icon: <IconFolderOpenOutlineRegular size={14} /> },
      ] : []}
      onSelect={id => {
        show(false)
        if (id === 'workspace') return openWorkspace?.()
        if (id === 'scenario' || id === 'method') return explore(id)
        const intent = intents.find(([key]) => key === id)
        if (!intent) return
        const outcome = prepareDraft(t(intent[2]))
        if (outcome !== 'added') anchor.current?.focus({ preventScroll: true })
        report(outcome)
      }}
      anchor={<Button ref={anchor} size="sm" className={css.trigger} aria-expanded={open} aria-haspopup="menu"
        icon={<IconGaugeOutlineRegular size={16} />} onClick={() => { show(!open) }}>
        {t(openWorkspace ? 'start' : 'newGoal')}<IconChevronDownOutlineRegular size={14} />
      </Button>} />
    {dialog}
    <DraftReview t={t} draft={draft} report={report} inHero={!!openWorkspace} />
  </>
}

/**
 * Show exactly what will be added. Cancelling never calls the editor.
 * @param props - prepared edit or the outcome of applying it.
 * @returns the shared modal for confirmation, or an inline outcome.
 */
export function DraftReview({ t, draft, report, inHero }: Copy & {
  draft: Draft | undefined
  report(value: Draft | undefined): void
  inHero?: boolean
}) {
  const cancel = () => { report(undefined) }
  if (!draft || (inHero && draft === 'added')) return null
  if (typeof draft === 'string') {
    if (inHero) return <Modal open title={t('draftPreview')} closeLabel={t('cancel')} onClose={cancel}>
      {t(draft)}
    </Modal>
    if (draft === 'draftBlocked' || draft === 'targetConflict' || draft === 'targetOnly' || draft === 'finishDiscussion') return <FailureNotice message={t(draft)} />
    return <div role="status" className={css.label}>{t(draft)}</div>
  }
  let description = t('appendHint')
  if (draft.destination) description = t('destinationHint', { title: draft.destination })
  if (draft.sourceTitle) description = t('quoteSource', { title: draft.sourceTitle })
  let confirmation = t('append')
  if (draft.destination && !draft.prompt) confirmation = t('chooseTarget')
  if (draft.replacing) confirmation = t('replaceTarget')
  return <Modal open title={t(draft.replacing ? 'replaceTarget' : 'draftPreview')}
    description={draft.proposalRevision ? t('proposalDraftHint') : description} closeLabel={t('cancel')} onClose={cancel}
    footer={<>
      <Button data-modal-autofocus onClick={cancel}>{t('cancel')}</Button>
      <Button variant="primary" onClick={() => { report(draft.confirm()) }}>{confirmation}</Button>
    </>}>
    {draft.prompt && <div className={css.prompt}>{draft.prompt}</div>}
    {(draft.marker || draft.quoteDetails) && <details className={css.details}>
      <summary>{t(draft.marker ? 'referenceDetails' : 'quoteDetails')}</summary>
      <div className={css.prompt}>{draft.marker ?? draft.quoteDetails}</div>
    </details>}
  </Modal>
}

/** A starter mirrors project selection in the composer, independent of sidebar navigation. */
export type StarterHint = 'defaultHint' | 'chooseHint' | 'selectedHint' | 'switchHint'

/**
 * Explain the outcome of each starting point on an empty project.
 * @param props - the same local edit as the hero.
 * @returns six choices with no implicit method or model.
 */
export function Starters({ t, prepareDraft, hint = 'emptyHint' }: StartProps & {
  hint?: 'discussHint' | 'emptyHint' | StarterHint
}) {
  const [draft, report] = useState<Draft>()
  return <section className={css.group}>
    <div className={css.label}>{t(hint)}</div>
    <div className={css.choices}>
      {intents.map(([key, hint, prompt, Icon]) => <Button key={key} className={css.choice}
        onClick={() => { report(prepareDraft(t(prompt))) }}>
        <Icon size={18} />
        <span className={css.choiceText}>
          <span className={css.heading}>{t(key)}</span>
          <span className={css.label}>{t(hint)}</span>
        </span>
        <IconChevronRightOutlineRegular size={16} />
      </Button>)}
    </div>
    <DraftReview t={t} draft={draft} report={report} />
  </section>
}

function useExplorer(t: Copy['t'], prepareDraft: PrepareDraft, begin: ExplorationAction['beginExploration'] | undefined) {
  const [active, show] = useState<{ axis: ExplorationAxis; edit: ExplorationEdit }>()
  const [draft, report] = useState<Draft>()
  const explore = (axis: ExplorationAxis) => {
    const edit = begin?.()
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

/**
 * @param props - the sidebar’s draft command and translated labels.
 * @returns both entry points to the same conversation preferences.
 */
export function Preferences({ t, prepareDraft, beginExploration }: StartProps & ExplorationAction) {
  const { explore, dialog, draft, report } = useExplorer(t, prepareDraft, beginExploration)
  return <section className={css.group} aria-label={t('preferences')}>
    <div className={css.actions}>
      <Button size="sm" variant="outline" aria-haspopup="dialog" onClick={() => { explore('scenario') }}>
        {t('exploreScenario')}
      </Button>
      <Button size="sm" variant="outline" aria-haspopup="dialog" onClick={() => { explore('method') }}>
        {t('exploreMethod')}
      </Button>
    </div>
    {dialog}
    <DraftReview t={t} draft={draft} report={report} />
  </section>
}
