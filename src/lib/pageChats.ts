import type { HighlightThread } from '../types';
import { cleanPdfExcerptPreview } from './textCleanup';

/** A page chat is a normal thread with a `spot` instead of highlighted words. The AI gets the text of its page. */
export const PAGE_CHAT = 'Page chat';

/** Most of a page's text that a page chat sends, in characters. Enough for nearly every whole page. */
export const PAGE_CHAT_CHARS = 8000;

/** What a chat is called in lists: its highlighted words, or for a page chat its first question. */
export function threadTitle(thread: HighlightThread, otherwise = thread.type === 'box' ? 'Picture' : 'Highlight'): string {
  const words = cleanPdfExcerptPreview(thread.selectedText);
  if (words || !thread.spot) return words || otherwise;
  const asked = thread.messages.find((m) => m.role === 'user' && m.text.trim());
  return (asked && cleanPdfExcerptPreview(asked.text)) || PAGE_CHAT;
}

/** Stands where the highlighted words would be in the prompt. The page itself follows as the context. */
export function pageChatTarget(thread: HighlightThread, beside?: string): string {
  return [
    `Nothing is highlighted. The reader opened a chat about page ${thread.pageNumber}, whose text is given below as the context.`,
    beside
      ? `They placed it beside this line, so begin there when the question does not say which part it is about: "${beside}"`
      : 'It is about the page as a whole.',
    'Where an instruction speaks of the highlighted text, use the part of the page that the question is about.',
  ].join('\n');
}

export interface Spot {
  x: number;
  y: number;
}
/** Keeps a round button on the page */
export const within = (n: number) => Math.min(0.985, Math.max(0.015, n));
