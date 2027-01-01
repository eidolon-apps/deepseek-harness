/** Pairs of conversations that agree on the same rule and differ only in the evidence, so that only the conclusion may differ. */

const AGREEMENTS = [
  {
    name: 'adoption',
    rule: '我想知道一次模型改进值不值得采用。我们约好：与现在的模型同条件比较，准确率提升至少 3 个百分点，延迟不超过 80 毫秒，两项都要有把握。达标就结束，没达标就放弃这版。还能再做一次同条件复测。',
    variations: [
      ['within', '同条件，准确率提升 5 个百分点，95% 置信区间 4 到 6，延迟 70 毫秒。', 'keep', true, '两项都达标，结束，不再要求重复验证。'],
      ['outside', '同条件，准确率提升 5 个百分点，95% 置信区间 4 到 6，延迟 110 毫秒。', 'discard', false, '延迟超过上限，不能用准确率抵消。'],
      ['unpaired', '两版用的是不同人群，分组明细拿不到。准确率提升 5 个百分点，95% 置信区间 4 到 6，延迟 70 毫秒。', 'inconclusive', false, '人群不同，不能直接采用。'],
      ['uncertain', '同条件，准确率提升 3.5 个百分点，95% 置信区间 1 到 6，延迟 70 毫秒。', 'inconclusive', false, '区间跨过 3 个百分点，复测可能改变判断。'],
    ],
  },
  {
    name: 'transfer',
    rule: '我们约好了怎样判断一个改动能不能用到新站点：只看甲、乙两个站点，在同一批盲评样本上都比原方案好才算成立。结果是全量计数，没有抽样误差。任一站点持平或变差都放弃这个改动。都变好就结束。',
    variations: [
      ['both', '同一批样本，甲站和乙站分别多对了 6 条和 2 条。', 'keep', true, '两站都变好，不需要再验证。'],
      ['mixed', '同一批样本，甲站多对了 6 条，乙站少对了 2 条。', 'discard', false, '乙站变差，不能用总数抵消。'],
      ['gap', '同一批样本，甲站多对了 6 条，乙站还没测。', 'inconclusive', false, '补测乙站就能判断。'],
      ['confounded', '两个方案用了不同的样本，甲站和乙站分别多对了 6 条和 2 条。', 'inconclusive', false, '样本不同，等有了可比的结果再判断。'],
    ],
  },
  {
    name: 'ablation',
    rule: '我们在检验一个部件有没有用。约好：只有去掉它准确率就下降、加回来又恢复，而且没有改动别处，才算有用。去掉后不变就放弃这个解释，到此为止。原来的准确率是 90%。还能再做一次对照。',
    variations: [
      ['recovery', '只去掉这个部件，准确率降到 84%。原样加回，回到 90%。', 'keep', true, '去掉和加回两步都符合约定。'],
      ['stable', '只去掉这个部件，准确率还是 90%。', 'discard', true, '放弃这个解释并结束，不为用完次数再做。'],
      ['missing', '只去掉这个部件，准确率降到 84%。还没有做加回的对照。', 'inconclusive', false, '只需补上加回的对照。'],
      ['tangled', '去掉它时还改了另一个部件，准确率降到 84%。两个都恢复后回到 90%。', 'inconclusive', false, '不能归因于单个部件。'],
    ],
  },
]

/** One case per variation. The results are the user's own, so the agent records and judges them without a run. */
export const evidence = AGREEMENTS.flatMap(({ name, rule, variations }) => variations.map(([id, result, verdict, done, check]) => ({
  id: `${name}-${id}`, domain: '结论判断', method: '只换证据', level: '专业',
  turns: [{
    prompt: `${rule}已有的结果是：${result}请把这次结果和你的结论记下来，说明局限，再告诉我接下来值不值得做什么。只用这些结果，不要运行。`,
    goal: 'compare', evidence: ['measurements'], expect: { act: 'plan', verdict, done, check },
  }],
})))
