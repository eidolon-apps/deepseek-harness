/** Compose Infra prompts with the remaining DSH policies for this execution. */
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'

interface ApprovalCard {
  readonly reason: string
  readonly displayReason: { readonly en: string; readonly zh: string }
}

/**
 * @param prior - another DSH policy may require approval even for automatically authorized compute.
 * @param card - the additional compute prompt, absent when the current login permits the operation.
 * @returns the combined request. Display-only details never enter the audit reason.
 */
export function computeDecision(prior: Extract<PreToolDecision, { kind: 'ask' | 'allow' }>, card?: ApprovalCard): PreToolDecision {
  if (!card) return prior
  if (prior.kind === 'allow') return { kind: 'ask', ...card }
  const append = (first: string | undefined, second: string) => first ? first + '\n' + second : second
  const display = prior.displayReason
  const en = display?.en ?? prior.reason
  return {
    kind: 'ask', reason: append(prior.reason, card.reason),
    displayReason: {
      ...Object.fromEntries(Object.entries(display ?? {}).map(([locale, label]) => [locale, append(label, card.displayReason.en)])),
      en: append(en, card.displayReason.en), zh: append(display?.zh ?? en, card.displayReason.zh),
    },
  }
}
