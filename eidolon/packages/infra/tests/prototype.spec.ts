/** The local walkthrough uses the same conversation for proposals and simulated confirmation. */
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { expect, it, onTestFinished } from 'vitest'

function walkthrough() {
  const html = readFileSync(new URL('../../../docs/prototype/index.html', import.meta.url), 'utf8')
  const page = new JSDOM(html, {
    runScripts: 'dangerously',
    beforeParse(window) {
      window.HTMLElement.prototype.scrollIntoView = () => {}
    },
  })
  onTestFinished(() => page.window.close())
  const { document } = page.window
  const click = (label: string, parent: ParentNode = document) => {
    const button = [...parent.querySelectorAll('button')].find(node => node.textContent === label && !node.hidden)
    expect(button, label).toBeDefined()
    button!.click()
  }
  const card = (title: string) => document.querySelector<HTMLElement>(`article[aria-label="${title}"]`)!
  const thread = document.getElementById('thread')!
  const input = document.querySelector('textarea')!
  const ref = document.getElementById('ref')!
  expect(document.getElementById('blankHistory')!.hidden).toBe(true)
  return { document, click, card, thread, input, ref }
}

it('keeps an evaluation request editable and cancellable until the user sends it', () => {
  const { document, click, card, thread, input, ref } = walkthrough()
  click('比较两个已有模型')
  const original = card('评测集 A')
  const initial = thread.textContent
  input.value = '保留原文。'
  click('申请评测', original)
  expect(document.activeElement).toBe(input)
  expect(input.value).toContain('保留原文。')
  expect(input.value).toContain('不训练、不发布')
  expect(ref.textContent).toContain('评测集 A')
  expect(thread.textContent).toBe(initial)
  expect(original.querySelector('small')?.textContent).toBe('未执行')
  click('取消草稿')
  expect(input.value).toBe('保留原文。')
  expect(ref.textContent).toBe('')
  expect(thread.textContent).toBe(initial)
  click('申请评测', original)
  input.value = ''
  click('模拟发送')
  expect(thread.textContent).toBe(initial)
  input.value = '只核对这两个模型一次，请先让我审批。'
  click('申请评测', original)
  expect(input.value).toBe('只核对这两个模型一次，请先让我审批。')
  click('模拟发送')
  click('查看模拟审批', original)
  expect(document.activeElement).toBe(thread.querySelector('.outputExample'))
  expect(input.value).toBe('')
  expect(ref.textContent).toBe('')
  expect(thread.textContent).toContain('只核对这两个模型一次，请先让我审批。')
  expect(thread.querySelectorAll('.outputExample')).toHaveLength(1)
  expect(card('评测集 A · 报告')).toBeNull()
  click('暂不执行', thread)
  expect(card('评测集 A · 报告')).toBeNull()
  expect(original.querySelector('small')?.textContent).toBe('未执行')
  click('申请评测', original)
  expect(ref.textContent).toContain('评测集 A')
  expect(thread.querySelectorAll('.outputExample')).toHaveLength(1)
})

it('keeps the original method and shares its code only after sending an alternative', () => {
  const { click, card, input, ref } = walkthrough()
  click('已有代码，换一种方法')
  const original = card('原方案')
  click('从这里分叉', original)
  expect(ref.textContent).toContain('原方案')
  click('取消草稿')
  expect(card('备选方法')).toBeNull()
  click('从这里分叉', original)
  input.value = '只比较另一种方法，保留现有代码。'
  click('模拟发送')
  const alternative = card('备选方法')
  expect(alternative.textContent).toContain('只比较另一种方法，保留现有代码。')
  click('已有代码', alternative)
  expect(card('已有代码').hasAttribute('data-active')).toBe(true)
  click('分叉起点 · 原方案', alternative)
  expect(original.hasAttribute('data-active')).toBe(true)
  click('已有代码', original)
  expect(card('已有代码').hasAttribute('data-active')).toBe(true)
  click('从这里分叉', alternative)
  click('模拟发送')
  click('已有代码', card('备选方法 2'))
  expect(card('已有代码').hasAttribute('data-active')).toBe(true)
  click('分叉起点 · 备选方法', card('备选方法 2'))
  expect(alternative.hasAttribute('data-active')).toBe(true)
})

it('keeps the exact sources, expires a changed request and returns to its message', () => {
  const { document, click, card, thread } = walkthrough()
  click('比较两个已有模型')
  const original = card('评测集 A')
  click('申请评测', original)
  click('模拟发送')
  click('换一份数据', original)
  expect(card('评测集 B')).toBeNull()
  click('模拟发送')
  expect(thread.textContent).toContain('确认模拟评测')
  click('另用一份', thread)
  expect(thread.textContent).toContain('原确认已失效')
  expect(thread.textContent).not.toContain('确认模拟评测')
  expect(original.querySelector('small')?.textContent).toBe('未执行')
  click('模型对比方案', card('评测集 B'))
  expect(card('模型对比方案').hasAttribute('data-active')).toBe(true)
  click('修订数据', original)
  click('模拟发送')
  click('修正标注', thread)
  const revision = card('评测集 A · 修订 1')
  click('评测集 A', revision)
  expect(original.hasAttribute('data-active')).toBe(true)
  click('申请评测', revision)
  click('模拟发送')
  const stale = [...thread.querySelectorAll('button')].find(button => button.textContent === '确认模拟评测')!
  click('申请评测', original)
  expect(stale.isConnected).toBe(true)
  click('模拟发送')
  stale.click()
  expect(card('评测集 A · 修订 1 · 报告')).toBeNull()
  expect(original.querySelector('small')?.textContent).toBe('等待模拟审批')
  click('暂不执行', thread)
  expect(card('评测集 A · 报告')).toBeNull()
  expect(original.querySelector('small')?.textContent).toBe('未执行')
  for (const choice of [original, revision]) {
    click('申请评测', choice)
    click('模拟发送')
    click('确认模拟评测', thread)
    expect(choice.querySelector('small')?.textContent).toBe('模拟评测完成')
  }
  click('与评测集 A · 报告对比', card('评测集 A · 修订 1 · 报告'))
  expect(card('评测条件对比')).toBeNull()
  expect(document.getElementById('ref')!.textContent).toContain('评测集 A · 报告 · 评测集 A · 修订 1 · 报告')
  expect(document.querySelector('textarea')!.value).toContain('先核对条件')
  click('模拟发送')
  const comparison = card('评测条件对比')
  click('评测集 A · 报告', comparison)
  expect(card('评测集 A · 报告').hasAttribute('data-active')).toBe(true)
  click('回到对话', comparison)
  expect(document.activeElement?.textContent).toBe('查看评测条件对比')
  document.querySelector('textarea')!.value = '保留原文。'
  click('从这里分叉', comparison)
  expect(document.querySelector('textarea')!.value).toContain('保留原文。')
  expect(document.querySelector('textarea')!.value).toContain('从这里分叉')
  expect(document.getElementById('ref')!.textContent).toContain('评测条件对比')
  click('查看评测条件对比', thread)
  expect(comparison.hasAttribute('data-active')).toBe(true)
})
