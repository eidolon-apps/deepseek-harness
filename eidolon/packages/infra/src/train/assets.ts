/** Read-only exports of published inputs, model locations and evaluation aggregates. */
import { createHash } from 'node:crypto'
import { isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { AssetList, HistoricalSource, ReusableAsset } from '../shared/assets.ts'
import type { ArchiveEntry } from '../shared/archive.ts'
import type { ArtifactLocations } from './artifacts.ts'
import { AccessFailure, boardAccess, failure } from './access.ts'
import type { TrainingSnapshot } from './playgrounds/store.ts'
import type { Brief } from './brief.ts'
import { acceptedText, isWork, reportVolume } from './record.ts'
import { planView, workHistory } from './plan.ts'

/** @param snapshot - authorized published facts from the source Session.
 * @returns references without approvals, code, examples, sealed labels or local absolute paths.
 */
export function reusableAssets({ sessionId, entries }: TrainingSnapshot): ReusableAsset[] {
  const result: ReusableAsset[] = []
  const add = (item: Omit<ReusableAsset, 'id' | 'content' | 'summary'>, summary: ReusableAsset['summary'] & object, fields: object) => {
    const content = JSON.stringify(fields)
    const id = brandString<ReusableAsset['id']>(createHash('sha256').update(JSON.stringify([sessionId, item, content])).digest('hex'))
    result.push({ ...item, id, summary, content })
  }
  const briefs = new Map<number, Brief>()
  const reports = new Map<string, string>()
  const runs = new Map<string, number>()
  for (const entry of entries) {
    const created = entry.at
    if (entry.kind === 'brief') {
      const { version, draft: { goal: title, data }, facts } = entry.brief
      briefs.set(version, entry.brief)
      if (!isAbsolute(data.file) && !data.file.split(/[\\/]/u).includes('..')) {
        add({ kind: 'dataset', title, version, created }, {
          type: 'split', train: facts.train, dev: facts.dev, test: facts.test, teacher: !!entry.brief.draft.teacher,
          ...facts.comparison && { comparison: facts.comparison },
        }, {
          ...data, digest: facts.file, train: facts.train, selfTest: facts.dev, acceptance: facts.test,
          teacher: entry.brief.draft.teacher && { model: entry.brief.draft.teacher.model, sourceDigest: entry.brief.draft.teacher.sourceDigest, requiresReview: true },
          partitions: facts.digests,
        })
      }
    } else if (entry.kind === 'report-end') {
      reports.set(entry.run, created)
    } else if (entry.kind === 'run') {
      runs.set(entry.id, entry.version)
    } else if (entry.kind === 'end' && entry.status === 'done' && entry.result) {
      const version = runs.get(entry.id)
      const brief = version && briefs.get(version)
      if (!brief) continue
      const source = { version: brief.version, title: brief.draft.goal, created, run: entry.id }
      const { model, acceptance, self_test, baseline_on_acceptance, acceptance_use } = entry.result
      add({ ...source, kind: 'model' }, { type: 'model', method: brief.draft.method?.summary ?? '' }, { volume: model.volume, path: model.path, weights: model.verification?.weights })
      add({ ...source, kind: 'evaluation' }, {
        type: 'internal', name: acceptance.main.name, errors: acceptance.main.errors, of: acceptance.main.of,
      }, {
        dataset: brief.facts.file, partitions: brief.facts.digests, acceptanceUse: acceptance_use,
        acceptance, selfTest: self_test, baseline: baseline_on_acceptance,
      })
    } else if (entry.kind === 'evaluation') {
      const { version, run, whole, critical, verdict, rows, scoring, weights, fields, digest } = entry
      const title = briefs.get(version)?.draft.goal
      if (title) add({ kind: 'evaluation', title, version, created, run }, {
        type: 'independent', rows, errors: whole.candidate, critical: critical.candidate, eligible: critical.eligible,
      }, { whole, critical, verdict, rows, scoring, weights, fields, digest })
    }
  }
  const work = workHistory(entries.filter(isWork))
  const volume = reportVolume(sessionId)
  for (const item of planView(work, sessionId, volume)?.items ?? []) {
    const { title, version, report } = item
    if (item.result && item.status === 'done') {
      const { run, digest, metrics, files } = item.result
      const created = reports.get(run)
      if (created) add({ kind: 'evaluation', title, version, created, run },
        { type: 'experiment', files: files.length, metrics: metrics.length },
        { digest, metrics, files, source: 'Program output without independent evaluation' })
    }
    if (!report) continue
    const created = reports.get(report.run)
    if (!created) continue
    const source = { title, version, created, run: report.run }
    const { path, digest, kept, compared, correct, wrong } = report
    add({ ...source, kind: 'dataset' }, { type: 'clean', kept }, { volume, path, digest, kept, input: item.input, answer: item.answer, current: item.current })
    if (compared !== undefined) add({ ...source, kind: 'evaluation' }, { type: 'report', compared, wrong }, { digest, compared, correct, wrong })
  }
  return result.map(asset => {
    if (asset.kind !== 'model') return asset
    const run = entries.find(item => item.kind === 'run' && item.id === asset.run)
    const end = entries.find(item => item.kind === 'end' && item.id === asset.run)
    const evaluation = entries.findLast(item => item.kind === 'evaluation' && item.run === asset.run)
    if (run?.kind !== 'run' || run.authorization.sessionId !== sessionId || end?.kind !== 'end') return asset
    const passed = run.gpus === 0 ? acceptedText(briefs.get(run.version), end)
      : run.gpus === 1 && evaluation?.kind === 'evaluation' && evaluation.verdict === 'passed'
        && evaluation.version === asset.version && end.result?.model.verification?.weights === evaluation.weights
    if (!passed) return asset
    const last = entries.findLast(item => item.kind === 'delivery' && item.run === asset.run)
    if (last?.kind === 'delivery') {
      if (last.state === 'unknown') return { ...asset, checkService: true as const }
      if (last.state === 'ready') return { ...asset, serviceName: last.name }
    }
    return { ...asset, canTry: true as const }
  })
}

function historicalSource(id: SessionId) {
  return brandString<HistoricalSource>(createHash('sha256').update(id).digest('hex'))
}

/** @param history - opaque source to recheck. @param rows - paired prior observations from that authorized source.
 * @returns only recorded weights and scored independent tests with verifiable digests.
 */
export function historicalAssets(history: HistoricalSource, rows: readonly ArchiveEntry[]): ReusableAsset[] {
  const result = new Map<ReusableAsset['id'], ReusableAsset>()
  for (const { at, version, runId: run, model, proof, retest, commitId } of rows) {
    if (!run || !(model || (proof && retest))) continue
    const date = new Date(at)
    if (!Number.isFinite(date.valueOf())) continue
    const fields = model ? { volume: model.volume, path: model.path, weights: model.verification.weights } : { ...proof, ...retest }
    const content = JSON.stringify(fields)
    const id = brandString<ReusableAsset['id']>(createHash('sha256').update(JSON.stringify([history, commitId, version, run, content])).digest('hex'))
    const summary: ReusableAsset['summary'] = retest
      ? { type: 'independent', rows: retest.rows, errors: retest.whole.candidate, critical: retest.critical.candidate, eligible: retest.critical.eligible }
      : { type: 'model', method: '' }
    result.set(id, {
      id, history, kind: model ? 'model' : 'evaluation', summary, title: '', run, version, created: date.toISOString(), content,
    })
  }
  return [...result.values()]
}

/** @param ctx - current owner invocation. @param sessionId - receiving Session. @param signal - read lifetime.
 * @param locations - read-only Session projections. @param history - requested source fingerprints or an explicit search.
 * @returns only authorized source versions, rechecked after the last asynchronous read.
 */
export async function listAssets(
  ctx: Context, sessionId: SessionId, signal: AbortSignal, locations?: ArtifactLocations, history?: 'all' | ReadonlySet<HistoricalSource>,
): Promise<AssetList> {
  try {
    const target = await boardAccess(ctx, sessionId, signal)
    const { store, workspaceId } = target
    if (!workspaceId) return { state: 'ready', assets: [] }
    const sources = []
    const ids = new Set(store.sessions(workspaceId))
    const prior = new Map<SessionId, HistoricalSource>()
    if (history && locations) {
      for (const id of ctx.get('workspaceRegistry')?.resolveBySession(sessionId)?.sessionIds ?? []) {
        const key = historicalSource(id)
        if (history !== 'all' && !history.has(key)) continue
        ids.add(id)
        prior.set(id, key)
      }
    }
    for (const id of ids) {
      if (id === sessionId) continue
      target.checkAccess()
      try {
        const source = await boardAccess(ctx, id, signal)
        if (source.store !== store || source.workspaceId !== workspaceId) continue
        const key = prior.get(id)
        const records = key && locations ? historicalAssets(key, await locations.recorded(ctx, id, signal)) : []
        sources.push({ id, source, records })
      } catch (error) {
        if (!(error instanceof AccessFailure)) throw error
      }
    }
    target.checkAccess()
    const assets = sources.flatMap(({ id, source, records }) => {
      source.checkAccess()
      const snapshot = store.get(id)
      const available = snapshot?.workspaceId === workspaceId ? [...reusableAssets(snapshot), ...records] : records
      return available.map(asset => {
        const last = asset.kind === 'model' && !asset.history ? store.latestTrial(sessionId, asset.id) : undefined
        const trial = last && last.state !== 'ready' ? { at: last.at, rows: last.rows, state: last.state } : undefined
        if (asset.serviceName && (!ctx.get('webServer') || ctx.get('workspaceRegistry')?.archivedSessionIds.includes(id))) {
          const { serviceName: _unavailable, ...visible } = asset
          return { ...visible, sourceSessionId: id, ...trial && { trial } }
        }
        return { ...asset, sourceSessionId: id, ...trial && { trial } }
      })
    })
    return { state: 'ready', assets: assets.sort((a, b) => b.created.localeCompare(a.created)) }
  } catch (error) { return failure(error) }
}
