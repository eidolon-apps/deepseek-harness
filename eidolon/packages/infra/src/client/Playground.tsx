/** Session hero and Playground share six optional, editable starting points. */
import { useId, useRef, useState } from 'react'
import {
  Button, FailureNotice, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconCodeOutlineRegular,
  IconCompareSplitOutlineRegular, IconFolderOpenOutlineRegular, IconGaugeOutlineRegular, IconLayersOutlineRegular,
  IconListPenOutlineRegular, IconPlayOutlineRegular, Menu, Modal,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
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
export interface HeroActions {
  prepareDraft: PrepareDraft
  openWorkspace(): void
}

type HeroProps = PropsRuntime<'conversation.hero.options'> & Copy & InjectFace<HeroActions>

/**
 * Show one compact menu in the existing workspace row.
 * @param props - Session-bound draft and sidebar actions.
 * @returns the optional starter, without an eager project read.
 */
export function TrainingHero({ t, prepareDraft, openWorkspace }: HeroProps) {
  return <StartMenu t={t} prepareDraft={prepareDraft} openWorkspace={openWorkspace} />
}

/**
 * Offer the same starts on an existing project without replacing its current selection.
 * @param props - the hero alone supplies a link to the workspace.
 * @returns a keyboard-accessible action menu and any required draft review.
 */
export function StartMenu({ t, prepareDraft, openWorkspace }: StartProps & { openWorkspace?: () => void }) {
  const [open, show] = useState(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const [draft, report] = useState<Draft>()
  const rows = intents.map(([id, , , Icon]) => ({ id, label: t(id), icon: <Icon size={14} /> }))
  return <>
    <Menu portal autoFocus open={open} onClose={() => { show(false) }}
      items={rows} footer={openWorkspace ? [
        { id: 'workspace', label: t('openPlayground'), icon: <IconFolderOpenOutlineRegular size={14} /> },
      ] : []}
      onSelect={id => {
        show(false)
        if (id === 'workspace') return openWorkspace?.()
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
    if (draft === 'draftBlocked' || draft === 'targetConflict' || draft === 'targetOnly') return <FailureNotice message={t(draft)} />
    return <div role="status" className={css.label}>{t(draft)}</div>
  }
  return <Modal open title={t(draft.replacing ? 'replaceTarget' : 'draftPreview')}
    description={draft.destination ? t('destinationHint', { title: draft.destination }) : t('appendHint')} closeLabel={t('cancel')} onClose={cancel}
    footer={<>
      <Button data-modal-autofocus onClick={cancel}>{t('cancel')}</Button>
      <Button variant="primary" onClick={() => { report(draft.confirm()) }}>{t(draft.replacing ? 'replaceTarget' : draft.destination ? 'chooseTarget' : 'append')}</Button>
    </>}>
    {draft.prompt && <div className={css.prompt}>{draft.prompt}</div>}
    {draft.marker && <details className={css.details}>
      <summary>{t('referenceDetails')}</summary>
      <div className={css.prompt}>{draft.marker}</div>
    </details>}
  </Modal>
}

/**
 * Explain the outcome of each starting point on an empty project.
 * @param props - the same local edit as the hero.
 * @returns six choices with no implicit method or model.
 */
export function Starters({ t, prepareDraft }: StartProps) {
  const [draft, report] = useState<Draft>()
  return <section className={css.group}>
    <div className={css.label}>{t('emptyHint')}</div>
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

const fields = [
  ['scenario', ['extraction', 'classification', 'retrieval', 'generation', 'forecast', 'audio', 'vision', 'decision']],
  ['method', ['rules', 'retrievalPrompt', 'sft', 'dpo', 'distillation']],
  ['updates', ['full', 'lora', 'qlora']],
  ['baseModel', []],
  ['materials', []],
] as const

/**
 * Let users add constraints in their own terms. Suggestions do not assert site capabilities.
 * @param props - optional constraints belong only to the local message draft.
 * @returns a collapsed set of editable preferences.
 */
export function Preferences({ t, prepareDraft }: StartProps) {
  const id = useId()
  const [values, edit] = useState<Partial<Record<typeof fields[number][0], string>>>({})
  const [draft, report] = useState<Draft>()
  const lines = fields.flatMap(([key]) => {
    const value = values[key]?.trim()
    return value ? [t('preference', { label: t(key), value })] : []
  })
  return <details className={css.details}>
    <summary>{t('preferences')}</summary>
    <div className={css.form}>
      <div className={css.label}>{t('preferenceHint')}</div>
      {fields.map(([key, suggestions]) => <label key={key} className={css.editor}>
        {t(key)}
        <input value={values[key] ?? ''} list={suggestions.length ? id + key : undefined} autoComplete="off"
          placeholder={t(suggestions.length ? 'searchOrType' : 'optional')}
          onChange={event => { edit({ ...values, [key]: event.currentTarget.value }); report(undefined) }} />
        {suggestions.length > 0 && <datalist id={id + key}>
          {suggestions.map(name => <option key={name} value={t(name)} />)}
        </datalist>}
      </label>)}
      <div><Button size="sm" variant="outline" disabled={!lines.length}
        onClick={() => { report(prepareDraft([t('preferencePrompt'), ...lines].join('\n'))) }}>{t('addPreferences')}</Button></div>
      <DraftReview t={t} draft={draft} report={report} />
    </div>
  </details>
}
