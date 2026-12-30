/** A local data-use decision is independent of teacher review and remote execution. */
import { approvalQuote, confirmationCard } from './approval.ts'
import type { prepareBrief } from './operations.ts'

/**
 * @param prepared - the candidate computed from one read of the source table.
 * @returns a bilingual decision and audit reason containing counts and selectors only.
 */
export function briefApproval({ record, brief, copy }: ReturnType<typeof prepareBrief>) {
  const { draft, facts } = brief
  const { file, input, answer, splitByTime, filters } = draft.data
  const source = `${approvalQuote(file)} · ${facts.file.slice(0, 12)}`
  const inputs = input.map(approvalQuote).join(', ')
  const target = approvalQuote(answer)
  const date = splitByTime && approvalQuote(splitByTime)
  const excluded = facts.filtered + facts.empty
  const conditions = filters.map(({ column, op, value }) => `${approvalQuote(column)} ${op} ${approvalQuote(value)}`).join(', ')
  const destination = copy && draft.method && approvalQuote(draft.method.code)
  return confirmationCard(record, {
    en: `Save the brief and lock the split for ${source} in this Session?\nUse ${inputs} to predict ${target}.`
      + (conditions ? ` Keep rows matching ${conditions}.` : '')
      + (date ? ` Reserve the newest input groups by ${date} for acceptance, then self-test.` : ' Group identical inputs by a stable hash.')
      + `\n${facts.train} training, ${facts.dev} self-test, ${facts.test} acceptance, ${excluded} excluded. You cannot reassign these rows or train on reserved examples. Reports and experiments cannot use the full table or reserved evaluation rows.`
      + (destination ? ` Copy the training template to ${destination}.` : '')
      + ' No upload or training. Decline to keep discussing the split.',
    zh: `保存任务书并在本会话固定数据用途吗？${source}\n用 ${inputs} 预测 ${target}。`
      + (conditions ? `筛选条件为 ${conditions}。` : '')
      + (date ? `按 ${date} 从新到旧分配，先留验收，再留自测。相同输入归为一组。` : '按输入内容稳定分组，相同输入始终分到同一组。')
      + `\n训练 ${facts.train} 条，自测 ${facts.dev} 条，验收 ${facts.test} 条，排除 ${excluded} 条。已分组的行不能改变用途，之后不能把保留行改作训练。报告和实验不能使用整表或保留的自测、验收行。`
      + (destination ? `将训练模板复制到 ${destination}。` : '')
      + '本次不上传、不训练。拒绝后可以继续讨论划分方式。',
  })
}
