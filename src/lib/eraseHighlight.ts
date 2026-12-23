import type { HighlightThread, NormalizedRect } from '../types';
import { buildCombinedThreadExcerpt } from './pdf';
import { assembleWordGeometryText, type WordGeometry } from './pdfWordGeometry';

/** What is left of one part of a highlight after erasing. No rects means the part is gone. */
export interface ErasedPart {
  /** Extra area id, or null for the highlight's main text. */
  areaId: string | null;
  rects: NormalizedRect[];
  text: string;
}

export interface ThreadErase {
  threadId: string;
  parts: ErasedPart[];
}

/** True when a word sits on the rect's line and is at least partly covered by it. */
function covers(rect: NormalizedRect, word: NormalizedRect): boolean {
  const middle = word.y + word.height / 2;
  if (middle < rect.y || middle > rect.y + rect.height) return false;
  const overlap = Math.min(rect.x + rect.width, word.x + word.width) - Math.max(rect.x, word.x);
  return overlap > word.width * 0.25;
}

/** Cuts the erased words out of a highlight's rects. Lines that lose nothing are left exactly as they were. */
function cutRects(
  rects: readonly NormalizedRect[],
  words: readonly WordGeometry[],
  erased: ReadonlySet<number>
): NormalizedRect[] {
  const next: NormalizedRect[] = [];
  for (const rect of rects) {
    const inside: number[] = [];
    words.forEach((word, i) => {
      if (covers(rect, word.normRect)) inside.push(i);
    });
    if (!inside.some((i) => erased.has(i))) {
      next.push(rect);
      continue;
    }
    const oneLine = inside.every((i) => words[i].lineIndex === words[inside[0]].lineIndex);
    let previous = -2;
    for (const i of inside) {
      if (erased.has(i)) continue;
      const word = words[i].normRect;
      const x = Math.max(rect.x, word.x);
      const right = Math.min(rect.x + rect.width, word.x + word.width);
      const run = next[next.length - 1];
      if (i === previous + 1 && words[previous].lineIndex === words[i].lineIndex) {
        const runRight = Math.max(run.x + run.width, right);
        next[next.length - 1] = { ...run, width: runRight - run.x };
      } else {
        const line = oneLine ? rect : word;
        next.push({ x, y: line.y, width: right - x, height: line.height });
      }
      previous = i;
    }
  }
  return next;
}

/** Tidy text of the remaining words, with "…" where words are missing inside a line. */
function remainingText(words: readonly WordGeometry[], left: readonly number[], normalizeSpaces: boolean): string {
  const runs: WordGeometry[][] = [];
  left.forEach((i, n) => {
    const previous = left[n - 1];
    const gap = n > 0 && i > previous + 1 && words[i].lineIndex === words[previous].lineIndex;
    if (n === 0 || gap) runs.push([]);
    runs[runs.length - 1].push(words[i]);
  });
  return runs.map((run) => assembleWordGeometryText(run, normalizeSpaces)).join(' … ');
}

/** Every highlight on the page that loses words, with what remains of it. */
export function eraseWordsFromThreads(
  threads: readonly HighlightThread[],
  page: number,
  words: readonly WordGeometry[],
  erased: ReadonlySet<number>,
  normalizeSpaces: boolean
): ThreadErase[] {
  const result: ThreadErase[] = [];
  for (const thread of threads) {
    const sources: { areaId: string | null; rects: NormalizedRect[] }[] = [];
    if (thread.type === 'text' && thread.pageNumber === page) sources.push({ areaId: null, rects: thread.rects });
    for (const area of thread.extraAreas ?? []) {
      if (area.kind === 'text' && area.page === page) sources.push({ areaId: area.id, rects: area.rects });
    }
    const parts: ErasedPart[] = [];
    for (const { areaId, rects } of sources) {
      const hit = words.some((word, i) => erased.has(i) && rects.some((r) => covers(r, word.normRect)));
      if (!hit) continue;
      const left = [...words.keys()].filter(
        (i) => !erased.has(i) && rects.some((r) => covers(r, words[i].normRect))
      );
      parts.push({
        areaId,
        rects: left.length > 0 ? cutRects(rects, words, erased) : [],
        text: remainingText(words, left, normalizeSpaces),
      });
    }
    if (parts.length > 0) result.push({ threadId: thread.id, parts });
  }
  return result;
}

/** The words among `candidates` that lie under any of these highlights. */
export function highlightedWords(
  threads: readonly HighlightThread[],
  page: number,
  words: readonly WordGeometry[],
  candidates: Iterable<number>
): number[] {
  const rects = threads.flatMap((thread) => [
    ...(thread.type === 'text' && thread.pageNumber === page ? thread.rects : []),
    ...(thread.extraAreas ?? []).filter((a) => a.kind === 'text' && a.page === page).flatMap((a) => a.rects),
  ]);
  return [...candidates].filter((i) => rects.some((r) => covers(r, words[i].normRect)));
}

/**
 * The highlight after erasing, or null when nothing is left.
 * If the main text goes but an added area stays, that area becomes the main one.
 */
export function applyErase(thread: HighlightThread, parts: readonly ErasedPart[]): HighlightThread | null {
  const next: HighlightThread = { ...thread, updatedAt: Date.now() };
  let baseText = thread.baseSelectedText ?? thread.selectedText;
  let areas = thread.extraAreas ?? [];

  for (const part of parts) {
    if (part.areaId === null) {
      next.rects = part.rects;
      next.rawSelectedText = part.text;
      baseText = part.text;
    } else if (part.rects.length === 0) {
      areas = areas.filter((a) => a.id !== part.areaId);
    } else {
      areas = areas.map((a) => (a.id === part.areaId ? { ...a, rects: part.rects, text: part.text } : a));
    }
  }

  if (next.type === 'text' && next.rects.length === 0) {
    const [first, ...rest] = areas;
    if (!first) return null;
    areas = rest;
    baseText = first.text ?? '';
    next.pageNumber = first.page;
    next.rawSelectedText = baseText;
    if (first.kind === 'box') {
      next.type = 'box';
      next.box = first.rects[0] ?? null;
      next.cropDataUrl = first.imageDataUrl ?? null;
      next.cropImageId = first.cropImageId ?? null;
      next.cropImageUrl = first.cropImageUrl ?? null;
    } else {
      next.rects = first.rects;
    }
  }

  next.extraAreas = areas.length > 0 ? areas : undefined;
  if (areas.length > 0 || thread.baseSelectedText !== undefined) next.baseSelectedText = baseText;
  next.selectedText = buildCombinedThreadExcerpt({ ...next, selectedText: baseText });
  return next;
}
