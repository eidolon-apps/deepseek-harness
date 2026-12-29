/** The local walkthrough uses the same conversation for proposals and simulated confirmation. */
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { expect, it } from 'vitest'

it('keeps the exact sources, expires a changed request and returns to its message', () => {
  const html = readFileSync(new URL('../../../docs/prototype/index.html', import.meta.url), 'utf8')
  const page = new JSDOM(html, {
    runScripts: 'dangerously',
    beforeParse(window) {
      Object.assign(window, {
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        ResizeObserver: class { observe() {} },
      })
      window.HTMLElement.prototype.scrollIntoView = () => {}
    },
  })
  try {
    const { document } = page.window
    const click = (label: string, parent: ParentNode = document) => {
      const button = [...parent.querySelectorAll('button')].find(node => node.textContent === label)
      expect(button, label).toBeDefined()
      button!.click()
    }
    const card = (title: string) => document.querySelector<HTMLElement>(`article[aria-label="${title}"]`)!
    expect(document.getElementById('blankHistory')!.hidden).toBe(true)
    document.getElementById('compareExample')!.click()
    const original = card('评测集 A')
    click('开始评测', original)
    click('开始评测', original)
    const thread = document.getElementById('thread')!
    expect(thread.querySelectorAll('.outputExample')).toHaveLength(1)
    click('换一份数据', original)
    expect(card('评测集 B')).toBeNull()
    click('模拟发送')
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
    click('开始评测', revision)
    const stale = [...thread.querySelectorAll('button')].find(button => button.textContent === '确认模拟评测')!
    click('开始评测', original)
    stale.click()
    expect(card('评测集 A · 修订 1 · 报告')).toBeNull()
    expect(original.querySelector('small')?.textContent).toBe('等待对话确认')
    click('暂不执行', thread)
    expect(card('评测集 A · 报告')).toBeNull()
    expect(original.querySelector('small')?.textContent).toBe('未执行')
    for (const choice of [original, revision]) {
      click('开始评测', choice)
      click('确认模拟评测', thread)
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
  } finally {
    page.window.close()
  }
})
