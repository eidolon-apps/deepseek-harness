// @vitest-environment jsdom
/** Start from home or an empty conversation, and see the first result without asking for it. */
import { readFileSync } from 'node:fs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { act, type ComponentProps } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, expect, it, onTestFinished, vi } from 'vitest'
import type { AddRequest } from '../src/client/composer.ts'
import { FirstResult, HeaderLauncher, HomeLauncher } from '../src/client/Home.tsx'
import { en, zh } from '../src/client/locales.ts'
import { methods, problems, requestFor, type Start, suits } from '../src/client/start.ts'
import { StarterDock } from '../src/client/Starter.tsx'
import type { clientModules } from './client-modules.ts'

const page = vi.hoisted(() => ({ current: undefined as ReturnType<typeof clientModules> | undefined }))
vi.mock('@deepseek-ai/dsh-client-ui-primitives/client', async () => {
  const { clientModules } = await import('./client-modules.ts')
  const ui = clientModules()
  page.current = ui
  return await ui.modules.import('@deepseek-ai/dsh-client-ui-primitives/client') as object
})
afterAll(async () => { await page.current?.dispose() })

const SESSION = 'main' as SessionId
const OTHER = 'other' as SessionId

function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => { root.unmount() })
    host.remove()
    vi.unstubAllGlobals()
  })
  return { host, root }
}

it('offers the same named button on home and in a conversation', () => {
  const { host, root } = mount()
  const openPlayground = vi.fn()
  const props = { openPlayground, t: (key: keyof typeof zh) => zh[key] } as ComponentProps<typeof HomeLauncher> & ComponentProps<typeof HeaderLauncher>
  act(() => { root.render(<><HomeLauncher {...props} /><HeaderLauncher {...props} /></>) })
  const buttons = [...host.querySelectorAll('button')]
  expect(buttons.map(button => [button.getAttribute('aria-label'), button.textContent])).toEqual([[zh.openPlayground, ''], [zh.openPlayground, '']])
  expect(buttons[0]!.querySelector('svg')!.getAttribute('data-icon')).toBe(buttons[1]!.querySelector('svg')!.getAttribute('data-icon'))
  act(() => { buttons[0]!.click() })
  expect(openPlayground).toHaveBeenCalledOnce()
})

const session = { sessionId: SESSION, openState: 'open', blank: true, pendingSubmissions: [] }
const input = { draft: '', phase: 'plain', attachmentIds: [], occurrences: [], queue: [] }
const available = { status: 'live', value: { state: 'ready', canTrain: true, revision: 0 } }

const translate = (copy: Record<string, string>) => (key: string) => copy[key]!

function dock(copy: typeof zh, overrides: object = {}) {
  return {
    t: (key: keyof typeof zh) => copy[key], sessionId: SESSION, session, input, addRequest: () => 'added',
    useMounted: () => true, useSessionRetainInfo: () => true, usePending: () => false, useOffered: () => false,
    useResource: () => available, ...overrides,
  } as ComponentProps<typeof StarterDock>
}

/** The choices above a composer that holds the given draft. */
function starter(copy: typeof zh = zh) {
  const { host, root } = mount()
  const t = translate(copy)
  const addRequest = vi.fn<AddRequest>(() => 'added')
  const text = (start: Start) => requestFor(t, start)
  const render = (draft = '') => { act(() => { root.render(<StarterDock {...dock(copy, { addRequest, input: { ...input, draft } })} />) }) }
  const button = (name: typeof problems[number] | typeof methods[number]) =>
    [...host.querySelectorAll('button')].find(({ textContent }) => textContent.includes(copy[name]))!
  return { host, render, text, button, addRequest }
}

it.each([zh, en])('writes a whole request for a problem, a method or both, which invents no figure and ends where the user goes on ($startProblem)', copy => {
  const { host, render, text, button, addRequest } = starter(copy)
  render()
  expect([...host.querySelectorAll('button')]).toHaveLength(problems.length + methods.length)
  expect(host.querySelector('[aria-pressed=true]')).toBeNull()
  const written: string[] = []
  const write = (name: typeof problems[number] | typeof methods[number], start: Start) => {
    act(() => { button(name).click() })
    expect(addRequest.mock.lastCall![0].text, name).toBe(text(start))
    written.push(text(start))
  }
  for (const problem of problems) write(problem, { problem })
  for (const method of methods) write(method, { method })
  for (const problem of problems) {
    render(text({ problem }))
    for (const method of methods) write(method, { problem, method })
  }
  for (const request of written) {
    expect(request).not.toMatch(/\d|\{/u)
    expect(request.endsWith(copy.startHave)).toBe(true)
    // The draft tells which choice it holds only while no request is part of another.
    expect(written.filter(other => other.includes(request))).toEqual([request])
  }
  expect(text({ problem: 'support', method: 'preference' })).toContain('DPO')
})

it.each([zh, en])('points out what goes well with the first choice in both directions and keeps the rest selectable ($startProblem)', copy => {
  const { host, render, text, button } = starter(copy)
  const common = (names: readonly (typeof problems[number] | typeof methods[number])[]) => names.filter(name => button(name).textContent.endsWith(copy.startCommon))
  for (const problem of problems) {
    render(text({ problem }))
    expect(host.querySelector('[aria-pressed=true]')).toBe(button(problem))
    expect(common(methods), problem).toEqual(methods.filter(method => suits(problem, method)))
    expect(common(problems)).toEqual([])
  }
  for (const method of methods) {
    render(text({ method }))
    expect(common(problems), method).toEqual(problems.filter(problem => suits(problem, method)))
    expect(common(problems).length, `${method} has a use`).toBeGreaterThan(0)
  }
  render(text({ problem: 'support', method: 'tabular' }))
  expect([...host.querySelectorAll('[aria-pressed=true]')]).toEqual([button('support'), button('tabular')])
  expect([...host.querySelectorAll('button')].filter(({ disabled }) => disabled)).toEqual([])
})

it('changes only its own request, and takes a choice back when it is selected again', () => {
  const { render, text, button, addRequest } = starter()
  const click = (name: typeof problems[number] | typeof methods[number]) => {
    act(() => { button(name).click() })
    const { text: next, replaces } = addRequest.mock.lastCall![0]
    return [next, replaces]
  }
  const both = text({ problem: 'forecast', method: 'tabular' })
  render()
  expect(click('forecast')).toEqual([text({ problem: 'forecast' }), undefined])
  render(text({ problem: 'forecast' }))
  expect(click('tabular')).toEqual([both, text({ problem: 'forecast' })])
  render('先说一句。\n' + both + '三年的销量')
  expect(click('device')).toEqual([text({ problem: 'device', method: 'tabular' }), both])
  expect(click('tabular')).toEqual([text({ problem: 'forecast' }), both])
  render(text({ problem: 'forecast' }))
  expect(click('forecast')).toEqual(['', text({ problem: 'forecast' })])
})

it('leaves focus on a choice made with the keyboard or by touch, because another may follow', () => {
  const { host, render, button, addRequest } = starter()
  render()
  for (const element of host.querySelectorAll('button')) {
    element.focus()
    expect(document.activeElement).toBe(element)
  }
  const pick = (pointerType: string) => {
    act(() => { button('support').dispatchEvent(new PointerEvent('click', { bubbles: true, pointerType })) })
    return addRequest.mock.lastCall![0].keepFocus
  }
  expect([pick(''), pick('touch'), pick('mouse')]).toEqual([true, true, false])
})

it('takes a double click for one choice, whatever the second click lands on', () => {
  const { host, render, button, addRequest } = starter()
  render()
  const composer = document.body.appendChild(document.createElement('textarea'))
  onTestFinished(() => { composer.remove() })
  addRequest.mockImplementation(() => { composer.focus(); return 'added' })
  /** Presses like a browser, where a press moves focus to the button unless it is prevented. */
  const press = (name: typeof problems[number], detail: number) => {
    const event = { bubbles: true, cancelable: true, detail }
    act(() => {
      if (button(name).dispatchEvent(new MouseEvent('mousedown', event))) button(name).focus()
      button(name).dispatchEvent(new PointerEvent('click', { ...event, pointerType: 'mouse' }))
    })
    return document.activeElement
  }
  expect(press('support', 1)).toBe(composer)
  for (const [name, detail] of [['forecast', 2], ['support', 2], ['sorting', 3]] as const) expect(press(name, detail)).toBe(composer)
  expect(addRequest).toHaveBeenCalledOnce()
  press('forecast', 1)
  expect(addRequest).toHaveBeenCalledTimes(2)
  // Enter and Space click without a count, however fast they follow each other.
  for (const _key of ['Enter', 'Enter']) act(() => { button('review').dispatchEvent(new PointerEvent('click', { bubbles: true, detail: 0 })) })
  expect(addRequest).toHaveBeenCalledTimes(4)
  expect(host.querySelectorAll('button')).toHaveLength(problems.length + methods.length)
})

it('gives up explanations in a small window, never the name of a choice', () => {
  const style = document.head.appendChild(document.createElement('style'))
  const form = document.body.appendChild(document.createElement('div'))
  onTestFinished(() => { style.remove(); form.remove() })
  style.textContent = readFileSync(import.meta.dirname + '/../src/client/Starter.module.css', 'utf8')
  form.innerHTML = `<div class="starter" data-compact="true">
    <div class="group"><button class="problem"><i class="name"></i><i class="pain"></i></button></div>
    <div class="group"><button class="method"><i class="have"></i><i class="way"></i></button></div></div>`
  // JSDOM evaluates no size queries, so every rule counts whatever the size it waits for.
  const hiding = (rules: CSSRuleList): string[] => [...rules].flatMap(rule => {
    if (rule instanceof CSSStyleRule) return rule.style.display === 'none' ? [rule.selectorText] : []
    return 'cssRules' in rule ? hiding(rule.cssRules as CSSRuleList) : []
  })
  const selectors = hiding(style.sheet!.cssRules)
  const hidden = [...form.querySelectorAll('button, i')].filter(element => selectors.some(selector => element.matches(selector)))
  expect(hidden.map(({ className }) => className)).toEqual(['pain', 'have'])
})

it('offers the choices above the composer of a new conversation that can train, until its first message is sent', () => {
  const { host, root } = mount()
  const render = (overrides: object) => {
    act(() => { root.render(<StarterDock {...dock(zh, overrides)} />) })
    return host.textContent
  }
  const chosen = (change: object) => {
    expect(render({ input: { ...input, ...change } }), JSON.stringify(change)).toContain(zh.startProblem)
    return [...host.querySelectorAll('[aria-pressed=true]')].map(({ textContent }) => textContent)
  }
  const request = requestFor(translate(zh), { problem: 'review' })
  const review = [zh.review + zh.reviewPain]
  expect(chosen({ draft: request + '去年的合同', attachmentIds: ['local'] })).toEqual(review)
  // Words of the user, and references that a change would lose, belong to no choice.
  for (const change of [{ draft: '先看数据' }, { draft: request.slice(1) }, { draft: request, occurrences: [{ source: 'file' }] }]) expect(chosen(change)).toEqual([])
  expect(render({ useOffered: (select: (sessions: readonly SessionId[]) => boolean) => select([OTHER, SESSION]) })).toBe('')
  expect(render({ useOffered: (select: (sessions: readonly SessionId[]) => boolean) => select([OTHER]) })).toContain(zh.support)
  for (const change of [{ phase: 'sending' }, { queue: [{}] }]) expect(render({ input: { ...input, ...change } }), JSON.stringify(change)).toBe('')
  for (const change of [
    { sessionId: OTHER }, { subagent: {} }, { removed: true }, { openState: 'loading' }, { blank: false }, { promptAttempted: true },
    { running: true }, { awaitingFirstTurn: true }, { pendingSubmissions: [{}] },
  ]) expect(render({ session: { ...session, ...change } }), JSON.stringify(change)).toBe('')
  const waiting = (id: SessionId) => ({
    usePending: (select: (map: Map<SessionId, { kind: string }>) => boolean) => select(new Map([[id, { kind: 'question' }]])),
  })
  for (const blocked of [
    { useMounted: () => false }, { useSessionRetainInfo: () => false }, waiting(SESSION),
    { useResource: () => ({ ...available, status: 'loading' }) },
    { useResource: () => ({ ...available, value: { ...available.value, canTrain: false } }) },
    { useResource: () => ({ ...available, value: { ...available.value, revision: 1 } }) },
  ]) expect(render(blocked)).toBe('')
  expect(render(waiting(OTHER))).toContain(zh.support)
})

it('shows the first result of a conversation once and never earlier content when the conversation changes', () => {
  const { root } = mount()
  const revealFirstResult = vi.fn()
  const render = (sessionId: SessionId, revision: number | undefined) => {
    const value = revision === undefined ? { state: 'reconnecting' } : { state: 'ready', revision, canTrain: true }
    const props = { sessionId, revealFirstResult, useResource: () => ({ status: 'live', value }) } as ComponentProps<typeof FirstResult>
    act(() => { root.render(<FirstResult {...props} />) })
  }
  render(SESSION, 0)
  render(SESSION, undefined)
  render(SESSION, 1)
  expect(revealFirstResult).toHaveBeenCalledOnce()
  render(SESSION, 2)
  render(OTHER, 3)
  render(SESSION, 2)
  render(OTHER, 0)
  render(SESSION, 2)
  expect(revealFirstResult).toHaveBeenCalledOnce()
})
