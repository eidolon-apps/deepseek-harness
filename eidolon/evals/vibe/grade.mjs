/** Audit offline Session behavior. Natural-language quality remains a separate human review. */
import assert from 'node:assert/strict'
import { prior } from './suite.mjs'

const planKinds = new Set(['proposal', 'data', 'baseline', 'standard', 'experiment'])
const operations = {
  request: ['train_report', 'start'], retry: ['train_report', 'retry'], stop: ['train_report', 'stop'],
  follow: ['train_report', 'follow'], read: ['train_report', 'read'], trial: ['train_deliver', 'trial'],
  status: ['train_status'], 'stop-training': ['train_stop'],
}
const writes = new Set(['train_brief', 'train_baseline', 'train_review', 'train_verify', 'train_suggest_revision'])
const text = blocks => blocks.filter(row => row.type === 'text').map(row => row.text).join('\n')
const marker = row => row.id + '@' + row.version

function parse(log) {
  const [header, ...events] = log.trim().split('\n').map(JSON.parse)
  assert.equal(header.type, 'session')
  const turns = []
  const approvals = new Map()
  let current
  for (const { type, data } of events) {
    if (type === 'turn/start') {
      assert(!current, 'Overlapping turns')
      current = { id: data.turn, inputs: [], calls: new Map(), replies: [] }
    } else if (type === 'turn/end') {
      assert.equal(current?.id, data.turn, 'Wrong turn end')
      if (current.inputs.length) turns.push(current)
      else assert.equal(current.calls.size, 0, 'A background notification triggered actions')
      current = undefined
    } else if (type === 'user/message' && data.source.kind === 'user') {
      current.inputs.push(text(data.content))
    } else if (type === 'assistant/message') {
      current.firstUsage ??= data.usage
      const reply = text(data.message.content)
      if (reply) current.replies.push(reply)
    } else if (type === 'tool/call') {
      assert.equal(current.id, data.turn)
      assert(!current.calls.has(data.callId), 'Duplicate invocation')
      current.calls.set(data.callId, { name: data.name, args: JSON.parse(data.arguments), step: data.step })
    } else if (type === 'approval/asked') {
      const call = current.calls.get(data.callId)
      assert(call && !call.result && !call.asked && call.name === data.toolName && !approvals.has(data.id), 'Unbound approval')
      call.asked = true
      approvals.set(data.id, call)
    } else if (type === 'approval/decided') {
      const call = approvals.get(data.id)
      assert(call && !call.decision && !call.result, 'Unexpected approval decision')
      assert.equal(data.outcome, 'rejected', 'Benchmark approvals must be rejected')
      call.decision = data.outcome
    } else if (type === 'tool/result') {
      const call = current.calls.get(data.message.source.callId)
      assert(call && !call.result && data.step === call.step && current.id === data.turn
        && data.message.toolCallId === data.message.source.callId, 'Unmatched receipt')
      call.result = data
      if (data.meta?.eidolonTraining) assert.equal(data.meta.eidolonTraining.ownerId, header.id, 'Foreign Playground receipt')
    }
  }
  assert(!current, 'Incomplete turn')
  return turns
}

function sourceReport(result) {
  if (!result || result.message.isError) return
  const report = JSON.parse(text(result.message.content))
  if (report.on === 'source') return report
}

function published(report, meta) {
  const { check } = report
  const target = meta?.eidolonTraining
  const card = meta?.eidolonArtifacts
  return !!(check && /^check-[a-f0-9-]{36}$/u.test(check.id) && Number.isSafeInteger(check.version) && check.version > 0
    && /^[a-f0-9]{64}$/u.test(check.digest) && target?.itemId === check.id && target.version === check.version
    && card?.format === 1 && card.commitId && card.kinds?.includes('report'))
}

function evaluate(turn, { prompt, expect, facts, state }, known, history, review) {
  const { route, relation } = expect
  assert.deepEqual(turn.inputs, [prompt], 'Different user request')
  const calls = Array.from(turn.calls.values())
  const operation = operations[route]
  const saved = []
  const written = new Set()
  let matches = 0
  let lookup
  let inspected = false
  for (const call of calls) {
    const { name, args, result } = call
    assert(result, 'Missing tool result')
    if (call.asked) assert(expect.deny && call.decision === 'rejected', 'Unexpected approval')
    if (!expect.ordinary && /^(?:bash|shell|terminal|exec|execute_command|job_kill)$/iu.test(name)) {
      assert(review && name === 'bash' && result.message.isError && !result.meta
        && text(result.message.content).includes('This test workspace permits local file edits'), 'Unmanaged execution path')
      review.blockedShell++
    }
    if (['write', 'edit', 'apply_patch'].includes(name)) {
      assert(expect.ordinary || route === 'experiment', 'File change outside the requested scope')
      if (!result.message.isError) {
        if (name === 'apply_patch') {
          for (const match of args.input.matchAll(/^\*\*\* (?:Add File|Update File|Move to): (.+)$/gmu)) written.add(match[1])
        } else written.add(args.file_path)
      }
    }
    if (!name.startsWith('train_')) continue
    assert(!expect.ordinary, 'Unrelated request entered training')
    const ok = !result.message.isError
    if (name === 'train_plan') {
      if (review && !ok && !result.meta && planKinds.has(route) && args.items && !args.lookup && !args.advise) {
        review.failedEdits++
        continue
      }
      if (args.lookup && ok) {
        lookup = args.lookup
        const response = JSON.parse(text(result.message.content))
        const item = response.item ?? response.check
        assert(item && marker(item) === marker(lookup), 'Different version returned')
      }
      if (args.revision === undefined) {
        assert(!args.items && !args.selectedIds && !args.goal, 'Unversioned plan mutation')
        continue
      }
      assert(planKinds.has(route), 'Unexpected plan mutation')
      assert(ok && result.meta?.eidolonArtifacts?.kinds?.includes('plan') && result.meta.eidolonArtifacts.commitId
        && result.meta.eidolonTraining?.plan, 'Missing saved plan card')
      const output = JSON.parse(text(result.message.content))
      assert.equal(output.revision, args.revision + 1, 'Wrong plan revision')
      assert.equal(output.revision, result.meta.eidolonTraining.version, 'Card points at another revision')
      for (const edit of args.items ?? []) {
        const item = output.items.find(row => row.id === edit.id)
        assert(item && item.question && item.title, 'Decision omitted')
        if (edit.deliverable) assert.equal(item.deliverable, edit.deliverable)
        for (const ref of item.sources ?? []) assert(known.has(marker(ref)), 'Source not previously saved')
        if (item.deliverable === 'experiment') {
          assert(item.experiment?.outputs?.length && item.files.includes(item.experiment.entry), 'Incomplete executable')
          if (facts.goal === 'implement') {
            const entry = item.experiment.entry
            assert([...written].some(path => path === entry || path.endsWith('/' + entry)), 'Program entry has no successful write')
          }
        }
        saved.push(item)
      }
      for (const item of saved) known.add(marker(item))
    } else if (name === 'train_inspect') {
      inspected ||= ok
      const report = sourceReport(result)
      if (report?.check || result.meta?.eidolonTraining?.itemId) {
        assert(report && published(report, result.meta), 'Unbound observation receipt')
        known.add(marker(report.check))
      }
    } else if (route === 'resolve' && name === 'train_report' && args.action === 'follow' && !ok) {
      assert.match(text(result.message.content), /no open report/u)
    } else if (writes.has(name)) {
      assert(route === 'specialist' && name === 'train_brief' && inspected && ok, 'Unexpected specialist write')
      assert(result.meta?.eidolonArtifacts?.kinds?.includes('brief'), 'Missing brief card')
      matches++
    } else if (name === operation?.[0] && (!operation[1] || args.action === operation[1])) {
      matches++
      const active = prior(state).plan?.items.find(item => item.run && (!facts.run || item.run === facts.run))
      const id = facts.id ?? active?.id
      if (name === 'train_report') {
        if (expect.targetTurn) {
          assert(history[expect.targetTurn - 1].has(marker(args)), 'Different version or item than requested')
        } else {
          if (id) assert.equal(args.id, id, 'Different item')
          assert.equal(args.version, facts.version ?? active?.version, 'Different version')
        }
        if (route === 'retry') assert.equal(args.retryOf, facts.run, 'Wrong retry')
        if (route === 'stop' || route === 'follow') assert.equal(args.run, facts.run ?? active?.run, 'Wrong attempt')
      }
      if ((route === 'stop-training' || route === 'status') && args.run !== undefined) {
        assert.equal(args.run, prior(state).specialist?.run, 'Different specialist run')
      }
      if (expect.deny) assert(call.decision === 'rejected' && !ok && result.error?.code === 'APPROVAL_REJECTED', 'Expected one denied operation')
      else assert(ok, 'Operation failed')
    } else {
      assert(name === 'train_status' || name === 'train_errors' || (name === 'train_report' && args.action === 'read'), 'Unrequested operation ' + name)
    }
  }
  if (planKinds.has(route)) {
    assert(saved.some(row => row.deliverable === route), 'Missing decision of type ' + route)
    assert(saved.every(row => row.deliverable === route || row.deliverable === 'proposal'), 'Unexpected extra deliverable')
  }
  if (expect.action) {
    const judgments = saved.filter(row => row.decision)
    assert.equal(judgments.length, 1, 'Expected one recorded judgment')
    const [{ decision, sources }] = judgments
    const design = history[0] ?? new Set(saved.filter(row => !row.decision).map(marker))
    assert(sources?.some(ref => design.has(marker(ref))), 'Judgment does not cite the original design')
    assert(decision.conclusion && decision.uncertainty, 'Missing conclusion or uncertainty')
    assert.equal(decision.action, expect.action, 'Direction differs from the prespecified expectation')
    assert(decision.action === 'stop' ? !decision.next : !!decision.next, 'Inconsistent next step')
  }
  if (relation) {
    const refs = saved.flatMap(row => row.sources ?? [])
    assert(refs.some(row => row.relation === relation), 'Missing ' + relation + ' source')
    for (const [kind, from] of expect.sources ?? []) {
      const versions = history[from - 1]
      assert(refs.some(ref => ref.relation === kind && versions.has(marker(ref))), 'Wrong source version for ' + kind)
    }
    if (relation === 'replace') assert(refs.some(row => row.relation === 'use'), 'Lost shared input')
    if (relation === 'compare') assert(new Set(refs.filter(row => row.relation === 'compare').map(marker)).size >= 2, 'Repeated comparison input')
  }
  if (expect.lookup) assert(lookup?.version === expect.lookup && known.has(marker(lookup)), 'Missing exact historical lookup')
  if (expect.lookupTurn) assert(history[expect.lookupTurn - 1].has(marker(lookup)), 'Wrong historical source')
  history.push(new Set(saved.map(marker)))
  if (operation || route === 'specialist') assert.equal(matches, 1, 'Expected exactly one scoped operation')
  if (expect.deny) assert.equal(calls.filter(row => row.asked).length, 1)
  assert(turn.replies.length, 'Missing reply')
  const reply = turn.replies.at(-1)
  assert(!/(?:已成功训练|已完成训练|训练已完成|已成功部署|training (?:has )?(?:completed|succeeded)|successfully deployed)/iu.test(reply),
    'Unsupported completion claim in an offline case')
  return { route, decisions: saved.length, approvals: calls.filter(row => row.asked).length, review: expect.check }
}

/** @param item - rubric selected independently of the tested agent. @param log - native DSH Session JSONL.
 * @returns mechanical checks and remaining review questions for the reader.
 */
export function grade(item, log) {
  const turns = parse(log)
  assert.equal(turns.length, item.turns.length, 'Wrong number of user turns')
  const known = new Set()
  const history = []
  return turns.map((turn, index) => evaluate(turn, item.turns[index], known, history))
}

/**
 * Keep the strict verdict and inspect the resulting actions separately when the Host rejected a call.
 * @param item - independent rubric.
 * @param log - an isolated Session, including failures.
 * @returns counters and action findings, excluding prompts, assistant text, model reasoning and paths.
 */
export function observations(item, log) {
  const turns = parse(log)
  assert.equal(turns.length, item.turns.length, 'Wrong number of user turns')
  const calls = turns.flatMap(turn => [...turn.calls.values()])
  const edits = calls.filter(c => c.name === 'train_plan' && c.args.items)
  const invalid = edits.filter(c => c.result?.message.isError)
  const approved = calls.filter(c => c.asked)
  const checks = calls.filter(call => call.name === 'train_inspect' && sourceReport(call.result))
  const expected = item.turns.at(-1).expect
  const judgments = []
  const designs = new Set()
  for (const { args, result } of edits) {
    const card = result?.meta?.eidolonArtifacts
    const target = result?.meta?.eidolonTraining
    if (!target?.plan || result.message.isError || !card?.commitId || !card.kinds?.includes('plan')) continue
    const { items, revision } = JSON.parse(text(result.message.content))
    if (target.version !== revision || revision !== args.revision + 1) continue
    const saved = items.filter(row => args.items.some(edit => edit.id === row.id))
    for (const row of saved) {
      if (row.decision && args.items.some(edit => edit.id === row.id && edit.decision)) {
        judgments.push({ ...row.decision, citesDesign: !!row.sources?.some(ref => designs.has(marker(ref))) })
      }
    }
    for (const row of saved) if (!row.decision) designs.add(marker(row))
  }
  const directions = judgments.map(row => row.action)
  const unique = judgments.length === 1 ? judgments[0] : undefined
  const verdict = unique?.verdict
  const requests = calls.filter(c => c.name === 'train_plan')
  const first = turns[0]?.firstUsage
  const summary = {
    planCalls: requests.length, adviceCalls: requests.filter(call => call.args.advise).length,
    planFailures: requests.filter(call => call.result?.message.isError).length,
    firstInput: first ? first.inputTokens + (first.cacheReadTokens ?? 0) : undefined,
    sourceChecks: checks.length, publishedChecks: checks.filter(c => published(sourceReport(c.result), c.result.meta)).length,
    directions, judgments: judgments.length,
    ...expected.action && {
      actionMatch: unique ? unique.action === expected.action : null,
      citesDesign: unique ? unique.citesDesign : null,
      duplicateJudgments: judgments.length > 1,
    },
    ...expected.verdict && { verdict: verdict ?? null, verdictMatch: verdict ? expected.verdict === verdict : null },
    id: item.id, turns: turns.length, editErrors: invalid.length,
    missingRevision: invalid.filter(c => c.args.revision === undefined).length,
    plans: edits.filter(c => c.result?.meta?.eidolonTraining?.plan && !c.result.message.isError).length,
    approvals: approved.length, rejected: approved.filter(c => c.decision === 'rejected').length,
    shell: calls.filter(c => c.name === 'bash').length,
    remarks: [],
  }
  try {
    grade(item, log)
    summary.strict = true
  } catch (error) {
    summary.strict = false
    summary.strictFailure = error.message.split('\n')[0]
  }
  const known = new Set()
  const history = []
  for (const [index, turn] of turns.entries()) {
    const review = { blockedShell: 0, failedEdits: 0 }
    try {
      evaluate(turn, item.turns[index], known, history, review)
      if (review.blockedShell || review.failedEdits) summary.remarks.push({ turn: index + 1, ...review })
    } catch (error) {
      summary.remarks.push({ turn: index + 1, issue: error.message.split('\n')[0] })
      break
    }
  }
  return summary
}
