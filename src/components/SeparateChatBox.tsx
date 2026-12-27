import React, { useMemo } from 'react';
import { CornerDownRight, LogIn, LogOut, MessageSquarePlus } from 'lucide-react';
import { chatOfEach, isBareChat, MAIN_CHAT, separateChats, type SeparateChat } from '../lib/sameChat';
import type { ChatMessage } from '../types';

interface Part {
  chat: string;
  messages: ChatMessage[];
}

interface ChatPartsProps {
  /** Every message of the conversation */
  all: readonly ChatMessage[];
  /** Those that are shown */
  shown: readonly ChatMessage[];
  render: (msg: ChatMessage, index: number) => React.ReactNode;
  isSending: boolean;
  onGoOn: (chat: string) => void;
  /** Gives a separate chat to the main chat as well, or takes it out again */
  onCarry: (chat: SeparateChat, on: boolean) => void;
}

const button =
  'inline-flex min-h-9 items-center gap-1.5 rounded-full border border-violet-500/40 px-3 text-[11.5px] font-medium text-violet-700 hover:bg-violet-500/10 disabled:opacity-45 dark:text-violet-300';

/** The messages of a conversation, with a frame round each separate chat, so that it is plain where the AI knew nothing of the rest */
export const ChatParts: React.FC<ChatPartsProps> = ({ all, shown, render, isSending, onGoOn, onCarry }) => {
  const { parts, chats, lastPartOf } = useMemo(() => {
    const ids = chatOfEach(all);
    const chatById = new Map(all.map((m, i) => [m.id, ids[i]]));
    const parts: Part[] = [];
    for (const m of shown) {
      const chat = chatById.get(m.id) ?? MAIN_CHAT;
      if (parts.at(-1)?.chat === chat) parts.at(-1)!.messages.push(m);
      else parts.push({ chat, messages: [m] });
    }
    return {
      parts,
      chats: new Map(separateChats(all).map((c) => [c.id, c])),
      lastPartOf: new Map(parts.map((p, i) => [p.chat, i])),
    };
  }, [all, shown]);

  const indexOf = new Map(shown.map((m, i) => [m.id, i]));
  return parts.map((part, p) => {
    const messages = part.messages.map((m) => render(m, indexOf.get(m.id)!));
    const separate = chats.get(part.chat);
    if (!separate) {
      return (
        <React.Fragment key={part.messages[0].id}>
          {p > 0 && (
            <div data-main-goes-on className="flex items-center gap-2 pt-1 text-[11px] text-[var(--text-secondary)] select-none">
              <span className="h-px flex-1 bg-[var(--border-strong)]" />
              Main chat goes on
              <span className="h-px flex-1 bg-[var(--border-strong)]" />
            </div>
          )}
          {messages}
        </React.Fragment>
      );
    }
    const isContinued = parts.findIndex((other) => other.chat === part.chat) < p;
    return (
      <section
        key={part.messages[0].id}
        data-separate-chat={separate.number}
        aria-label={`Separate chat ${separate.number}`}
        className="space-y-3 rounded-xl border-2 border-dashed border-violet-500/50 bg-violet-500/5 p-2"
      >
        <header className="flex items-start gap-2 px-1 text-[11.5px] leading-snug text-violet-700 select-none dark:text-violet-300">
          <MessageSquarePlus className="mt-px h-4 w-4 shrink-0" />
          <span>
            <b className="font-semibold">Separate chat {separate.number}{isContinued && ', continued'}</b>
            {' · '}
            the AI saw {isBareChat(all, part.chat) ? 'neither the main chat nor the highlight' : 'nothing of the main chat'}
          </span>
        </header>
        {messages}
        {lastPartOf.get(part.chat) === p && (
          <footer className="flex flex-wrap items-center gap-1.5 px-1">
            <button type="button" data-go-on={separate.number} disabled={isSending} onClick={() => onGoOn(part.chat)} className={button}>
              <CornerDownRight className="h-3.5 w-3.5" />
              Continue this chat
            </button>
            <button type="button" data-carry={separate.isBroughtIn ? 'on' : 'off'} disabled={isSending} onClick={() => onCarry(separate, !separate.isBroughtIn)} className={button}>
              {separate.isBroughtIn ? <LogOut className="h-3.5 w-3.5" /> : <LogIn className="h-3.5 w-3.5" />}
              {separate.isBroughtIn ? 'Take out of main chat' : 'Bring into main chat'}
            </button>
            <span data-carry-state className="text-[11px] text-[var(--text-secondary)]">
              {separate.isBroughtIn ? 'The main chat knows this one' : 'The main chat does not know this one'}
            </span>
          </footer>
        )}
      </section>
    );
  });
};
