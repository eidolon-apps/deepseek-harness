/** Report figures stay in the preview. Only a revalidated reference and the user's question reach Chat. */
import { useEffect, useState } from 'react'
import { Button, IconQuoteOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { EidolonPlan, EidolonTrainingSnapshot, EidolonWorkItem } from '../shared/training.ts'
import { researchKey } from '../shared/research.ts'
import type { PrepareDraft } from './draft.ts'
import type { NS } from './locales.ts'
import { DraftReview } from './Playground.tsx'
import { attemptName, workTitles } from './ResearchReference.ts'
import { pairedBaseline } from './Scores.tsx'
import css from './Chat.module.css'

type Props = PropsLocale<typeof NS> & { prepareDraft: PrepareDraft; address: string } & (
  | { value: Extract<EidolonTrainingSnapshot, { state: 'ready' }> }
  | { item: EidolonWorkItem; plan: EidolonPlan }
)

function evidence(props: Props) {
  const { t, address } = props
  if ('item' in props) {
    const { plan, item } = props
    const { id, version, deliverable, report, result } = item
    const { ownerId } = plan
    const cite = (title: string, detail: string, run: string) => {
      const key = researchKey(item)
      const name = workTitles(plan, t).get(key) ?? item.title
      const body = [name, attemptName(item, run, t)].filter(Boolean).join(' · ')
      return {
        address, ownerId, target: { ownerId, itemId: id, version }, attempt: run,
        research: true as const, quote: '[train_plan ' + key + ' run ' + run + ']',
        quoteSummary: { body }, reportSummary: title + ' · ' + detail,
      }
    }
    if (result) {
      const detail = [t('experimentFiles', { files: result.files.length, metrics: result.metrics.length }),
        ...result.metrics.map(row => row.name + ' = ' + String(row.value)),
        result.missing.length && t('missingOutputs', { names: result.missing.join(', ') })].filter(Boolean).join(' · ')
      return cite(t('programMetrics'), detail, result.run)
    }
    if (!report) return
    const { rows, kept, conflicts, duplicates, missing, wrong, compared } = report
    const label = t(deliverable === 'baseline' ? 'baselineQuote' : 'qualityQuote')
    const detail = compared !== undefined && wrong !== undefined
      ? t('comparedQuote', { compared, wrong })
      : t('cleanedQuote', { rows, kept, duplicates, conflicts, missing })
    return cite(label, detail, report.run)
  }
  const { value } = props
  const { selected, learning, record } = value
  if (!selected) return
  const assessment = learning?.evaluation?.run === selected.id ? learning.evaluation : undefined
  const cite = (title: string, detail: string) => ({
    ownerId: record.id, address, runId: selected.id, version: selected.version, scoring: assessment?.scoring,
    research: true as const, quoteSummary: { body: record.goal }, reportSummary: title + ' · ' + detail,
  })
  if (assessment) {
    const { whole, critical, rows, verdict } = assessment
    const decision = { blocked: 'learningBlocked', inconclusive: 'learningInsufficient', passed: 'learningPassed' } as const
    const detail = t('evaluationQuote', {
      rows, base: whole.baseline, candidate: whole.candidate, eligible: critical.eligible,
      before: critical.baseline, after: critical.candidate, verdict: t(decision[verdict]),
    })
    return cite(t('evaluationTitle'), detail)
  }
  const report = selected.acceptance
  if (!report) return
  const pair = pairedBaseline(report, selected.baseline)
  const { value: score, metric, errors, of, verdict } = report
  const student = score === null ? t('unmeasured') : t('value', { value: score, errors, of })
  const detail = [
    t(learning ? 'learningInternal' : 'acceptance'), t(metric),
    pair && t('baseline') + ' ' + t('value', { value: pair.baseline, errors: pair.base.errors, of: pair.base.of }),
    t('learningCandidate') + ' ' + student, pair && t('maximum', { max: pair.limit }),
    t(learning ? 'learningVerdict' : 'verdict', { verdict: t(verdict) }),
  ].filter(Boolean).join(' · ')
  return cite(t('runQuote'), detail)
}

/**
 * @param props - report visible in the currently authorized training resource.
 * @returns a preview of the evidence alone or with a suggested question. Neither sends a message.
 */
export function ReportReference(props: Props) {
  const selection = evidence(props)
  if (!selection) return null
  const key = 'runId' in selection ? [props.address, selection.runId, selection.scoring] : [props.address, selection.quote]
  return <ReportActions key={JSON.stringify(key)} t={props.t} prepareDraft={props.prepareDraft} selection={selection} />
}

function ReportActions({ t, prepareDraft, selection }: Pick<Props, 't' | 'prepareDraft'> & {
  selection: NonNullable<ReturnType<typeof evidence>>
}) {
  const [draft, show] = useState<ReturnType<PrepareDraft>>()
  const resolve = typeof draft === 'object' && draft.resolveReport
  useEffect(() => {
    if (!resolve) return
    const read = new AbortController()
    void resolve(read.signal).then(value => { if (!read.signal.aborted) show(value) })
    return () => { read.abort() }
  }, [resolve])
  if (resolve) return <div className={css.actions}>
    <span role="status">{t('loading')}</span>
    <Button size="sm" onClick={() => { show(undefined) }}>{t('cancel')}</Button>
  </div>
  return <>
    <div className={css.actions}>
      <Button size="sm" variant="outline" icon={<IconQuoteOutlineRegular size={14} />}
        onClick={() => { show(prepareDraft('', selection)) }}>{t('quoteReport')}</Button>
      <Button size="sm" variant="outline" onClick={() => { show(prepareDraft(t('analyzeQuestion'), selection)) }}>
        {t('analyzeReport')}
      </Button>
    </div>
    <DraftReview t={t} draft={draft} report={value => { show(value === 'added' ? undefined : value) }} />
  </>
}
