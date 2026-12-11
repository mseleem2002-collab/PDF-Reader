import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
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

export const PdfViewer = React.forwardRef<PdfViewerHandle, PdfViewerProps>(
  (
    {
      pdfDoc,
      scale,
      initialPage = 1,
      selectionMode,
      swipeInputMode,
      threads,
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
    const [visiblePages, setVisiblePages] = useState<Set<number>>(() => {
      const target = Math.max(1, Math.min(pdfDoc.numPages, Math.floor(initialPage) || 1));
      const pages = new Set<number>();
      for (let p = Math.max(1, target - 1); p <= Math.min(pdfDoc.numPages, target + 1); p++) {
        pages.add(p);
      }
      return pages;
    });

    const numPages = pdfDoc.numPages;

    // Clear browser text selection whenever leaving Text mode (e.g. entering Swipe or Box mode)
    useEffect(() => {
      if (selectionMode !== 'text') {
        window.getSelection()?.removeAllRanges();
      }
    }, [selectionMode]);

    // Group threads by page for O(1) lookup per page
    const threadsByPage = useMemo(() => {
      const map = new Map<number, HighlightThread[]>();
      for (const t of threads) {
        const list = map.get(t.pageNumber);
        if (list) list.push(t);
        else map.set(t.pageNumber, [t]);
      }
      return map;
    }, [threads]);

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

    // Observe container width for Fit Width
    useEffect(() => {
      const el = scrollContainerRef.current;
      if (!el) return;
      const reportWidth = () => {
        onContainerWidthChange(el.clientWidth);
      };
      reportWidth();
      const ro = new ResizeObserver(reportWidth);
      ro.observe(el);
      return () => ro.disconnect();
    }, [onContainerWidthChange]);

    // Virtualization: track which pages are near the scroll viewport + detect active page
    const updateVisibilityAndCurrentPage = useCallback(() => {
      const container = scrollContainerRef.current;
      if (!container) return;

      const viewTop = container.scrollTop;
      const viewBottom = viewTop + container.clientHeight;
      const buffer = Math.max(900, container.clientHeight * 1.4);

      const nextVisible = new Set<number>();
      let bestPage = 1;
      let bestOverlap = -1;

      for (let p = 1; p <= numPages; p++) {
        const el = pageElementsRef.current.get(p);
        if (!el) continue;
        const top = el.offsetTop;
        const bottom = top + el.offsetHeight;

        if (bottom >= viewTop - buffer && top <= viewBottom + buffer) {
          nextVisible.add(p);
        }

        const overlap = Math.min(bottom, viewBottom) - Math.max(top, viewTop);
        if (overlap > bestOverlap) {
          bestOverlap = overlap;
          bestPage = p;
        }
      }

      if (nextVisible.size === 0 && numPages > 0) {
        nextVisible.add(bestPage);
      }

      setVisiblePages((prev) => {
        if (prev.size === nextVisible.size) {
          let same = true;
          for (const p of nextVisible) {
            if (!prev.has(p)) {
              same = false;
              break;
            }
          }
          if (same) return prev;
        }
        return nextVisible;
      });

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
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          updateVisibilityAndCurrentPage();
        });
      };

      // Snap cleanly to restored initialPage before calculating visible pages
      const initId = requestAnimationFrame(() => {
        const target = initialRestoreTargetRef.current;
        if (!userScrolledRef.current && target > 1) {
          const pageEl = pageElementsRef.current.get(target);
          if (pageEl) {
            container.scrollTop = Math.max(0, pageEl.offsetTop - 20);
          }
        }
        updateVisibilityAndCurrentPage();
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
    }, [updateVisibilityAndCurrentPage, scale, pdfDoc]);

    useImperativeHandle(
      ref,
      () => ({
        scrollToPage(pageNumber: number) {
          userScrolledRef.current = true;
          const clamped = Math.max(1, Math.min(numPages, pageNumber));
          const pageEl = pageElementsRef.current.get(clamped);
          if (pageEl && scrollContainerRef.current) {
            const targetTop = Math.max(0, pageEl.offsetTop - 20);
            scrollContainerRef.current.scrollTo({
              top: targetTop,
              behavior: 'smooth',
            });
            // Pre-mark nearby pages visible right away so they start rendering immediately
            setVisiblePages((prev) => {
              const next = new Set(prev);
              for (let p = Math.max(1, clamped - 1); p <= Math.min(numPages, clamped + 1); p++) {
                next.add(p);
              }
              return next;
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
      [numPages, onCurrentPageChange]
    );

    const pageNumbers = useMemo(
      () => Array.from({ length: numPages }, (_, i) => i + 1),
      [numPages]
    );

    return (
      <div
        ref={scrollContainerRef}
        id="pdf-scroll-container"
        className="relative flex-1 overflow-auto px-3 py-6 sm:px-6"
      >
        <div className="mx-auto flex flex-col items-center">
          {pageNumbers.map((pageNumber) => {
            const measured = pageSizes.get(pageNumber) ?? defaultPageSize;
            return (
              <PdfPage
                key={pageNumber}
                pdfDoc={pdfDoc}
                pageNumber={pageNumber}
                scale={scale}
                baseWidth={measured.width}
                baseHeight={measured.height}
                isVisible={visiblePages.has(pageNumber)}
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
