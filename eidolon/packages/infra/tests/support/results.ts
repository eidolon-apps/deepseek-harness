/** Results that were measured on this computer, for a goal of one measure and one limit. */

export const goal = 'Even film. At most 8 runs.'
export const spread = { metric: 'spread', direction: 'min', target: 2, guards: [{ metric: 'mean', min: 95, max: 105 }] }

/** @returns one result as `train_trial` records it. */
export const local = (id: string, value: number, mean: number, more: object = {}) =>
  ({ id, source: 'local', title: `Film ${id}`, hypothesis: 'Is it more even?', metrics: { spread: value, mean }, ...more })
