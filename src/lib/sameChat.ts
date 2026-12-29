import { presetsToApply } from './presets';
import type { ChatMessage } from '../types';

/*
 * One conversation can hold separate chats: questions asked with "New chat", with what follows in them. The main chat
 * goes on without them, unless the reader brings one in. Every message belongs to exactly one chat.
 */

/** The chat that a conversation begins with. A separate chat has the id of its first question. */
export const MAIN_CHAT = 'main';

/** The chat of each message, in the same order. Messages from before this was saved belong to the chat above them. */
export function chatOfEach(messages: readonly ChatMessage[]): string[] {
  const byId = new Map<string, string>();
  let last = MAIN_CHAT;
  return messages.map((m) => {
    last = m.newChat ? m.id : m.chat ?? (m.role === 'user' ? byId.get(m.quotedMessageId ?? '') : undefined) ?? last;
    byId.set(m.id, last);
    return last;
  });
}

export interface SeparateChat {
  id: string;
  /** 1 for the first one in the conversation */
  number: number;
  /** The main chat gets it as well */
  isBroughtIn: boolean;
  /** The message that `carry` is saved on */
  holder: ChatMessage;
}

export function separateChats(messages: readonly ChatMessage[]): SeparateChat[] {
  const chats = new Map<string, SeparateChat & { at: number }>();
  const ids = chatOfEach(messages);
  messages.forEach((m, i) => {
    if (ids[i] === MAIN_CHAT) return;
    const chat = chats.get(ids[i]) ?? { id: ids[i], number: chats.size + 1, isBroughtIn: false, holder: m, at: 0 };
    if (m.carry && m.carry.at > chat.at) Object.assign(chat, { at: m.carry.at, isBroughtIn: m.carry.on });
    chats.set(ids[i], chat);
  });
  return [...chats.values()];
}

/** The chat in which the next question goes on when nothing else is chosen: that of a quoted answer, or of the last message */
export function chatToGoOnIn(messages: readonly ChatMessage[], quotedMessageId?: string): string {
  const ids = chatOfEach(messages);
  const quoted = quotedMessageId ? messages.findIndex((m) => m.id === quotedMessageId) : -1;
  return ids[quoted] ?? ids.at(-1) ?? MAIN_CHAT;
}

/** Whether the questions of a chat go without the highlight and the page */
export const isBareChat = (messages: readonly ChatMessage[], chat: string): boolean => {
  const ids = chatOfEach(messages);
  return Boolean(messages.findLast((m, i) => m.role === 'user' && ids[i] === chat)?.bare);
};

/** Whether a question is really sent without the highlight. A preset has nothing to work on without it. */
export const goesBare = (isBare: boolean | undefined, text: string, presets: readonly string[] | undefined): boolean =>
  Boolean(isBare) && !presetsToApply(presets, text)?.length;

export interface EarlierMessages {
  history: ChatMessage[];
  /** Those of them that come from separate chats */
  carried: string[];
  /** An open Gemini chat lacks something that this question needs, or holds something it must not have */
  needsNewSession: boolean;
}

/** The earlier messages that are sent along with a question. `before` is everything that stands above it. */
export function sameChat(before: readonly ChatMessage[], question: ChatMessage | undefined): EarlierMessages {
  if (question?.newChat) return { history: [], carried: [], needsNewSession: true };
  const ids = chatOfEach(question ? [...before, question] : before);
  const chat = ids.at(-1) ?? MAIN_CHAT;
  const broughtIn = new Set(chat === MAIN_CHAT ? separateChats(before).filter((c) => c.isBroughtIn).map((c) => c.id) : []);
  const history = before.filter((_, i) => ids[i] === chat || broughtIn.has(ids[i]));
  const carried = before.filter((_, i) => broughtIn.has(ids[i])).map((m) => m.id);
  const own = before.filter((m, i) => m.role === 'user' && ids[i] === chat);
  const had = own.at(-1)?.carried ?? [];
  const wasBare = own.length > 0 && own.every((m) => goesBare(m.bare, m.text, m.presets));
  return {
    history,
    carried,
    needsNewSession:
      (own.length > 0 && (had.length !== carried.length || had.some((id) => !carried.includes(id)))) ||
      (wasBare && !goesBare(question?.bare, question?.text ?? '', question?.presets)),
  };
}

/** What is saved with a new question, so that its chat stays known */
export function chatFields(
  before: readonly ChatMessage[],
  asked: { freshStart?: boolean; chat?: string; bare?: boolean; quotedMessageId?: string }
): Pick<ChatMessage, 'newChat' | 'chat' | 'bare' | 'carried'> {
  if (before.length === 0) return {};
  if (asked.freshStart) return { newChat: true, ...(asked.bare ? { bare: true } : {}) };
  const separate = separateChats(before);
  if (separate.length === 0) return {};
  const chat = asked.chat ?? chatToGoOnIn(before, asked.quotedMessageId);
  if (chat !== MAIN_CHAT) return { chat, ...((asked.bare ?? isBareChat(before, chat)) ? { bare: true } : {}) };
  const { carried } = sameChat(before, { id: '', role: 'user', text: '', timestamp: 0, chat });
  return { chat, ...(carried.length > 0 ? { carried } : {}) };
}

/** An answer stays in the chat of its question, also when that question is deleted, and answers the same button */
export const answerChat = (question: ChatMessage | undefined): Pick<ChatMessage, 'chat' | 'rework'> => {
  const chat = question?.newChat ? question.id : question?.chat;
  return { ...(chat ? { chat } : {}), ...(question?.rework ? { rework: question.rework } : {}) };
};

/** Whether the AI was given an earlier answer along with the question of this one */
export function hasAnswerBefore(messages: readonly ChatMessage[], msg: ChatMessage): boolean {
  if (msg.role !== 'model') return false;
  const at = messages.findIndex((m) => m.id === msg.id);
  const question = messages.findLastIndex((m, i) => i < at && m.role === 'user');
  return sameChat(messages.slice(0, question < 0 ? at : question), messages[question]).history.some((m) => m.role === 'model');
}
