import type { HighlightThread, SideQuestionThread } from '../types';
import { surroundingReplyExcerpt } from './quoteJump';

export function sideQuestionTrail(question: SideQuestionThread, questions: SideQuestionThread[]) {
  const byId = new Map(questions.map((sq) => [sq.id, sq]));
  const visited = new Set<string>();
  const trail: SideQuestionThread[] = [];
  let current: SideQuestionThread | undefined = question;
  while (current && current.parentThreadId === question.parentThreadId && !visited.has(current.id)) {
    visited.add(current.id);
    trail.push(current);
    current = current.parentSideQuestionId ? byId.get(current.parentSideQuestionId) : undefined;
  }
  return trail.reverse();
}

export interface SideQuestionContext {
  quotedText: string;
  parentReplyExcerpt: string;
  ancestorQuotes: string[];
  quoteOffset: number;
}

// Use the same bounded, occurrence-specific excerpt for the drawer and the prompt.
export function buildSideQuestionContext(
  root: HighlightThread,
  trail: SideQuestionThread[]
): SideQuestionContext {
  const question = trail[trail.length - 1];
  const quote = question.quotedText.replace(/…$/, '').trim();
  const prefix = question.anchor?.prefix ?? question.quotedPrefix ?? '';
  const suffix = question.anchor?.suffix ?? question.quotedSuffix ?? '';
  function locate(text: string) {
    if (!quote) return -1;
    const first = text.indexOf(quote);
    if (!prefix && !suffix) return first;
    let best = first;
    let bestScore = 0;
    for (let i = first; i >= 0; i = text.indexOf(quote, i + quote.length)) {
      // Anchors trim the spaces either side of the selection.
      const before = prefix && text.slice(0, i).trimEnd().endsWith(prefix);
      const after = suffix && text.slice(i + quote.length).trimStart().startsWith(suffix);
      const score = Number(before) + Number(after);
      if (score > bestScore) {
        best = i;
        bestScore = score;
      }
    }
    return best;
  }

  let reply = question.parentReplyExcerpt?.trim() ?? '';
  // Older records may store only the quote or the beginning of a long message.
  if (!reply || reply === quote || locate(reply) < 0) {
    const parent = trail.at(-2) ?? root;
    const message = parent.messages.find((msg) => msg.id === question.parentMessageId);
    const original = message?.versions?.find((v) => v.id === question.anchor?.versionId);
    const fullText = original?.markdown ?? message?.text ?? '';
    if (fullText && locate(fullText) >= 0) reply = fullText;
    else if (prefix || suffix) reply = [prefix, question.quotedText, suffix].filter(Boolean).join(' ');
  }
  const excerpt = surroundingReplyExcerpt(reply, quote, Math.max(0, locate(reply)));
  return {
    quotedText: question.quotedText,
    parentReplyExcerpt: excerpt,
    quoteOffset: locate(excerpt),
    ancestorQuotes: trail.slice(0, -1).map((ancestor) => ancestor.quotedText),
  };
}
