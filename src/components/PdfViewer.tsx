import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { ArrowLeft, X } from 'lucide-react';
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
import {
  PdfPage,
  type AnchorBox,
  type PageBadgePreferences,
  type PageSelectionPreferences,
} from './PdfPage';
import type { NoteBadgePrefs } from './NotePageLayer';
import { SelectionActionBar } from './SelectionActionBar';
import type { HighlighterKind } from '../lib/plainHighlights';
import { usePageZoom } from './usePageZoom';

export interface PdfViewerHandle {
  scrollToPage: (pageNumber: number) => void;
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
  scale: number;
  initialPage?: number;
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
  hideAllHighlights: boolean;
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
  searchHighlightQuery?: string;
  activeSearchMatch?: { pageNumber: number; matchIndexOnPage: number } | null;
  onCurrentPageChange: (page: number) => void;
  /** The reader zoomed with two fingers, the wheel or `zoomTo` */
  onZoom: (scale: number) => void;
  onContainerWidthChange: (width: number) => void;
  onPageTextDensityDetected?: (pageNumber: number, nonWhitespaceChars: number) => void;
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
      pdfDoc,
      scale,
      initialPage = 1,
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
      hideAllHighlights,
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
      searchHighlightQuery = '',
      activeSearchMatch = null,
      onCurrentPageChange,
      onZoom,
      onContainerWidthChange,
      onPageTextDensityDetected,
      onCreateTextThread,
      onCreateBoxThread,
      onOpenThread,
      onNotify,
    },
    ref
  ) => {
    const { container: scrollContainerRef, content: contentRef, keepPlace, zoomTo } = usePageZoom(scale, onZoom);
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
    const windowRadius = isTouchDevice ? 1 : 2;

    const layoutMetrics = useMemo<PageLayoutMetrics>(() => {
      const tops = new Float64Array(numPages);
      const heights = new Float64Array(numPages);
      let cursor = SCROLL_TOP_PADDING;
      const defaultH = Math.max(1, Math.floor(defaultPageSize.height * scale));

      for (let i = 0; i < numPages; i++) {
        const measured = pageSizes.get(i + 1);
        const h = measured ? Math.max(1, Math.floor(measured.height * scale)) : defaultH;
        tops[i] = cursor;
        heights[i] = h;
        cursor += h + PAGE_MARGIN_BOTTOM;
      }

      return {
        tops,
        heights,
        totalHeight: Math.max(cursor + SCROLL_TOP_PADDING, 100),
      };
    }, [numPages, scale, defaultPageSize.height, pageSizes]);

    const layoutMetricsRef = useRef(layoutMetrics);
    const activePageRef = useRef(activePage);
    const prevLayoutRef = useRef<{ scale: number; metrics: PageLayoutMetrics }>({
      scale,
      metrics: layoutMetrics,
    });
    const isAdjustingScaleRef = useRef(false);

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

      if (Math.abs(prev.scale - scale) < 1e-6) return;
      const container = scrollContainerRef.current;
      if (!container || numPages <= 0) return;

      isAdjustingScaleRef.current = true;
      const clearId = requestAnimationFrame(() => {
        isAdjustingScaleRef.current = false;
      });
      const stop = () => {
        cancelAnimationFrame(clearId);
        isAdjustingScaleRef.current = false;
      };
      if (keepPlace()) return stop;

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
    }, [scrollContainerRef, scale, layoutMetrics, numPages, keepPlace]);

    useEffect(() => {
      if (selectionMode !== 'text') {
        window.getSelection()?.removeAllRanges();
      }
    }, [selectionMode]);

    const threadsByPage = useMemo(() => {
      const map = new Map<number, HighlightThread[]>();
      if (hideAllHighlights) return map;
      for (const t of threads) {
        if (t.isHidden) continue;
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
    }, [threads, hideAllHighlights]);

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
      const reportWidth = () => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          setViewportWidth(el.clientWidth);
          onContainerWidthChange(el.clientWidth);
        });
      };
      setViewportWidth(el.clientWidth);
      onContainerWidthChange(el.clientWidth);
      const ro = new ResizeObserver(reportWidth);
      ro.observe(el);
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        ro.disconnect();
      };
    }, [scrollContainerRef, onContainerWidthChange]);

    const updateActivePageFromScroll = useCallback(() => {
      if (isAdjustingScaleRef.current) return;
      const container = scrollContainerRef.current;
      if (!container || numPages <= 0) return;

      const metrics = layoutMetricsRef.current;
      const probeY = container.scrollTop + Math.min(container.clientHeight * 0.35, 280);
      const bestPage = findPageAtScrollY(metrics, probeY, numPages);

      activePageRef.current = bestPage;
      setActivePage((prev) => (prev === bestPage ? prev : bestPage));
      onCurrentPageChange(bestPage);
    }, [scrollContainerRef, numPages, onCurrentPageChange]);

    useEffect(() => {
      const container = scrollContainerRef.current;
      if (!container) return;

      const markUserScrolled = () => {
        userScrolledRef.current = true;
      };

      let rafId = 0;
      const onScroll = () => {
        if (isAdjustingScaleRef.current) return;
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          updateActivePageFromScroll();
        });
      };

      const initId = requestAnimationFrame(() => {
        const target = initialRestoreTargetRef.current;
        if (!userScrolledRef.current && target > 1 && target <= numPages) {
          const targetTop = layoutMetricsRef.current.tops[target - 1] ?? 0;
          container.scrollTop = Math.max(0, targetTop - SCROLL_TOP_PADDING);
        }
        updateActivePageFromScroll();
      });

      container.addEventListener('wheel', markUserScrolled, { passive: true });
      container.addEventListener('touchstart', markUserScrolled, { passive: true });
      container.addEventListener('pointerdown', markUserScrolled, { passive: true });
      container.addEventListener('scroll', onScroll, { passive: true });
      window.addEventListener('resize', onScroll, { passive: true });
      return () => {
        cancelAnimationFrame(initId);
        if (rafId) cancelAnimationFrame(rafId);
        container.removeEventListener('wheel', markUserScrolled);
        container.removeEventListener('touchstart', markUserScrolled);
        container.removeEventListener('pointerdown', markUserScrolled);
        container.removeEventListener('scroll', onScroll);
        window.removeEventListener('resize', onScroll);
      };
    }, [scrollContainerRef, updateActivePageFromScroll, pdfDoc, numPages]);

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
          container.scrollTo({
            top: targetTop,
            behavior: isLargeJump ? 'auto' : 'smooth',
          });
          activePageRef.current = clamped;
          setActivePage(clamped);
          onCurrentPageChange(clamped);
        }
      },
      [scrollContainerRef, numPages, onCurrentPageChange]
    );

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
        container.scrollTo({
          top: Math.max(0, pageTop + y * pageHeight - Math.min(container.clientHeight * 0.28, 220)),
          behavior: isLargeJump ? 'auto' : 'smooth',
        });
        setActivePage(clamped);
        onCurrentPageChange(clamped);
      },
      [scrollContainerRef, numPages, activePage, onCurrentPageChange]
    );

    useImperativeHandle(
      ref,
      () => ({
        scrollToPage(pageNumber: number) {
          navigateToPage(pageNumber);
        },
        scrollToSpot,
        scrollToHighlight(thread: HighlightThread) {
          scrollToSpot(thread.pageNumber, getThreadBoundingBox(thread.rects, thread.box)?.y ?? 0);
          setPulsingThreadId(thread.id);
          if (pulseTimerRef.current !== null) window.clearTimeout(pulseTimerRef.current);
          pulseTimerRef.current = window.setTimeout(() => {
            setPulsingThreadId((cur) => (cur === thread.id ? null : cur));
          }, 1700);
        },
        getAnchorForThread(thread: HighlightThread): AnchorBox | null {
          const pageEl = pageElementsRef.current.get(thread.pageNumber);
          const bbox = getThreadBoundingBox(thread.rects, thread.box);
          if (!pageEl || !bbox) return null;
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
          scrollContainerRef.current?.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        },
      }),
      [scrollContainerRef, navigateToPage, scrollToSpot, zoomTo]
    );

    const startPage = Math.max(1, activePage - windowRadius);
    const endPage = Math.min(numPages, activePage + windowRadius);

    const mountedPages = useMemo(() => {
      const list: number[] = [];
      for (let p = startPage; p <= endPage; p++) {
        list.push(p);
      }
      return list;
    }, [startPage, endPage]);

    const topSpacerHeight = Math.max(
      0,
      (layoutMetrics.tops[startPage - 1] ?? SCROLL_TOP_PADDING) - SCROLL_TOP_PADDING
    );
    const lastMountedBottom =
      (layoutMetrics.tops[endPage - 1] ?? SCROLL_TOP_PADDING) +
      (layoutMetrics.heights[endPage - 1] ?? 0) +
      PAGE_MARGIN_BOTTOM;
    const bottomSpacerHeight = Math.max(
      0,
      layoutMetrics.totalHeight - SCROLL_TOP_PADDING - lastMountedBottom
    );

    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          ref={scrollContainerRef}
          id="pdf-scroll-container"
          data-total-pages={numPages}
          data-mounted-pages={mountedPages.length}
          className="relative flex-1 overflow-auto px-3 py-6 sm:px-10"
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

            {mountedPages.map((pageNumber) => {
              const measured = pageSizes.get(pageNumber) ?? defaultPageSize;
              return (
                <PdfPage
                  key={pageNumber}
                  pdfDoc={pdfDoc}
                  pageNumber={pageNumber}
                  scale={scale}
                  baseWidth={measured.width}
                  baseHeight={measured.height}
                  isVisible={true}
                  mountTextLayer={Math.abs(pageNumber - activePage) <= 1}
                  selectionMode={selectionMode}
                  swipeInputMode={swipeInputMode}
                  pencilOnlyModes={pencilOnlyModes}
                  pdfRenderSharpness={pdfRenderSharpness}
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
                  inkInput={inkInput}
                  showInk={showInk}
                  notePrefs={notePrefs}
                  ocrPage={ocrPagesByPage?.get(pageNumber) ?? null}
                  pdfReadingFilter={pdfReadingFilter}
                  badgePrefs={badgePrefs}
                  selectionPrefs={selectionPrefs}
                  viewportWidth={viewportWidth}
                  searchHighlightQuery={searchHighlightQuery}
                  activeSearchMatchIndexOnPage={
                    activeSearchMatch && activeSearchMatch.pageNumber === pageNumber
                      ? activeSearchMatch.matchIndexOnPage
                      : null
                  }
                  onPageMeasured={handlePageMeasured}
                  onPageTextDensityDetected={onPageTextDensityDetected}
                  onOpenThread={onOpenThread}
                  onCreateTextThread={onCreateTextThread}
                  onCreateBoxThread={onCreateBoxThread}
                  onNotify={onNotify}
                  onNavigateInternalLink={handleNavigateInternalLink}
                  registerPageElement={registerPageElement}
                />
              );
            })}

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

const EMPTY_THREADS: HighlightThread[] = [];

PdfViewer.displayName = 'PdfViewer';
