import type { HighlightLook, HighlightThread, ReplyAnchor } from '../types';

/** Plain highlights have no AI chat. They can be on the book, in AI answers, in notes or in PassMedicine Compare. */
export const PLAIN_COLORS = [
  ['Yellow', '#facc15'],
  ['Green', '#4ade80'],
  ['Blue', '#38bdf8'],
  ['Pink', '#f472b6'],
  ['Orange', '#fb923c'],
  ['Purple', '#a78bfa'],
] as const;

export const colorName = (color: string, names: Record<string, string>): string =>
  names[color] ?? PLAIN_COLORS.find(([, hex]) => hex === color)?.[0] ?? 'Other colour';

export type HighlighterKind = 'ai' | 'plain';

/** Which highlights are on the screen. Hiding one kind shows the other alone where both lie on the same words. */
export type ShownHighlights = 'all' | HighlighterKind | 'none';

export const isShown = (thread: Pick<HighlightThread, 'plain'>, shown: ShownHighlights): boolean =>
  shown === 'all' || shown === (thread.plain ? 'plain' : 'ai');

export interface Highlighter {
  /** What a swipe or a text box makes */
  kind: HighlighterKind;
  /** Colour of the next plain highlight */
  color: string;
}

const KEY = 'marginmd_highlighter';

export function readHighlighter(): Highlighter {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Highlighter>;
    return {
      kind: raw.kind === 'plain' ? 'plain' : 'ai',
      color: /^#[0-9a-f]{6}$/i.test(raw.color ?? '') ? raw.color! : PLAIN_COLORS[0][1],
    };
  } catch {
    return { kind: 'ai', color: PLAIN_COLORS[0][1] };
  }
}

export function writeHighlighter(next: Highlighter): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Storage full or blocked: the choice lasts until the app closes
  }
}

/** The part of a line that is coloured, as fractions of its height. */
export function lookBand(look: HighlightLook): { top: number; height: number } {
  // Under the letters, never through them
  if (look === 'underline') return { top: 0.93, height: 0.1 };
  return look === 'band' ? { top: 0.52, height: 0.48 } : { top: 0, height: 1 };
}

/** Text in a chat that no AI wrote. It can be highlighted, but not asked about in a side chat. */
export type OwnText = 'note' | 'excerpt' | 'question';

export const ownText = (anchor: ReplyAnchor | undefined): OwnText | undefined => (anchor?.isNote ? 'note' : anchor?.own);

/** Stands for the highlighted passage at the top of a chat or side chat, where an answer has the id of its message. */
export const excerptId = (chatId: string): string => `excerpt:${chatId}`;

/** Text the reader selected inside an answer, a note, a question or the passage at the top of a chat. */
export interface ReplyPassage {
  text: string;
  replyAnchor: ReplyAnchor;
}

/** Highlights made inside one answer, note, question or passage, for the version on screen. */
export function marksIn(
  threads: readonly HighlightThread[],
  messageId: string,
  versionId?: string
): HighlightThread[] {
  return threads.filter((t) => {
    const anchor = t.replyAnchor?.anchor;
    if (anchor?.messageId !== messageId) return false;
    return !anchor.versionId || !versionId || anchor.versionId === versionId;
  });
}
