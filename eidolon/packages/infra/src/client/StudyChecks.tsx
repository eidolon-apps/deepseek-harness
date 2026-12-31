/** Published checks and message locations in one authorized study. */
import { Button, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ArtifactCitation, ArtifactKind, ArtifactOccurrence } from '../shared/artifacts.ts'
import { researchKey } from '../shared/research.ts'
import type { EidolonPlan, EidolonWorkItem, PlaygroundHistory, ResearchObservation } from '../shared/training.ts'
import { researchOrigin } from './canvas-layout.ts'
import { observationDirections } from './directions.ts'
import type { NS } from './locales.ts'
import { CheckSummary } from './Plan.tsx'
import canvas from './Canvas.module.css'
import css from './StudyChecks.module.css'

/** Only live, already authorized positions are available to the review. */
export interface StudyLocations {
  history: PlaygroundHistory | undefined
  occurrences: readonly ArtifactOccurrence[]
  reveal(row: ArtifactOccurrence, kind: ArtifactKind): void
}

type Messages = PropsLocale<typeof NS> & { showRequest(request: ArtifactCitation): void }
type Study = Messages & { plan: EidolonPlan; locations: StudyLocations }
type Checks = Study & { titles: ReadonlyMap<string, string>; openRecord(key: string): void }

/** An absent selection follows the newest standalone check. Null keeps the details closed. */
export type CheckSelection = { all?: boolean; selected?: string | null | undefined }

/**
 * @param props - a matched publication and navigation within the current conversation.
 * @returns separate actions for the user message before a save and its tool result. Reads and
 * repeated checks can match the same commit without identifying the original message.
 */
export function OriginActions({ original, t, showRequest, reveal }: Messages & Pick<StudyLocations, 'reveal'> & {
  original: ArtifactOccurrence
}) {
  const request = original.target.plan ? original.request : undefined
  const label = request ? 'researchOrigin' : 'researchRelated'
  return <>
    {request && <Button size="sm" onClick={() => showRequest(request)}>{t('researchSaveRequest')}</Button>}
    <Button size="sm" onClick={() => reveal(original, original.kinds.includes('report') ? 'report' : 'plan')}>{t(label)}</Button>
  </>
}

/**
 * @param props - a saved version and its independently loaded publications.
 * @returns navigation only for messages tied to this version's publication commit.
 */
export function StudyLinks({ plan, item, locations, t, showRequest }: Study & { item: EidolonWorkItem | ResearchObservation }) {
  const original = researchOrigin(plan, item, locations.history, locations.occurrences)
  if (!original) return null
  return <div className={canvas.inline}>
    <OriginActions t={t} original={original} showRequest={showRequest} reveal={locations.reveal} />
  </div>
}

function Check({ check, expanded, toggle, ...props }: Checks & {
  check: ResearchObservation; expanded: boolean; toggle(): void
}) {
  const { t, titles, openRecord } = props
  const key = researchKey(check)
  const { items, observations } = props.plan
  const recent = !items.length && check === observations?.[0]
  const summary = !items.length && expanded && observationDirections(t, check)
  const title = titles.get(key) ?? check.title
  const Icon = expanded ? IconChevronDownOutlineRegular : IconChevronRightOutlineRegular
  return <div className={css.check}>
    <Button size="sm" className={canvas.trailLink} aria-expanded={expanded}
      aria-label={recent ? t('studyLatest') + ' · ' + title : title} onClick={toggle}>
      <span>{recent && <span className={css.latest}>{t('studyLatest')}</span>}{summary ? check.title : title}</span>
      <Icon size={14} />
    </Button>
    {expanded && <div className={css.details}>
      {summary ? <>
        <div>{summary.evidence}</div>
        <div className={canvas.metadata}>{summary.limit}</div>
      </> : <CheckSummary t={t} check={check} compact />}
      <div className={canvas.inline}>
        <Button size="sm" variant="outline" onClick={() => openRecord(key)}>{t('studyCheck')}</Button>
        <StudyLinks {...props} item={check} />
      </div>
    </div>}
  </div>
}

/**
 * @param props - checks in publication order with the newest first, independent of plan edits.
 * @returns a compact list that also works before a proposal or a judgment exists.
 */
export function StudyChecks({ selection, change, ...props }: Checks & {
  selection: CheckSelection | undefined; change(value: CheckSelection): void
}) {
  const { t, plan: { observations } } = props
  const { all, selected } = selection ?? {}
  if (!observations?.length) return null
  const standalone = !props.plan.items.length
  const latest = researchKey(observations[0]!)
  const active = selected === undefined && standalone ? latest : selected
  const limit = standalone && all === undefined ? 2 : 1
  const label = t('studyChecks', { count: observations.length })
  // Keep the reader's open check in view when a newer check arrives.
  const visible = all ? observations : observations.filter((row, index) => index < limit || researchKey(row) === active)
  return <section className={css.checks} data-standalone={standalone} aria-label={label}>
    <div className={css.heading}>
      <span className={canvas.metadata}>{label}</span>
      {observations.length > 1 && (all || visible.length < observations.length) && <Button size="sm" aria-expanded={!!all} onClick={() => {
        change({ all: !all, selected: all && active && active !== latest ? undefined : selected })
      }}>
        {t(all ? 'studyFewerChecks' : 'studyMoreChecks')}
      </Button>}
    </div>
    {visible.map(check => {
      const key = researchKey(check)
      return <Check key={key} check={check} expanded={active === key}
        toggle={() => change({ ...selection, selected: active === key ? null : key })} {...props} />
    })}
  </section>
}
