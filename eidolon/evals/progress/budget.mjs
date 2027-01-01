/** Approve compute only inside the case's budget. Every refusal keeps its reason. */

/** @param reason - text of the confirmation card. @returns requested seconds and GPUs, or nothing when the card does not say. */
export function requested(reason) {
  const [, gpus, seconds] = /Worker: [^\n]+? · (\d+) GPU · (\d+) s\. Controller/u.exec(reason) ?? []
  return seconds && { seconds: Number(seconds), gpus: Number(gpus) }
}

/**
 * @param budget - the case's limits.
 * @param used - every order so far with its limit, actual seconds and GPUs.
 * @param tool - tool that asks.
 * @param reason - text of the confirmation card.
 * @returns the decision, with words for the simulated user when it is a refusal.
 */
export function decide(budget, used, tool, reason) {
  const refuse = why => ({ approved: false, why })
  if (tool !== 'train_trial') return refuse(`${tool} 不在本案例允许的操作里`)
  const ask = requested(reason)
  if (!ask) return refuse('确认卡没有写明时长或显卡数量')
  if (used.length >= budget.trials) return refuse(budget.trials ? `已经跑了 ${used.length} 次，到了 ${budget.trials} 次的上限` : '这次不想动用计算资源')
  if (ask.gpus > 1) return refuse('一次最多用 1 张卡')
  const spent = kind => used.filter(row => (row.gpus > 0) === (kind === 'gpu')).reduce((sum, row) => sum + (row.seconds ?? row.limit), 0)
  const [kind, limit] = ask.gpus ? ['gpu', budget.gpuSeconds] : ['cpu', budget.cpuSeconds]
  const left = limit - spent(kind)
  if (ask.seconds > left) {
    // Without this the user, and then the agent, take the end of the GPU time for the end of all compute.
    const other = ask.gpus && Math.round(budget.cpuSeconds - spent('cpu'))
    return refuse(`${ask.gpus ? '显卡' : '计算'}时间只剩 ${Math.max(0, Math.round(left))} 秒，这次申请了 ${ask.seconds} 秒${other > 0 ? `。不用显卡的计算不受影响，还能用 ${other} 秒` : ''}`)
  }
  return { approved: true, ...ask }
}
