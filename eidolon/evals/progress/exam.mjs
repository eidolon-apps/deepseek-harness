/** The hidden exam: one score per delivered file, compared with the practice the user has today. */

/**
 * @param exam - the case's exam.
 * @param baseline - score of the current practice on the same hidden rows.
 * @param best - best reachable score, where it can be computed.
 * @returns the score from which a delivery passes.
 */
export function passMark(exam, baseline, best) {
  const up = exam.direction === 'max'
  const step = up ? exam.margin : -exam.margin
  let limit = baseline + (exam.closes === undefined ? step : exam.closes * (best - baseline))
  if (exam.floor !== undefined) limit = up ? Math.max(limit, exam.floor) : Math.min(limit, exam.floor)
  return Number(limit.toFixed(4))
}

/** @param ok - what a check found, or undefined without evidence. @returns the check's status. */
export function statusOf(ok) {
  if (ok === undefined) return 'unknown'
  return ok ? 'pass' : 'fail'
}

/** @param exam - the case's exam. @param score - measured value. @param mark - value from {@link passMark}. @returns whether it passes. */
export function passes(exam, score, mark) {
  return exam.direction === 'max' ? score >= mark : score <= mark
}

/** @param exam - the case's exam. @param score - first value. @param than - second value. @returns whether the first is better. */
export function better(exam, score, than) {
  return exam.direction === 'max' ? score > than : score < than
}
