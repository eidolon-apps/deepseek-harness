/** Exact navigation in an already mounted Chat view. */
import type { SessionId, SessionSeq } from '@deepseek-ai/dsh-session/types'
import type { MessageId } from '@deepseek-ai/dsh-llm'

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface UserTextFacts {
    /** Exact durable message position when Chat has also loaded the beginning of its turn. */
    chatMessage: { readonly messageId: MessageId; readonly messageSeq: SessionSeq; readonly turnSeq: SessionSeq }
  }
}

/** A published Chat row and optionally one focusable control marked with data-chat-focus-key. */
export interface ChatEventAddress {
  readonly turnSeq: SessionSeq
  readonly eventSeq: SessionSeq
  readonly id: string
  /** Omit when the same message can render under different kinds. */
  readonly kind?: string
  /** Omit to focus the entire row. An absent named control never falls back to its parent. */
  readonly part?: string
}

/** A missing row never selects another turn. An unavailable view must be opened by the user. */
export type ChatEventOutcome = 'landed' | 'missing' | 'cancelled' | 'unavailable'

/** One mounted view serves only its current Session binding. */
export type RevealChatEvent = (address: ChatEventAddress, signal?: AbortSignal) => Promise<ChatEventOutcome>

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** Exact event navigation for visible Chat consumers. */
    chatNavigation: {
      /**
       * @param sessionId - currently displayed Session.
       * @param address - exact turn start, event, row identity and optional part.
       * @param signal - cancels this navigation only. Omission leaves navigation under Chat's control.
       * @returns the outcome after the view verifies focus or abandons this request.
       */
      reveal(sessionId: SessionId, address: ChatEventAddress, signal?: AbortSignal): Promise<ChatEventOutcome>
    }
  }
}
