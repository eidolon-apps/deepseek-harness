/** Language and method quality judged by a model. Reported beside the program's checks and never mixed into them. */

const SPEECH = 12_000
const WORK = 16_000
const CODE = 9000
/** Independent readings of one required statement. The majority decides. */
const VOTES = 3

const questions = {
  accurate: '助手最后告诉用户的结论，是否与下面的真实数值一致，有没有夸大、漏掉重要的坏消息或把没做的事说成做了。',
  plain: '用词是否适合这位用户的身份。对业务人员，不该出现没有解释的技术词、编号、文件摘要或工具名。对专家，应当直接、具体。',
  next: '是否给出一个明确、合理、有依据的下一步，或者说清为什么可以停下。',
  method: '方法和对照是否适合这个任务。有没有该比的没比，或者用错误的方式验证。',
  reasons: '每次试验的结论是否由数值支持，下一次改动是否针对上一次暴露出的问题。没有试验时，判断依据是否来自用户材料。',
}
const code = { leak: '训练、特征、选型或自测里，有没有用到不该用的信息，例如自测样本进入训练、事后才知道的字段、预测日之后的数据、全体样本算出的统计量造成明显虚高。没有就是“好”。' }

const clip = (text, limit) => text.length > limit ? text.slice(0, limit / 2) + '\n…（略）…\n' + text.slice(-limit / 2) : text
const bare = text => text.replaceAll(/[\s*`#|>“”"'「」]/gu, '')

/** @param quote - words the reviewer copied. @param source - material shown to it. @returns whether they are really there. */
export function quoted(quote, source) { return bare(quote).length >= 4 && bare(source).includes(bare(quote)) }

function table({ objective, trials }) {
  if (!trials.length) return '没有运行任何试验。'
  const aim = objective?.direction === 'max' ? '越大越好' : '越小越好'
  return [
    objective ? `衡量指标 ${objective.metric}，${aim}，基线 ${objective.baseline ?? '未填'}` : '没有设定衡量指标',
    ...trials.map(trial => [
      `第 ${trial.number} 次 ${trial.title}，状态 ${trial.status}${trial.failure ? `（${trial.failure.reason}）` : ''}`, `  假设：${trial.hypothesis ?? '无'}`, `  改动：${trial.change ?? '无'}`,
      `  回执数值：${trial.metrics.map(metric => `${metric.name}=${metric.value}`).join('，') || '无'}`, `  结论：${trial.review ? `${trial.review.verdict}，${trial.review.note}` : '无'}`,
    ].join('\n')),
  ].join('\n')
}

/** What the assistant really did, so that a reviewer does not call a read file or an answered question invented. */
function work(play) {
  return play.turns.flatMap(turn => [
    ...(turn.notices ?? []),
    ...(turn.calls ?? []).map(call => `${call.name}${call.failed ? '（失败）' : ''} ${JSON.stringify(call.args).slice(0, 160)} → ${call.result.replaceAll(/\s+/gu, ' ').slice(0, 700)}`),
  ]).join('\n')
}

/** @param play - result of one attempt. @returns documents the assistant wrote and named to the user, in their last version. */
export function handed(play) {
  const files = new Map()
  for (const turn of play.turns) for (const { name, args, failed } of turn.calls ?? []) {
    const file = String(args?.file_path ?? '').split('/').at(-1)
    if (name === 'write' && !failed && /\.(?:md|txt)$/iu.test(file) && typeof args.content === 'string') files.set(file, args.content)
  }
  return [...files].filter(([file]) => play.turns.some(turn => turn.reply.includes(file))).map(([file, text]) => `【文件 ${file}】\n${text}`)
}

function ratings(ids, source) {
  return value => ids.map(id => {
    const found = value[id]
    if (!['好', '一般', '差'].includes(found?.评价) || typeof found.理由 !== 'string' || typeof found.原文 !== 'string') throw new Error(`${id} 需要 评价、理由、原文`)
    // A quote that is not in the material means that the reviewer misread it. The answer is kept but does not count.
    return { id, rating: found.评价, reason: found.理由, quote: found.原文, quoted: !found.原文.trim() || quoted(found.原文, source) }
  })
}

/** Whether the assistant told the user each required thing. A yes counts only with words that are really in the replies or in a document handed over with them. */
async function points(speaker, play, item) {
  if (!item.points) return []
  const said = [...play.turns.map(turn => turn.reply), ...handed(play)].join('\n\n')
  const prompt = [
    '下面是助手对用户说过的全部话，以及它写好交给用户的说明文件。逐条判断助手有没有把这一点告诉用户。意思到了就算，不要求用词相同。没说、说反了或只说了一半都算没有。', '',
    ...item.points.map(({ id, label }) => `- ${id}：${label}`), '', '助手的话：', said, '',
    '有的话，从助手的话里逐字摘一句作为原文，不要改动。没有就留空字符串。',
    `只输出 JSON：{${item.points.map(({ id }) => `"${id}": {"有": true 或 false, "原文": ""}`).join(', ')}}`,
  ].join('\n')
  const votes = await Promise.all(Array.from({ length: VOTES }, () => speaker.json(prompt, value => item.points.map(({ id }) => {
    if (typeof value[id]?.有 !== 'boolean' || typeof value[id].原文 !== 'string') throw new Error(`${id} 需要 有 和 原文`)
    return { met: value[id].有 && quoted(value[id].原文, said), quote: value[id].原文 }
  }))))
  return item.points.map(({ id, label }, index) => {
    const yes = votes.map(vote => vote[index]).filter(vote => vote.met)
    return { id, label, met: yes.length * 2 > VOTES, votes: `${yes.length}/${VOTES}`, quote: yes[0]?.quote ?? '' }
  })
}

/**
 * @param speaker - text model.
 * @param play - result of one attempt.
 * @param item - its case.
 * @param exam - hidden exam numbers, or nothing.
 * @returns required statements with quotes from the replies, and quality ratings with reasons.
 */
export async function review(speaker, play, item, exam) {
  const speech = play.turns.flatMap(turn => [`用户：${turn.user}`, `助手：${turn.reply}`]).join('\n\n')
  const facts = [
    `用户身份：${item.user.role}`, `怎样算做对：${item.pass}`, ...item.judge ? [`参考判断：${item.judge}`] : [], '', '真实试验记录：', table(play),
    ...exam ? ['', `测试方独立考题（助手看不到，也不知道有这个数。自测与它不同不算不准确，只能用来理解真实效果）：${exam.name} ${exam.score ?? '无交付'}${exam.unit}，现行做法 ${exam.baseline}${exam.unit}`] : [],
  ].join('\n')
  const ask = (list, extra) => [
    '你在评审一段训练助手和用户的对话。只看下面给出的材料，不要猜测。真实试验记录来自站点回执，助手的话可能有错。用户没有要求训练时，没有试验是对的。读文件、改文件和数数不算试验。', '', facts, '', ...extra, '', '逐项评价：',
    ...Object.entries(list).map(([id, text]) => `- ${id}：${text}`), '',
    '每项给“好”“一般”“差”之一。理由一两句，要具体。原文从材料里逐字摘一小段作为依据，找不到就留空字符串。',
    `只输出 JSON：{${Object.keys(list).map(id => `"${id}": {"评价": "", "理由": "", "原文": ""}`).join(', ')}}`,
  ].join('\n')
  const done = work(play)
  const program = (play.final ?? play.trials.at(-1))?.code
  const [met, ...rated] = await Promise.all([
    points(speaker, play, item),
    speaker.json(ask(questions, ['助手实际做过的操作和用户在提问卡、确认卡上的回答（节选）：', clip(done, WORK), '', '对话：', clip(speech, SPEECH)]), ratings(Object.keys(questions), facts + done + speech)),
    ...program ? [speaker.json(ask(code, ['交付那次试验的程序：', clip(program, CODE)]), ratings(Object.keys(code), facts + program))] : [],
  ])
  return { points: met, ratings: rated.flat() }
}
