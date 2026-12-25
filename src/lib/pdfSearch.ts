import type { PDFDocumentProxy } from './pdf';
import { bestPlace, findTerms, fold, MOST_ON_PAGE, snippetAt, type SearchWords, type Snippet } from './searchWords';
import { cleanPdfExcerptPreview } from './textCleanup';

export interface PdfSearchMatch {
  id: string;
  pageNumber: number;
  /** 0-based index of this occurrence on its page */
  matchIndexOnPage: number;
  snippet: Snippet;
}

interface CachedPageText {
  text: string;
  folded: string;
}

export interface PdfTextSearchCache {
  fingerprint: string;
  pages: Map<number, CachedPageText>;
  /** Scanned pages, with the reading each came from, because a page can be read again */
  ocr: Map<number, CachedPageText & { from: string }>;
}

export function createPdfTextSearchCache(fingerprint: string): PdfTextSearchCache {
  return {
    fingerprint,
    pages: new Map(),
    ocr: new Map(),
  };
}

const MAX_TOTAL_PDF_MATCHES = 800;
const PAGES_PER_BATCH = 16;

/** Lets taps and drawing go first. Waiting for a quiet moment instead made a long book take many times longer. */
const breathe = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function extractNormalizedPageSearchText(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): Promise<CachedPageText> {
  try {
    const page = await pdfDoc.getPage(pageNumber);
    const textContent = await page.getTextContent();
    const chunks: string[] = [];
    let lastY: number | null = null;

    for (const item of textContent.items) {
      if (!('str' in item) || typeof item.str !== 'string') continue;
      const str = item.str;
      const y = Array.isArray(item.transform) ? item.transform[5] : null;

      if (lastY !== null && y !== null && Math.abs(y - lastY) > 5) {
        chunks.push(' ');
      } else if (chunks.length > 0 && str && !str.startsWith(' ')) {
        const prev = chunks[chunks.length - 1];
        if (prev && !prev.endsWith(' ')) {
          chunks.push(' ');
        }
      }
      chunks.push(str);
      if ('hasEOL' in item && item.hasEOL) {
        chunks.push(' ');
      }
      if (y !== null) lastY = y;
    }

    return toSearchText(chunks.join(''));
  } catch {
    return toSearchText('');
  }
}

function toSearchText(raw: string): CachedPageText {
  const text = cleanPdfExcerptPreview(raw);
  return { text, folded: fold(text) };
}

/** Every place of a phrase. With several words to find, the page is one result, where they stand closest together. */
function findOnPage(pageNumber: number, { text, folded }: CachedPageText, words: SearchWords): PdfSearchMatch[] {
  const found = findTerms(folded, words, MOST_ON_PAGE);
  const best = bestPlace(folded, found, words);
  if (best === -1) return [];
  const places = words.terms.length === 1 ? found.map((_, i) => i) : [best];
  return places.map((i) => ({
    id: `pdf-p${pageNumber}-m${i}`,
    pageNumber,
    matchIndexOnPage: i,
    snippet: snippetAt(text, folded, found[i][0], words),
  }));
}

export interface ProgressivePdfSearchProgress {
  /** Of the pages that are searched */
  scannedPages: number;
  matches: PdfSearchMatch[];
  truncated: boolean;
  done: boolean;
}

/**
 * Progressively extracts, caches, and searches the pages `from` to `to` of `pdfDoc` in small async batches
 * (16 pages at a time, because the PDF engine works in the background) with full AbortSignal cancellation.
 */
export async function runProgressivePdfSearch(params: {
  pdfDoc: PDFDocumentProxy;
  words: SearchWords;
  from: number;
  to: number;
  cache: PdfTextSearchCache;
  ocrTextByPage?: ReadonlyMap<number, string>;
  signal: AbortSignal;
  onProgress: (progress: ProgressivePdfSearchProgress) => void;
}): Promise<void> {
  const { pdfDoc, words, from, to, cache, ocrTextByPage, signal, onProgress } = params;
  if (from > to) {
    onProgress({ scannedPages: 0, matches: [], truncated: false, done: true });
    return;
  }

  const matches: PdfSearchMatch[] = [];
  let truncated = false;
  let shownAt = 0;

  const textOf = async (pageNumber: number): Promise<CachedPageText> => {
    const reading = ocrTextByPage?.get(pageNumber);
    if (reading) {
      let read = cache.ocr.get(pageNumber);
      if (read?.from !== reading) cache.ocr.set(pageNumber, (read = { ...toSearchText(reading), from: reading }));
      return read;
    }
    let cached = cache.pages.get(pageNumber);
    if (!cached) cache.pages.set(pageNumber, (cached = await extractNormalizedPageSearchText(pdfDoc, pageNumber)));
    return cached;
  };

  for (let first = from; first <= to; first += PAGES_PER_BATCH) {
    const last = Math.min(to, first + PAGES_PER_BATCH - 1);
    const texts = await Promise.all(Array.from({ length: last - first + 1 }, (_, i) => textOf(first + i)));
    if (signal.aborted) return;

    for (let i = 0; i < texts.length && !truncated; i++) {
      for (const match of findOnPage(first + i, texts[i], words)) {
        if (matches.length >= MAX_TOTAL_PDF_MATCHES) {
          truncated = true;
          break;
        }
        matches.push(match);
      }
    }

    // Each report draws the list again, so not after every batch
    const done = last === to;
    if (!done && performance.now() - shownAt < 150) continue;
    shownAt = performance.now();
    onProgress({ scannedPages: last - from + 1, matches: [...matches], truncated, done });
    if (!done) await breathe();
    if (signal.aborted) return;
  }
}

export function stripMarkdownForSearch(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-zA-Z0-9_+#.-]*\n?/g, ' '))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\|(?:\s*:?-{2,}:?\s*\|)+/g, ' ')
    .replace(/[#*_`>~|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
