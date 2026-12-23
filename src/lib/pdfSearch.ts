import { liveNotes } from './notes';
import type { HighlightThread } from '../types';
import type { PDFDocumentProxy } from './pdf';
import { cleanPdfExcerptPreview } from './textCleanup';

export type SearchScope = 'pdf' | 'annotations' | 'both';

export interface PdfSearchMatch {
  id: string;
  kind: 'pdf';
  pageNumber: number;
  /** 0-based index of this occurrence on its page */
  matchIndexOnPage: number;
  snippet: string;
  matchOffsetInSnippet: number;
  matchLength: number;
}

export type AnnotationMatchSource = 'excerpt' | 'topic' | 'user' | 'model' | 'note';

export interface AnnotationSearchMatch {
  id: string;
  kind: 'annotation';
  threadId: string;
  pageNumber: number;
  messageId?: string;
  source: AnnotationMatchSource;
  snippet: string;
  matchOffsetInSnippet: number;
  matchLength: number;
  thread: HighlightThread;
}

export type UnifiedSearchResult = PdfSearchMatch | AnnotationSearchMatch;

interface CachedPageText {
  text: string;
  lower: string;
}

export interface PdfTextSearchCache {
  fingerprint: string;
  pages: Map<number, CachedPageText>;
}

export function createPdfTextSearchCache(fingerprint: string): PdfTextSearchCache {
  return {
    fingerprint,
    pages: new Map(),
  };
}

const MAX_MATCHES_PER_PAGE = 25;
const MAX_TOTAL_PDF_MATCHES = 800;
const PAGES_PER_BATCH = 16;

function yieldToIdle(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (
        window as Window & {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback(() => resolve(), { timeout: 60 });
    } else {
      setTimeout(resolve, 0);
    }
  });
}

function buildSnippetAround(
  sourceText: string,
  matchIndex: number,
  matchLength: number,
  radius = 48
): { snippet: string; matchOffsetInSnippet: number; matchLength: number } {
  const start = Math.max(0, matchIndex - radius);
  const end = Math.min(sourceText.length, matchIndex + matchLength + radius);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < sourceText.length ? '…' : '';
  const rawSlice = sourceText.slice(start, end);
  const snippet = `${prefix}${rawSlice}${suffix}`;
  return {
    snippet,
    matchOffsetInSnippet: prefix.length + (matchIndex - start),
    matchLength,
  };
}

async function extractNormalizedPageSearchText(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  ocrTextByPage?: ReadonlyMap<number, string>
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

    let cleaned = cleanPdfExcerptPreview(chunks.join(''));
    const ocrFallback = ocrTextByPage?.get(pageNumber);
    if (cleaned.length < 20 && ocrFallback) {
      cleaned = cleanPdfExcerptPreview(ocrFallback);
    }
    return {
      text: cleaned,
      lower: cleaned.toLowerCase(),
    };
  } catch {
    const ocrFallback = ocrTextByPage?.get(pageNumber) || '';
    const cleaned = cleanPdfExcerptPreview(ocrFallback);
    return {
      text: cleaned,
      lower: cleaned.toLowerCase(),
    };
  }
}

function findMatchesInPageText(
  pageNumber: number,
  cached: CachedPageText,
  lowerQuery: string
): PdfSearchMatch[] {
  if (!cached.lower || !lowerQuery) return [];
  const results: PdfSearchMatch[] = [];
  let cursor = 0;
  let matchIndexOnPage = 0;

  while (cursor <= cached.lower.length - lowerQuery.length) {
    const foundIdx = cached.lower.indexOf(lowerQuery, cursor);
    if (foundIdx === -1) break;
    const { snippet, matchOffsetInSnippet, matchLength } = buildSnippetAround(
      cached.text,
      foundIdx,
      lowerQuery.length
    );
    results.push({
      id: `pdf-p${pageNumber}-m${matchIndexOnPage}`,
      kind: 'pdf',
      pageNumber,
      matchIndexOnPage,
      snippet,
      matchOffsetInSnippet,
      matchLength,
    });
    matchIndexOnPage += 1;
    if (matchIndexOnPage >= MAX_MATCHES_PER_PAGE) break;
    cursor = foundIdx + Math.max(1, lowerQuery.length);
  }
  return results;
}

export interface ProgressivePdfSearchProgress {
  scannedPages: number;
  totalPages: number;
  matches: PdfSearchMatch[];
  truncated: boolean;
  done: boolean;
}

/**
 * Progressively extracts, caches, and searches all pages of `pdfDoc` in small async batches
 * (16 pages per tick via requestIdleCallback / setTimeout(0)) with full AbortSignal cancellation.
 */
export async function runProgressivePdfSearch(params: {
  pdfDoc: PDFDocumentProxy;
  query: string;
  cache: PdfTextSearchCache;
  ocrTextByPage?: ReadonlyMap<number, string>;
  signal: AbortSignal;
  onProgress: (progress: ProgressivePdfSearchProgress) => void;
}): Promise<void> {
  const { pdfDoc, query, cache, ocrTextByPage, signal, onProgress } = params;
  const trimmed = query.trim();
  const totalPages = pdfDoc.numPages;

  if (!trimmed || totalPages <= 0) {
    onProgress({
      scannedPages: totalPages,
      totalPages,
      matches: [],
      truncated: false,
      done: true,
    });
    return;
  }

  const lowerQuery = trimmed.toLowerCase();
  const matches: PdfSearchMatch[] = [];
  let truncated = false;
  let uncachedInBatch = 0;

  for (let pageNumber = 1; pageNumber <= totalPages; pageNumber++) {
    if (signal.aborted) return;

    let cached = cache.pages.get(pageNumber);
    if (!cached) {
      cached = await extractNormalizedPageSearchText(pdfDoc, pageNumber, ocrTextByPage);
      if (signal.aborted) return;
      cache.pages.set(pageNumber, cached);
      uncachedInBatch += 1;
    }

    if (!truncated && cached.lower.includes(lowerQuery)) {
      const pageMatches = findMatchesInPageText(pageNumber, cached, lowerQuery);
      for (const m of pageMatches) {
        if (matches.length >= MAX_TOTAL_PDF_MATCHES) {
          truncated = true;
          break;
        }
        matches.push(m);
      }
    }

    const isBatchBoundary =
      uncachedInBatch >= PAGES_PER_BATCH ||
      pageNumber % (PAGES_PER_BATCH * 3) === 0 ||
      pageNumber === totalPages;

    if (isBatchBoundary) {
      if (signal.aborted) return;
      onProgress({
        scannedPages: pageNumber,
        totalPages,
        matches: [...matches],
        truncated,
        done: pageNumber === totalPages,
      });
      uncachedInBatch = 0;
      if (pageNumber < totalPages) {
        await yieldToIdle();
      }
    }
  }
}

function stripMarkdownForSearch(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/```[a-zA-Z0-9_+#.-]*\n?/g, ' '))
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#*_`>~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Instantly searches all threads/annotations for the current PDF:
 * highlight excerpt text, thread topic/title, and all user + AI messages.
 */
export function searchAnnotationsInstant(
  threads: readonly HighlightThread[],
  query: string
): AnnotationSearchMatch[] {
  const trimmed = query.trim();
  if (!trimmed || threads.length === 0) return [];
  const lowerQuery = trimmed.toLowerCase();
  const results: AnnotationSearchMatch[] = [];

  const sortedThreads = [...threads].sort((a, b) =>
    a.pageNumber !== b.pageNumber ? a.pageNumber - b.pageNumber : a.createdAt - b.createdAt
  );

  for (const thread of sortedThreads) {
    // 1. Thread topic / title
    const topic = cleanPdfExcerptPreview(thread.contextSnapshot?.topic || '');
    if (topic) {
      const topicIdx = topic.toLowerCase().indexOf(lowerQuery);
      if (topicIdx !== -1) {
        const snip = buildSnippetAround(topic, topicIdx, lowerQuery.length, 44);
        results.push({
          id: `ann-${thread.id}-topic`,
          kind: 'annotation',
          threadId: thread.id,
          pageNumber: thread.pageNumber,
          source: 'topic',
          ...snip,
          thread,
        });
      }
    }

    // 2. Highlight excerpt text
    const excerpt = cleanPdfExcerptPreview(thread.selectedText);
    if (excerpt) {
      const exIdx = excerpt.toLowerCase().indexOf(lowerQuery);
      if (exIdx !== -1) {
        const snip = buildSnippetAround(excerpt, exIdx, lowerQuery.length, 48);
        results.push({
          id: `ann-${thread.id}-excerpt`,
          kind: 'annotation',
          threadId: thread.id,
          pageNumber: thread.pageNumber,
          source: 'excerpt',
          ...snip,
          thread,
        });
      }
    }

    // 3. All user + AI messages in the thread
    for (const msg of thread.messages) {
      const plain = stripMarkdownForSearch(msg.text || '');
      if (!plain) continue;
      const msgIdx = plain.toLowerCase().indexOf(lowerQuery);
      if (msgIdx !== -1) {
        const snip = buildSnippetAround(plain, msgIdx, lowerQuery.length, 48);
        results.push({
          id: `ann-${thread.id}-msg-${msg.id}`,
          kind: 'annotation',
          threadId: thread.id,
          pageNumber: thread.pageNumber,
          messageId: msg.id,
          source: msg.role === 'user' ? 'user' : 'model',
          ...snip,
          thread,
        });
      }
    }

    // 4. The reader's own notes
    for (const note of liveNotes(thread)) {
      const text = note.text.replace(/\s+/g, ' ').trim();
      const noteIdx = text.toLowerCase().indexOf(lowerQuery);
      if (noteIdx === -1) continue;
      results.push({
        id: `ann-${thread.id}-note-${note.id}`,
        kind: 'annotation',
        threadId: thread.id,
        pageNumber: thread.pageNumber,
        messageId: note.id,
        source: 'note',
        ...buildSnippetAround(text, noteIdx, lowerQuery.length, 48),
        thread,
      });
    }
  }

  return results;
}
