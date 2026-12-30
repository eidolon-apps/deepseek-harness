/** Rebuild decisions from published references and keep new candidates invisible until publication. */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { brandString, type Branded } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { KvTable, TableKeyOf, TableValueOf } from '@deepseek-ai/dsh-storage-domain'
import { manifestDigest } from '../experiment.ts'
import { workHistory } from '../plan.ts'
import { checkHistory, entry, isWork, type Entry } from '../record.ts'
import { PlaygroundStoreError } from './error.ts'
import {
  trainingDomain, type AssetId, type Change, type CommitId, type Commit, type EventId,
  type ExperimentVersionId, type TrainingDomain, type RunId, type TaskId,
} from './schema.ts'

type ImmutableTable = Exclude<keyof typeof trainingDomain.tables, 'heads'>
type Key<T extends ImmutableTable> = TableKeyOf<typeof trainingDomain, T>
type Value<T extends ImmutableTable> = TableValueOf<typeof trainingDomain, T>

function damaged(): never { throw new PlaygroundStoreError('PLAYGROUND_DAMAGED') }

function required<T>(value: T | undefined): T {
  if (value === undefined) damaged()
  return value
}

/** Published facts for a single record, constructed oldest first. */
export class TrainingHistory {
  readonly entries: Entry[] = []
  readonly commits = new Map<CommitId, Commit>()
  private readonly tasks = new Map<string, TaskId>()
  private readonly briefs = new Map<number, TaskId>()
  private readonly runs = new Map<string, RunId>()
  private readonly last = new Map<RunId, EventId>()
  private readonly experiments = new Map<string, ExperimentVersionId>()
  private baseline: AssetId | null = null

  constructor(private readonly domain: TrainingDomain, private readonly sessionId: SessionId) {}

  /** @param head - publication pointer. @param through - stop replay at this reachable commit. */
  read(head: CommitId, through?: string): void {
    let cursor: CommitId | null = head
    while (cursor !== null) {
      if (this.commits.has(cursor)) damaged()
      const commit: Commit = this.owned(this.domain.table('commits'), cursor)
      this.commits.set(cursor, commit)
      cursor = commit.parentCommitId
    }
    if (through !== undefined && !this.commits.has(brandString<CommitId>(through))) {
      throw new PlaygroundStoreError('PLAYGROUND_NOT_FOUND')
    }
    for (const [id, commit] of [...this.commits].reverse()) {
      for (const change of commit.changes) this.apply(change)
      if (id === through) break
    }
    this.validate()
  }

  private validate(): void {
    try {
      checkHistory(this.entries)
      workHistory(this.entries.filter(isWork))
    } catch (cause) {
      throw new PlaygroundStoreError('PLAYGROUND_DAMAGED', { cause })
    }
  }

  private owned<K extends string, V extends { sessionId: SessionId }>(table: KvTable<K, V>, key: K): V {
    const record = required(table.get(key))
    if (record.sessionId !== this.sessionId) damaged()
    return record
  }

  private task(key: TaskId) { return this.owned(this.domain.table('task_versions'), key) }

  private work(key: TaskId) {
    const task = this.task(key)
    if (task.kind !== 'work') damaged()
    return task.item
  }

  private parameters(request: Extract<Entry, { kind: 'run' | 'report' }>) {
    const taskVersionId = required(request.kind === 'run' ? this.briefs.get(request.version) : this.tasks.get(request.id))
    const task = this.task(taskVersionId)
    const common = { sessionId: this.sessionId, taskVersionId }
    if (request.kind === 'run' && task.kind === 'brief') {
      const { draft, facts } = task.brief
      return {
        ...common, baselineId: draft.data.current ? null : this.baseline, method: draft.method?.summary ?? null,
        implementation: facts.code ?? null, inputDigests: [facts.digests.train, facts.digests.dev, facts.digests.test],
      }
    }
    if (request.kind !== 'report' || task.kind !== 'work' || task.item.version !== request.version) damaged()
    return {
      ...common, baselineId: null, method: task.item.method ?? null, implementation: request.implementation,
      inputDigests: request.digests,
    }
  }

  private hypothesis(request: Extract<Entry, { kind: 'run' | 'report' }>, method: string | null): string {
    return JSON.stringify([request.kind, request.kind === 'report' ? request.id : null, method])
  }

  private apply(change: Change): void {
    const { table, id } = change
    switch (table) {
      case 'plan_versions': {
        const plan = this.owned(this.domain.table(table), id)
        const items = plan.changed.map(key => {
          const task = this.task(key)
          if (task.kind !== 'work' || task.goal !== plan.goal || task.parent !== (this.tasks.get(task.item.id) ?? null)) damaged()
          this.tasks.set(task.item.id, key)
          return task.item
        })
        const selectedIds = plan.selected.map(key => {
          const work = this.work(key)
          if (this.tasks.get(work.id) !== key) damaged()
          return work.id
        })
        this.entries.push(entry.parse({ kind: 'plan', at: plan.at, revision: plan.revision, goal: plan.goal, items, selectedIds }))
        return
      }
      case 'task_versions': {
        const task = this.task(id)
        if (task.kind !== 'brief' || task.parent !== (this.briefs.get(task.brief.version - 1) ?? null)) damaged()
        this.briefs.set(task.brief.version, id)
        this.entries.push({ kind: 'brief', at: task.at, brief: task.brief })
        return
      }
      case 'asset_versions': {
        const asset = this.owned(this.domain.table(table), id)
        if (asset.kind === 'baseline') this.baseline = id
        else if (asset.kind === 'review') {
          if (this.briefs.get(asset.decision.version) !== asset.taskVersionId) damaged()
        } else if (asset.kind === 'evaluation' || asset.kind === 'delivery') {
          if (this.runs.get(asset.decision.run) !== asset.runId) damaged()
          const run = this.owned(this.domain.table('runs'), asset.runId)
          if (run.request.kind !== 'run' || this.briefs.get(asset.decision.version) !== run.taskVersionId) damaged()
          const terminal = this.owned(this.domain.table('run_events'), required(this.last.get(asset.runId))).receipt
          if (terminal.kind !== 'end' || terminal.status !== 'done') damaged()
          if (asset.kind === 'delivery' && asset.decision.weights !== terminal.result?.model.verification?.weights) damaged()
        }
        else if (asset.kind === 'standard' || asset.kind === 'report-check') {
          if (this.tasks.get(asset.decision.id) !== asset.taskVersionId) damaged()
        } else if (asset.kind !== 'observation') damaged()
        this.entries.push(asset.decision)
        return
      }
      case 'runs': {
        const run = this.owned(this.domain.table(table), id)
        const experiment = this.owned(this.domain.table('experiment_versions'), run.experimentVersionId)
        const request = run.request
        const code = request.kind === 'run' ? request.id : request.run
        const { experimentId, parent, ...parameters } = experiment
        const hypothesis = this.hypothesis(request, parameters.method)
        const prior = this.experiments.get(hypothesis)
        if (prior !== run.experimentVersionId && (prior ?? null) !== parent) damaged()
        if (parent && this.owned(this.domain.table('experiment_versions'), parent).experimentId !== experimentId) damaged()
        if (this.runs.has(code) || parameters.taskVersionId !== run.taskVersionId || !isDeepStrictEqual(this.parameters(request), parameters)) damaged()
        if (request.authorization?.sessionId !== run.sessionId) damaged()
        if (request.kind === 'report' && request.authorization.scopeDigest !== request.orderHash) damaged()
        this.experiments.set(hypothesis, run.experimentVersionId)
        this.runs.set(code, id)
        this.entries.push(request)
        return
      }
      case 'run_events': {
        const event = this.owned(this.domain.table(table), id)
        const receipt = event.receipt
        const code = receipt.kind === 'report-end' ? receipt.run : receipt.id
        if (this.runs.get(code) !== event.runId || (this.last.get(event.runId) ?? null) !== event.previous) damaged()
        const request = this.owned(this.domain.table('runs'), event.runId).request
        if ((receipt.kind === 'report-end') !== (request.kind === 'report')) damaged()
        if (event.previous && (receipt.kind !== 'end' || this.owned(this.domain.table(table), event.previous).receipt.kind !== 'submitted')) damaged()
        const asset = event.assetVersionId && this.owned(this.domain.table('asset_versions'), event.assetVersionId)
        if (receipt.kind === 'end' && receipt.result) {
          const { volume, path } = receipt.result.model
          if (asset?.kind !== 'model' || asset.runId !== event.runId || asset.volume !== volume || asset.path !== path) damaged()
        } else if (receipt.kind === 'report-end' && 'experiment' in receipt.outcome) {
          if (asset?.kind !== 'experiment' || asset.runId !== event.runId || asset.digest !== manifestDigest(receipt.outcome.experiment)) damaged()
        } else if (receipt.kind === 'report-end' && 'scores' in receipt.outcome) {
          if (asset?.kind !== 'report' || asset.runId !== event.runId || asset.digest !== receipt.outcome.scores.digest) damaged()
        } else if (asset) {
          damaged()
        }
        this.last.set(event.runId, id)
        this.entries.push(receipt)
        return
      }
    }
  }

  /** Store a fresh physical key. The caller serializes all candidate creation and publication.
   * @param name - immutable relation.
   * @param value - typed facts to persist.
   * @returns the immutable reference.
   */
  async insert<T extends ImmutableTable>(name: T, value: Value<T>): Promise<Key<T>> {
    const table = this.domain.table(name)
    const id = brandString<Key<T> & Branded<string>>(randomUUID())
    if (table.get(id) !== undefined) throw new PlaygroundStoreError('PLAYGROUND_CONFLICT')
    const checked = trainingDomain.tables[name].valueSchema.parse(value) as Value<T>
    await table.put(id, checked)
    return id
  }

  /** @param entries - new decisions or execution evidence.
   * @param operationId - request identity. @param receiptOnly - restrict detached Sessions to their receipts.
   * @returns ordered references for one candidate commit.
   */
  async stage(entries: readonly Entry[], operationId: string, receiptOnly: boolean): Promise<Change[]> {
    const changes: Change[] = []
    for (const raw of entries) {
      const value = entry.parse(raw)
      const receipt = value.kind === 'submitted' || value.kind === 'end' || value.kind === 'report-end'
        || (value.kind === 'delivery' && value.state !== 'unknown')
      if (receipt !== receiptOnly) throw new PlaygroundStoreError('PLAYGROUND_FORBIDDEN')
      const change = await this.write(value, operationId)
      if (change) {
        changes.push(change)
        this.apply(change)
      }
    }
    this.validate()
    return changes
  }

  private async write(value: Entry, operationId: string): Promise<Change | undefined> {
    const { sessionId } = this
    switch (value.kind) {
      case 'plan': {
        const changed: TaskId[] = []
        const current = new Map(this.tasks)
        for (const item of value.items) {
          const id = await this.insert('task_versions', {
            sessionId, parent: current.get(item.id) ?? null, kind: 'work', item, goal: value.goal,
          })
          current.set(item.id, id)
          changed.push(id)
        }
        const selected = value.selectedIds.map(id => required(current.get(id)))
        const id = await this.insert('plan_versions', {
          sessionId, at: value.at, revision: value.revision, goal: value.goal, changed, selected,
        })
        return { table: 'plan_versions', id }
      }
      case 'brief': {
        const parent = this.briefs.get(value.brief.version - 1) ?? null
        return { table: 'task_versions', id: await this.insert('task_versions', { sessionId, parent, ...value }) }
      }
      case 'observation':
        return { table: 'asset_versions', id: await this.insert('asset_versions', { sessionId, kind: 'observation', decision: value }) }
      case 'baseline':
        return { table: 'asset_versions', id: await this.insert('asset_versions', { sessionId, kind: 'baseline', decision: value }) }
      case 'review': {
        const taskVersionId = required(this.briefs.get(value.version))
        return { table: 'asset_versions', id: await this.insert('asset_versions', { sessionId, kind: 'review', taskVersionId, decision: value }) }
      }
      case 'delivery': {
        const runId = required(this.runs.get(value.run))
        if (this.owned(this.domain.table('runs'), runId).sessionId !== sessionId) throw new PlaygroundStoreError('PLAYGROUND_FORBIDDEN')
        return { table: 'asset_versions', id: await this.insert('asset_versions', { sessionId, kind: 'delivery', runId, decision: value }) }
      }
      case 'evaluation': {
        const runId = required(this.runs.get(value.run))
        return { table: 'asset_versions', id: await this.insert('asset_versions', { sessionId, kind: 'evaluation', runId, decision: value }) }
      }
      case 'standard': {
        const taskVersionId = required(this.tasks.get(value.id))
        return { table: 'asset_versions', id: await this.insert('asset_versions', { sessionId, kind: 'standard', taskVersionId, decision: value }) }
      }
      case 'report-check': {
        const taskVersionId = required(this.tasks.get(value.id))
        return { table: 'asset_versions', id: await this.insert('asset_versions', { sessionId, kind: 'report-check', taskVersionId, decision: value }) }
      }
      case 'run':
      case 'report': {
        if (value.authorization?.sessionId !== sessionId) throw new PlaygroundStoreError('PLAYGROUND_FORBIDDEN')
        const parameters = this.parameters(value)
        const { taskVersionId, method } = parameters
        const parent = this.experiments.get(this.hypothesis(value, method)) ?? null
        const prior = parent && this.owned(this.domain.table('experiment_versions'), parent)
        const experimentId = prior?.experimentId ?? brandString<Branded<'EidolonExperimentId'>>(randomUUID())
        const unchanged = prior && isDeepStrictEqual({ experimentId, parent: prior.parent, ...parameters }, prior)
        const experimentVersionId = unchanged ? parent : await this.insert('experiment_versions', { experimentId, parent, ...parameters })
        const id = await this.insert('runs', { sessionId, operationId, taskVersionId, experimentVersionId, request: value })
        return { table: 'runs', id }
      }
      case 'submitted':
      case 'end':
      case 'report-end': {
        const code = value.kind === 'report-end' ? value.run : value.id
        const runId = this.runs.get(code)
        if (!runId || this.owned(this.domain.table('runs'), runId).sessionId !== sessionId) {
          throw new PlaygroundStoreError('PLAYGROUND_FORBIDDEN')
        }
        const previous = this.last.get(runId) ?? null
        if (previous) {
          const prior = this.owned(this.domain.table('run_events'), previous).receipt
          if (isDeepStrictEqual(prior, { ...value, at: prior.at })) return
          if (prior.kind !== 'submitted') {
            if (value.kind === 'submitted') return
            throw new PlaygroundStoreError('PLAYGROUND_CONFLICT')
          }
          if (value.kind === 'submitted') throw new PlaygroundStoreError('PLAYGROUND_CONFLICT')
        }
        let assetVersionId: AssetId | null = null
        if (value.kind === 'end' && value.result) {
          const { volume, path } = value.result.model
          assetVersionId = await this.insert('asset_versions', { sessionId, kind: 'model', runId, volume, path })
        } else if (value.kind === 'report-end' && 'experiment' in value.outcome) {
          assetVersionId = await this.insert('asset_versions', {
            sessionId, kind: 'experiment', runId, digest: manifestDigest(value.outcome.experiment),
          })
        } else if (value.kind === 'report-end' && 'scores' in value.outcome) {
          assetVersionId = await this.insert('asset_versions', { sessionId, kind: 'report', runId, digest: value.outcome.scores.digest })
        }
        const id = await this.insert('run_events', { sessionId, runId, previous, receipt: value, assetVersionId })
        return { table: 'run_events', id }
      }
    }
  }
}
