/** Same proposal and evidence, independent of entry order or locale. */
import { describe, expect, it } from 'vitest'
import { choiceId, relatedChoices } from '../src/shared/exploration-catalog.ts'
import { explorationChanges, explorationSchema, lockedChanges } from '../src/shared/exploration.ts'
import { resolveExploration, type ExplorationEvidence } from '../src/train/exploration.ts'

const scenario = { scenario: '退款承诺抽取' }
const method = { method: 'DPO', updates: 'LoRA', locked: ['method', 'updates'] }
const proposal = explorationSchema.parse({ ...scenario, ...method })
const demonstrations: ExplorationEvidence = {
  checked: proposal, material: { purpose: 'training', signals: ['demonstrations'] },
}

describe('Exploration', () => {
  it('keeps one diagnosis across both orders, aliases and free-form spelling', () => {
    const other = explorationSchema.parse({ ...method, ...scenario, method: '直接偏好优化', locked: ['updates', 'method'] })
    expect(other).toEqual(proposal)
    expect(other).toMatchObject({ scenario: 'refundPromise', method: 'dpo', updates: 'lora' })
    const assessment = resolveExploration(other, demonstrations)
    expect(assessment).toEqual({
      signal: 'preferences', issues: ['missingSignal', 'verifySite'], next: ['prepare', 'sft', 'compare'],
    })
    expect(resolveExploration({ ...proposal, method: 'DPO' }, demonstrations)).toEqual(assessment)
    expect(lockedChanges(proposal, { ...proposal, method: '直接偏好优化（DPO）' })).toEqual([])
    expect(relatedChoices('scenario', { method: 'DPO' })).toContain('replyRewrite')
    expect(relatedChoices('method', scenario)).toContain('sft')
    expect(relatedChoices('method', { scenario: 'replyRewrite' })).toContain('dpo')
    expect(choiceId('method', 'Use DPO after comparing two losses')).toBe('Use DPO after comparing two losses')
    expect(resolveExploration({ ...proposal, method: 'custom model' }).issues).toContain('checkCustom')
  })

  it('separates lock changes, input changes and the scope of existing evidence', () => {
    const revision = { ...proposal, method: 'sft' }
    expect(lockedChanges(proposal, revision)).toEqual(['method'])
    expect(lockedChanges(proposal, { ...proposal, locked: [] })).toEqual(['method', 'updates'])
    expect(explorationChanges(proposal, revision)).toEqual(['method'])
    expect(resolveExploration(revision, demonstrations).issues).toEqual(['verifyMaterial', 'verifySite'])
    expect(resolveExploration(revision, { ...demonstrations, checked: revision, runner: 'unsupported' }).issues).toEqual(['noRunner'])
    expect(resolveExploration({ ...revision, baseModel: 'another' }, {
      ...demonstrations, checked: revision, runner: 'verified',
    }).issues).toEqual(['verifyMaterial', 'verifySite'])
    expect(proposal.method).toBe('dpo')
  })

  it('does not let richer development data satisfy training and checks evaluation separately', () => {
    const development = { purpose: 'development', signals: ['preferences', 'evaluation'] } as const
    const review = explorationSchema.parse({ ...proposal, stage: 'compare' })
    expect(resolveExploration(proposal, {
      checked: proposal, material: development, runner: 'verified',
    }).issues).toEqual(['forbiddenMaterial'])
    expect(resolveExploration(review, { checked: review, material: development, runner: 'verified' })).toEqual({
      signal: 'evaluation', issues: [], next: [],
    })
    expect(resolveExploration(review, {
      checked: review, material: { purpose: 'forbidden', signals: ['evaluation'] },
    }).issues).toContain('forbiddenMaterial')
    expect(resolveExploration({ stage: 'define' }).issues).toEqual([])
    expect(resolveExploration({ stage: 'prepare' }).issues).toEqual(['verifyMaterial'])
  })

  it('accepts a single choice and rejects empty edits, impossible locks and client claims of authority', () => {
    expect(explorationSchema.parse({ updates: 'QLoRA' })).toEqual({ updates: 'qlora' })
    for (const request of [{}, { ...scenario, locked: ['method'] }, { ...method, locked: ['method', 'method'] },
      { ...method, approved: true }, { ...method, runner: 'verified' }, { ...method, evidence: demonstrations },
      { method: '  ' }, { method: 'a\nb' }]) {
      expect(explorationSchema.safeParse(request).success).toBe(false)
    }
  })
})
