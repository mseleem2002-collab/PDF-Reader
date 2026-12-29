import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bookmarkedPages, type Bookmarks } from '../lib/bookmarks';
import type { BookNote } from '../lib/bookNotes';
import { buildFindItems, canBrowse, findChoices, findItems, NO_FILTERS, NO_INK, wantsBook, type FindFilters, type FindHit, type InkWords } from '../lib/findAll';
import { readInkWords } from '../lib/inkStore';
import type { PDFDocumentProxy } from '../lib/pdf';
import { createPdfTextSearchCache, runProgressivePdfSearch, type PdfSearchMatch, type PdfTextSearchCache } from '../lib/pdfSearch';
import { readWords, type SearchWords } from '../lib/searchWords';
import { usePassmedExtras } from './usePassmedExtras';
import type { HighlightThread, OutlineEntry, PassmedBookConfig, SideQuestionThread } from '../types';

interface Source {
  isOpen: boolean;
  pdf: { doc: PDFDocumentProxy; fingerprint: string; numPages: number; outline: OutlineEntry[] } | null;
  ocrTextByPage: ReadonlyMap<number, string>;
  threads: readonly HighlightThread[];
  sides: readonly SideQuestionThread[];
  notes: readonly BookNote[];
  boards: readonly BookNote[];
  linked: ReadonlyMap<string, unknown>;
  bookmarks: Bookmarks;
  /** Which Essentials book this is, while PassMedicine Compare is on. Null leaves PassMedicine out. */
  passmed: PassmedBookConfig | null;
  onOpen: (hit: FindHit, query: string, words: SearchWords | null) => void;
  onPage: (page: number) => void;
}

interface Scan {
  /** What it answers. An answer to an older question is not shown. */
  asked: object | null;
  matches: PdfSearchMatch[];
  scannedPages: number;
  truncated: boolean;
  done: boolean;
}

const NOTHING: Scan = { asked: null, matches: [], scannedPages: 0, truncated: false, done: false };

/** Searches the book's text and everything the reader made in it. Nothing is worked out while the search is closed. */
export function useBookSearch({ isOpen, pdf, ocrTextByPage, threads, sides, notes, boards, linked, bookmarks, passmed, onOpen, onPage }: Source) {
  const [query, setQueryText] = useState('');
  const [filters, setFilterList] = useState<FindFilters>(NO_FILTERS);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [scan, setScan] = useState<Scan>(NOTHING);
  const [ink, setInk] = useState<InkWords>(NO_INK);
  const cacheRef = useRef<PdfTextSearchCache | null>(null);
  const fingerprint = pdf?.fingerprint;
  const doc = pdf?.doc;

  // Pages, colours and models belong to one book
  const [filtersOf, setFiltersOf] = useState(fingerprint);
  if (filtersOf !== fingerprint) {
    setFiltersOf(fingerprint);
    setFilterList(NO_FILTERS);
    setActiveId(null);
    setInk(NO_INK);
  }

  const setQuery = useCallback((next: string) => {
    setQueryText(next);
    setActiveId(null);
  }, []);
  const setFilters = useCallback((change: Partial<FindFilters>) => {
    setFilterList((prev) => ({ ...prev, ...change }));
    setActiveId(null);
  }, []);

  const { match, whole } = filters;
  const words = useMemo(() => readWords(query, match, whole), [query, match, whole]);

  const boardIds = boards.map((b) => b.id).join();
  useEffect(() => {
    if (!isOpen || !fingerprint) return;
    let cancelled = false;
    void readInkWords(fingerprint, boardIds ? boardIds.split(',') : []).then(
      (next) => {
        if (!cancelled) setInk(next);
      },
      () => {
        // The device could not read the drawings: everything else is still found
      }
    );
    return () => {
      cancelled = true;
    };
  }, [isOpen, fingerprint, boardIds]);

  const outline = pdf?.outline;
  const items = useMemo(
    () =>
      isOpen && fingerprint
        ? buildFindItems({ threads, sides, notes, boards, outline: outline ?? [], bookmarks: bookmarkedPages(bookmarks, fingerprint), linked: linked.keys(), ink })
        : [],
    [isOpen, fingerprint, threads, sides, notes, boards, outline, bookmarks, linked, ink]
  );
  const { hits, counts } = useMemo(() => findItems(items, words, filters), [items, words, filters]);
  const choices = useMemo(() => findChoices(items), [items]);

  // --- What only PassMedicine has ---

  const beyond = usePassmedExtras(isOpen, doc, passmed, filters.from, filters.to);
  const { hits: extras, counts: extraCounts } = useMemo(
    () => findItems(beyond.items, words, { ...filters, from: beyond.from, to: beyond.to }),
    [beyond.items, beyond.from, beyond.to, words, filters]
  );

  // --- The text of the book ---

  const numPages = pdf?.numPages ?? 0;
  const from = Math.max(1, filters.from ?? 1);
  const to = Math.min(numPages, filters.to ?? numPages);
  const isBookWanted = wantsBook(filters);
  const asked = useMemo(
    () => (isOpen && doc && fingerprint && words && isBookWanted ? { doc, fingerprint, words, from, to } : null),
    [isOpen, doc, fingerprint, words, isBookWanted, from, to]
  );
  useEffect(() => {
    if (!asked) return;
    if (cacheRef.current?.fingerprint !== asked.fingerprint) cacheRef.current = createPdfTextSearchCache(asked.fingerprint);
    const cache = cacheRef.current;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void runProgressivePdfSearch({
        pdfDoc: asked.doc, words: asked.words, from: asked.from, to: asked.to, cache, ocrTextByPage, signal: controller.signal,
        onProgress: (progress) => {
          if (!controller.signal.aborted) setScan({ asked, ...progress });
        },
      });
    }, 120);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [asked, ocrTextByPage]);
  const now = asked && scan.asked === asked ? scan : NOTHING;
  const pdfMatches = now.matches;

  // --- Going through the results ---

  const select = (id: string) => {
    setActiveId(id);
    const hit = hits.find((h) => h.id === id) ?? extras.find((h) => h.id === id);
    if (hit) onOpen(hit, words ? (match === 'phrase' ? query.trim() : words.terms[0]) : '', words);
    else {
      const place = pdfMatches.find((m) => m.id === id);
      if (place) onPage(place.pageNumber);
    }
  };
  const order = useMemo(() => [...hits.map((h) => h.id), ...extras.map((h) => h.id), ...pdfMatches.map((m) => m.id)], [hits, extras, pdfMatches]);
  const activeIndex = activeId ? order.indexOf(activeId) : -1;
  const step = (by: -1 | 1) => {
    if (order.length === 0) return;
    select(order[activeIndex === -1 ? (by > 0 ? 0 : order.length - 1) : (activeIndex + by + order.length) % order.length]);
  };

  const place = asked ? pdfMatches.find((m) => m.id === activeId) : undefined;
  const activePage = place?.pageNumber;
  const activeOnPage = place?.matchIndexOnPage;
  const activeMatch = useMemo(
    () => (activePage !== undefined && activeOnPage !== undefined ? { pageNumber: activePage, matchIndexOnPage: activeOnPage } : null),
    [activePage, activeOnPage]
  );

  return {
    query, setQuery, filters, setFilters,
    /** Whether there is anything to list: words, or a filter that works without them */
    isAsking: Boolean(words) || canBrowse(filters),
    hasWords: Boolean(words),
    hits, counts, choices, pdfMatches,
    extras, extraCount: extraCounts.get('passmed') ?? 0,
    passmed: { isOffered: beyond.isOffered, hasFailed: beyond.hasFailed },
    isScanning: Boolean(asked) && !now.done,
    scannedPages: now.scannedPages,
    pagesToScan: Math.max(0, to - from + 1),
    isTruncated: now.truncated,
    isBookLeftOut: !isBookWanted,
    activeId, activeIndex, total: order.length, select, step,
    /** The words to mark on the pages */
    pageWords: (asked?.words ?? null) as SearchWords | null,
    activeMatch,
  };
}

export type BookSearch = ReturnType<typeof useBookSearch>;
