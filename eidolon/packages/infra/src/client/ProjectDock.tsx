/** Display the destination of the current message independently of sidebar navigation. */
import { useState } from 'react'
import {
  Button, IconChevronDownOutlineRegular, IconFolderOpenOutlineRegular, IconPlusOutlineRegular, Menu,
} from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import { proposalMention } from '../shared/artifacts.ts'
import { parseProjectTarget, projectReference } from '../shared/project-target.ts'
import type { PlaygroundProject } from '../shared/training.ts'
import { draftTarget, recalledContext, referenceLength, type PrepareDraft } from './draft.ts'
import { ordinaryDraft, restoredNeedsChoice, type ProjectDefaults } from './defaults.ts'
import type { NS } from './locales.ts'
import { directoryAddress } from './projects.ts'
import css from './Chat.module.css'

type Props = PropsRuntime<'conversation.input.dock'> & PropsLocale<typeof NS>
  & InjectFace<{ prepareDraft: PrepareDraft } & ReturnType<ProjectDefaults['dock']>>

/**
 * @param props - active composer and its permission-filtered project directory.
 * @returns a one-click target for a single linked project or a picker for several.
 */
export function ProjectDock({ useInput, useResource, sessionId, useProjectChoice, ...props }: Props) {
  const marker = useInput(input => draftTarget(input.draft))
  const eligible = useInput(ordinaryDraft)
  const revision = useInput(input => !!proposalMention(input.draft)?.revise)
  const choice = useProjectChoice(state => state)
  const directory = useResource<'eidolon-projects'>(directoryAddress(sessionId))
  const { status, value } = directory
  const projects = status === 'live' && value?.state === 'ready'
    ? value.projects.filter(row => !row.archived && row.linkedSessionIds.includes(sessionId)) : []
  const first = projects[0]
  const implicit = eligible && first && projects.length === 1
    && (choice === 'empty' || (typeof choice === 'object' && choice.reference === projectReference(first)))
  const stale = eligible && typeof choice === 'object' && !implicit
  const restored = eligible && choice === 'restored' && restoredNeedsChoice(sessionId, directory)
  if (revision) return <div className={css.dock}>{props.t('proposalRequestDock')}</div>
  if (marker === undefined && !projects.length && !stale && !restored) return null
  return <Picker key={JSON.stringify([sessionId, marker])} {...props} useInput={useInput}
    projects={projects} marker={marker} loading={status === 'loading'} implicit={!!implicit} stale={stale} restored={restored} />
}

function Picker({ projects, marker, loading, useInput, inputActions, prepareDraft, t, discuss, implicit, stale, restored }:
  Pick<Props, 'useInput' | 'inputActions' | 'prepareDraft' | 't' | 'discuss'> & {
    projects: readonly PlaygroundProject[]
    marker: string | undefined
    loading: boolean
    implicit: boolean
    stale: boolean
    restored: boolean
  }) {
  const [open, show] = useState(false)
  const [failed, warn] = useState(false)
  const phase = useInput(input => input.phase)
  const recalled = useInput(input => marker ? recalledContext(input) : undefined)
  const end = useInput(input => recalled === undefined ? referenceLength(input) : input.draft.length)
  const revision = useInput(input => end ? input.draftRev : 0)
  const target = projects.find(row => projectReference(row) === marker)
  const id = marker && parseProjectTarget(marker)?.id
  const updated = !target && id && projects.find(row => row.projectId === id)
  const disabled = phase !== 'plain'
  const choose = (project: PlaygroundProject) => {
    const result = prepareDraft('', undefined, project)
    warn(typeof result === 'string' || result.confirm() !== 'added')
  }
  const [first] = projects
  const label = (project: PlaygroundProject) => projects.some(other => other !== project && other.title === project.title)
    ? project.title + ' · ' + project.projectId.slice(0, 8) : project.title
  return <div className={css.dock}>
    <IconFolderOpenOutlineRegular size={14} />
    {implicit && first && <span className={css.name} title={first.title}>{t('autoProject', { title: first.title })}</span>}
    {stale && <span role="status" className={css.warning}>{t(loading ? 'checkingTarget' : 'targetExpired')}</span>}
    {restored && <span role="status">{t(loading ? 'checkingTarget' : 'restoredChoice')}</span>}
    {!implicit && marker === undefined && first && <>
      {!stale && !restored && <span>{t('discussOnly')}</span>}
      {projects.length === 1
        ? <Button size="sm" variant="outline" disabled={disabled} icon={<IconPlusOutlineRegular size={14} />}
          onClick={() => { choose(first) }}>
          <span className={css.name}>{t('useProject', { title: label(first) })}</span>
        </Button>
        : <Menu portal autoFocus compact open={open} onClose={() => { show(false) }}
          items={projects.map(project => ({ id: project.projectId, label: label(project) }))}
          onSelect={selected => {
            show(false)
            const project = projects.find(row => row.projectId === selected)
            if (project) choose(project)
          }}
          anchor={<Button size="sm" variant="outline" disabled={disabled} aria-expanded={open} aria-haspopup="menu"
            onClick={() => { show(!open) }}>{t('chooseProject')}<IconChevronDownOutlineRegular size={14} /></Button>} />}
    </>}
    {(implicit || stale || restored) && <Button size="sm" variant="outline" disabled={disabled} onClick={discuss}>{t('discussOnce')}</Button>}
    {target && <span className={css.name}>{t('draftDestination', { title: label(target) })}</span>}
    {marker !== undefined && !target && <span role="status" className={css.warning}>
      {t(loading ? 'checkingTarget' : 'targetExpired')}
    </span>}
    {updated && end > 0 && <Button size="sm" variant="outline" disabled={disabled} onClick={() => { choose(updated) }}>
      {t('useRevision', { revision: updated.revision })}
    </Button>}
    {end > 0 && <Button size="sm" variant="outline" disabled={disabled} onClick={() => {
      const removed = inputActions.insertText('', { start: recalled ?? 0, end, draftRev: revision })
      if (removed) discuss()
      warn(!removed)
    }}>{t('returnToDiscussion')}</Button>}
    {failed && <span role="status" className={css.warning}>{t('draftBlocked')}</span>}
  </div>
}
