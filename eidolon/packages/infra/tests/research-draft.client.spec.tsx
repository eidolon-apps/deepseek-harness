// @vitest-environment jsdom
/** Exercise local previews with the published Conversation editor and no transport. */
import { Context } from '@deepseek-ai/cordis'
import { brandNumber, brandString } from '@deepseek-ai/dsh-brand'
import type { UseResource } from '@deepseek-ai/dsh-client-resources/client'
import type { InputActions } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { SessionSourceDescriptor } from '@deepseek-ai/dsh-client-ui-session/client'
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import { draftFor } from '../src/client/draft.ts'
import { DirectionDialog } from '../src/client/DirectionDialog.tsx'
import { ExplorationDrafts } from '../src/client/exploration-draft.ts'
import type { AppliedExample } from '../src/client/ExplorationExamples.tsx'
import { en, zh } from '../src/client/locales.ts'
import { Plan } from '../src/client/Plan.tsx'
import { DraftReview } from '../src/client/Playground.tsx'
import { preferencePrompt } from '../src/client/ProposalReference.ts'
import { ReportReference } from '../src/client/ReportReference.tsx'
import { attemptName, researchSource } from '../src/client/ResearchReference.ts'
import { ResearchTrail } from '../src/client/ResearchTrail.tsx'
import { artifactReference, type ArtifactOccurrence } from '../src/shared/artifacts.ts'
import type { Exploration } from '../src/shared/exploration.ts'
import type { EidolonPlan, EidolonTrainingSnapshot, EidolonWorkId, EidolonWorkItem } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules('@deepseek-ai/dsh-client-ui-slots/client', '@deepseek-ai/dsh-client-ui-conversation/client')
  Object.defineProperty(ui.document.defaultView!, 'localStorage', { value: window.localStorage })
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

const ownerId = brandString<SessionId>('draft-owner')
const original: EidolonWorkItem = {
  id: brandString<EidolonWorkId>('internal_a'), version: 3, title: 'Original method', question: 'What can we keep?',
  files: [], missing: [], dependsOn: [], selected: false, status: 'proposed', deliverable: 'proposal',
}
const alternative = { ...original, id: brandString<EidolonWorkId>('internal_b'), title: 'Alternative method' }
const plan: EidolonPlan = { ownerId, revision: 5, goal: 'Compare methods', items: [original, alternative] }
const noop = () => () => {}
const fixed = <T,>(value: T) => ({ get: () => value, getSnapshot: () => value, subscribe: noop })

async function setup(copy: Record<string, string>) {
  const ui = page.current!
  const conversation = await ui.modules.import('@deepseek-ai/dsh-client-ui-conversation/client') as
    typeof import('@deepseek-ai/dsh-client-ui-conversation/client')
  const ctx = new Context()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  onTestFinished(async () => {
    act(() => { root.unmount() })
    container.remove()
    vi.unstubAllGlobals()
    await ctx.fiber.dispose()
  })
  const session = {
    ...fixed({ openState: 'open', sessionId: ownerId, removed: false, subagent: null }),
    sessionId: ownerId, projections: { faceOf: () => fixed(undefined) },
  }
  const binding = { ctx, sessionId: ownerId, session, eventSource: fixed({ entries: [] }) }
  ctx.provide('sessions', {
    sessionOf: () => session, binding: () => binding, retainInfo: () => fixed({ retainedBy: { mainView: 1 } }),
    subagentAddress: () => undefined, retain: () => ({ release() {} }), list: fixed({ byId: {} }),
  })
  ctx.provide('sidebarRight', { mounted: fixed(ownerId), isFullscreen: () => false })
  ctx.provide('slots', { registerFactory: noop, inject: noop, subscribe: noop, entries: () => [] })
  type InputProvider = SessionSourceDescriptor<readonly string[], undefined, readonly ['inputActions']>
  let provider: InputProvider | undefined
  const provide = (source: InputProvider) => {
    if (source.props?.includes('inputActions')) provider = source
    return noop()
  }
  const pending = new Map<SessionId, { kind: string }>()
  ctx.provide('uiSession', { provide, pendingInteractions: fixed(pending) })
  ctx.provide('locale', { register: noop, bind: () => String, subscribe: noop })
  ctx.provide('configForms', { get: () => undefined, developerTools: { enabled: fixed(false) } })
  let visible: EidolonTrainingSnapshot = { state: 'empty', plan }
  ctx.provide('resources', { source: () => fixed({ status: 'live', value: visible }) })
  const snapshot = vi.fn(async () => ({ ok: true, value: visible }))
  const artifacts = vi.fn<Context['remote']['eidolonBoard']['artifacts']>()
  ctx.provide('remote', { eidolonTraining: { snapshot }, eidolonBoard: { artifacts } })
  conversation.apply(ctx, { maxConcurrentFileUploads: fixed(1), busyEnter: fixed('queue' as const) })
  await vi.waitFor(() => { expect(ctx.get('conversation')).toBeDefined() })
  const editor = ctx.get('conversation')!.input.for(ctx)
  const submit = vi.spyOn(editor, 'submit')
  const generation = fixed({ id: 1, host: { home: '/home' } })
  const prepareDraft = draftFor(ctx, ownerId, generation)
  const exploration = new ExplorationDrafts(ctx, generation)
  const refresh = vi.fn()
  const codec = researchSource(ctx, generation, { refresh }).codec!
  const serialize = () => codec.serialize(editor.state.getSnapshot().occurrences[0]!.ref, new AbortController().signal)
  const t = (key: string, params: Record<string, unknown> = {}) =>
    copy[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))
  const dialog = () => ui.document.querySelector<HTMLElement>('[role=dialog]')!
  const click = (label: string, scope = dialog()) => {
    const button = [...scope.querySelectorAll('button')].find(node => node.textContent === label)
    act(() => { button!.click() })
  }
  const publish = (items: readonly EidolonWorkItem[], observations: EidolonPlan['observations'] = []) => {
    visible = { state: 'empty', plan: { ...plan, items, observations } }
    return visible.plan!
  }
  const render = (item: EidolonWorkItem) => {
    const record = publish([item])
    act(() => { root.render(<Plan t={t} plan={record} prepareDraft={prepareDraft}
      address="plan" live target={undefined} choose={vi.fn()} />) })
  }
  const scores = (value: Extract<EidolonTrainingSnapshot, { state: 'ready' }>) => {
    visible = value
    act(() => { root.render(<ReportReference t={t} address="run" value={value} prepareDraft={prepareDraft} />) })
  }
  const actions = () => provider!.resolve(ctx.sessions.binding(ownerId)!).props!.inputActions as InputActions
  return { prepareDraft, exploration, t, dialog, click, editor, actions, root, container, publish, render, submit, serialize, snapshot, refresh, artifacts, scores, pending }
}

const suggestions = {
  evidence: 'Published count: 27', limit: 'Coverage unknown',
  choices: [{ label: 'Coverage', prompt: 'Which groups may be missing?' }, { label: 'Split', prompt: 'How can we check independence?' }],
}

it.each([zh, en])('adds just the selected question after rechecking the reference ($directionTitle)', async copy => {
  const { editor, t, root, dialog, actions, click, prepareDraft, submit } = await setup(copy)
  const close = vi.fn()
  const verify = vi.fn(async () => true)
  editor.setDraft('Discuss only.')
  const prepare = (prompt: string) => prepareDraft(prompt, undefined, { ...editor.state.getSnapshot(), inputActions: actions() })
  const show = (key: string) => act(() => {
    root.render(<DirectionDialog key={key} t={t} source="Selected version" directions={suggestions}
      prepare={prepare} verify={verify} expired={vi.fn()} close={close} />)
  })
  const [first, second] = suggestions.choices
  show('initial')
  expect(dialog().textContent).toContain(suggestions.limit)
  expect(dialog().querySelector('[aria-pressed=true]')).toBeNull()
  click(copy.exampleAppend)
  click(first!.label + first!.prompt)
  click(second!.label + second!.prompt)
  expect(verify).not.toHaveBeenCalled()
  expect(editor.state.getSnapshot().draft).toBe('Discuss only.')
  await act(async () => { click(copy.exampleAppend) })
  expect(editor.state.getSnapshot().draft).toBe('Discuss only.\n' + second!.prompt)
  show('change')
  click(first!.label + first!.prompt)
  expect(dialog().textContent).toContain(copy.materialPrevious)
  await act(async () => { click(copy.materialReplace) })
  expect(editor.state.getSnapshot().draft).toBe('Discuss only.\n' + first!.prompt)
  expect(close).toHaveBeenCalledTimes(2)
  expect(verify).toHaveBeenCalledTimes(2)
  expect(submit).not.toHaveBeenCalled()
})

it.each(['cancel', 'unmount', 'edit', 'deny', 'offline'])('leaves a pending material question unapplied on %s', async reason => {
  const { editor, t, root, dialog, actions, click, prepareDraft, submit } = await setup(zh)
  const reply = Promise.withResolvers<boolean>()
  const verify = vi.fn((_signal: AbortSignal) => reply.promise)
  const expired = vi.fn()
  const close = vi.fn()
  editor.setDraft('Keep this.')
  const prepare = (prompt: string) => prepareDraft(prompt, undefined, { ...editor.state.getSnapshot(), inputActions: actions() })
  act(() => { root.render(<DirectionDialog t={t} source="One" directions={suggestions}
    prepare={prepare} verify={verify} expired={expired} close={close} />) })
  const choice = suggestions.choices[0]!
  click(choice.label + choice.prompt)
  click(zh.exampleAppend)
  expect(dialog().textContent).toContain(zh.directionVerifying)
  click(zh.exampleAppend)
  expect(verify).toHaveBeenCalledOnce()
  if (reason === 'cancel') click(zh.cancel)
  if (reason === 'unmount') act(() => { root.render(null) })
  if (reason === 'edit') editor.setDraft('Edited draft.')
  await act(async () => {
    if (reason === 'offline') reply.reject(new Error('offline'))
    else reply.resolve(reason !== 'deny')
  })
  expect(verify.mock.calls[0]![0].aborted).toBe(reason === 'cancel' || reason === 'unmount')
  expect(expired).toHaveBeenCalledTimes(reason === 'deny' || reason === 'offline' ? 1 : 0)
  expect(close).toHaveBeenCalledTimes(reason === 'cancel' ? 1 : 0)
  expect(editor.state.getSnapshot().draft).toBe(reason === 'edit' ? 'Edited draft.' : 'Keep this.')
  expect(submit).not.toHaveBeenCalled()
})

const tie: AppliedExample = { topic: 'Preference', option: 'Tie', question: zh.exampleTieText }
const ranked: AppliedExample = { topic: 'Preference', option: 'Ranked', question: zh.exampleRankedText }

it('switches a tied pair to a preference and back without replacing locks, original text or references', async () => {
  const { editor, exploration, prepareDraft, submit, t } = await setup(zh)
  const choices: Exploration = { method: 'dpo', updates: 'lora', locked: ['method', 'updates'] }
  editor.setDraft('先解释，别训练。')
  expect(editor.addReferences([{
    source: 'reference', ref: 'pairs', label: '评审记录', clipboardText: '@reviewed answer pairs',
  }])).toBe(true)
  const before = editor.state.getSnapshot()
  const preferences = preferencePrompt(t, choices)
  const preview = (example: AppliedExample, text = example.question) => {
    const edit = exploration.open(ownerId)!
    const result = edit.append(choices, text, prepareDraft, example)
    if (typeof result === 'string') throw new Error(result)
    return result
  }
  expect(preview(tie, preferences + '\n' + tie.question).confirm()).toBe('added')
  for (const [from, to] of [[tie, ranked], [ranked, tie]] as const) {
    expect(exploration.open(ownerId)).toMatchObject({ previous: choices, applied: from })
    const change = preview(to)
    expect(change.replace?.previous).toBe(from.question)
    expect(change.replace?.confirm()).toBe('added')
    expect(change.confirm()).toBe('draftBlocked')
    expect(editor.state.getSnapshot().draft).toBe([before.draft, preferences, to.question].join('\n'))
    expect(editor.state.getSnapshot().occurrences).toEqual(before.occurrences)
  }
  expect(exploration.open(ownerId)).toMatchObject({ previous: choices, applied: tie })
  expect(submit).not.toHaveBeenCalled()
})

it('keeps both example questions only on explicit append', async () => {
  const { editor, exploration, prepareDraft, submit } = await setup(zh)
  expect(exploration.open(ownerId)!.append({}, tie.question, prepareDraft, tie)).toBe('added')
  const next = exploration.open(ownerId)!.append({}, ranked.question, prepareDraft, ranked)
  if (typeof next === 'string') throw new Error(next)
  expect(editor.state.getSnapshot().draft).toBe(tie.question)
  expect(next.confirm()).toBe('added')
  expect(next.replace?.confirm()).toBe('draftBlocked')
  expect(editor.state.getSnapshot().draft).toBe(tie.question + '\n' + ranked.question)
  expect(exploration.open(ownerId)?.applied).toEqual(ranked)
  expect(submit).not.toHaveBeenCalled()
})

it.each(['text', 'attachment'])('invalidates an example replacement after the user changes the draft %s', async kind => {
  const { editor, exploration, prepareDraft, submit } = await setup(zh)
  expect(exploration.open(ownerId)!.append({}, tie.question, prepareDraft, tie)).toBe('added')
  const preview = () => {
    const result = exploration.open(ownerId)!.append({}, ranked.question, prepareDraft, ranked)
    if (typeof result === 'string') throw new Error(result)
    return result
  }
  const pending = preview()
  if (kind === 'text') editor.setDraft('我会自己改。\n' + tie.question)
  else expect(editor.addAttachments([brandString<Parameters<typeof editor.addAttachments>[0][number]>('pairs')])).toBe(true)
  const changed = editor.state.getSnapshot()
  expect(pending.replace?.confirm()).toBe('draftBlocked')
  expect(pending.confirm()).toBe('draftBlocked')
  expect(exploration.open(ownerId)?.applied).toBeUndefined()
  expect(preview().replace).toBeUndefined()
  expect(editor.state.getSnapshot()).toBe(changed)
  expect(submit).not.toHaveBeenCalled()
})

it('offers replacement only for the unchanged material question, preserving text and both reference chips', async () => {
  const { editor, prepareDraft, actions, submit } = await setup(zh)
  const inputActions = actions()
  editor.setDraft('先不训练。\nKeep both sources.')
  expect(editor.addReferences(['east', 'west'].map(ref => ({
    source: 'datasets', label: ref, ref, clipboardText: 'A long description for ' + ref,
  })))).toBe(true)
  const before = editor.state.getSnapshot()
  const preview = (text: string) => {
    const result = prepareDraft(text, undefined, { ...editor.state.getSnapshot(), inputActions })
    if (typeof result === 'string') throw new Error(result)
    return result
  }
  expect(preview(zh.discussErrorsPrompt).confirm()).toBe('added')
  const next = preview(zh.discussSamplesPrompt)
  expect(next.replace?.previous).toBe(zh.discussErrorsPrompt)
  expect(next.replace?.confirm()).toBe('added')
  expect(editor.state.getSnapshot().draft).toBe(before.draft + '\n' + zh.discussSamplesPrompt)
  expect(editor.state.getSnapshot().occurrences).toEqual(before.occurrences)
  expect(next.confirm()).toBe('draftBlocked')
  const stale = preview(zh.discussErrorsPrompt)
  const custom = 'I changed my mind. ' + zh.discussSamplesPrompt
  editor.setDraft(custom)
  expect(stale.replace?.confirm()).toBe('draftBlocked')
  expect(preview(zh.discussErrorsPrompt).replace).toBeUndefined()
  expect(editor.state.getSnapshot().draft).toBe(custom)
  expect(submit).not.toHaveBeenCalled()
})

it.each([zh, en])('reviews both sources and appends one removable pair only after $append', async copy => {
  const { prepareDraft, t, editor, root, publish, dialog, click, submit } = await setup(copy)
  const names = { first: original.title.repeat(6), second: alternative.title.repeat(6) }
  const body = t('researchPair', names)
  const prompt = t('compareDraft', names)
  const prepare = () => prepareDraft(prompt, {
    ownerId, address: 'plan', target: { ownerId, itemId: alternative.id, version: 3 },
    compare: { address: 'plan', target: { ownerId, itemId: original.id, version: 3 } },
    research: true, quote: '[train_plan internal_a@3]\n[train_plan internal_b@3]', quoteSummary: { label: copy.researchFrom, body },
  })
  const report = vi.fn()
  const preview = () => {
    const draft = prepare()
    act(() => { root.render(<DraftReview t={t} draft={draft} report={report} />) })
    expect(dialog().textContent).toContain(body)
    expect(dialog().textContent).toContain(copy.referenceDraftHint)
    expect(dialog().textContent).not.toMatch(/internal_|train_plan|@3/u)
  }
  editor.setDraft('Keep my question')
  const attachment = brandString<Parameters<typeof editor.addAttachments>[0][number]>('table')
  editor.addAttachments([attachment])
  editor.addReferences([{ source: 'reference', ref: 'file', label: 'Notes', clipboardText: '@notes' }])
  const before = editor.state.getSnapshot()
  preview()
  click(copy.cancel)
  expect(report).toHaveBeenLastCalledWith(undefined)
  expect(editor.state.getSnapshot()).toEqual(before)
  preview()
  editor.removeAttachment(attachment)
  click(copy.append)
  expect(report).toHaveBeenLastCalledWith('draftBlocked')
  expect(editor.state.getSnapshot().draft).toBe(before.draft)
  editor.addAttachments([attachment])
  preview()
  publish([alternative])
  click(copy.append)
  expect(report).toHaveBeenLastCalledWith('draftBlocked')
  expect(editor.state.getSnapshot().draft).toBe(before.draft)
  publish(plan.items)
  preview()
  click(copy.append)
  expect(report).toHaveBeenLastCalledWith('added')
  const after = editor.state.getSnapshot()
  expect(after.attachmentIds).toEqual(before.attachmentIds)
  expect(after.occurrences).toHaveLength(2)
  expect(after.occurrences[0]).toEqual(before.occurrences[0])
  expect(after.occurrences[1]).toMatchObject({
    label: body, clipboardText: '\n> [train_plan internal_a@3]\n> [train_plan internal_b@3]\n',
  })
  expect(after.draft).toContain('Keep my question')
  expect(after.draft).toContain(prompt)
  expect(prepare()).toBe('duplicate')
  expect(submit).not.toHaveBeenCalled()
})

const study: EidolonWorkItem = {
  ...original, selected: true, status: 'ready', deliverable: 'experiment', files: ['entry.py'],
  experiment: { entry: 'entry.py', outputs: ['score.csv'], seconds: 90, gpus: 0 },
}

it.each([zh, en])('dismisses the success notice after $append and keeps later feedback visible', async copy => {
  const { render, editor, container, click, publish } = await setup(copy)
  const notices = page.current!.document.body
  render(original)
  vi.useFakeTimers()
  try {
    click(copy.planDiscuss, container)
    click(copy.append)
    expect(editor.state.getSnapshot().draft).toContain(original.title)
    expect(container.textContent).not.toContain(copy.added)
    expect(notices.querySelector('[role=alert]')?.textContent).toContain(copy.added)
    editor.setDraft('')
    act(() => { vi.runOnlyPendingTimers() })
    render(original)
    expect(notices.textContent).not.toContain(copy.added)
    expect(container.textContent).not.toContain(copy.added)

    click(copy.planDiscuss, container)
    click(copy.append)
    click(copy.planDiscuss, container)
    act(() => { vi.runOnlyPendingTimers() })
    expect(notices.textContent).not.toContain(copy.added)
    expect(container.textContent).toContain(copy.duplicate)

    editor.setDraft('')
    click(copy.planDiscuss, container)
    publish([])
    click(copy.append)
    expect(container.textContent).toContain(copy.draftBlocked)
    expect(notices.textContent).not.toContain(copy.added)
    expect(editor.state.getSnapshot().draft).toBe('')
  } finally {
    vi.useRealTimers()
  }
})

it.each([zh, en])('distinguishes deployment from a call ID without offering a second start in $pendingWork', async copy => {
  const { t, render, container, submit } = await setup(copy)
  for (const [stage, label] of [['deployed', copy.pendingCall], ['submitted', copy.pendingOutcome], ['preparing', copy.pendingWork]] as const) {
    const item = { ...study, status: 'pending' as const, run: 'report-private', stage }
    render(item)
    expect(container.textContent).toContain(label)
    expect(container.textContent).toContain(copy.experimentFollow)
    expect(container.textContent).not.toContain(copy.experimentStart)
    expect(attemptName(item, item.run, t)).toBe(t('researchAttempt', { number: 1, state: label }))
  }
  render({ ...study, status: 'running', run: 'report-private', stage: 'deployed' })
  expect(container.textContent).toContain(copy.deployed)
  expect(container.textContent).not.toContain(copy.pendingCall)
  render({ ...study, status: 'running', run: 'report-private', stage: 'finished' })
  expect(container.textContent).toContain(copy.checkingReceipt)
  expect(container.textContent).not.toContain(copy.finished)
  expect(submit).not.toHaveBeenCalled()
})

it('keeps an edited draft when a run request is stale and appends only a status question for an uncertain run', async () => {
  const { t, render, editor, container, dialog, click, submit } = await setup(zh)
  render(study)
  click(zh.experimentStart, container)
  expect(dialog().textContent).toContain(study.title)
  expect(dialog().textContent).not.toMatch(/internal_|train_plan|@3/u)
  editor.setDraft('Only review this method')
  click(zh.append)
  expect(editor.state.getSnapshot().draft).toBe('Only review this method')
  expect(container.textContent).toContain(zh.draftBlocked)
  render({ ...study, status: 'pending', run: 'report-private' })
  click(zh.experimentFollow, container)
  expect(dialog().textContent).not.toMatch(/internal_|report-private|train_plan|@3/u)
  click(zh.append)
  const { draft, occurrences } = editor.state.getSnapshot()
  const reference = occurrences[0]!
  expect(reference.clipboardText).toContain('[train_plan internal_a@3 run report-private]')
  expect(reference.label).toContain(zh.pendingWork)
  const request = draft.slice(reference.offset + reference.length).trim()
  expect(request).toBe(t('experimentFollowPrompt', { name: study.title }))
  expect(request).not.toMatch(/internal_|report-private|train_plan|@3|重试/u)
  expect(submit).not.toHaveBeenCalled()
})

it('previews metrics locally and blocks sending the exact experiment reference after access is revoked', async () => {
  const { render, editor, container, dialog, click, submit, serialize, snapshot, refresh, publish } = await setup(zh)
  const run = 'report-private'
  render({ ...study, status: 'done', run, result: {
    run, seconds: 45, volume: 'volume', digest: 'hidden-digest', files: [], missing: ['score.csv'],
    metrics: [{ name: 'accuracy', value: 0.75 }],
  } })
  editor.setDraft('Keep this note')
  const insert = vi.spyOn(editor, 'insertQuote')
  click(zh.analyzeReport, container)
  expect(dialog().textContent).toContain(study.title)
  expect(dialog().textContent).toContain('accuracy = 0.75')
  expect(dialog().textContent).toContain('score.csv')
  expect(dialog().textContent).not.toMatch(/internal_|report-private|hidden-digest/u)
  click(zh.append)
  expect(insert).not.toHaveBeenCalled()
  const before = editor.state.getSnapshot()
  const reference = before.occurrences[0]!
  const token = '\n> [train_plan internal_a@3 run report-private]\n'
  expect(reference).toMatchObject({ source: 'eidolon-research', label: expect.stringContaining(study.title), clipboardText: token })
  expect(reference.label).not.toMatch(/internal_|report-private|hidden-digest|accuracy|score.csv/u)
  expect(before.draft.slice(0, reference.offset).trim()).toBe('Keep this note')
  expect(before.draft.slice(reference.offset + reference.length).trim()).toBe(zh.analyzeQuestion)
  expect(snapshot).not.toHaveBeenCalled()
  snapshot.mockResolvedValueOnce({ ok: true, value: { state: 'forbidden' } })
  await expect(serialize()).rejects.toThrow('researchPinsDenied')
  expect(refresh).toHaveBeenCalledExactlyOnceWith(ownerId)
  expect(editor.state.getSnapshot()).toEqual(before)
  await expect(serialize()).resolves.toBe(token)
  publish([{ ...study, status: 'done', run: 'different' }])
  await expect(serialize()).rejects.toThrow('researchPinsInvalid')
  expect(editor.state.getSnapshot()).toEqual(before)
  expect(submit).not.toHaveBeenCalled()
})

it('keeps the table summary out of an unprompted reference and rejects a replaced attempt at confirmation', async () => {
  const { render, editor, container, dialog, click, publish, serialize } = await setup(en)
  const run = 'check-1'
  const table: EidolonWorkItem = { ...original, deliverable: 'data', selected: true, status: 'done', run,
    report: { run, digest: 'private', volume: 'volume', path: 'private.csv', rows: 12500, kept: 12475,
      duplicates: 20, conflicts: 3, missing: 2, reloaded: true } }
  render(table)
  click(en.quoteReport, container)
  expect(dialog().textContent).toContain('12475')
  expect(dialog().textContent).not.toMatch(/private|internal_a|check-1/u)
  publish([{ ...table, run: 'other' }])
  click(en.append)
  expect(container.textContent).toContain(en.draftBlocked)
  expect(editor.state.getSnapshot().draft).toBe('')
  publish([table])
  click(en.quoteReport, container)
  click(en.append)
  const { draft, occurrences } = editor.state.getSnapshot()
  expect(occurrences).toHaveLength(1)
  expect(draft.trim()).toBe(occurrences[0]!.clipboardText.trim())
  await expect(serialize()).resolves.toBe('\n> [train_plan internal_a@3 run check-1]\n')
  click(en.quoteReport, container)
  expect(container.textContent).toContain(en.duplicate)
})

const run = { id: 'run-2', version: 2, created: '2026-12-01T00:00:00Z', status: 'done' } as const
const ready: Extract<EidolonTrainingSnapshot, { state: 'ready' }> = {
  state: 'ready', record: { id: ownerId, version: 2, latestVersion: 2, versions: [2],
    standardVersion: 1, goal: 'Check the candidate', train: 200, dev: 100, test: 100 },
  runs: [run], selected: { ...run, minutes: 3, gpus: 1, memoryGiB: 4,
    acceptance: { metric: 'wrong', value: 8, rows: 100, errors: 8, of: 100, verdict: 'missed', limits: [] } },
}
const published: ArtifactOccurrence = {
  turnSeq: brandNumber<SessionSeq>(1), callSeq: brandNumber<SessionSeq>(2), resultSeq: brandNumber<SessionSeq>(3),
  callId: brandString<ArtifactOccurrence['callId']>('status'),
  commitId: brandString<ArtifactOccurrence['commitId']>('00000000-0000-4000-8000-000000000002'),
  target: { ownerId, version: 2, runId: run.id }, kinds: ['evaluation'],
}
const listing = (...entries: ArtifactOccurrence[]) => ({ ok: true, value: { state: 'ready', page: { entries } } } as const)

it.each([
  { text: '', body: 'Assessment', details: 'Assessment\nrun-2\n8/100' },
  { text: 'Review these scores', body: 'Assessment · run-2', details: 'Assessment · run-2' },
])('rechecks a receipt with a display description and sends only its address for "$body"', async ({ text, body, details }) => {
  const { scores, prepareDraft, editor, artifacts, serialize } = await setup(en)
  scores(ready)
  const marker = artifactReference(published, 'evaluation')
  const selection = {
    ownerId, address: 'run', target: published.target, quote: marker + '\n' + details, quoteSummary: { body, detail: '8/100' },
  }
  expect(prepareDraft(text, { ...selection, quote: details })).toBe('draftBlocked')
  const draft = prepareDraft(text, selection)
  if (typeof draft === 'string') throw new Error('Missing receipt preview')
  expect(draft).toMatchObject({ prompt: text, reference: 'Assessment', reportSummary: '8/100' })
  expect(draft.confirm()).toBe('added')
  const before = editor.state.getSnapshot()
  expect(before.draft).not.toMatch(/Assessment|8\/100|run-2/u)
  expect(before.draft).toContain(text)
  artifacts.mockResolvedValueOnce({ ok: true, value: { state: 'forbidden' } }).mockResolvedValue(listing(published))
  await expect(serialize()).rejects.toThrow('researchPinsDenied')
  expect(editor.state.getSnapshot()).toEqual(before)
  await expect(serialize()).resolves.toBe('\n> ' + marker + '\n')
})

it('resolves the selected evaluation across pages and rechecks the original artifact on every submission', async () => {
  const { scores, artifacts, container, click, dialog, editor, serialize, refresh } = await setup(zh)
  scores(ready)
  const other = { ...published, target: { ...published.target, runId: 'run-1' } }
  artifacts.mockResolvedValueOnce({ ok: true, value: { state: 'ready', page: {
    entries: [other, { ...published, assessment: 'independent' }], beforeSeq: brandNumber<SessionSeq>(6),
  } } }).mockResolvedValue(listing(published))
  await act(async () => { click(zh.analyzeReport, container) })
  expect(artifacts).toHaveBeenNthCalledWith(2, { sessionId: ownerId, beforeSeq: 6 }, expect.any(AbortSignal))
  expect(dialog().textContent).toContain('8/100')
  expect(dialog().textContent).toContain(ready.record.goal)
  expect(dialog().textContent).not.toMatch(/run-2|artifact:|00000000/u)
  click(zh.append)
  const before = editor.state.getSnapshot()
  const token = '\n> ' + artifactReference(published, 'evaluation') + '\n'
  expect(before.occurrences[0]).toMatchObject({ source: 'eidolon-research', clipboardText: token })
  expect(before.draft).toContain(zh.analyzeQuestion)
  expect(before.draft).not.toMatch(/run-2|8\/100/u)
  artifacts.mockResolvedValueOnce({ ok: true, value: { state: 'forbidden' } })
  await expect(serialize()).rejects.toThrow('researchPinsDenied')
  expect(refresh).toHaveBeenCalledExactlyOnceWith(ownerId)
  expect(editor.state.getSnapshot()).toEqual(before)
  await expect(serialize()).resolves.toBe(token)
  expect(artifacts).toHaveBeenLastCalledWith({ sessionId: ownerId, beforeSeq: 4 }, expect.any(AbortSignal))
})

it('never substitutes an internal score or a run receipt for an independent evaluation', async () => {
  const { scores, artifacts, container, click, dialog, editor, serialize } = await setup(zh)
  const learning = {
    model: 'teacher', sourceDigest: 'private', callDigest: 'private',
    evaluation: { run: run.id, scoring: 'private', weights: 'private', inference: 'private', matched: 80, rows: 91,
      whole: { baseline: 10, candidate: 5 }, fields: [], critical: { eligible: 44, baseline: 4, candidate: 2 },
      verdict: 'passed' as const },
  }
  scores({ ...ready, learning })
  artifacts.mockResolvedValueOnce(listing(published, { ...published, kinds: ['run'] }))
  await act(async () => { click(zh.quoteReport, container) })
  expect(container.textContent).toContain(zh.recordWithoutMessage)
  expect(editor.state.getSnapshot().draft).toBe('')
  const independent = { ...published, assessment: 'independent' as const, resultSeq: brandNumber<SessionSeq>(7) }
  artifacts.mockResolvedValue(listing(published, independent))
  await act(async () => { click(zh.quoteReport, container) })
  expect(dialog().textContent).toContain('91')
  expect(dialog().textContent).not.toMatch(/private|8\/100|run-2/u)
  click(zh.append)
  await expect(serialize()).resolves.toBe('\n> ' + artifactReference(independent, 'evaluation') + '\n')
  expect(editor.state.getSnapshot().draft).not.toMatch(/private|91|44/u)
})

it('cancels a pending lookup and uses only the same run when no score publication exists', async () => {
  const { scores, artifacts, container, click, dialog, editor, serialize } = await setup(en)
  scores(ready)
  const pending = Promise.withResolvers<ReturnType<typeof listing>>()
  const originalRun: ArtifactOccurrence = { ...published, kinds: ['run'] }
  artifacts.mockReturnValueOnce(pending.promise).mockResolvedValue(listing(originalRun))
  click(en.quoteReport, container)
  click(en.cancel, container)
  expect(artifacts.mock.calls[0]![1]?.aborted).toBe(true)
  await act(async () => { pending.resolve(listing(published)) })
  expect(dialog()).toBeNull()
  expect(editor.state.getSnapshot().draft).toBe('')
  await act(async () => { click(en.quoteReport, container) })
  click(en.append)
  await expect(serialize()).resolves.toBe('\n> ' + artifactReference(originalRun, 'run') + '\n')
})

async function inspectionDraft() {
  const view = await setup(zh)
  const { prepareDraft, t, root, editor, publish } = view
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
  const check = {
    id: brandString<EidolonWorkId>('check-orders'), version: 2, title: 'orders.csv', digest: 'a'.repeat(64),
    inspection: { on: 'source', filters: 1 },
    measurements: [
      { name: 'rows', value: 73 }, { name: 'filtered', value: 27 }, { name: 'emptyCells', value: 4 },
      { name: 'repeatedInputs', value: 6 }, { name: 'conflicts', value: 3 },
    ],
  } as const
  const previous = { ...check, version: 1, digest: 'b'.repeat(64) }
  const record = publish([], [check, previous])
  const useResource = ((address: string) => ({
    status: 'live', failure: undefined, value: address.includes('eidolon-history')
      ? { state: 'ready', versions: [] } : { state: 'empty', plan: record },
  })) as UseResource
  act(() => { root.render(<ResearchTrail t={t} view="map" setView={noop} sessionId={ownerId} directory="local"
    head={{ ownerId, title: 'Study', revision: 2 }} pinned={undefined} requested back={undefined} first={undefined}
    linked={undefined} selected={{ key: 'check-orders@2' }} cards={[]} occurrences={[]} fallback={null}
    receipt={() => null} resume={noop} compare={noop} reveal={noop} select={noop} showRequest={noop}
    useResource={useResource} prepareDraft={prepareDraft} />) })
  editor.setDraft('保留原方法。只讨论，不训练。')
  return { ...view, check, previous }
}

it('cites the exact filtered check, preserving draft instructions and rechecking its version before sending', async () => {
  const { dialog, click, editor, container, publish, submit, serialize, snapshot, check, previous } = await inspectionDraft()
  const before = editor.state.getSnapshot()
  click(zh.checkDirections, container)
  expect(dialog().textContent).toContain(zh.findingFiltered)
  click(zh.ideaFilters + zh.ideaFiltersPrompt)
  publish([], [previous])
  click(zh.exampleAppend)
  expect(dialog().textContent).toContain(zh.draftBlocked)
  publish([], [check, previous])
  expect(editor.state.getSnapshot()).toBe(before)
  click(zh.ideaFilters + zh.ideaFiltersPrompt)
  click(zh.exampleAppend)
  const after = editor.state.getSnapshot()
  const token = '\n> [train_plan check-orders@2]\n'
  expect(after.occurrences).toMatchObject([{ source: 'eidolon-research', clipboardText: token,
    label: expect.stringContaining(zh.checkFilteredSource) }])
  expect(after.draft).toContain(before.draft)
  expect(after.draft).toContain(zh.ideaFiltersPrompt)
  expect(after.draft).not.toMatch(/orders\.csv|73|27|aaaaaaa/u)
  snapshot.mockResolvedValueOnce({ ok: true, value: { state: 'forbidden' } })
  await expect(serialize()).rejects.toThrow('researchPinsDenied')
  publish([], [previous])
  await expect(serialize()).rejects.toThrow('researchPinsInvalid')
  publish([], [check, previous])
  await expect(serialize()).resolves.toBe(token)
  expect(editor.state.getSnapshot()).toBe(after)
  expect(submit).not.toHaveBeenCalled()
})

it('can switch or keep two questions on the same inspection without duplicating its citation', async () => {
  const { click, dialog, editor, container, submit, serialize, prepareDraft, actions } = await inspectionDraft()
  click(zh.checkDirections, container)
  click(zh.ideaConflicts + zh.ideaConflictsPrompt)
  click(zh.exampleAppend)
  const first = editor.state.getSnapshot()
  const plain = prepareDraft('My own question', undefined, { ...first, inputActions: actions() })
  expect(typeof plain === 'object' && plain.replace).toBeUndefined()
  click(zh.checkDirections, container)
  click(zh.ideaConflicts + zh.ideaConflictsPrompt)
  expect(dialog().textContent).toContain(zh.duplicate)
  click(zh.ideaMissing + zh.ideaMissingPrompt)
  expect(dialog().textContent).toContain(zh.materialPrevious)
  expect(editor.state.getSnapshot()).toBe(first)
  click(zh.materialReplace)
  const second = editor.state.getSnapshot()
  expect(second.draft).toBe(first.draft.replace(zh.ideaConflictsPrompt, zh.ideaMissingPrompt))
  expect(second.occurrences).toEqual(first.occurrences)
  click(zh.checkDirections, container)
  click(zh.ideaConflicts + zh.ideaConflictsPrompt)
  click(zh.materialKeepBoth)
  const both = editor.state.getSnapshot()
  expect(both.draft).toBe(second.draft + '\n' + zh.ideaConflictsPrompt)
  expect(both.occurrences).toEqual(first.occurrences)
  await expect(serialize()).resolves.toBe('\n> [train_plan check-orders@2]\n')
  click(zh.branchHere, container)
  expect(container.textContent).toContain(zh.duplicate)
  expect(editor.state.getSnapshot()).toBe(both)
  expect(submit).not.toHaveBeenCalled()
})

it.each(['edit', 'attachment', 'removed attachment', 'another citation', 'question', 'approval', 'version'])(
  'rechecks the draft and inspection before replacing a question after a change to %s', async change => {
    const { click, dialog, editor, actions, container, submit, pending, publish, previous } = await inspectionDraft()
    click(zh.checkDirections, container)
    click(zh.ideaConflicts + zh.ideaConflictsPrompt)
    click(zh.exampleAppend)
    const first = editor.state.getSnapshot()
    click(zh.checkDirections, container)
    click(zh.ideaMissing + zh.ideaMissingPrompt)
    if (change === 'edit') expect(actions().insertText('自己写的。', { draftRev: first.draftRev, start: 0, end: 0 })).toBe(true)
    if (change === 'attachment' || change === 'removed attachment') {
      const extra = brandString<Parameters<typeof editor.addAttachments>[0][number]>('extra')
      expect(editor.addAttachments([extra])).toBe(true)
      if (change === 'removed attachment') editor.removeAttachment(extra)
    }
    if (change === 'another citation') expect(editor.addReferences([
      { source: 'reference', ref: 'other', label: 'Notes', clipboardText: '@notes' },
    ])).toBe(true)
    if (change === 'approval' || change === 'question') pending.set(ownerId, { kind: change })
    if (change === 'version') publish([], [previous])
    const changed = editor.state.getSnapshot()
    click(zh.materialReplace)
    expect(dialog().textContent).toContain(zh.draftBlocked)
    expect(editor.state.getSnapshot()).toBe(changed)
    if (change === 'edit' || change === 'attachment' || change === 'removed attachment' || change === 'another citation') {
      click(zh.ideaMissing + zh.ideaMissingPrompt)
      expect(dialog().textContent).not.toContain(zh.materialPrevious)
      if (change === 'another citation') expect(dialog().textContent).toContain(zh.draftBlocked)
      else {
        click(zh.exampleAppend)
        const after = editor.state.getSnapshot()
        expect(after.draft).toBe(changed.draft + '\n' + zh.ideaMissingPrompt)
        expect(after.occurrences).toEqual(changed.occurrences)
        expect(after.attachmentIds).toEqual(changed.attachmentIds)
      }
    }
    expect(submit).not.toHaveBeenCalled()
  },
)
