// @vitest-environment jsdom
/** A local check can invalidate the open request preview without revising the plan. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import type { PrepareDraft } from '../src/client/draft.ts'
import { en, zh } from '../src/client/locales.ts'
import { Plan } from '../src/client/Plan.tsx'
import type { EidolonWorkId, EidolonWorkItem } from '../src/shared/training.ts'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

it.each([zh, en])('withdraws the run preview and offers only input review for $requestBlocked', copy => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const container = document.body.appendChild(document.createElement('div'))
  const root = createRoot(container)
  onTestFinished(() => {
    act(() => { root.unmount() })
    container.remove()
    vi.unstubAllGlobals()
  })
  const dictionary: Record<string, string> = copy
  const t = (key: string, params: Record<string, unknown> = {}) =>
    dictionary[key]!.replace(/\{(\w+)\}/gu, (_, name: string) => String(params[name]))
  const confirm = vi.fn(() => 'added' as const)
  let pending = false
  const listeners = new Set<() => void>()
  const prepareDraft = Object.assign(vi.fn<PrepareDraft>(prompt => ({ prompt, confirm })), {
    interaction: {
      getSnapshot: () => pending ? 'approval' : undefined,
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => { listeners.delete(listener) }
      },
    },
  })
  const ownerId = brandString<SessionId>('local')
  const item: EidolonWorkItem = {
    id: brandString<EidolonWorkId>('option'), title: 'Compare variants', question: 'Which works?', version: 2,
    selected: true, status: 'ready', missing: [], dependsOn: [], files: ['entry.py', 'examples.csv'], deliverable: 'experiment',
    experiment: { entry: 'entry.py', seconds: 45, gpus: 0, outputs: ['metrics.json'] },
  }
  const render = (work: EidolonWorkItem) => {
    const plan = { ownerId, revision: 3, goal: 'Check a method', items: [work] }
    act(() => { root.render(<Plan plan={plan} address="local" t={t} live target={undefined} choose={vi.fn()} prepareDraft={prepareDraft} />) })
  }
  const button = (label: string) => [...container.querySelectorAll('button')].find(node => node.textContent === label)
  render(item)
  expect(container.textContent).toContain(copy.ready)
  act(() => { button(copy.experimentStart)!.click() })
  expect(prepareDraft).toHaveBeenCalledWith(t('experimentStartPrompt', { name: item.title }), expect.objectContaining({
    research: true, quote: '[train_plan option@2]', quoteSummary: { body: item.title },
  }))
  const modal = page.current!.document.body
  expect(modal.textContent).toContain(copy.append)
  expect(modal.textContent).not.toMatch(/option|train_plan|@2|undefined/u)
  act(() => { pending = true; for (const listener of listeners) listener() })
  expect(modal.textContent).not.toContain(copy.append)
  expect(container.textContent).toContain(copy.approvalInChat)
  expect(button(copy.experimentStart)).toBeUndefined()
  act(() => { pending = false; for (const listener of listeners) listener() })
  expect(container.textContent).not.toContain(copy.approvalInChat)
  expect(modal.textContent).not.toContain(copy.append)
  act(() => { button(copy.experimentStart)!.click() })
  render({ ...item, status: 'blocked', inputBlock: { reason: 'reserved', fileIndex: 1 } })
  expect(modal.textContent).not.toContain(copy.append)
  expect(container.textContent).toContain(copy.requestBlocked)
  expect(container.textContent).toContain(t('requestReserved', { number: 2, file: 'examples.csv' }))
  expect(button(copy.experimentStart)).toBeUndefined()
  act(() => { button(copy.reviewInputs)!.click() })
  expect(prepareDraft).toHaveBeenLastCalledWith(t('reviewInputsPrompt', { name: item.title }), expect.objectContaining({ quote: '[train_plan option@2]' }))
  render({ ...item, status: 'failed', run: 'old-run', inputBlock: { reason: 'unverified', fileIndex: 1 } })
  expect(button(copy.experimentRetry)).toBeUndefined()
  expect(container.textContent).toContain(copy.runFailed)
  expect(container.textContent).toContain(t('requestUnverified', { number: 2, file: 'examples.csv' }))
  render({ ...item, status: 'pending', run: 'old-run' })
  expect(button(copy.experimentRetry)).toBeUndefined()
  expect(button(copy.experimentStart)).toBeUndefined()
  act(() => { button(copy.experimentFollow)!.click() })
  expect(prepareDraft).toHaveBeenLastCalledWith(t('experimentFollowPrompt', { name: item.title }), expect.objectContaining({
    quote: '[train_plan option@2 run old-run]',
  }))
  expect(modal.textContent).not.toMatch(/option|old-run|train_plan|@2|undefined/u)
  render({ ...item, status: 'stopped', run: 'old-run' })
  expect(modal.textContent).not.toContain(copy.append)
  act(() => { button(copy.experimentRetry)!.click() })
  expect(prepareDraft).toHaveBeenLastCalledWith(t('experimentRetryPrompt', { name: item.title }), expect.objectContaining({
    quote: '[train_plan option@2 run old-run]',
    quoteSummary: { body: item.title + ' · ' + t('researchAttempt', { number: 1, state: copy.stopped }) },
  }))
  expect(modal.textContent).not.toMatch(/option|old-run|train_plan|@2|undefined/u)
  expect(confirm).not.toHaveBeenCalled()
})
