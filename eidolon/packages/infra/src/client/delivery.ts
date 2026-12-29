/** Chat and the canvas name each delivery from the same authorized record snapshot. */
import { IconApiOutlineRegular, IconCubeOutlineRegular, IconDisableOutlineRegular, IconPlayOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { LearningSummary } from '../shared/learning.ts'
import type { EidolonTrainingSnapshot, EidolonTrainingTarget } from '../shared/training.ts'
import { matchesTarget } from './target.ts'

/** One authorized observation, independent of later calls to the same function. */
export type Delivery = NonNullable<LearningSummary['delivery']>

/** Locale keys for a recorded operation, independent of the service's current availability. */
export const deliveryActions = {
  trial: 'deliveryTrial', deploy: 'deliveryDeploy', invoke: 'deliveryInvoke', stop: 'deliveryStop',
} as const

/** The same operation uses one icon on its Chat link and its canvas handle. */
export const deliveryIcons = {
  trial: IconPlayOutlineRegular, deploy: IconCubeOutlineRegular, invoke: IconApiOutlineRegular, stop: IconDisableOutlineRegular,
}

/** Locale keys for the outcome at the time of the observation. */
export const deliveryStates = {
  ready: 'deliveryResponded', released: 'deliveryReleased', stopped: 'deliveryStopped', unknown: 'deliveryUnknown',
  cancelled: 'deliveryCancelled',
} as const

/**
 * @param target - exact result selected in the Session.
 * @param value - live snapshot of its published commit.
 * @returns the receipt for this run. Reading predictions requires separate authorization.
 */
export function verifiedDelivery(target: EidolonTrainingTarget, value: EidolonTrainingSnapshot): Delivery | undefined {
  if (value.state !== 'ready' || !matchesTarget(target, value)) return
  const receipt = value.learning?.delivery ?? value.textRelease?.delivery
  if (receipt && receipt.run === target.runId) return receipt
}

/** @param receipt - one observation, including unsuccessful attempts with input counts.
 * @returns whether a successful call recorded predictions in its original Chat result.
 */
export function returnedPredictions(receipt: Delivery): boolean {
  return receipt.action !== 'stop' && receipt.rows > 0 && (receipt.state === 'ready' || receipt.state === 'released')
}
