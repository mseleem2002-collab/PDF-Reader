import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, RotateCcw, X } from 'lucide-react';
import { detectTouchDevice } from '../lib/device';
import type { HighlightHierarchyNode } from '../lib/hierarchy';
import { getThreadBoundingBox, type PDFDocumentProxy } from '../lib/pdf';
import type {
  AiContextPageGeometry,
  HighlightPaletteSettings,
  HighlightThread,
  NormalizedRect,
  PdfReadingFilter,
  PdfRenderSharpness,
  PencilOnlyModes,
  SelectionMode,
  StoredOcrPage,
  SwipeInputMode,
} from '../types';
import type { InkInput } from '../lib/ink';
import type { ThreadErase } from '../lib/eraseHighlight';
import type { Spot } from '../lib/pageChats';
import {
  PdfPage,
  type AnchorBox,
  type PageBadgePreferences,
  type PageSelectionPreferences,
} from './PdfPage';
import type { NoteBadgePrefs } from './NotePageLayer';
import type { SearchWords } from '../lib/searchWords';
import { SelectionActionBar } from './SelectionActionBar';
import { isShown, type HighlighterKind, type ShownHighlights } from '../lib/plainHighlights';
import { pagesInRow, rowOfPage, type PageView } from '../lib/pageView';
import { setTurn, turnOf, turnRect, useBookTurns } from '../lib/pageTurns';
import { setFullPanel } from '../lib/fullPanel';
import { setSlidingBook } from '../lib/edgeSlide';
import { usePageTurns } from './usePageTurns';
import { usePageZoom } from './usePageZoom';

export interface PdfViewerHandle {
  scrollToPage: (pageNumber: number) => void;
  /** The next or previous page, or pair of pages */
  turn: (by: 1 | -1) => void;
  scrollToHighlight: (thread: HighlightThread) => void;
  /** `y` is a fraction of the page's height */
  scrollToSpot: (pageNumber: number, y: number) => void;
  getAnchorForThread: (thread: HighlightThread) => AnchorBox | null;
  getContainerWidth: () => number;
  getScrollTop: () => number;
  scrollToOffset: (top: number) => void;
  /** Zooms around the middle of the window */
  zoomTo: (scale: number) => void;
}

interface PdfViewerProps {
  pdfDoc: PDFDocumentProxy;
  fingerprint: string;
  scale: number;
  /** The size the pages get in a window of this size, if they follow it */
  fitScale: ((width: number, height: number) => number) | null;
  /** Nothing is shown beside the page, so it may fill the width */
  fillsWidth: boolean;
  view: PageView;
  /** One finger is free to turn pages, because no tool uses it */
  fingerTurns: boolean;
  initialPage?: number;
  /** Where on that page the top of the screen lay, in parts of its height */
  initialY?: number;
  onSpotChange?: (page: number, y: number) => void;
  selectionMode: SelectionMode;
  swipeInputMode: SwipeInputMode;
  pencilOnlyModes: PencilOnlyModes;
  pdfRenderSharpness?: PdfRenderSharpness;
  highlightPalette?: HighlightPaletteSettings;
  hierarchyMap?: Map<string, HighlightHierarchyNode>;
  aiContextGeometry?: readonly AiContextPageGeometry[];
  showAiContextOnPage?: boolean;
  isAppendMode?: boolean;
  threads: HighlightThread[];
  shownHighlights: ShownHighlights;
  activeThreadId: string | null;
  pendingThreadIds: ReadonlySet<string>;
  unreadThreadIds: ReadonlySet<string>;
  erasableThreadIds?: ReadonlySet<string> | null;
  onEraseWords?: (edits: ThreadErase[]) => void;
  inkInput?: InkInput | null;
  showInk?: boolean;
  notePrefs: NoteBadgePrefs;
  ocrPagesByPage?: ReadonlyMap<number, StoredOcrPage>;
  pdfReadingFilter?: PdfReadingFilter;
  badgePrefs: PageBadgePreferences;
  selectionPrefs: PageSelectionPreferences;
  defaultPageSize: { width: number; height: number };
  searchWords?: SearchWords | null;
  activeSearchMatch?: { pageNumber: number; matchIndexOnPage: number } | null;
  onCurrentPageChange: (page: number) => void;
  /** The reader zoomed with two fingers, the wheel or `zoomTo` */
  onZoom: (scale: number) => void;
  onContainerSizeChange: (width: number, height: number) => void;
  onPageTextDensityDetected?: (pageNumber: number, readableChars: number, misread: boolean) => void;
  /** Puts a new page chat here, or moves the one with this id */
  onPlaceChat: (page: number, spot: Spot, threadId?: string) => void;
  onCreateTextThread: (
    pageNumber: number,
    selectedText: string,
    rects: NormalizedRect[],
    anchor: AnchorBox,
    kind?: HighlighterKind
  ) => void;
  onCreateBoxThread: (
    pageNumber: number,
    box: NormalizedRect,
    cropDataUrl: string,
    anchor: AnchorBox,
    nativeBoxText?: string
  ) => void;
  onOpenThread: (
    thread: HighlightThread,
    anchor: AnchorBox,
    overlappingThreads?: HighlightThread[]
  ) => void;
  onNotify?: (message: string) => void;
}

const PAGE_MARGIN_BOTTOM = 20;
const SCROLL_TOP_PADDING = 24;
/** The longest a smooth scroll takes */
const SMOOTH_MS = 1200;
/** How long the place is held after the reader comes back to the app, and after the window changed its size */
const BACK_MS = 2500;
const RESIZED_MS = 1000;
/** Just after coming back the pages still change their size, so scrolling does not let go of the place yet */
const SETTLING_MS = 700;

/** How far below the top of the screen lies the page that counts as the current one */
const probeOf = (container: HTMLElement) => Math.min(container.clientHeight * 0.35, 280);

/** The scroll height for a place. On a screen of another shape the same spot must not make a neighbouring page the current one. */
function scrollTopFor(goal: { page: number; y: number; above: number; stays?: boolean }, { tops, heights }: PageLayoutMetrics, container: HTMLElement): number {
  const top = tops[goal.page - 1];
  const height = heights[goal.page - 1];
  const wanted = top + goal.y * height - goal.above;
  const probe = probeOf(container);
  return Math.max(0, goal.stays ? Math.max(top - probe + 8, Math.min(top + height - probe - 8, wanted)) : wanted);
}
/** Between two pages side by side */
export const PAGE_GAP = 6;

interface PageLayoutMetrics {
  tops: Float64Array;
  heights: Float64Array;
  totalHeight: number;
}

function findPageAtScrollY(metrics: PageLayoutMetrics, y: number, numPages: number): number {
  if (numPages <= 1) return 1;
  let lo = 0;
  let hi = numPages - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (metrics.tops[mid] <= y) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo + 1;
}

export const PdfViewer = React.forwardRef<PdfViewerHandle, PdfViewerProps>(
  (
    {
      fitScale,
      fillsWidth,
      pdfDoc,
      fingerprint,
      scale,
      view,
      fingerTurns,
      initialPage = 1,
      initialY = 0,
      onSpotChange,
      selectionMode,
      swipeInputMode,
      pencilOnlyModes,
      pdfRenderSharpness = 'sharp',
      highlightPalette,
      hierarchyMap,
      aiContextGeometry,
      showAiContextOnPage = false,
      isAppendMode = false,
      threads,
      shownHighlights,
      activeThreadId,
      pendingThreadIds,
      unreadThreadIds,
      erasableThreadIds = null,
      onEraseWords,
      inkInput,
      showInk,
      notePrefs,
      ocrPagesByPage,
      pdfReadingFilter = 'original',
      badgePrefs,
      selectionPrefs,
      defaultPageSize,
      searchWords = null,
      activeSearchMatch = null,
      onCurrentPageChange,
      onZoom,
      onContainerSizeChange,
      onPageTextDensityDetected,
      onCreateTextThread,
      onCreateBoxThread,
      onOpenThread,
      onPlaceChat,
      onNotify,
    },
    ref
  ) => {
    const { container: scrollContainerRef, content: contentRef, keepPlace, zoomTo, stretchTo, endStretch } = usePageZoom(scale, onZoom);
    const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
    const userScrolledRef = useRef(false);
    const pulseTimerRef = useRef<number | null>(null);
    const returnChipTimerRef = useRef<number | null>(null);
    const initialRestoreTargetRef = useRef<number>(
      Math.max(1, Math.min(pdfDoc.numPages, Math.floor(initialPage) || 1))
    );

    const [pageSizes, setPageSizes] = useState<Map<number, { width: number; height: number }>>(
      () => new Map()
    );
    const [activePage, setActivePage] = useState<number>(() =>
      Math.max(1, Math.min(pdfDoc.numPages, Math.floor(initialPage) || 1))
    );
    const [viewportWidth, setViewportWidth] = useState<number>(900);
    const [pulsingThreadId, setPulsingThreadId] = useState<string | null>(null);
    const [returnFromPage, setReturnFromPage] = useState<number | null>(null);
    const [isTouchDevice] = useState<boolean>(() => detectTouchDevice());

    const numPages = pdfDoc.numPages;
    const bookTurns = useBookTurns(fingerprint);
    /** How a page lies on the screen. On its side it is made as wide as it was upright, so it still fits. */
    const shownSize = useCallback(
      (page: number) => {
        const size = pageSizes.get(page) ?? defaultPageSize;
        if (turnOf(bookTurns, page) % 180 === 0) return { ...size, shrink: 1 };
        const shrink = Math.min(1, size.width / size.height);
        return { width: size.height * shrink, height: size.width * shrink, shrink };
      },
      [pageSizes, defaultPageSize, bookTurns]
    );
    const turns = view.flow === 'turn';
    const windowRadius = isTouchDevice || turns ? 1 : 2;

    const layoutMetrics = useMemo<PageLayoutMetrics>(() => {
      const tops = new Float64Array(numPages);
      const heights = new Float64Array(numPages);
      let cursor = SCROLL_TOP_PADDING;
      for (let row = rowOfPage(1, view); row <= rowOfPage(numPages, view); row++) {
        const [first, last] = pagesInRow(row, view, numPages);
        let tallest = 0;
        for (let page = first; page <= last; page++) {
          const h = Math.max(1, Math.floor(shownSize(page).height * scale));
          tops[page - 1] = cursor;
          heights[page - 1] = h;
          tallest = Math.max(tallest, h);
        }
        // Page by page, every row lies in the same place
        if (!turns) cursor += tallest + PAGE_MARGIN_BOTTOM;
      }

      return {
        tops,
        heights,
        totalHeight: Math.max(cursor + SCROLL_TOP_PADDING, 100),
      };
    }, [numPages, scale, shownSize, view, turns]);

    const fitScaleRef = useRef(fitScale);
    const scaleRef = useRef(scale);
    useEffect(() => {
      fitScaleRef.current = fitScale;
      scaleRef.current = scale;
    }, [fitScale, scale]);
    const layoutMetricsRef = useRef(layoutMetrics);
    const activePageRef = useRef(activePage);
    const prevLayoutRef = useRef<{ scale: number; metrics: PageLayoutMetrics }>({
      scale,
      metrics: layoutMetrics,
    });
    const isAdjustingScaleRef = useRef(false);
    /** Where a smooth scroll is going */
    const goalRef = useRef<{ page: number; y: number; above: number; until: number; stays?: boolean; firmUntil?: number } | null>(null);
    /** Where the reader last was by their own doing */
    const placeRef = useRef<{ page: number; y: number } | null>(null);
    const shownView = useRef(view);

    useEffect(() => {
      layoutMetricsRef.current = layoutMetrics;
    }, [layoutMetrics]);

    useEffect(() => {
      activePageRef.current = activePage;
    }, [activePage]);

    useEffect(() => {
      return () => {
        if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
        if (returnChipTimerRef.current !== null) window.clearTimeout(returnChipTimerRef.current);
      };
    }, []);

    useLayoutEffect(() => {
      const prev = prevLayoutRef.current;
      prevLayoutRef.current = { scale, metrics: layoutMetrics };
      layoutMetricsRef.current = layoutMetrics;

      const container = scrollContainerRef.current;
      if (!container || numPages <= 0) return;

      if (Math.abs(prev.scale - scale) < 1e-6) {
        // A page above turned out larger or smaller than expected. Safari does not keep the place by itself then.
        if (turns || shownView.current !== view) return;
        const goal = goalRef.current;
        if (goal && performance.now() < goal.until) {
          container.scrollTop = scrollTopFor(goal, layoutMetrics, container);
          if (!goal.stays) goalRef.current = null;
          return;
        }
        const top = container.scrollTop + SCROLL_TOP_PADDING;
        const page = findPageAtScrollY(prev.metrics, top, numPages);
        const moved = layoutMetrics.tops[page - 1] - prev.metrics.tops[page - 1];
        if (Math.abs(moved) >= 1) container.scrollTop += moved;
        return;
      }

      isAdjustingScaleRef.current = true;
      const clearId = requestAnimationFrame(() => {
        isAdjustingScaleRef.current = false;
      });
      const stop = () => {
        cancelAnimationFrame(clearId);
        isAdjustingScaleRef.current = false;
      };
      if (keepPlace()) return stop;
      const opening = goalRef.current;
      if (opening?.stays && performance.now() < opening.until) {
        container.scrollTop = scrollTopFor(opening, layoutMetrics, container);
        return stop;
      }

      const anchorPage = Math.max(1, Math.min(numPages, activePageRef.current));
      const oldTop = prev.metrics.tops[anchorPage - 1] ?? SCROLL_TOP_PADDING;
      const oldHeight = Math.max(1, prev.metrics.heights[anchorPage - 1] ?? 1);
      const frac = Math.max(
        0,
        Math.min(0.95, (container.scrollTop - (oldTop - SCROLL_TOP_PADDING)) / oldHeight)
      );

      const newTop = layoutMetrics.tops[anchorPage - 1] ?? SCROLL_TOP_PADDING;
      const newHeight = Math.max(1, layoutMetrics.heights[anchorPage - 1] ?? 1);
      const nextScrollTop = Math.max(0, Math.round(newTop - SCROLL_TOP_PADDING + frac * newHeight));

      container.scrollTop = nextScrollTop;
      return stop;
    }, [scrollContainerRef, scale, layoutMetrics, numPages, keepPlace, turns, view]);

    // Another layout: the same page stays in view
    useLayoutEffect(() => {
      if (shownView.current === view) return;
      shownView.current = view;
      const container = scrollContainerRef.current;
      if (!container) return;
      container.scrollTop = turns ? 0 : (layoutMetrics.tops[activePageRef.current - 1] ?? SCROLL_TOP_PADDING) - SCROLL_TOP_PADDING;
    }, [scrollContainerRef, view, turns, layoutMetrics]);

    useEffect(() => {
      if (selectionMode !== 'text') {
        window.getSelection()?.removeAllRanges();
      }
    }, [selectionMode]);

    /** With one kind hidden, the chat that is open still shows its highlight */
    const openAnyway = shownHighlights === 'plain' ? activeThreadId : null;
    const threadsByPage = useMemo(() => {
      const map = new Map<number, HighlightThread[]>();
      for (const t of threads) {
        if (t.isHidden || !(isShown(t, shownHighlights) || t.id === openAnyway)) continue;
        const touchedPages = new Set<number>([t.pageNumber]);
        if (Array.isArray(t.extraAreas)) {
          for (const area of t.extraAreas) {
            if (typeof area.page === 'number' && area.page >= 1) {
              touchedPages.add(area.page);
            }
          }
        }
        for (const p of touchedPages) {
          const list = map.get(p);
          if (list) list.push(t);
          else map.set(p, [t]);
        }
      }
      return map;
    }, [threads, shownHighlights, openAnyway]);

    const aiContextRectsByPage = useMemo(() => {
      const map = new Map<number, NormalizedRect[]>();
      if (!showAiContextOnPage || !activeThreadId || !aiContextGeometry) return map;
      for (const entry of aiContextGeometry) {
        if (entry.rects.length > 0) {
          map.set(entry.page, entry.rects);
        }
      }
      return map;
    }, [showAiContextOnPage, activeThreadId, aiContextGeometry]);

    const registerPageElement = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
      if (el) {
        pageElementsRef.current.set(pageNumber, el);
      } else {
        pageElementsRef.current.delete(pageNumber);
      }
    }, []);

    const handlePageMeasured = useCallback((pageNumber: number, width: number, height: number) => {
      setPageSizes((prev) => {
        const existing = prev.get(pageNumber);
        if (
          existing &&
          Math.abs(existing.width - width) < 1 &&
          Math.abs(existing.height - height) < 1
        ) {
          return prev;
        }
        const next = new Map(prev);
        next.set(pageNumber, { width, height });
        return next;
      });
    }, []);

    useEffect(() => {
      const el = scrollContainerRef.current;
      if (!el) return;
      let rafId = 0;
      /** Whatever is held down. If the window changes meanwhile, an edge is being dragged. */
      const held = new Set<number>();
      let isStretched = false;
      let isSliding = false;
      const reportWidth = () => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (isSliding) return;
          const next = fitScaleRef.current?.(el.clientWidth, el.clientHeight);
          if (held.size > 0) {
            isStretched = true;
            if (next) stretchTo(next);
            return;
          }
          if (isStretched && next) endStretch(next);
          isStretched = false;
          setViewportWidth(el.clientWidth);
          onContainerSizeChange(el.clientWidth, el.clientHeight);
        });
      };
      const onHold = (e: PointerEvent) => {
        if (e.type === 'pointerdown') held.add(e.pointerId);
        else held.delete(e.pointerId);
        if (held.size === 0 && isStretched) reportWidth();
      };
      const HOLDS = ['pointerdown', 'pointerup', 'pointercancel'] as const;
      for (const name of HOLDS) window.addEventListener(name, onHold, true);
      // A finger that left the app with a swipe may never be reported as lifted
      const onLeave = () => {
        if (document.visibilityState !== 'hidden') return;
        held.clear();
        if (isStretched) reportWidth();
      };
      document.addEventListener('visibilitychange', onLeave);

      // The edge of the chat: nothing is laid out between begin and end
      let slide: { side: 'left' | 'right'; left: number; width: number; height: number; scrollLeft: number; box: DOMRect; top: number; pages: number; pageLeft: number } | null = null;
      const holders = [el.parentElement, document.getElementById('book-room')];
      const loosen = (side: 'left' | 'right', most: number | null) => {
        for (const holder of holders) if (holder) holder.style.overflow = most === null ? '' : 'visible';
        if (holders[1]) holders[1].style.isolation = most === null ? '' : 'isolate';
        el.style[side === 'right' ? 'marginRight' : 'marginLeft'] = most === null ? '' : `${-most}px`;
      };
      const row = () => contentRef.current?.querySelector('[data-page-row]:not([data-row-away])')?.getBoundingClientRect();
      setSlidingBook({
        begin(side, most) {
          const inner = contentRef.current;
          const room = el.getBoundingClientRect();
          const width = el.clientWidth;
          const pages = row();
          if (!inner || !pages) return width;
          isSliding = true;
          const before = { side, left: room.left, top: room.top, width, height: el.clientHeight, scrollLeft: el.scrollLeft, pages: pages.width, pageLeft: pages.left - room.left };
          loosen(side, most);
          slide = { ...before, box: inner.getBoundingClientRect() };
          inner.style.transformOrigin = '0 0';
          inner.style.willChange = 'transform';
          this.to(width);
          return width;
        },
        to(width) {
          const inner = contentRef.current;
          if (!slide || !inner) return;
          const { side, left, top, box, pages, pageLeft } = slide;
          const next = fitScaleRef.current?.(width, slide.height);
          const by = next ? next / scaleRef.current : 1;
          const roomLeft = side === 'right' ? left : left - (width - slide.width);
          const isWider = pages * by > width - 24;
          const middle = roomLeft + (isWider ? Math.min(12, pageLeft) + (pages * by) / 2 : width / 2);
          inner.style.transform = `translate(${middle - box.left - (box.width / 2) * by}px, ${(top - box.top) * (1 - by)}px) scale(${by})`;
        },
        end() {
          const inner = contentRef.current;
          if (!slide || !inner) return;
          const { side, scrollLeft } = slide;
          slide = null;
          isSliding = false;
          isStretched = false;
          inner.style.transform = '';
          inner.style.willChange = '';
          loosen(side, null);
          el.scrollLeft = scrollLeft;
          const next = fitScaleRef.current?.(el.clientWidth, el.clientHeight);
          if (next && Math.abs(next - scaleRef.current) > 1e-6) {
            stretchTo(next);
            endStretch(next);
          }
          setViewportWidth(el.clientWidth);
          onContainerSizeChange(el.clientWidth, el.clientHeight);
        },
      });
      setViewportWidth(el.clientWidth);
      onContainerSizeChange(el.clientWidth, el.clientHeight);
      const ro = new ResizeObserver(reportWidth);
      ro.observe(el);
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        for (const name of HOLDS) window.removeEventListener(name, onHold, true);
        document.removeEventListener('visibilitychange', onLeave);
        setSlidingBook(null);
        ro.disconnect();
      };
    }, [scrollContainerRef, contentRef, onContainerSizeChange, stretchTo, endStretch]);

    const updateActivePageFromScroll = useCallback(() => {
      if (isAdjustingScaleRef.current || turns) return;
      const container = scrollContainerRef.current;
      if (!container || numPages <= 0) return;

      const metrics = layoutMetricsRef.current;
      const held = goalRef.current;
      if (held?.stays && performance.now() < held.until) {
        // The browser moved the book, not the reader
        const top = scrollTopFor(held, metrics, container);
        if (Math.abs(container.scrollTop - top) >= 2) container.scrollTop = top;
        return;
      }
      const probeY = container.scrollTop + probeOf(container);
      const row = rowOfPage(findPageAtScrollY(metrics, probeY, numPages), view);
      // Of two pages side by side, the one the reader last touched or jumped to stays the current one
      const bestPage = rowOfPage(activePageRef.current, view) === row ? activePageRef.current : pagesInRow(row, view, numPages)[0];

      activePageRef.current = bestPage;
      placeRef.current = { page: bestPage, y: (container.scrollTop + SCROLL_TOP_PADDING - metrics.tops[bestPage - 1]) / metrics.heights[bestPage - 1] };
      setActivePage((prev) => (prev === bestPage ? prev : bestPage));
      onCurrentPageChange(bestPage);
    }, [scrollContainerRef, numPages, onCurrentPageChange, turns, view]);

    // A page that turns out taller moves the next one without any scrolling
    useEffect(() => {
      const id = requestAnimationFrame(() => {
        const goal = goalRef.current;
        if (!goal || performance.now() >= goal.until) updateActivePageFromScroll();
      });
      return () => cancelAnimationFrame(id);
    }, [layoutMetrics, updateActivePageFromScroll]);

    /*
     * While the app is in the background iPadOS gives it other sizes, for its pictures in the app switcher. The zoom
     * then changes twice and Safari loses the place in the book, which looked like the reader going to another page.
     * So the place is held from the moment the app is left until it has settled again.
     */
    useEffect(() => {
      if (turns) return;
      let timers: number[] = [];
      const hold = (until: number, firmUntil?: number) => {
        const goal = goalRef.current;
        const place = goal && performance.now() < goal.until ? goal : placeRef.current;
        if (!place) return;
        goalRef.current = { above: SCROLL_TOP_PADDING, ...place, until, firmUntil, stays: true };
        timers.forEach((id) => window.clearTimeout(id));
        // Safari may put its own scroll position back without telling
        timers = Number.isFinite(until) ? [0, 100, 300, 600, 1000, 1600, 2300].map((ms) => window.setTimeout(updateActivePageFromScroll, ms)) : [];
      };
      const onVisibility = () => {
        const now = performance.now();
        if (document.visibilityState === 'hidden') hold(Infinity, Infinity);
        else if (goalRef.current?.until === Infinity) hold(now + BACK_MS, now + SETTLING_MS);
      };
      const onResize = () => {
        const goal = goalRef.current;
        if (goal && performance.now() < goal.until) return;
        hold(performance.now() + RESIZED_MS);
      };
      document.addEventListener('visibilitychange', onVisibility);
      window.addEventListener('resize', onResize);
      return () => {
        timers.forEach((id) => window.clearTimeout(id));
        document.removeEventListener('visibilitychange', onVisibility);
        window.removeEventListener('resize', onResize);
        if (goalRef.current?.until === Infinity) goalRef.current = null;
      };
    }, [turns, updateActivePageFromScroll]);

    useEffect(() => {
      const container = scrollContainerRef.current;
      if (!container) return;

      const markUserScrolled = () => {
        userScrolledRef.current = true;
        if (performance.now() < (goalRef.current?.firmUntil ?? 0)) return;
        goalRef.current = null;
      };
      /** A tap is not a scroll, so while the place is held only a moving finger lets go of it */
      const onTouch = (e: Event) => {
        const isFinger = e.type === 'touchstart' || (e as PointerEvent).pointerType !== 'mouse';
        if (isFinger && goalRef.current?.stays && performance.now() < goalRef.current.until) userScrolledRef.current = true;
        else markUserScrolled();
      };

      let rafId = 0;
      let spotTimer = 0;
      const tellSpot = () => {
        if (goalRef.current?.stays && performance.now() < goalRef.current.until) return;
        const page = activePageRef.current;
        const { tops, heights } = layoutMetricsRef.current;
        if (!turns) onSpotChange?.(page, (container.scrollTop + SCROLL_TOP_PADDING - tops[page - 1]) / heights[page - 1]);
      };
      const onScroll = () => {
        if (isAdjustingScaleRef.current) return;
        window.clearTimeout(spotTimer);
        spotTimer = window.setTimeout(tellSpot, 300);
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          updateActivePageFromScroll();
        });
      };

      const initId = requestAnimationFrame(() => {
        const target = initialRestoreTargetRef.current;
        if (!turns && !userScrolledRef.current && target <= numPages && (target > 1 || initialY > 0)) {
          // Pages are measured only once they are drawn, so the spot is held for a moment
          goalRef.current = { page: target, y: initialY, above: SCROLL_TOP_PADDING, until: performance.now() + 2500, stays: true };
          container.scrollTop = scrollTopFor(goalRef.current, layoutMetricsRef.current, container);
        }
        updateActivePageFromScroll();
      });

      container.addEventListener('wheel', markUserScrolled, { passive: true });
      container.addEventListener('touchstart', onTouch, { passive: true });
      container.addEventListener('touchmove', markUserScrolled, { passive: true });
      container.addEventListener('pointerdown', onTouch, { passive: true });
      container.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll, { passive: true });
      return () => {
        cancelAnimationFrame(initId);
        if (rafId) cancelAnimationFrame(rafId);
        window.clearTimeout(spotTimer);
        container.removeEventListener('wheel', markUserScrolled);
        container.removeEventListener('touchstart', onTouch);
        container.removeEventListener('touchmove', markUserScrolled);
        container.removeEventListener('pointerdown', onTouch);
        container.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
      };
    }, [scrollContainerRef, updateActivePageFromScroll, pdfDoc, numPages, turns, initialY, onSpotChange]);

    /** Notes where a jump goes. While the place is held, the new one is held instead. */
    const aimAt = useCallback(
      (goal: { page: number; y: number; above: number }) => {
        const held = goalRef.current;
        const now = performance.now();
        if (turns) goalRef.current = null;
        else if (held?.stays && now < held.until) goalRef.current = { ...held, ...goal, until: Math.max(held.until, now + SMOOTH_MS) };
        else goalRef.current = { ...goal, until: now + SMOOTH_MS };
      },
      [turns]
    );

    const navigateToPage = useCallback(
      (pageNumber: number) => {
        userScrolledRef.current = true;
        const clamped = Math.max(1, Math.min(numPages, pageNumber));
        const container = scrollContainerRef.current;
        if (container) {
          const targetTop = Math.max(
            0,
            (layoutMetricsRef.current.tops[clamped - 1] ?? SCROLL_TOP_PADDING) -
              SCROLL_TOP_PADDING
          );
          const isLargeJump = Math.abs(clamped - activePageRef.current) > 8;
          aimAt({ page: clamped, y: 0, above: SCROLL_TOP_PADDING });
          container.scrollTo({
            top: targetTop,
            behavior: isLargeJump || turns ? 'auto' : 'smooth',
          });
          activePageRef.current = clamped;
          setActivePage(clamped);
          onCurrentPageChange(clamped);
        }
      },
      [scrollContainerRef, numPages, onCurrentPageChange, turns, aimAt]
    );

    const turn = useCallback(
      (by: 1 | -1) => {
        const row = rowOfPage(activePageRef.current, view) + by;
        if (row < rowOfPage(1, view) || row > rowOfPage(numPages, view)) return;
        navigateToPage(pagesInRow(row, view, numPages)[0]);
      },
      [navigateToPage, numPages, view]
    );
    usePageTurns(scrollContainerRef, turns, fingerTurns, turn);

    /** Touching one of two pages makes it the current one, for notes and the PassMedicine lesson */
    const touchPage = (e: React.PointerEvent) => {
      if (view.across === 1 || !(e.target instanceof Element)) return;
      const page = Number(e.target.closest('[data-page-number]')?.getAttribute('data-page-number'));
      if (!page || page === activePageRef.current || rowOfPage(page, view) !== rowOfPage(activePageRef.current, view)) return;
      activePageRef.current = page;
      setActivePage(page);
      onCurrentPageChange(page);
    };

    const handleNavigateInternalLink = useCallback(
      (targetPage: number, fromPage: number) => {
        const clampedTarget = Math.max(1, Math.min(numPages, targetPage));
        const clampedFrom = Math.max(1, Math.min(numPages, fromPage));
        navigateToPage(clampedTarget);
        if (clampedTarget !== clampedFrom) {
          setReturnFromPage(clampedFrom);
          if (returnChipTimerRef.current !== null) {
            window.clearTimeout(returnChipTimerRef.current);
          }
          returnChipTimerRef.current = window.setTimeout(() => {
            setReturnFromPage(null);
            returnChipTimerRef.current = null;
          }, 8000);
        }
      },
      [navigateToPage, numPages]
    );

    const scrollToSpot = useCallback(
      (pageNumber: number, y: number) => {
        userScrolledRef.current = true;
        const clamped = Math.max(1, Math.min(numPages, pageNumber));
        const container = scrollContainerRef.current;
        if (!container) return;
        const pageTop = layoutMetricsRef.current.tops[clamped - 1] ?? SCROLL_TOP_PADDING;
        const pageHeight = layoutMetricsRef.current.heights[clamped - 1] ?? 800;
        const isLargeJump = Math.abs(clamped - activePage) > 8;
        activePageRef.current = clamped;
        setActivePage(clamped);
        onCurrentPageChange(clamped);
        aimAt({ page: clamped, y, above: Math.min(container.clientHeight * 0.28, 220) });
        const go = () =>
          container.scrollTo({
            top: Math.max(0, pageTop + y * pageHeight - Math.min(container.clientHeight * 0.28, 220)),
            behavior: isLargeJump || turns ? 'auto' : 'smooth',
          });
        // The page has to be there before it can be scrolled
        if (turns) requestAnimationFrame(go);
        else go();
      },
      [scrollContainerRef, numPages, activePage, onCurrentPageChange, turns, aimAt]
    );

    useImperativeHandle(
      ref,
      () => ({
        // Whatever fills the screen makes room for the place that is shown
        scrollToPage(pageNumber: number) {
          setFullPanel(null);
          navigateToPage(pageNumber);
        },
        turn,
        scrollToSpot(pageNumber: number, y: number) {
          setFullPanel(null);
          scrollToSpot(pageNumber, y);
        },
        scrollToHighlight(thread: HighlightThread) {
          setFullPanel(null);
          const box = placeOf(thread);
          scrollToSpot(thread.pageNumber, box ? turnRect(box, turnOf(bookTurns, thread.pageNumber)).y : 0);
          setPulsingThreadId(thread.id);
          if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
          pulseTimerRef.current = window.setTimeout(() => {
            setPulsingThreadId((cur) => (cur === thread.id ? null : cur));
          }, 1700);
        },
        getAnchorForThread(thread: HighlightThread): AnchorBox | null {
          const pageEl = pageElementsRef.current.get(thread.pageNumber);
          const printed = placeOf(thread);
          if (!pageEl || !printed) return null;
          const bbox = turnRect(printed, turnOf(bookTurns, thread.pageNumber));
          const pr = pageEl.getBoundingClientRect();
          const left = pr.left + bbox.x * pr.width;
          const top = pr.top + bbox.y * pr.height;
          const width = bbox.width * pr.width;
          const height = bbox.height * pr.height;
          return {
            left,
            top,
            right: left + width,
            bottom: top + height,
            width,
            height,
          };
        },
        getContainerWidth(): number {
          return scrollContainerRef.current?.clientWidth ?? 800;
        },
        getScrollTop(): number {
          return scrollContainerRef.current?.scrollTop ?? 0;
        },
        zoomTo,
        scrollToOffset(top: number) {
          goalRef.current = null;
          scrollContainerRef.current?.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        },
      }),
      [scrollContainerRef, navigateToPage, scrollToSpot, zoomTo, turn, bookTurns]
    );

    const activeRow = rowOfPage(activePage, view);
    const firstRow = Math.max(rowOfPage(1, view), activeRow - windowRadius);
    const lastRow = Math.min(rowOfPage(numPages, view), activeRow + windowRadius);
    const mountedRows = Array.from({ length: lastRow - firstRow + 1 }, (_, i) => firstRow + i);
    const pagesOf = (row: number) => {
      const [first, last] = pagesInRow(row, view, numPages);
      return first === last ? [first] : [first, last];
    };
    const sizeOf = (page: number) => pageSizes.get(page) ?? defaultPageSize;
    // Twice as many pages are drawn, so on the iPad each may use only half the memory once they are large
    const sharpness = view.across === 2 && isTouchDevice && scale > 1.5 ? 'balanced' : pdfRenderSharpness;

    const topOfRow = (row: number) => layoutMetrics.tops[pagesInRow(row, view, numPages)[0] - 1];
    const topSpacerHeight = turns ? 0 : Math.max(0, topOfRow(firstRow) - SCROLL_TOP_PADDING);
    const lastMountedBottom =
      lastRow < rowOfPage(numPages, view) ? topOfRow(lastRow + 1) : layoutMetrics.totalHeight - SCROLL_TOP_PADDING;
    const bottomSpacerHeight = turns ? 0 : Math.max(0, layoutMetrics.totalHeight - SCROLL_TOP_PADDING - lastMountedBottom);

    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={scrollContainerRef}
          id="pdf-scroll-container"
          data-total-pages={numPages}
          data-mounted-pages={mountedRows.flatMap(pagesOf).length}
          onPointerDown={touchPage}
          className={`relative flex-1 overflow-auto [overflow-anchor:none] px-3 py-6 ${fillsWidth ? '' : 'sm:px-10'}`}
        >
          {/* As wide as a zoomed page, or its left side could not be scrolled to */}
          <div ref={contentRef} className="mx-auto flex w-max min-w-full flex-col items-center">
            {topSpacerHeight > 0 && (
              <div
                aria-hidden="true"
                data-virtual-spacer="top"
                style={{ height: `${topSpacerHeight}px`, width: '1px', flexShrink: 0 }}
              />
            )}

            {mountedRows.map((row) => (
              <div
                key={`${view.across}-${row}`}
                data-page-row={row}
                // Page by page, the next and previous ones are drawn ahead but not shown
                {...(turns && row !== activeRow ? { 'data-row-away': true, inert: true } : {})}
                className="flex w-max items-start"
                style={
                  turns && row !== activeRow
                    ? { position: 'absolute', visibility: 'hidden', width: 0, height: 0, overflow: 'hidden' }
                    : { gap: PAGE_GAP }
                }
              >
            {pagesOf(row).map((pageNumber, side, pair) => {
              const measured = sizeOf(pageNumber);
              const turned = turnOf(bookTurns, pageNumber);
              const { width, height, shrink } = shownSize(pageNumber);
              const pageElement = (
                <PdfPage
                  key={pageNumber}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNumber}
                  scale={scale * shrink}
                  baseWidth={measured.width}
                  baseHeight={measured.height}
                  isVisible={true}
                  mountTextLayer={Math.abs(row - activeRow) <= 1}
                  selectionMode={selectionMode}
                  swipeInputMode={swipeInputMode}
                  pencilOnlyModes={pencilOnlyModes}
                  pdfRenderSharpness={sharpness}
                  highlightPalette={highlightPalette}
                  globalHierarchyMap={hierarchyMap}
                  aiContextRects={aiContextRectsByPage.get(pageNumber)}
                  threads={threadsByPage.get(pageNumber) ?? EMPTY_THREADS}
                  activeThreadId={activeThreadId}
                  pulsingThreadId={pulsingThreadId}
                  pendingThreadIds={pendingThreadIds}
                  unreadThreadIds={unreadThreadIds}
                  erasableThreadIds={erasableThreadIds}
                  onEraseWords={onEraseWords}
                  inkInput={turned ? null : inkInput}
                  showInk={showInk}
                  notePrefs={notePrefs}
                  ocrPage={ocrPagesByPage?.get(pageNumber) ?? null}
                  pdfReadingFilter={pdfReadingFilter}
                  badgePrefs={badgePrefs}
                  selectionPrefs={selectionPrefs}
                  // Decides if badges fit beside the page. Beside the left one is the right one.
                  viewportWidth={pair.length === 1 ? viewportWidth : side === 0 ? 1 : viewportWidth - Math.floor(shownSize(pair[0]).width * scale) - PAGE_GAP}
                  searchWords={searchWords}
                  activeSearchMatchIndexOnPage={
                    activeSearchMatch && activeSearchMatch.pageNumber === pageNumber
                      ? activeSearchMatch.matchIndexOnPage
                      : null
                  }
                  onPageMeasured={handlePageMeasured}
                  onPageTextDensityDetected={onPageTextDensityDetected}
                  onOpenThread={onOpenThread}
                  onPlaceChat={onPlaceChat}
                  onCreateTextThread={onCreateTextThread}
                  onCreateBoxThread={onCreateBoxThread}
                  onNotify={onNotify}
                  onNavigateInternalLink={handleNavigateInternalLink}
                  registerPageElement={registerPageElement}
                />
              );
              if (!turned) return pageElement;
              return (
                <div key={pageNumber} data-page-turned={turned} className="relative mb-5" style={{ width: Math.floor(width * scale), height: Math.floor(height * scale) }}>
                  {/* Everything on the page is measured from it as printed, so it is not touched until it is turned back */}
                  <div className="pointer-events-none absolute top-1/2 left-1/2 [&>.pdf-page-container]:mb-0" inert
                    style={{ transform: `translate(-50%, -50%) rotate(${turned}deg)` }}>
                    {pageElement}
                  </div>
                  <button type="button" onClick={() => setTurn(fingerprint, pageNumber, 0)}
                    className="absolute top-2 right-2 z-[28] inline-flex min-h-9 items-center gap-1.5 rounded-full bg-neutral-900/80 px-3 text-xs font-medium text-white shadow">
                    <RotateCcw className="h-3.5 w-3.5" />
                    Turn back to mark or draw
                  </button>
                </div>
              );
            })}
              </div>
            ))}

            {bottomSpacerHeight > 0 && (
              <div
                aria-hidden="true"
                data-virtual-spacer="bottom"
                style={{ height: `${bottomSpacerHeight}px`, width: '1px', flexShrink: 0 }}
              />
            )}
          </div>

          <SelectionActionBar
            selectionMode={selectionMode}
            textPencilLocked={Boolean(pencilOnlyModes.text)}
            isAppendMode={isAppendMode}
            normalizeSpaces={selectionPrefs.normalizeSelectionSpaces}
            stabilizeTextSelection={selectionPrefs.ipadNativeTextStabilization}
            scrollContainerRef={scrollContainerRef}
            onCreateTextThread={onCreateTextThread}
          />
        </div>

        {turns &&
          ([-1, 1] as const).map((by) => {
            const isEnd = by < 0 ? activeRow <= rowOfPage(1, view) : activeRow >= rowOfPage(numPages, view);
            const Icon = by < 0 ? ChevronLeft : ChevronRight;
            return (
              <button
                key={by}
                type="button"
                data-turn={by}
                aria-label={by < 0 ? 'Turn back' : 'Turn the page'}
                disabled={isEnd}
                onClick={() => turn(by)}
                className={`absolute top-1/2 z-20 flex h-16 w-9 -translate-y-1/2 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]/85 text-[var(--text-secondary)] shadow-sm hover:text-[var(--accent)] disabled:hidden max-sm:hidden ${by < 0 ? 'left-1' : 'right-1'}`}
              >
                <Icon className="h-5 w-5" />
              </button>
            );
          })}

        {/* Auto-dismissing floating Return Chip after jumping via an internal PDF hyperlink */}
        {returnFromPage !== null && (
          <div
            data-pdf-link-return-chip="true"
            className="animate-popup-in pointer-events-auto absolute bottom-5 left-1/2 z-30 flex -translate-x-1/2 items-center gap-1 rounded-full border border-white/15 bg-[#171b20]/92 py-1 pr-1.5 pl-3 text-xs font-medium text-white shadow-lg backdrop-blur-xs"
          >
            <button
              type="button"
              onClick={() => {
                const target = returnFromPage;
                setReturnFromPage(null);
                if (returnChipTimerRef.current !== null) {
                  window.clearTimeout(returnChipTimerRef.current);
                  returnChipTimerRef.current = null;
                }
                navigateToPage(target);
              }}
              className="inline-flex items-center gap-1.5 hover:text-teal-300"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to p.{returnFromPage}</span>
            </button>
            <button
              type="button"
              aria-label="Dismiss return chip"
              onClick={() => {
                setReturnFromPage(null);
                if (returnChipTimerRef.current !== null) {
                  window.clearTimeout(returnChipTimerRef.current);
                  returnChipTimerRef.current = null;
                }
              }}
              className="ml-0.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-white/70 hover:bg-white/15 hover:text-white"
            >
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
      </div>
    );
  }
);

/** Where a thread is on its page. A page chat has only a spot. */
const placeOf = (t: HighlightThread): NormalizedRect | null =>
  getThreadBoundingBox(t.rects, t.box) ?? (t.spot ? { x: t.spot.x, y: t.spot.y, width: 0.01, height: 0.01 } : null);

const EMPTY_THREADS: HighlightThread[] = [];

PdfViewer.displayName = 'PdfViewer';
