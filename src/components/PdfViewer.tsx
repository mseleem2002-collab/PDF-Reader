import React, {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { detectTouchDevice } from '../lib/device';
import { getThreadBoundingBox, type PDFDocumentProxy } from '../lib/pdf';
import type { HighlightThread, NormalizedRect, SelectionMode, SwipeInputMode } from '../types';
import { PdfPage, type AnchorBox } from './PdfPage';
import { SelectionActionBar } from './SelectionActionBar';

export interface PdfViewerHandle {
  scrollToPage: (pageNumber: number) => void;
  getAnchorForThread: (thread: HighlightThread) => AnchorBox | null;
  getContainerWidth: () => number;
}

interface PdfViewerProps {
  pdfDoc: PDFDocumentProxy;
  scale: number;
  initialPage?: number;
  selectionMode: SelectionMode;
  swipeInputMode: SwipeInputMode;
  threads: HighlightThread[];
  hideAllHighlights: boolean;
  activeThreadId: string | null;
  pendingThreadIds: ReadonlySet<string>;
  unreadThreadIds: ReadonlySet<string>;
  defaultPageSize: { width: number; height: number };
  onCurrentPageChange: (page: number) => void;
  onContainerWidthChange: (width: number) => void;
  onCreateTextThread: (
    pageNumber: number,
    selectedText: string,
    rects: NormalizedRect[],
    anchor: AnchorBox
  ) => void;
  onCreateBoxThread: (
    pageNumber: number,
    box: NormalizedRect,
    cropDataUrl: string,
    anchor: AnchorBox
  ) => void;
  onOpenThread: (
    thread: HighlightThread,
    anchor: AnchorBox,
    overlappingThreads?: HighlightThread[]
  ) => void;
}

const PAGE_MARGIN_BOTTOM = 20; // matches `mb-5` on PdfPage
const SCROLL_TOP_PADDING = 24; // matches `py-6`

interface PageLayoutMetrics {
  tops: Float64Array;
  heights: Float64Array;
  totalHeight: number;
}

/**
 * O(log N) binary search to find the 1-indexed page containing `y` inside the scroll container.
 * Eliminates O(N) DOM layout reads on 1,700+ page textbooks during rapid scrolling.
 */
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
      threads,
      hideAllHighlights,
      activeThreadId,
      pendingThreadIds,
      unreadThreadIds,
      defaultPageSize,
      onCurrentPageChange,
      onContainerWidthChange,
      onCreateTextThread,
      onCreateBoxThread,
      onOpenThread,
    },
    ref
  ) => {
    const scrollContainerRef = useRef<HTMLDivElement | null>(null);
    const pageElementsRef = useRef<Map<number, HTMLDivElement>>(new Map());
    const userScrolledRef = useRef(false);
    const initialRestoreTargetRef = useRef<number>(
      Math.max(1, Math.min(pdfDoc.numPages, Math.floor(initialPage) || 1))
    );

    const [pageSizes, setPageSizes] = useState<Map<number, { width: number; height: number }>>(
      () => new Map()
    );
    const [activePage, setActivePage] = useState<number>(() =>
      Math.max(1, Math.min(pdfDoc.numPages, Math.floor(initialPage) || 1))
    );
    const [isTouchDevice] = useState<boolean>(() => detectTouchDevice());

    const numPages = pdfDoc.numPages;

    // Strict window virtualization: mount ONLY visiblePages ± 1 on touch/iPad, ± 2 on desktop
    const windowRadius = isTouchDevice ? 1 : 2;

    // Precompute cumulative page top offsets in O(N) typed arrays (only recomputes on zoom/resize, never on scroll)
    const layoutMetrics = useMemo<PageLayoutMetrics>(() => {
      const tops = new Float64Array(numPages);
      const heights = new Float64Array(numPages);
      let cursor = SCROLL_TOP_PADDING;
      const defaultH = Math.max(1, Math.round(defaultPageSize.height * scale));

      for (let i = 0; i < numPages; i++) {
        const measured = pageSizes.get(i + 1);
        const h = measured ? Math.max(1, Math.round(measured.height * scale)) : defaultH;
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

    // Preserve exact reading page & fractional scroll position whenever scale changes
    // (zoom in/out, opening/closing/resizing the docked right sidebar in Fit Width mode)
    useLayoutEffect(() => {
      const prev = prevLayoutRef.current;
      prevLayoutRef.current = { scale, metrics: layoutMetrics };
      layoutMetricsRef.current = layoutMetrics;

      if (Math.abs(prev.scale - scale) < 1e-6) return;
      const container = scrollContainerRef.current;
      if (!container || numPages <= 0) return;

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

      isAdjustingScaleRef.current = true;
      container.scrollTop = nextScrollTop;
      const clearId = requestAnimationFrame(() => {
        isAdjustingScaleRef.current = false;
      });
      return () => {
        cancelAnimationFrame(clearId);
        isAdjustingScaleRef.current = false;
      };
    }, [scale, layoutMetrics, numPages]);

    // Clear browser text selection whenever leaving Text mode
    useEffect(() => {
      if (selectionMode !== 'text') {
        window.getSelection()?.removeAllRanges();
      }
    }, [selectionMode]);

    // Pre-index visible highlights by pageNumber in a memoized Map for O(1) lookup per mounted page.
    // Level 1 (hideAllHighlights) hides all overlays visually; Level 2 (t.isHidden) keeps individual
    // hidden highlights hidden even when the global toggle is ON.
    const threadsByPage = useMemo(() => {
      const map = new Map<number, HighlightThread[]>();
      if (hideAllHighlights) return map;
      for (const t of threads) {
        if (t.isHidden) continue;
        const list = map.get(t.pageNumber);
        if (list) list.push(t);
        else map.set(t.pageNumber, [t]);
      }
      return map;
    }, [threads, hideAllHighlights]);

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

    // Observe container width for Fit Width (rAF-throttled so sidebar resize stays silky smooth)
    useEffect(() => {
      const el = scrollContainerRef.current;
      if (!el) return;
      let rafId = 0;
      const reportWidth = () => {
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          onContainerWidthChange(el.clientWidth);
        });
      };
      onContainerWidthChange(el.clientWidth);
      const ro = new ResizeObserver(reportWidth);
      ro.observe(el);
      return () => {
        if (rafId) cancelAnimationFrame(rafId);
        ro.disconnect();
      };
    }, [onContainerWidthChange]);

    // O(log N) scroll-position tracker (zero DOM offsetTop loops across 1,700+ pages!)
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
    }, [numPages, onCurrentPageChange]);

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

      // Snap cleanly to restored initialPage using precomputed O(1) offset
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
    }, [updateActivePageFromScroll, pdfDoc, numPages]);

    useImperativeHandle(
      ref,
      () => ({
        scrollToPage(pageNumber: number) {
          userScrolledRef.current = true;
          const clamped = Math.max(1, Math.min(numPages, pageNumber));
          const container = scrollContainerRef.current;
          if (container) {
            const targetTop = Math.max(
              0,
              (layoutMetricsRef.current.tops[clamped - 1] ?? SCROLL_TOP_PADDING) -
                SCROLL_TOP_PADDING
            );
            // Jump instantly for huge page leaps (> 8 pages) so 1,700-page jumps never lag mid-animation
            const isLargeJump = Math.abs(clamped - activePage) > 8;
            container.scrollTo({
              top: targetTop,
              behavior: isLargeJump ? 'auto' : 'smooth',
            });
            setActivePage(clamped);
            onCurrentPageChange(clamped);
          }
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
      }),
      [numPages, activePage, onCurrentPageChange]
    );

    // Only mount pages inside [startPage..endPage] (3 pages on touch/iPad, 5 pages on desktop!)
    const startPage = Math.max(1, activePage - windowRadius);
    const endPage = Math.min(numPages, activePage + windowRadius);

    const mountedPages = useMemo(() => {
      const list: number[] = [];
      for (let p = startPage; p <= endPage; p++) {
        list.push(p);
      }
      return list;
    }, [startPage, endPage]);

    // Fixed-height virtual spacers represent all off-screen pages in O(1) DOM nodes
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
      <div
        ref={scrollContainerRef}
        id="pdf-scroll-container"
        data-total-pages={numPages}
        data-mounted-pages={mountedPages.length}
        className="relative flex-1 overflow-auto px-3 py-6 sm:px-6"
      >
        <div className="mx-auto flex flex-col items-center">
          {/* Lightweight top virtual placeholder for pages 1..(startPage-1) */}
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
                threads={threadsByPage.get(pageNumber) ?? EMPTY_THREADS}
                activeThreadId={activeThreadId}
                pendingThreadIds={pendingThreadIds}
                unreadThreadIds={unreadThreadIds}
                onPageMeasured={handlePageMeasured}
                onOpenThread={onOpenThread}
                onCreateTextThread={onCreateTextThread}
                onCreateBoxThread={onCreateBoxThread}
                registerPageElement={registerPageElement}
              />
            );
          })}

          {/* Lightweight bottom virtual placeholder for pages (endPage+1)..numPages */}
          {bottomSpacerHeight > 0 && (
            <div
              aria-hidden="true"
              data-virtual-spacer="bottom"
              style={{ height: `${bottomSpacerHeight}px`, width: '1px', flexShrink: 0 }}
            />
          )}
        </div>

        {/* Isolated child component so selection handle drags NEVER re-render PdfViewer or PdfPage */}
        <SelectionActionBar
          selectionMode={selectionMode}
          scrollContainerRef={scrollContainerRef}
          onCreateTextThread={onCreateTextThread}
        />
      </div>
    );
  }
);

const EMPTY_THREADS: HighlightThread[] = [];

PdfViewer.displayName = 'PdfViewer';
