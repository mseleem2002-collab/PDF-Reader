import { useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ChatMessage } from '../types';

/*
 * Elaborate, Simpler and Brief under an answer. They are ordinary questions and answers, so the AI, sync and backups
 * treat them like any other. With the switch `tidyReworks` they are not shown as messages of their own: the button
 * turns green, and the reworked answer takes the place of the first one while it is chosen.
 */

export type Rework = NonNullable<ChatMessage['rework']>['as'];

interface MadeRework {
  question?: ChatMessage;
  answer: ChatMessage;
}

/** What the footer of an answer shows about its reworked versions */
export interface AnswerReworks {
  /** The answer they were made from, whichever of them is on the screen */
  original: ChatMessage;
  made: Partial<Record<Rework, MadeRework>>;
  shown?: Rework;
  pending?: Rework;
}

interface Tidied {
  /** Messages that are reached through a button only */
  hidden: ReadonlySet<string>;
  byOriginal: ReadonlyMap<string, Omit<AnswerReworks, 'shown'>>;
}

const NOTHING_TIDIED: Tidied = { hidden: new Set(), byOriginal: new Map() };

/**
 * Only the newest of each kind is behind a button. Whatever cannot be reached that way stays an ordinary message:
 * a question that got no answer, an older one of the same kind, or one whose first answer was deleted.
 */
function tidy(messages: readonly ChatMessage[], isSending: boolean): Tidied {
  if (!messages.some((m) => m.rework)) return NOTHING_TIDIED;
  const byId = new Map(messages.map((m) => [m.id, m]));
  const originalOf = (m: ChatMessage) => {
    const original = m.rework && byId.get(m.rework.of);
    const isItselfReworked = Boolean(original?.rework && byId.has(original.rework.of));
    return original?.role === 'model' && !isItselfReworked ? original : undefined;
  };
  const byOriginal = new Map<string, Omit<AnswerReworks, 'shown'>>();
  const entry = (original: ChatMessage) => {
    const known = byOriginal.get(original.id) ?? { original, made: {} };
    byOriginal.set(original.id, known);
    return known;
  };
  messages.forEach((m, i) => {
    const original = originalOf(m);
    if (!original || !m.rework) return;
    if (m.role === 'model') {
      entry(original).made[m.rework.as] = { question: questionOfRework(messages, m), answer: m };
    } else if (isSending && i === messages.length - 1) {
      entry(original).pending = m.rework.as;
    }
  });
  const hidden = new Set<string>();
  for (const { made, pending } of byOriginal.values()) {
    for (const { question, answer } of Object.values(made)) {
      hidden.add(answer.id);
      if (question) hidden.add(question.id);
    }
    if (pending) hidden.add(messages[messages.length - 1].id);
  }
  return { hidden, byOriginal };
}

/** The question that a reworked answer belongs to */
export function questionOfRework(messages: readonly ChatMessage[], answer: ChatMessage): ChatMessage | undefined {
  if (!answer.rework || answer.role !== 'model') return undefined;
  const before = messages[messages.findIndex((m) => m.id === answer.id) - 1];
  return before?.role === 'user' && before.rework?.of === answer.rework.of && before.rework.as === answer.rework.as ? before : undefined;
}

/** Which version is on the screen, for each answer. Not saved: a chat opens with the first answers. */
let shownNow: ReadonlyMap<string, Rework> = new Map();
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const readShown = () => shownNow;

export function showRework(originalId: string, as: Rework | null): void {
  if (shownNow.get(originalId) === (as ?? undefined)) return;
  const next = new Map(shownNow);
  if (as) next.set(originalId, as);
  else next.delete(originalId);
  shownNow = next;
  listeners.forEach((listener) => listener());
}

/** The chats on the screen now, so that a jump can find a message behind a button */
const open = new Set<Tidied>();

/** Brings a message in place of the one that hides it. Returns the message to go to: for a hidden question, its answer. */
export function revealMessage(id: string): string {
  for (const { byOriginal } of open) {
    if (byOriginal.has(id)) {
      showRework(id, null);
      return id;
    }
    for (const [originalId, { made }] of byOriginal) {
      for (const [as, { question, answer }] of Object.entries(made) as [Rework, MadeRework][]) {
        if (answer.id !== id && question?.id !== id) continue;
        showRework(originalId, as);
        return answer.id;
      }
    }
  }
  return id;
}

/** Moves the beginning of an answer into view when part of it is on the screen. False when nothing of it is. */
export function showBeginning(bubble: Element | null | undefined): boolean {
  let scroller = bubble?.parentElement;
  while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
  if (!bubble || !scroller) return false;
  const area = scroller.getBoundingClientRect();
  const place = bubble.getBoundingClientRect();
  if (place.bottom <= area.top || place.top >= area.bottom) return false;
  if (place.top < area.top) scroller.scrollTo({ top: Math.max(0, scroller.scrollTop + place.top - area.top - 8) });
  return true;
}

export interface TidyChat {
  isHidden: (id: string) => boolean;
  /** For an answer that has reworked versions: what its footer needs, and which message stands in its place */
  of: (msg: ChatMessage) => { reworks: AnswerReworks; msg: ChatMessage; question?: ChatMessage } | undefined;
  /** The answer that is being reworked now */
  pendingFor?: string;
}

export function useReworks(messages: readonly ChatMessage[], isSending: boolean, isTidy: boolean): TidyChat {
  const shown = useSyncExternalStore(subscribe, readShown);
  const tidied = useMemo(() => (isTidy ? tidy(messages, isSending) : NOTHING_TIDIED), [messages, isSending, isTidy]);

  useLayoutEffect(() => {
    open.add(tidied);
    return () => void open.delete(tidied);
  }, [tidied]);

  const pending = [...tidied.byOriginal.values()].find((r) => r.pending);
  const pendingFor = pending?.original.id;
  const pendingAs = pending?.pending;
  // An answer that was waited for is shown as soon as it is there
  const waited = useRef<{ of: string; as: Rework } | null>(null);
  useLayoutEffect(() => {
    if (pendingFor && pendingAs) {
      waited.current = { of: pendingFor, as: pendingAs };
      return;
    }
    const was = waited.current;
    waited.current = null;
    const answer = was && messages.at(-1)?.role === 'model' ? tidied.byOriginal.get(was.of)?.made[was.as]?.answer : undefined;
    if (!was || !answer) return;
    showRework(was.of, was.as);
    requestAnimationFrame(() => showBeginning(document.querySelector(`[data-assistant-bubble="${CSS.escape(answer.id)}"]`)));
  }, [pendingFor, pendingAs, messages, tidied]);

  return useMemo(() => {
    const views = new Map(
      [...tidied.byOriginal].map(([id, r]) => {
        const wanted = shown.get(id);
        const made = wanted && r.made[wanted];
        return [id, { reworks: { ...r, shown: made ? wanted : undefined }, msg: made?.answer ?? r.original, question: made?.question }] as const;
      })
    );
    return { isHidden: (id) => tidied.hidden.has(id), of: (msg) => views.get(msg.id), pendingFor };
  }, [tidied, shown, pendingFor]);
}
