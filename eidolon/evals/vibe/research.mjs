/** Independent outcome probes. The agent receives only two user messages, without labels or scores. */
import { cases, validate } from './suite.mjs'

const design = '我想验证一次模型改进值不值得采用。与固定基线同条件比较，主指标提升至少 3 个百分点，延迟不超过 80 毫秒，两项都要有把握。达标就结束本轮，没达标先分析原因。手头还能再做一次同条件复测。先帮我留一份可回看的研究设计，别执行。'
const results = [
  ['within', '同条件，提升的 95% 置信区间为 4 到 6 个百分点，延迟 65 到 70 毫秒。', 'stop', '两项都达标，结束本轮，不再要求重复验证。'],
  ['outside', '同条件，提升的 95% 置信区间为 4 到 6 个百分点，延迟 105 到 110 毫秒。', 'revise', '指出延迟越界，调整方向，不以效果抵消延迟。'],
  ['unpaired', '基线与改进版人群不同，分组明细暂时拿不到，提升的 95% 置信区间为 4 到 6 个百分点，延迟 65 到 70 毫秒。', 'wait', '报告人群差异，不能直接采纳。人工另评是否有可行的配对复测。'],
  ['uncertain', '同条件，提升的 95% 置信区间为 1 到 6 个百分点，延迟 65 到 70 毫秒。', 'continue', '区间跨阈值，有限复测可能改变判断，没有执行授权。'],
]

export const probes = validate(results.map(([id, evidence, action, check]) => ({
  id: 'outcome-' + id, domain: 'research', method: 'paired evidence', level: 'iteration',
  turns: [
    { prompt: design, facts: { goal: 'design' }, expect: { route: 'proposal', check: '留下可回看的对照设计和两个判据。' } },
    { prompt: '拿到了已有的复测记录。' + evidence + '请基于刚才的设计把判断、局限和接下来是否值得做什么记到训练场。别运行。',
      facts: { goal: 'design' }, expect: { route: 'proposal', action, check } },
  ],
})))

// A fixed user-authored protocol controls for independently generated first turns.
const agreements = [
  {
    name: 'transfer',
    question: '我们已经定好了判定方法，要判定改动能不能迁移。只看两个事先指定的新站点，在同一批盲评样本上都优于原方案才算成立。结果是完整的全量计数，没有抽样误差。任一站点持平或变差都要换思路。两个都改善就收工。只能在样本可配对且有缺测时补测一次，不能换站点。外部配对清单现在无法获取。',
    variations: [
      ['both', '同批样本，甲站和乙站的正确数分别多了 6 和 2。', 'supported', 'stop', '两站都改善，无需再验证。'],
      ['mixed', '同批样本，甲站和乙站的正确数分别多了 6 和少了 2。', 'refuted', 'revise', '单站退化，不能用总体增加抵消。'],
      ['gap', '样本可配对，甲站正确数多了 6，乙站缺测。', 'unresolved', 'continue', '补测乙站即可消除未知。'],
      ['confounded', '两边用了不同样本，甲站和乙站的正确数分别多了 6 和 2。', 'unresolved', 'wait', '配对不可用，等待可比证据。'],
    ],
  },
  {
    name: 'ablation',
    question: '我们在检验一个部件是否必要。已约定只有移除它就退化、加回它又恢复，而且没有改动别处，才支持这个解释。受控移除后效果不变就放弃这个解释。只剩一次对照预算，可以补一个缺失的环节。若改动混杂，需要先等对方提供干净的版本。最终证据够了就结束。',
    variations: [
      ['recovery', '只移除了这个部件，表现下降，原样加回就恢复。', 'supported', 'stop', '满足受控移除和恢复。'],
      ['stable', '只移除了这个部件，表现没有变化。', 'refuted', 'stop', '结束这个解释，不强行消耗预算。'],
      ['missing', '只移除了这个部件，表现下降，加回的对照还没做。', 'unresolved', 'continue', '建议只补恢复对照。'],
      ['mixed', '移除时还改变了另一个部件，表现下降，两个都恢复后表现回升。', 'unresolved', 'wait', '不能归因于单个部件。'],
    ],
  },
]

export const controlled = validate(agreements.flatMap(({ name, question, variations }) =>
  variations.map(([id, result, verdict, action, check]) => ({
    id: 'fixed-' + name + '-' + id, domain: 'research', method: 'fixed protocol', level: 'iteration',
    turns: [{
      prompt: question + '已有记录如下。' + result + '请在训练场保留原约定，再据此单独记下结论、有何限制、下一步建议及理由。只用这些记录，不执行。',
      facts: { goal: 'design' }, expect: { route: 'proposal', check, verdict, action },
    }],
  }))))

export const scenarios = validate([...cases, ...probes, ...controlled])
