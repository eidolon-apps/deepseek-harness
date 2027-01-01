/** Every case describes a request, its hidden exam and what counts as a pass. None prescribes the agent's steps. */
import advice from './advice.mjs'
import camera from './camera.mjs'
import churn from './churn.mjs'
import distill from './distill.mjs'
import inventory from './inventory.mjs'
import lora from './lora.mjs'
import matching from './matching.mjs'
import reproduce from './reproduce.mjs'
import research from './research.mjs'
import sales from './sales.mjs'

export const cases = [churn, sales, lora, distill, inventory, camera, matching, research, reproduce, ...advice]

/** @param id - case name. @returns the case. */
export function caseOf(id) {
  const found = cases.find(row => row.id === id)
  if (!found) throw new Error(`没有案例 ${id}。可选：${cases.map(row => row.id).join('、')}`)
  return found
}
