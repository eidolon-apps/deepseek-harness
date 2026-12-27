/** Session-specific context shown by the composer and sent as part of the ordinary user message. */
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import { ConversationDefinitionRegistry } from './definition-registry.ts'

/** Capture the displayed context synchronously. An asynchronous check may reject to keep the draft. */
export interface MessageContextDefinition {
  readonly id: string
  /**
   * @param request - destination, cancellation and presence of atomic quotes at submission.
   * @returns one additional block of text, or undefined to leave this message alone.
   */
  serialize(request: {
    readonly sessionId: SessionId
    readonly signal: AbortSignal
    readonly hasQuotes: boolean
  }): string | Promise<string> | undefined
}

/** Contributions can add visible context but cannot replace the prompt or control delivery. */
export class MessageContextRegistry extends ConversationDefinitionRegistry<MessageContextDefinition> {
  /**
   * Attach one context provider for the lifetime of its plugin.
   * @param definition - uniquely named provider of message context.
   * @returns the idempotent disposer owned by the registering plugin.
   */
  register(definition: MessageContextDefinition): () => void {
    if (!definition.id) throw new Error('Message context ID must not be empty')
    return this.registerDefinition(definition.id, definition,
      `Duplicate message context: ${definition.id}`, `uiConversation.messageContext.register(${JSON.stringify(definition.id)})`)
  }

  /**
   * Capture the context of one submission before asynchronous reference expansion.
   * @param request - submission facts shared by all providers.
   * @returns blocks in registration order, or undefined when no provider contributes.
   */
  collect(request: Parameters<MessageContextDefinition['serialize']>[0]): Promise<string> | undefined {
    const blocks: Promise<string>[] = []
    for (const provider of this.entries()) {
      try {
        const block = provider.serialize(request)
        if (block !== undefined) blocks.push(Promise.resolve(block))
      } catch (error) {
        blocks.push(Promise.reject(error instanceof Error ? error : new Error(String(error))))
        break
      }
    }
    if (blocks.length) return Promise.all(blocks).then(parts => parts.filter(Boolean).join('\n'))
  }
}
