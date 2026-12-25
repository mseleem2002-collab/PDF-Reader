import type { HighlightThread, NormalizedRect } from '../types';
import { buildCombinedThreadExcerpt, getThreadBoundingBox, sameLine, type PDFDocumentProxy } from './pdf';
import {
  getPageGeometricTextItems, organizeRawExcerptFallback, reconstructGeometricPdfText, splitIntoWords, textFingerprint, type GeometricTextItem,
} from './pdfTextOrganizer';
import type { WordGeometry } from './pdfWordGeometry';

/** One word of the page, in the order in which the file (or the reading of a scan) gives them */
interface PageWord {
  item: GeometricTextItem;
  /** Its middle on the page as printed */
  x: number;
  y: number;
}

interface Piece {
  page: number;
  kind: 'text' | 'box';
  text: string;
  bbox: NormalizedRect | null;
  /** Places in the page's words, rising */
  words: number[];
  /** The words on the page are the words of the excerpt, so they may be laid out again */
  isPrinted: boolean;
  /** The order in which the reader marked them, for what has no place on the page */
  added: number;
}

const LETTERS = /[\p{L}\p{N}]/u;

async function wordsOfPage(doc: PDFDocumentProxy, page: number, read?: readonly WordGeometry[]): Promise<PageWord[]> {
  if (read?.length) {
    return read.map((w) => ({
      item: { str: w.text, x: w.normRect.x, y: w.flatY ?? w.normRect.y, width: w.normRect.width, height: w.normRect.height },
      x: w.normRect.x + w.normRect.width / 2,
      y: w.normRect.y + w.normRect.height / 2,
    }));
  }
  const items = splitIntoWords(await getPageGeometricTextItems(doc, page));
  return items.map((item) => ({ item, x: item.x + item.width / 2, y: item.y + item.height / 2 }));
}

function inPageOrder(a: Piece, b: Piece): number {
  if (a.page !== b.page) return a.page - b.page;
  if (!a.bbox || !b.bbox) return a.added - b.added;
  if (sameLine(a.bbox, b.bbox)) return a.bbox.x - b.bbox.x || a.added - b.added;
  // Side by side, as in two columns: the file knows which is read first
  const apart = a.bbox.x + a.bbox.width <= b.bbox.x || b.bbox.x + b.bbox.width <= a.bbox.x;
  if (apart && a.words.length > 0 && b.words.length > 0) return a.words[0] - b.words[0];
  return a.bbox.y - b.bbox.y || a.bbox.x - b.bbox.x;
}

/** What to put between two pieces that follow each other. null: nothing lies between them, so they are one passage. */
function gapBetween(a: Piece, b: Piece, words: readonly PageWord[]): string | null {
  if (a.words.length === 0 || b.words.length === 0) return '\n\n';
  const last = a.words[a.words.length - 1];
  const first = b.words[0];
  const onOneLine = sameLine(words[last].item, words[first].item);
  if (first <= last) return a.words.some((i) => b.words.includes(i)) ? null : '\n\n';
  const between = words.slice(last + 1, first);
  if (between.some((w) => LETTERS.test(w.item.str))) {
    // Cells or columns side by side are not one sentence with a hole in it
    return onOneLine && between.every((w) => sameLine(w.item, words[last].item)) ? ' … ' : '\n\n';
  }
  if (onOneLine) return null;
  // The next line goes on with the sentence, or is a line of its own, such as the next bullet
  const goesOn = between.length === 0 && words[first].y > words[last].y && /^[\p{Ll}(]/u.test(words[first].item.str);
  return goesOn ? null : '\n';
}

/**
 * The excerpt of a highlight with added areas, as the page has it: whatever was marked first, the words come
 * in the order of the page, and areas that touch are joined into one line or paragraph again.
 */
export async function excerptInPageOrder(
  thread: HighlightThread,
  doc: PDFDocumentProxy,
  /** The words read from a scan, on pages where they stand in for the text of the file */
  readWords: (page: number) => readonly WordGeometry[] | undefined,
  normalizeSpaces: boolean
): Promise<string> {
  const areas = thread.extraAreas ?? [];
  if (areas.length === 0) return buildCombinedThreadExcerpt(thread);
  const marks = [
    { page: thread.pageNumber, kind: thread.type, rects: thread.rects, box: thread.box, text: thread.baseSelectedText ?? thread.selectedText },
    ...areas.map((a) => ({ page: a.page, kind: a.kind, rects: a.rects, box: a.box ?? null, text: a.text ?? '' })),
  ];
  const pages = new Map<number, PageWord[]>();
  for (const { page } of marks) if (!pages.has(page)) pages.set(page, await wordsOfPage(doc, page, readWords(page)).catch(() => []));
  const layOut = (page: number, places: readonly number[]) =>
    reconstructGeometricPdfText(places.map((i) => pages.get(page)![i].item), undefined, { normalizeSpaces });

  const pieces = marks.map(({ page, kind, rects, box, text }, added): Piece => {
    const at = box ? [box] : rects;
    const words = pages.get(page)!.flatMap(({ x, y }, i) =>
      at.some((r) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) ? [i] : []);
    const clean = text.trim();
    return {
      page, kind, words, added,
      text: clean || (kind === 'box' && added > 0 ? '[Appended boxed region]' : ''),
      bbox: getThreadBoundingBox(at, null),
      isPrinted: kind === 'text' && words.length > 0 && textFingerprint(layOut(page, words)) === textFingerprint(clean),
    };
  });
  // A page chat has no words of its own, and a first box without text says nothing here unless pages are named
  const spansPages = areas.some((a) => a.page !== thread.pageNumber);
  if (!pieces[0].text && thread.type === 'box' && spansPages) pieces[0].text = '[Boxed region]';
  const ordered = pieces.filter((p) => p.text).sort(inPageOrder);

  let out = '';
  let open: Piece | null = null;
  const close = () => {
    if (open) out += open.isPrinted ? layOut(open.page, open.words) || open.text : open.text;
  };
  for (const piece of ordered) {
    if (!open || open.page !== piece.page) {
      close();
      out += `${out ? '\n\n' : ''}${spansPages ? `[p.${piece.page}] ` : ''}`;
      open = piece;
      continue;
    }
    const gap: string | null = open.kind === 'box' || piece.kind === 'box' ? '\n\n' : gapBetween(open, piece, pages.get(piece.page)!);
    if (gap === null && open.isPrinted && piece.isPrinted) {
      open = { ...open, words: [...new Set([...open.words, ...piece.words])].sort((a, b) => a - b) };
      continue;
    }
    close();
    // Corrected words cannot be laid out again, so they are only put next to each other
    out += gap ?? ' ';
    open = piece;
  }
  close();
  return out.trim();
}

/** False once the reader, or "Fix with AI", has changed the words, which must then be kept. */
export function isOwnWording(thread: HighlightThread, tidied: string): boolean {
  const text = thread.selectedText.trim();
  const joined = buildCombinedThreadExcerpt(thread);
  return text === tidied || text === joined || text === organizeRawExcerptFallback(joined);
}
