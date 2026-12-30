/** Measurements from a local tool are immutable and never imply execution approval. */
import { createHash, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { EidolonWorkId, ResearchObservation } from '../shared/training.ts'
import type { TrainingRecord } from './record.ts'

/**
 * @param record - Session and workspace authorized by the invoking tool.
 * @param selectors - producer and stable input selection. Only the digest is stored.
 * @param reading - display name, content digest and measurements computed on those bytes.
 * @returns the unchanged last observation or a newly published immutable version.
 */
export async function observe(
  record: TrainingRecord, selectors: readonly unknown[], reading: Omit<ResearchObservation, 'id' | 'version'>,
): Promise<ResearchObservation> {
  const population = reading.inspection
  const identity = population?.on === 'training' ? [...selectors, population.trainingDigest] : selectors
  const scope = createHash('sha256').update(JSON.stringify(identity)).digest('hex')
  const previous = record.work.observations.findLast(entry => entry.scope === scope)?.check
  if (previous?.digest === reading.digest && isDeepStrictEqual(previous.measurements, reading.measurements)) return previous
  const check = {
    id: previous?.id ?? brandString<EidolonWorkId>('check-' + randomUUID()),
    version: (previous?.version ?? 0) + 1, title: reading.title, digest: reading.digest, measurements: [...reading.measurements],
    ...population && { inspection: population },
  }
  record.append({ kind: 'observation', scope, check })
  await record.commit()
  return check
}
