/** The simulated user knows only what the case says, answers in character and decides when the request is settled. */

const PEOPLE = 6000

/** @param turns - visible conversation. @param open - message and cards of the unfinished turn. @returns the part the user can remember, newest last. */
function transcript(turns, open) {
  const text = [...turns, ...open ? [open] : []]
    .flatMap(turn => [`你：${turn.user}`, ...turn.notices.map(line => `（${line}）`), ...turn.reply ? [`助手：${turn.reply}`] : []]).join('\n\n')
  return text.length > PEOPLE ? '（前面的对话略）…' + text.slice(-PEOPLE) : text
}

function role({ user }) {
  return [
    `你在扮演一位真实用户，和一个训练助手对话。你的身份：${user.role}。`, '',
    '你知道的只有这些事：', ...user.knows.map(fact => `- ${fact}`), '',
    `你想要的结果：${user.done}`, '',
    '说话要求：',
    '- 用这个身份平时说话的方式，一到三句，口语。业务人员不说技术词，也看不懂技术词；专家可以直接谈方法。',
    '- 助手问的事，能从你知道的事里得出就如实回答。得不出就说不清楚，请对方定。',
    '- 你拒绝过的申请，后面说话要和它一致，并说出当时的理由。',
    '- 拒绝的理由是次数或时间到了上限时，这个上限不能放宽。不要答应再跑，也不要再提要动用计算的要求。',
    '- 听不懂就直说听不懂。没讲清楚的结论可以追问。',
    '- 不要替助手出主意，不要提示它漏了什么，不要提到测试、案例、考题答案由谁保管。', '- 不要夸奖，不要重复助手的话。',
  ].join('\n')
}

/**
 * @param speaker - text model.
 * @param item - current case.
 * @param turns - visible conversation so far.
 * @returns the next message, or nothing when the user is satisfied or gives up.
 */
export async function nextMessage(speaker, item, turns) {
  const { say, ask, end } = await speaker.json([
    role(item), '', '到目前为止的对话：', '', transcript(turns), '',
    '决定你接下来怎么做。想要的结果已经得到，或者助手已经说明做不到并给出理由，就结束。助手说还在运行、稍后告诉你，也先别结束。助手提出要继续改进，而你知道的事里没有反对，就同意一次。',
    '你的话里只要还有请对方现在做的事或要对方回答的问题，就写进 ask，并且不能结束。以后自己去做的事不算。',
    '只输出 JSON：{"say": "你要说的话，结束时写一句收尾", "ask": "话里还要对方现在做或回答的事，没有就写空字符串", "end": true 或 false}',
  ].join('\n'), value => {
    if (typeof value?.end !== 'boolean' || typeof value.say !== 'string' || typeof value.ask !== 'string' || ((!value.end || value.ask.trim()) && !value.say.trim())) throw new Error('需要 say、ask 和 end')
    return value
  })
  // Ending on a request would leave the agent no turn to answer it.
  return { text: say.trim(), end: end && !ask.trim() }
}

/**
 * @param speaker - text model.
 * @param item - current case.
 * @param turns - finished turns.
 * @param open - message and cards of the current turn, so that an answer agrees with a request the user just refused.
 * @param question - one question card with its choices.
 * @returns the user's own words.
 */
export function answerQuestion(speaker, item, turns, open, { question, options = [] }) {
  return speaker.say([
    role(item), '', '到目前为止的对话：', '', transcript(turns, open), '',
    '助手弹出一个问题：', question, ...options.map(({ label, description = '' }) => `- ${label} ${description}`), '',
    '只输出你的回答。选项里有符合的就说那个选项的名字，可以补一句。',
  ].join('\n'))
}
