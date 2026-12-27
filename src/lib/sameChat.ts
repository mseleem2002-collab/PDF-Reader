import type { ChatMessage } from '../types';

/** Whether a question was asked as a new chat, so the AI was given nothing that stands above it */
const beginsNewChat = (msg: ChatMessage | undefined): boolean => Boolean(msg?.newChat);

/**
 * The earlier messages that belong to a question: those since the last question that began a new chat. A question about
 * a quoted answer gets the chat that answer stands in, or the AI would not know what is meant.
 */
export function sameChat(before: readonly ChatMessage[], question: ChatMessage | undefined): ChatMessage[] {
  if (beginsNewChat(question)) return [];
  const quoted = question?.quotedMessageId ? before.findIndex((m) => m.id === question.quotedMessageId) : -1;
  const next = quoted < 0 ? -1 : before.findIndex((m, i) => i > quoted && beginsNewChat(m));
  const part = before.slice(0, next < 0 ? before.length : next);
  return part.slice(Math.max(0, part.findLastIndex(beginsNewChat)));
}

/** Whether the AI was given an earlier answer along with the question of this one */
export function hasAnswerBefore(messages: readonly ChatMessage[], msg: ChatMessage): boolean {
  if (msg.role !== 'model') return false;
  const at = messages.findIndex((m) => m.id === msg.id);
  const question = messages.findLastIndex((m, i) => i < at && m.role === 'user');
  return sameChat(messages.slice(0, question < 0 ? at : question), messages[question]).some((m) => m.role === 'model');
}
