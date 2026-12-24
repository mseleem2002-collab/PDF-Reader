import { liveBlocks, noteBody, type BookNote } from './bookNotes';
import { liveNotes } from './notes';
import type { ChatMessage, HighlightThread, SideQuestionThread } from '../types';
import { getEffectiveSideQuestionExcerpt } from './pdfTextOrganizer';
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
  /** Set when the match is in a side chat, opened from words inside an answer */
  sideQuestionId?: string;
  source: AnnotationMatchSource;
  snippet: string;
  matchOffsetInSnippet: number;
  matchLength: number;
  thread: HighlightThread;
}

/** A note that is not on a highlight */
export interface NoteSearchMatch {
  id: string;
  kind: 'note';
  note: BookNote;
  pageNumber: number;
  snippet: string;
  matchOffsetInSnippet: number;
  matchLength: number;
}

export type UnifiedSearchResult = PdfSearchMatch | AnnotationSearchMatch | NoteSearchMatch;

export function searchBookNotes(notes: readonly BookNote[], query: string): NoteSearchMatch[] {
  const wanted = query.trim().toLowerCase();
  if (!wanted) return [];
  return notes.flatMap((note) => {
    const text = [note.title, noteBody(note), ...liveBlocks(note).map((b) => b.typed ?? ''), note.place === 'topic' ? note.topic : ''].filter(Boolean).join(' · ').replace(/\s+/g, ' ');
    const at = text.toLowerCase().indexOf(wanted);
    if (at === -1) return [];
    return [{ id: `note-${note.id}`, kind: 'note' as const, note, pageNumber: note.page, ...buildSnippetAround(text, at, wanted.length, 48) }];
  });
}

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

/**
 * Instantly searches all threads/annotations for the current PDF:
 * highlight excerpt text, thread topic/title, all user + AI messages, notes, and the side chats inside answers.
 */
export function searchAnnotationsInstant(
  threads: readonly HighlightThread[],
  query: string,
  sideQuestions: readonly SideQuestionThread[] = []
): AnnotationSearchMatch[] {
  const trimmed = query.trim();
  if (!trimmed || threads.length === 0) return [];
  const lowerQuery = trimmed.toLowerCase();
  const results: AnnotationSearchMatch[] = [];

  const sortedThreads = [...threads].sort((a, b) =>
    a.pageNumber !== b.pageNumber ? a.pageNumber - b.pageNumber : a.createdAt - b.createdAt
  );

  const sidesByThread = new Map<string, SideQuestionThread[]>();
  for (const sq of sideQuestions) {
    const list = sidesByThread.get(sq.parentThreadId);
    if (list) list.push(sq);
    else sidesByThread.set(sq.parentThreadId, [sq]);
  }

  const addMessages = (thread: HighlightThread, messages: readonly ChatMessage[], sideQuestionId?: string) => {
    for (const msg of messages) {
      const plain = stripMarkdownForSearch(msg.text || '');
      const msgIdx = plain.toLowerCase().indexOf(lowerQuery);
      if (msgIdx === -1) continue;
      results.push({
        id: `ann-${sideQuestionId ?? thread.id}-msg-${msg.id}`,
        kind: 'annotation',
        threadId: thread.id,
        pageNumber: thread.pageNumber,
        messageId: msg.id,
        ...(sideQuestionId ? { sideQuestionId } : {}),
        source: msg.role === 'user' ? 'user' : 'model',
        ...buildSnippetAround(plain, msgIdx, lowerQuery.length, 48),
        thread,
      });
    }
  };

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
    addMessages(thread, thread.messages);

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

    // 5. Side chats inside its answers
    for (const sq of sidesByThread.get(thread.id) ?? []) {
      const quote = cleanPdfExcerptPreview(getEffectiveSideQuestionExcerpt(sq));
      const quoteIdx = quote.toLowerCase().indexOf(lowerQuery);
      if (quoteIdx !== -1) {
        results.push({
          id: `ann-${sq.id}-excerpt`,
          kind: 'annotation',
          threadId: thread.id,
          pageNumber: thread.pageNumber,
          sideQuestionId: sq.id,
          source: 'excerpt',
          ...buildSnippetAround(quote, quoteIdx, lowerQuery.length, 48),
          thread,
        });
      }
      addMessages(thread, sq.messages, sq.id);
    }
  }

  return results;
}
