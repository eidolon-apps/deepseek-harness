/** Compare recorded evidence only. A favorable comparison never grants execution or release. */

import type { EidolonTrainingReport, EidolonTrainingSnapshot } from './training.ts'

type Reason = 'project' | 'conditions' | 'denominator' | 'evidence' | 'sameRun'

type Ready = Extract<EidolonTrainingSnapshot, { state: 'ready' }>
type Evidence = Exclude<EidolonTrainingSnapshot, Ready> | {
  readonly state: 'ready'
  readonly project: Pick<Ready['project'], 'id' | 'version'>
  readonly selected?: Pick<NonNullable<Ready['selected']>, 'id' | 'version' | 'status' | 'comparisonKey' | 'selfTest' | 'acceptance'>
  readonly learning?: Pick<NonNullable<Ready['learning']>, 'evaluation'>
}

interface Counts {
  readonly previous: number
  readonly candidate: number
  readonly of: number
}

/** All measures count adverse events. A failed check leaves no partial delta to present as progress. */
export type TrainingComparison =
  | {
    readonly state: 'different' | 'unavailable'
    readonly reasons: readonly Reason[]
    readonly decision: 'review'
    readonly acceptance?: never
    readonly selfTest?: never
    readonly whole?: never
    readonly critical?: never
  }
  | {
    readonly state: 'ready'
    readonly reasons: readonly []
    readonly decision: 'review' | 'hold' | 'candidate'
    readonly acceptance: Counts
    readonly selfTest: Counts
    readonly whole?: Counts
    readonly critical?: Counts
  }

function decline(reason: Reason): TrainingComparison {
  return { state: reason === 'evidence' ? 'unavailable' : 'different', reasons: [reason], decision: 'review' }
}

function measured(left: EidolonTrainingReport, right: EidolonTrainingReport): Counts | undefined {
  if (left.rows !== right.rows || left.metric !== right.metric || left.of !== right.of || !left.of) return
  return { previous: left.errors, candidate: right.errors, of: right.of }
}

function worse(result: Counts): boolean { return result.candidate > result.previous }

/**
 * Compare two exact finished runs on the same data and limits. Internal scores stand alone until both reloads exist.
 * @param previous - selected reference run.
 * @param candidate - run under review.
 * @returns aggregate counts and a conservative suggestion for the next trial. No row data or permissions are included.
 */
export function compareTraining(previous: Evidence, candidate: Evidence): TrainingComparison {
  if (previous.state !== 'ready' || candidate.state !== 'ready') return decline('evidence')
  if (previous.project.id !== candidate.project.id) return decline('project')
  const left = previous.selected
  const right = candidate.selected
  if (left?.status !== 'done' || right?.status !== 'done'
    || left.version !== previous.project.version || right.version !== candidate.project.version
    || !left.comparisonKey || !right.comparisonKey
    || !left.acceptance || !right.acceptance || !left.selfTest || !right.selfTest) return decline('evidence')
  if (left.id === right.id) return decline('sameRun')
  if (left.comparisonKey !== right.comparisonKey) return decline('conditions')
  const acceptance = measured(left.acceptance, right.acceptance)
  const selfTest = measured(left.selfTest, right.selfTest)
  if (!acceptance || !selfTest) return decline('denominator')
  const scores = { state: 'ready', reasons: [], acceptance, selfTest } as const
  const a = previous.learning?.evaluation
  const b = candidate.learning?.evaluation
  const regressed = worse(acceptance) || worse(selfTest) || right.acceptance.verdict !== 'met'
  if (!a || !b) return { ...scores, decision: regressed ? 'hold' : 'review' }
  if (a.run !== left.id || b.run !== right.id || a.matched !== left.acceptance.rows || b.matched !== right.acceptance.rows
    || a.whole.baseline !== b.whole.baseline || a.critical.baseline !== b.critical.baseline) return decline('evidence')
  if (a.rows !== b.rows || a.critical.eligible !== b.critical.eligible) return decline('denominator')
  const whole = { previous: a.whole.candidate, candidate: b.whole.candidate, of: b.rows }
  const critical = { previous: a.critical.candidate, candidate: b.critical.candidate, of: b.critical.eligible }
  const hold = regressed || b.verdict !== 'passed' || worse(whole) || worse(critical) || b.critical.candidate > b.critical.baseline
  return { ...scores, whole, critical, decision: hold ? 'hold' : 'candidate' }
}
