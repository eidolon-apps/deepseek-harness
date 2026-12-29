/** A comparison counts mistakes on the same held-out inputs. */
interface Comparison { readonly baseline: number; readonly candidate: number }

/** Aggregate teaching and independent evaluation evidence, without sealed answers or example text. */
export interface LearningSummary {
  readonly model: string
  readonly inputSource?: string
  readonly current?: string
  readonly comparison?: { readonly compared: number; readonly disagreements: number }
  readonly sourceDigest: string
  readonly callDigest: string
  readonly gate?: { readonly field: string; readonly falsePositive: string; readonly maxErrors: number }
  readonly review?: {
    readonly decision: 'accept' | 'reject'
    readonly reason: string
    readonly sampleSize: number
    readonly sampledDisagreements?: number
  }
  /** Eligibility for a confirmation in this Session. Dispatch rechecks current access and model identity. */
  readonly canDeliver?: true
  /** Last published observation for this version and run, independent of live service availability. */
  readonly delivery?: {
    readonly run: string
    readonly action: 'trial' | 'deploy' | 'invoke' | 'stop'
    readonly state: 'unknown' | 'released' | 'ready' | 'stopped' | 'cancelled'
    readonly name: string
    readonly rows: number
    readonly at: string
  }
  readonly evaluation?: {
    readonly run: string
    readonly weights: string
    readonly inference: string
    readonly scoring: string
    readonly matched: number
    readonly rows: number
    readonly whole: Comparison
    readonly fields: readonly { readonly field: string; readonly baseline: number; readonly candidate: number }[]
    readonly critical: { readonly eligible: number; readonly baseline: number; readonly candidate: number }
    readonly verdict: 'blocked' | 'inconclusive' | 'passed'
  }
}

/** Per-call bound on predictions approved together. */
export const MAX_TRIAL_INPUTS = 10

/** @param text - one example. @returns whether this example fits the workspace protocol before tokenization. */
export function isTrialInput(text: string): boolean {
  return text.trim().length > 0 && text.isWellFormed() && [...text].length <= 512
}

type Delivery = NonNullable<LearningSummary['delivery']>

/** @param prior - most recent observation on this run.
 * @param action - operation about to be confirmed.
 * @returns whether this operation can start without replacing an existing deployment.
 */
export function canStart(prior: Pick<Delivery, 'state'> | undefined, action: Delivery['action']): boolean {
  if (prior?.state === 'unknown') return action === 'stop'
  if (prior?.state === 'ready') return action === 'invoke' || action === 'stop'
  return action === 'trial' || action === 'deploy'
}

/** Internal acceptance is the only evaluation for bundled classifiers with supplied labels. */
export interface TextRelease {
  readonly weights?: string
  readonly run: string
  readonly canDeliver?: true
  readonly delivery?: NonNullable<LearningSummary['delivery']>
}

/** @param session - owning Session. @param run - exact run. @param name - immutable deployment name.
 * @returns the sign-in protected page path without any credential.
 */
export function modelPage(session: string, run: string, name: string): string {
  return '/eidolon/models/' + [session, run, name].map(encodeURIComponent).join('/')
}
