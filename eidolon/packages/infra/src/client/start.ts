/** Where a user can begin: a problem to solve, a training method, or both, and the request that each choice writes. */
import type { InputState } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { NS } from './locales.ts'

/** Kinds of work, in the order they are offered. */
export const problems = ['support', 'sorting', 'review', 'forecast', 'inspection', 'device'] as const

/** Ways to train, in the order they are offered. */
export const methods = ['supervised', 'distillation', 'preference', 'reinforcement', 'pretraining', 'tabular', 'experiment'] as const

/** One kind of work. */
export type Problem = typeof problems[number]

/** One way to train. */
export type Method = typeof methods[number]

/** What the user chose. Either one is enough. */
export interface Start {
  readonly problem?: Problem | undefined
  readonly method?: Method | undefined
}

/** Methods often used for a problem. A controlled experiment helps with any of them. */
const common: Record<Problem, readonly Method[]> = {
  support: ['supervised', 'preference', 'experiment'],
  sorting: ['supervised', 'distillation', 'experiment'],
  review: ['supervised', 'pretraining', 'experiment'],
  forecast: ['tabular', 'experiment'],
  inspection: ['supervised', 'tabular', 'experiment'],
  device: ['distillation', 'reinforcement', 'experiment'],
}

const starts: readonly Start[] = [
  ...problems.map(problem => ({ problem })),
  ...methods.map(method => ({ method })),
  ...problems.flatMap(problem => methods.map(method => ({ problem, method }))),
]

/**
 * @param problem - kind of work.
 * @param method - way to train.
 * @returns whether the method is often used for the problem.
 */
export function suits(problem: Problem, method: Method): boolean {
  return common[problem].includes(method)
}

/**
 * @param t - active locale.
 * @param start - what the user chose.
 * @returns the request, which ends where the user goes on writing, or nothing without a choice.
 */
export function requestFor(t: PropsLocale<typeof NS>['t'], { problem, method }: Start): string {
  if (problem && method) return [t(`${problem}Need`), t(`${method}Plan`), t('startSimpler'), t('startHave')].join('\n')
  if (problem) return [t(`${problem}Need`), t(`${problem}Check`), t('startHave')].join('\n')
  return method ? [t(`${method}Plan`), t('startHave')].join('\n') : ''
}

/**
 * @param t - active locale.
 * @param input - current state of the composer.
 * @returns the choice whose request stands unchanged in the draft. Inline references would be lost by changing it, so such a draft has none.
 */
export function startIn(t: PropsLocale<typeof NS>['t'], { draft, occurrences }: Pick<InputState, 'draft' | 'occurrences'>): Start | undefined {
  return draft && !occurrences.length ? starts.find(start => draft.includes(requestFor(t, start))) : undefined
}
