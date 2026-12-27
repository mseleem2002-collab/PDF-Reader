import { useMemo, useState } from 'react';
import { chatToGoOnIn, isBareChat, MAIN_CHAT, separateChats, type SeparateChat } from '../lib/sameChat';
import type { ChatMessage } from '../types';

export interface ChatChoice {
  /** Where the next question goes: a new chat, the main chat, or the id of a separate one */
  target: string;
  chats: SeparateChat[];
  /** The next question goes without the highlight and the page */
  isBare: boolean;
  choose: (target: string) => void;
  setBare: (bare: boolean) => void;
}

export const NEW_CHAT = 'new';

/** Which chat the next question belongs to. A choice counts until the next question is asked; then its chat goes on. */
export function useChatChoice(messages: readonly ChatMessage[], quotedMessageId?: string): ChatChoice {
  const [picked, setPicked] = useState<{ after: string; target?: string; bare?: boolean }>({ after: '' });
  return useMemo(() => {
    const after = messages.findLast((m) => m.role === 'user')?.id ?? '';
    const now = picked.after === after ? picked : { after };
    const chats = separateChats(messages);
    const wanted = now.target;
    const target = wanted && (wanted === NEW_CHAT || wanted === MAIN_CHAT || chats.some((c) => c.id === wanted))
      ? wanted
      : chatToGoOnIn(messages, quotedMessageId);
    return {
      target,
      chats,
      isBare: target !== MAIN_CHAT && (now.bare ?? (target === NEW_CHAT || isBareChat(messages, target))),
      choose: (next) => setPicked({ after, target: next }),
      setBare: (bare) => setPicked({ after, target, bare }),
    };
  }, [messages, quotedMessageId, picked]);
}
