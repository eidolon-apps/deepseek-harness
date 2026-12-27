/** A saved card always edits or cites its own version, regardless of the project currently in view. */
import { useState } from 'react'
import { Button, IconBranchOutlineRegular, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ProposalSource, ProposalVersionId, SavedProposal } from '../shared/board.ts'
import { latestProposal } from '../shared/revision.ts'
import type { PrepareDraft } from './draft.ts'
import type { ExplorationAction, ProposalEditor } from './exploration-draft.ts'
import { ExplorationDialog } from './Exploration.tsx'
import { DraftReview } from './Playground.tsx'
import { choiceLabel, fields, proposalOrigin } from './ProposalReference.ts'
import type { NS } from './locales.ts'
import css from './Exploration.module.css'
import tab from './TrainingTab.module.css'

type Props = PropsLocale<typeof NS> & ExplorationAction & { prepareDraft: PrepareDraft }

function BranchButton({ t, onClick }: PropsLocale<typeof NS> & { onClick(): void }) {
  return <Tooltip portal side="top" label={t('proposalBranch')}>
    <Button className={css.branch} size="sm" icon={<IconBranchOutlineRegular />} aria-label={t('proposalBranch')} onClick={onClick} />
  </Tooltip>
}

/** @param props - an authorized local version and its visible siblings.
 * @returns the fixed choices, available revisions and an explicit quote preview.
 */
export function ProposalControls({ t, version, versions, beginExploration, onEdit }: Props & {
  version: SavedProposal
  versions: readonly SavedProposal[]
  onEdit?(versionId: ProposalVersionId | undefined): void
}) {
  const [editing, edit] = useState<{ editor: ProposalEditor; fork: boolean; base: SavedProposal }>()
  const [draft, report] = useState<ReturnType<PrepareDraft>>()
  const latest = latestProposal(versions, version)
  const origin = versions.find(row => row.versionId === version.derivedFrom)
  const open = (fork: boolean) => {
    const editor = beginExploration()?.proposal
    if (!editor) return report('draftBlocked')
    onEdit?.(version.versionId)
    edit({ editor, fork, base: version })
  }
  return <div className={css.proposal}>
    <div className={css.proposalDetails}>
      <div className={css.choices}>
        {fields.filter(key => version.choices[key]).map(key => <div key={key} className={css.change}>
          <span className={tab.label}>{t(key)}</span>
          <span>{choiceLabel(t, version.choices, key)}
            {version.choices.locked?.some(field => field === key) && ' · ' + t('proposalLock')}</span>
        </div>)}
      </div>
      {version.source?.target && <span className={tab.label}>{proposalOrigin(t, version.source.target)}</span>}
      <span className={tab.label}>{t('proposalLocal')}{origin && ' · ' + t('proposalDerived', { version: origin.revision })}</span>
    </div>
    <div className={tab.actions}>
      {latest === version && <Button size="sm" variant="outline" onClick={() => {
        report(beginExploration()?.proposal?.cite(t, version, true) ?? 'draftBlocked')
      }}>{t('proposalAsk')}</Button>}
      <Button size="sm" variant="outline" onClick={() => {
        report(beginExploration()?.proposal?.cite(t, version) ?? 'draftBlocked')
      }}>{t('proposalCite')}</Button>
      {latest === version && <Button size="sm" onClick={() => { open(false) }}>{t('proposalEdit')}</Button>}
      <BranchButton t={t} onClick={() => { open(true) }} />
    </div>
    {editing && <ExplorationDialog t={t} initial="method" previous={editing.base.choices} base={editing.base} latest={latest}
      source={editing.base.source} editor={editing.editor} fork={editing.fork} close={() => {
        onEdit?.(undefined)
        edit(undefined)
      }} />}
    <DraftReview t={t} draft={draft} report={report} />
  </div>
}

/** @param props - fixed project commit retained for an independent proposal.
 * @returns a method chooser that never changes the source project.
 */
export function ProposalFromSource({ t, source, goal, beginExploration }: Props & {
  source: ProposalSource
  goal?: string | undefined
}) {
  const [editing, edit] = useState<{ editor: ProposalEditor; source: ProposalSource }>()
  const [blocked, block] = useState(false)
  return <>
    <BranchButton t={t} onClick={() => {
      const editor = beginExploration()?.proposal
      block(!editor)
      if (editor) edit({ editor, source })
    }} />
    {blocked && <span role="alert">{t('draftBlocked')}</span>}
    {editing && <ExplorationDialog t={t} initial="method" previous={goal ? { goal } : {}}
      source={editing.source} editor={editing.editor} close={() => { edit(undefined) }} />}
  </>
}
