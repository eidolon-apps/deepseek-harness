/** Only reviewed material references and aggregate measurements can cross Sessions. */
import type { Branded } from '@deepseek-ai/dsh-brand'
import type { PlaygroundFailure } from './training.ts'

/** Immutable, source-specific evidence. The serialized content is shown before insertion. */
export interface ReusableAsset {
  readonly id: Branded<'EidolonAssetId'>
  /** UI lookup only. Excluded from the reference body and draft chip. */
  readonly sourceSessionId?: import('@deepseek-ai/dsh-session/types').SessionId
  readonly kind: 'dataset' | 'model' | 'evaluation'
  readonly history?: Branded<'EidolonHistoricalSource'>
  /** Eligibility and local receipts are refreshed independently of the immutable reference body. */
  readonly canTry?: true
  /** A ready publication opens on the DSH host. Never include it in message content or use it for a new deployment. */
  readonly serviceName?: string
  readonly checkService?: true
  readonly trial?: { readonly rows: number; readonly state: 'unknown' | 'stopped' | 'released' | 'cancelled'; readonly at: string }
  readonly title: string
  readonly version: number
  readonly created: string
  readonly run?: string
  readonly summary?:
    | { type: 'split'; train: number; dev: number; test: number; teacher: boolean; comparison?: { compared: number; disagreements: number } }
    | { type: 'experiment'; files: number; metrics: number }
    | { type: 'clean'; kept: number }
    | { type: 'report'; compared: number; wrong?: number | undefined }
    | { type: 'internal'; name: string; errors: number; of: number }
    | { type: 'independent'; rows: number; errors: number; critical: number; eligible: number }
    | { type: 'model'; method: string }
  readonly content: string
}

export type HistoricalSource = NonNullable<ReusableAsset['history']>
/** Only an explicit historical search reads older Sessions beyond the current publication index. */
export interface AssetRequest {
  readonly sessionId: import('@deepseek-ai/dsh-session/types').SessionId
  readonly history?: 'all' | HistoricalSource
}

/** The target never receives another Session's working copy or execution permissions. */
export type AssetList = PlaygroundFailure | { readonly state: 'ready'; readonly assets: readonly ReusableAsset[] }

/** @param asset - reviewed version. @returns the same locale-independent evidence in preview, log and authorization checks. */
export function assetBody(asset: ReusableAsset): string {
  const { kind, title, version, run, summary } = asset
  return JSON.stringify({ kind, title, version, run, summary }) + '\n' + asset.content
}

/** @param text - a single user block. @returns candidates for joining to accessible publications, never authorization. */
export function* assetMentions(text: string) {
  for (const match of text.matchAll(/^\[eidolon-asset:([0-9a-f]{64})(?:\/([0-9a-f]{64}))?\]\n(\{[^\r\n]*\}\n\{[^\r\n]*\})$/gmu)) {
    yield { id: match[1] as ReusableAsset['id'], history: match[2] as ReusableAsset['history'], body: match[3]!, start: match.index, end: match.index + match[0].length }
  }
}
