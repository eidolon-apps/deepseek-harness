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
