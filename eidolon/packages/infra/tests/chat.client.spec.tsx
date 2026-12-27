// @vitest-environment jsdom
/** Chat actions use the current Session's project directory and the existing draft editor. */
import { act, type ComponentProps } from 'react'
import { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ProjectDock } from '../src/client/ProjectDock.tsx'
import { ProjectDefaults } from '../src/client/defaults.ts'
import { projectRule } from '../src/client/ProjectReference.tsx'
import { ReportReference } from '../src/client/ReportReference.tsx'
import { zh } from '../src/client/locales.ts'
import { trainingAddress } from '../src/client/resource.ts'
import { navigationTarget, readTarget } from '../src/client/target.ts'
import type { PrepareDraft } from '../src/client/draft.ts'
import type { EidolonPlan, EidolonTrainingReport, EidolonWorkItem, PlaygroundProject } from '../src/shared/training.ts'
import { projectReference } from '../src/shared/project-target.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})

const sessionId = 'current' as SessionId
const other = 'other' as SessionId
const project: PlaygroundProject = {
  projectId: '3d9a84b7-4c32-4158-a658-7c55ad84ec56' as PlaygroundProject['projectId'],
  title: '评论情感分类', revision: 4, archived: false, linkedSessionIds: [sessionId],
}
const copy: Record<string, string> = zh
const t = (key: string, params: Record<string, unknown> = {}) => {
  const label = copy[key]
  if (!label) throw new Error('Missing translation ' + key)
  return label.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name]))
}

let host: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('section')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(() => {
  act(() => { root.unmount() })
  host.remove()
  vi.unstubAllGlobals()
})
afterAll(async () => { await page.current?.dispose() })

function click(text: string, scope: ParentNode = host) {
  const action = [...scope.querySelectorAll('button')].find(button => button.textContent?.includes(text))
  if (!action) throw new Error('Missing action ' + text)
  act(() => { action.click() })
}

function composer(draft = '', projects = [project]) {
  const ctx = new Context()
  const state = createSnapshotStore({
    draft, phase: 'plain', attachmentIds: [] as string[], occurrences: [], draftRev: 0, hasQuotes: false,
  })
  const editor = { state }
  const directory = createSnapshotStore({ status: 'live', value: { state: 'ready', projects } })
  const session = createSnapshotStore({ sessionId, openState: 'open', removed: false })
  const binding = { ctx, session }
  const read = vi.fn(async () => ({ ok: true, value: directory.getSnapshot().value }))
  type Definition = { serialize(request: { sessionId: SessionId; signal: AbortSignal; hasQuotes: boolean }): Promise<string> | undefined }
  const register = vi.fn((_provider: Definition) => () => {})
  ctx.provide('locale', { bind: () => t })
  ctx.provide('uiConversation', { messageContext: { register } })
  ctx.provide('sessions', { binding: () => binding, retainInfo: () => createSnapshotStore({ retainedBy: { mainView: 1 } }) })
  ctx.provide('sidebarRight', { mounted: createSnapshotStore(sessionId) })
  ctx.provide('resources', { source: () => directory })
  ctx.provide('conversation', { input: { for: () => editor } })
  ctx.provide('remote', { eidolonTraining: { projects: read } })
  const connection = createSnapshotStore({ id: 1, host: { home: '/host' } })
  const defaults = new ProjectDefaults(ctx, connection)
  const remove = defaults.register()
  const { hooks, discuss } = defaults.dock(sessionId)
  const off = hooks.projectChoice.subscribe(() => {})
  onTestFinished(() => { off(); remove(); return ctx.fiber.dispose() })
  const insertText = vi.fn(() => true)
  const confirm = vi.fn(() => 'added' as const)
  const prepareDraft = vi.fn<PrepareDraft>(() => ({ prompt: '', confirm }))
  const render = () => {
    const props = {
      sessionId, t, discuss, prepareDraft, inputActions: { insertText },
      useProjectChoice: () => hooks.projectChoice.getSnapshot(),
      useInput: (select: (input: ReturnType<typeof state.getSnapshot>) => string) => select(state.getSnapshot()),
      useResource: () => directory.getSnapshot(),
    } as ComponentProps<typeof ProjectDock>
    act(() => { root.render(<ProjectDock {...props} />) })
  }
  const send = () => register.mock.calls[0]![0].serialize({
    sessionId, hasQuotes: state.getSnapshot().hasQuotes, signal: new AbortController().signal,
  })
  const set = (patch: Partial<ReturnType<typeof state.getSnapshot>>) => state.set({ ...state.getSnapshot(), ...patch })
  const relink = (linked: PlaygroundProject[]) => directory.set({ status: 'live', value: { state: 'ready', projects: linked } })
  return { defaults, send, set, relink, render, read, state, insertText, connection, prepareDraft, confirm, directory }
}

it('submits the sole linked project without editing the text, then follows the next accepted turn’s revision', async () => {
  const { defaults, send, set, relink, render, state } = composer('', [
    { ...project, archived: true }, project, { ...project, linkedSessionIds: [other] },
  ])
  render()
  expect(host.textContent).toContain(t('autoProject', { title: project.title }))
  expect(host.textContent).not.toContain(t('useProject', { title: project.title }))
  set({ draft: '帮我训练', attachmentIds: ['attachment'] })
  const suffix = await send()
  expect(suffix).toMatchInlineSnapshot(`
    "项目仅用于定位，远程任务需单独确认。
    projectId=3d9a84b7-4c32-4158-a658-7c55ad84ec56 projectRevision=4"
  `)
  expect(state.getSnapshot()).toMatchObject({ draft: '帮我训练', draftRev: 0, attachmentIds: ['attachment'] })
  const question = '保留用户原文'
  const sent = question + '\n\n' + suffix
  expect(projectRule.match(sent, 0, { read: () => undefined })).toMatchObject({ start: question.length, end: sent.length })
  set({ phase: 'sending' })
  set({ phase: 'plain', draft: '', attachmentIds: [] })
  const latest = { ...project, revision: project.revision + 1 }
  relink([latest])
  expect(defaults.target(sessionId)).toEqual(latest)
  set({ draft: '继续' })
  expect(await send()).toContain(projectReference(latest))
})

it('keeps discussion through a failed send and resets it after acceptance', () => {
  const { set, send, read, render } = composer()
  render()
  click(zh.discussOnce)
  set({ draft: '解释一下' })
  expect(send()).toBeUndefined()
  set({ phase: 'sending' })
  set({ phase: 'plain' })
  expect(send()).toBeUndefined()
  expect(read).not.toHaveBeenCalled()
  set({ phase: 'sending' })
  set({ phase: 'plain', draft: '' })
  render()
  expect(host.textContent).toContain(zh.discussOnce)
})

it('never retargets a typed draft when the link or revision changes during serialization', async () => {
  const { set, send, relink, render } = composer()
  set({ draft: '继续' })
  const pending = send()
  const second = { ...project, projectId: '0d5d5e14-46f5-41b0-bd35-830771881b33' as PlaygroundProject['projectId'] }
  relink([second])
  await expect(pending).rejects.toThrow(zh.targetExpired)
  render()
  expect(host.textContent).toContain(zh.targetExpired)
  relink([{ ...project, revision: 8 }])
  expect(send).toThrow(zh.targetExpired)
  relink([second, project])
  expect(send).toThrow(zh.targetExpired)
  click(zh.discussOnce)
  expect(send()).toBeUndefined()
})

it('rejects an in-flight default from the previous Host and allows a fresh read without losing text', async () => {
  const { set, send, connection, state } = composer()
  set({ draft: '继续' })
  const pending = send()
  connection.set({ id: 2, host: { home: '/next' } })
  await expect(pending).rejects.toThrow(zh.targetExpired)
  expect(state.getSnapshot().draft).toBe('继续')
  expect(await send()).toContain(projectReference(project))
})

it('refuses the implicit destination if the Host reports a second link before the directory refresh', async () => {
  const { set, send, read } = composer()
  set({ draft: '继续' })
  read.mockResolvedValueOnce({ ok: true, value: { state: 'ready', projects: [
    project, { ...project, projectId: '0d5d5e14-46f5-41b0-bd35-830771881b33' as PlaygroundProject['projectId'] },
  ] } })
  await expect(send()).rejects.toThrow(zh.targetExpired)
})

it('asks where to send a restored draft, keeps its attachments and resumes the default after acceptance', async () => {
  const { state, set, send, render, defaults, read, prepareDraft, confirm } = composer('继续评测')
  set({ attachmentIds: ['attachment'] })
  render()
  expect(host.textContent).toMatchInlineSnapshot(`"已恢复草稿。请选择项目或仅讨论。本次使用 · 评论情感分类本轮仅讨论"`)
  expect(defaults.target(sessionId)).toBeUndefined()
  expect(send).toThrow(zh.restoredChoice)
  set({ phase: 'sending' })
  set({ phase: 'plain' })
  expect(state.getSnapshot()).toMatchObject({ draft: '继续评测', attachmentIds: ['attachment'] })
  expect(read).not.toHaveBeenCalled()
  click(t('useProject', { title: project.title }))
  expect(prepareDraft).toHaveBeenCalledWith('', undefined, project)
  expect(confirm).toHaveBeenCalledOnce()
  set({ draft: projectReference(project) + '\n继续评测' })
  expect(send()).toBeUndefined()
  set({ phase: 'sending' })
  set({ phase: 'plain', draft: '', attachmentIds: [] })
  set({ draft: '再做一次' })
  expect(await send()).toContain(projectReference(project))
})

it('keeps a restored draft pending across directory changes until the user chooses discussion', () => {
  const { set, send, render, relink, directory } = composer('继续评测', [])
  expect(send()).toBeUndefined()
  directory.set({ ...directory.getSnapshot(), status: 'loading' })
  expect(send).toThrow(zh.restoredChoice)
  relink([project, { ...project, projectId: 'other' as PlaygroundProject['projectId'] }])
  render()
  expect(host.textContent).toContain(zh.chooseProject)
  set({ draft: '继续评测，先给我你的建议' })
  expect(send).toThrow(zh.restoredChoice)
  click(zh.discussOnce)
  expect(send()).toBeUndefined()
})

it('preserves explicit history context, commands, quotes, and ambiguous messages', () => {
  const multiple = composer('', [project, { ...project, projectId: 'other' as PlaygroundProject['projectId'] }])
  multiple.set({ draft: '继续' })
  multiple.relink([project])
  expect(multiple.send()).toBeUndefined()
  const quoted = composer()
  quoted.set({ draft: '报告', hasQuotes: true })
  expect(quoted.send()).toBeUndefined()
  quoted.set({ draft: '', hasQuotes: false })
  expect(quoted.defaults.target(sessionId)).toMatchObject(project)
  const command = composer()
  command.set({ draft: '/help' })
  expect(command.send()).toBeUndefined()
  command.set({ draft: '' })
  expect(command.defaults.target(sessionId)).toMatchObject(project)
  const history = composer()
  const text = '保留这一段'
  const recalled = text + '\n\n' + zh.projectContext + '\n' + projectReference(project)
  history.set({ draft: recalled })
  expect(history.send()).toBeUndefined()
  history.render()
  click(zh.returnToDiscussion)
  expect(history.insertText).toHaveBeenCalledWith('', { start: text.length, end: recalled.length, draftRev: 0 })
  history.set({ draft: '' })
  expect(history.defaults.target(sessionId)).toBeUndefined()
})

it('keeps explicit selection and stale-revision recovery on clients without composer context', () => {
  const confirm = vi.fn(() => 'added' as const)
  const prepareDraft = vi.fn<PrepareDraft>(() => ({ prompt: '', confirm }))
  const insertText = vi.fn(() => true)
  const render = (draft: string, projects: PlaygroundProject[] = [project]) => {
    const state = { phase: 'plain', draft, draftRev: 3, occurrences: [] }
    const props = {
      sessionId, t, prepareDraft, inputActions: { insertText },
      discuss: () => {}, useProjectChoice: () => 'discussion',
      useInput: (select: (input: typeof state) => string) => select(state),
      useResource: () => ({ status: 'live', value: { state: 'ready', projects } }),
    } as ComponentProps<typeof ProjectDock>
    act(() => { root.render(<ProjectDock {...props} />) })
  }
  render('', [{ ...project, archived: true }, { ...project, linkedSessionIds: [other] }])
  expect(host.textContent).toBe('')
  render('')
  expect(host.textContent).toContain(zh.discussOnly)
  expect(prepareDraft).not.toHaveBeenCalled()
  click(project.title)
  expect(prepareDraft).toHaveBeenLastCalledWith('', undefined, project)
  expect(confirm).toHaveBeenCalledOnce()
  const selected = projectReference(project)
  render(selected + '\n保留问题')
  expect(host.textContent).toContain(t('draftDestination', { title: project.title }))
  click(zh.returnToDiscussion)
  expect(insertText).toHaveBeenCalledWith('', { start: 0, end: selected.length + 1, draftRev: 3 })
  const latest = { ...project, revision: 5 }
  render(selected, [latest])
  expect(host.textContent).toContain(zh.targetExpired)
  expect(confirm).toHaveBeenCalledOnce()
  click(t('useRevision', { revision: 5 }))
  expect(prepareDraft).toHaveBeenLastCalledWith('', undefined, latest)
  render('', [latest])
  expect(host.textContent).toContain(zh.discussOnly)
  expect(confirm).toHaveBeenCalledTimes(2)
})

it('previews an aggregate quote without paths, labels, sample text or a project write marker', () => {
  const item: EidolonWorkItem = {
    id: 'quality' as EidolonWorkItem['id'], version: 1, deliverable: 'data', status: 'done',
    title: 'private title', files: ['private.csv'], answer: 'private label', question: 'private sample',
    criteria: 'criteria', unit: 'row', missing: [], dependsOn: [], selected: true,
    report: {
      run: 'report-1', digest: 'private digest', volume: 'private volume', path: 'private path',
      rows: 12500, kept: 12475, duplicates: 20, conflicts: 3, missing: 2, reloaded: true,
    },
  }
  const plan: EidolonPlan = { projectId: project.projectId, revision: 3, items: [item], goal: 'private goal' }
  const confirm = vi.fn(() => 'added' as const)
  const prepareDraft = vi.fn<PrepareDraft>((text, selection) => ({
    prompt: [selection?.quote, text].filter(Boolean).join('\n'), sourceTitle: project.title, confirm,
  }))
  act(() => { root.render(<ReportReference {...{ prepareDraft, t, plan, item }} address="scope" />) })
  click(zh.analyzeReport)
  expect(prepareDraft.mock.calls[0]?.[0]).toBe(zh.analyzeQuestion)
  expect(prepareDraft.mock.calls[0]?.[1]?.quote).toMatchInlineSnapshot(`
    "数据质量报告 · 第 1 版 · 共 12500 条，保留 12475 条，重复 20 条，冲突 3 条，缺失 2 条。
    只读来源 · 记录 quality · 项目 3d9a84b7-4c32-4158-a658-7c55ad84ec56"
  `)
  expect(confirm).not.toHaveBeenCalled()
  const modal = page.current?.document
  expect(modal?.body.textContent).toContain(project.title)
  click(zh.cancel, modal)
  expect(confirm).not.toHaveBeenCalled()
  click(zh.quoteReport)
  expect(prepareDraft.mock.calls[1]?.[0]).toBe('')
  click(zh.append, modal)
  expect(confirm).toHaveBeenCalledOnce()
  expect(host.textContent).not.toContain(zh.added)
})

it('quotes teacher agreement with comparable baseline counts and excludes scores on another population', () => {
  const prepareDraft = vi.fn<PrepareDraft>(() => 'added')
  const score = (errors: number, of: number): EidolonTrainingReport => {
    const verdict = errors > 5 ? 'missed' : 'met'
    const value = 100 * errors / of
    return { metric: 'wrong', value, rows: of, errors, of, verdict, limits: [{ metric: 'wrong', isMain: true, value, verdict, max: 5 }] }
  }
  const quote = (of: number) => {
    const value = {
      state: 'ready', project: { id: project.projectId, version: 2, latestVersion: 2, versions: [2],
        standardVersion: 1, goal: 'private goal', train: 200, dev: 100, test: 100 },
      learning: { model: 'private', sourceDigest: 'private', callDigest: 'private' }, runs: [],
      selected: { id: 'run-1', version: 2, created: '2026-12-01T00:00:00Z', status: 'done',
        minutes: 3, gpus: 1, memoryGiB: 4, acceptance: score(8, 100), baseline: score(3, of) },
    } as const
    act(() => { root.render(<ReportReference {...{ t, value, prepareDraft }} address="run" />) })
    click(zh.quoteReport)
    return prepareDraft.mock.lastCall?.[1]?.quote
  }
  expect(quote(100)).toMatchInlineSnapshot(`
    "训练评测 · 第 2 版 · 与教师标注的一致性 · 错误率 · 基线 3%（3/100） · 学生 8%（8/100） · 上限 5% · 内部验收 · 未达标
    只读来源 · 记录 run-1 · 项目 3d9a84b7-4c32-4158-a658-7c55ad84ec56"
  `)
  expect(quote(60)).not.toContain(zh.baseline)
})

it('uses the section only for navigation, leaving a single authorized run resource', () => {
  const target = { projectId: project.projectId, version: 1, runId: 'run-1' }
  const training = { ...target, focus: 'evaluation' } as const
  expect(readTarget(training)).toEqual(target)
  expect(navigationTarget(sessionId, { sessionId, training })).toEqual(training)
  expect(navigationTarget(other, { sessionId, training })).toBeNull()
  expect(trainingAddress(sessionId, 'scope', training))
    .toBe(trainingAddress(sessionId, 'scope', { ...target, focus: 'experiments' }))
})
