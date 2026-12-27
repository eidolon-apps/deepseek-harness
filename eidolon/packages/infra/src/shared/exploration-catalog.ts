/** Localized catalog keys and search aliases describe possibilities, never site support. */
import type { Exploration, ExplorationAssessment } from './exploration.ts'

interface Choice {
  readonly id: string
  readonly aliases: readonly string[]
}

const methods = [
  { id: 'rules', aliases: ['baseline', '规则对照'], signal: 'evaluation' },
  { id: 'retrievalPrompt', aliases: ['RAG', '检索增强生成'], signal: 'evaluation' },
  { id: 'supervised', aliases: ['supervised learning', '监督学习'], signal: 'labels' },
  { id: 'sft', aliases: ['supervised fine-tuning', '监督微调'], signal: 'demonstrations' },
  { id: 'dpo', aliases: ['direct preference optimization', '直接偏好优化'], signal: 'preferences' },
  { id: 'orpo', aliases: ['odds ratio preference optimization', '比值比偏好优化'], signal: 'preferences' },
  { id: 'distillation', aliases: ['knowledge distillation', '蒸馏'], signal: 'teacher' },
  { id: 'contrastive', aliases: ['contrastive learning', '对比学习'], signal: 'relevance' },
  { id: 'continued', aliases: ['continued pretraining', '继续预训练'], signal: 'corpus' },
  { id: 'grpo', aliases: ['group relative policy optimization', '组相对策略优化'], signal: 'rewards' },
] as const satisfies readonly (Choice & { signal: ExplorationAssessment['signal'] })[]

const scenarios = [
  { id: 'classification', aliases: ['分类', '路由'], suggest: ['rules', 'supervised', 'distillation'] },
  { id: 'extraction', aliases: ['字段抽取', '结构化抽取'], suggest: ['rules', 'sft', 'distillation'] },
  { id: 'retrieval', aliases: ['检索', '排序'], suggest: ['retrievalPrompt', 'contrastive'] },
  { id: 'generation', aliases: ['生成', '改写'], suggest: ['sft', 'dpo', 'orpo', 'distillation', 'continued'] },
  { id: 'forecast', aliases: ['时序预测'], suggest: ['rules', 'supervised'] },
  { id: 'audio', aliases: ['音频事件检测'], suggest: ['supervised', 'contrastive'] },
  { id: 'vision', aliases: ['视觉识别'], suggest: ['supervised', 'contrastive'] },
  { id: 'decision', aliases: ['多步决策'], suggest: ['sft', 'grpo'] },
  { id: 'refundPromise', aliases: ['退款承诺抽取'], suggest: ['rules', 'sft', 'distillation'] },
  { id: 'refundStatus', aliases: ['退款到账核验'], suggest: ['rules'] },
  { id: 'refundReason', aliases: ['退款原因分类'], suggest: ['rules', 'supervised'] },
  { id: 'refundPolicy', aliases: ['退款政策检索'], suggest: ['retrievalPrompt', 'contrastive'] },
  { id: 'replyRewrite', aliases: ['客服回复改写'], suggest: ['sft', 'dpo', 'orpo'] },
] as const satisfies readonly (Choice & { suggest: readonly typeof methods[number]['id'][] })[]

/** One source for both directions of exploration and weight-update choices. */
export const explorationCatalog = {
  scenario: scenarios,
  method: methods,
  updates: [
    { id: 'full', aliases: ['full fine-tuning', '全量更新'] },
    { id: 'lora', aliases: ['low-rank adaptation'] },
    { id: 'qlora', aliases: ['quantized low-rank adaptation'] },
  ],
} as const

/** Browse either axis without requiring a value on the other. */
export type ExplorationAxis = 'scenario' | 'method'

/**
 * Resolve exact aliases only. Search hits do not change the user's choice.
 * @param field - catalog to look up.
 * @param input - stable id or free text.
 * @returns the matching id or the original custom value.
 */
export function choiceId(field: keyof typeof explorationCatalog, input: string) {
  const normalized = input.normalize('NFKC').trim().toLowerCase()
  const option = explorationCatalog[field].find(({ id, aliases }) => {
    const key = id.toLowerCase()
    return key === normalized || aliases.some(name => {
      const alias = name.toLowerCase()
      return alias === normalized || alias + ' (' + key + ')' === normalized || alias + '(' + key + ')' === normalized
    })
  })
  return option?.id ?? input
}

/**
 * @param axis - list being explored.
 * @param choices - current selections, including any locks.
 * @returns related keys for ranking only. Other candidates remain inspectable.
 */
export function relatedChoices(axis: ExplorationAxis, choices: Exploration): readonly string[] {
  if (axis === 'method') {
    const id = choices.scenario && choiceId('scenario', choices.scenario)
    return scenarios.find(scenario => scenario.id === id)?.suggest ?? []
  }
  const method = choices.method && choiceId('method', choices.method)
  return scenarios.filter(scene => scene.suggest.some(id => id === method)).map(scene => scene.id)
}
