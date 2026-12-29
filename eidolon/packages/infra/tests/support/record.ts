import { randomUUID } from 'node:crypto'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { TrainingRecord } from '../../src/train/record.ts'
import type { Runs } from '../../src/train/runs.ts'

export function memoryRecord(folder: string, id = 'fixture') {
  let revision = 0
  const record: TrainingRecord = new TrainingRecord(folder, {
    sessionId: brandString<SessionId>(id), entries: [], revision, reopen: () => record,
    checkDispatch() {},
    async publish() { return { revision: ++revision } },
  })
  return record
}

export async function approved(runs: Runs, record: TrainingRecord, version: number, follower = {}) {
  await record.commit()
  const exec = { token: Symbol() as ToolExecution['token'], signal: new AbortController().signal, callId: brandString<ToolExecution['callId']>(randomUUID()) }
  await runs.forApproval(record, version, exec)
  return runs.startApproved(() => record, version, follower, exec)
}
