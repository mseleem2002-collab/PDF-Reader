import React, { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import {
  getThreadBoundingBox,
  normalizeAndMergeClientRects,
  type PDFDocumentProxy,
} from '../lib/pdf';
import type { HighlightThread, NormalizedRect, SelectionMode } from '../types';
import { PdfPage, type AnchorBox } from './PdfPage';

export interface PdfViewerHandle {
  scrollToPage: (pageNumber: number) => void;
  getAnchorForThread: (thread: HighlightThread) => AnchorBox | null;
  getContainerWidth: () => number;
}

interface PendingTextSelection {
  pageNumber: number;
  selectedText: string;
  rects: NormalizedRect[];
  anchor: AnchorBox;
  buttonX: number;
  buttonY: number;
}

interface PdfViewerProps {
  pdfDoc: PDFDocumentProxy;
  scale: number;
  initialPage?: number;
  selectionMode: SelectionMode;
  threads: HighlightThread[];
  activeThreadId: string | null;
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
  onOpenThread: (thread: HighlightThread, anchor: AnchorBox) => void;
}

export const PdfViewer = React.forwardRef<PdfViewerHandle, PdfViewerProps>(
  (
    {
      pdfDoc,
      scale,
      initialPage = 1,
      selectionMode,
      threads,
      activeThreadId,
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
    const [visiblePages, setVisiblePages] = useState<Set<number>>(() => {
      const target = Math.max(1, Math.min(pdfDoc.numPages, Math.floor(initialPage) || 1));
      const pages = new Set<number>();
      for (let p = Math.max(1, target - 1); p <= Math.min(pdfDoc.numPages, target + 1); p++) {
        pages.add(p);
      }
      return pages;
    });
    const [pendingSelection, setPendingSelection] = useState<PendingTextSelection | null>(null);

    const numPages = pdfDoc.numPages;

    // Clear browser text selection when switching to box mode
    useEffect(() => {
      if (selectionMode === 'box') {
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
        setPendingSelection(null);
        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          updateVisibilityAndCurrentPage();
        });
      };

      // Snap cleanly to restored initialPage before calculating visible pages (even if Fit Width updates scale right after mount)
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

    // Detect text selection on PDF.js text layer and show compact floating "Ask Gemini" button
    const evaluateTextSelection = useCallback(() => {
      if (selectionMode !== 'text') return;

      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        setPendingSelection(null);
        return;
      }

      const selectedText = sel.toString().replace(/\s+/g, ' ').trim();
      if (!selectedText) {
        setPendingSelection(null);
        return;
      }

      const range = sel.getRangeAt(0);
      const startNode =
        range.commonAncestorContainer.nodeType === Node.ELEMENT_NODE
          ? (range.commonAncestorContainer as HTMLElement)
          : range.commonAncestorContainer.parentElement;

      const pageContainer = startNode?.closest('.pdf-page-container') as HTMLDivElement | null;
      if (!pageContainer) {
        setPendingSelection(null);
        return;
      }

      const pageNumberAttr = pageContainer.getAttribute('data-page-number');
      const pageNumber = pageNumberAttr ? parseInt(pageNumberAttr, 10) : NaN;
      if (!Number.isFinite(pageNumber)) {
        setPendingSelection(null);
        return;
      }

      const pageRect = pageContainer.getBoundingClientRect();
      const normalizedRects = normalizeAndMergeClientRects(range.getClientRects(), pageRect);
      if (normalizedRects.length === 0) {
        setPendingSelection(null);
        return;
      }

      const rangeRect = range.getBoundingClientRect();
      const anchor: AnchorBox = {
        left: rangeRect.left,
        top: rangeRect.top,
        right: rangeRect.right,
        bottom: rangeRect.bottom,
        width: rangeRect.width,
        height: rangeRect.height,
      };

      const btnWidth = 128;
      const btnHeight = 36;
      const rawX = rangeRect.left + rangeRect.width / 2 - btnWidth / 2;
      const buttonX = Math.max(12, Math.min(window.innerWidth - btnWidth - 12, rawX));
      const preferAbove = rangeRect.top > 72;
      const buttonY = preferAbove
        ? Math.max(12, rangeRect.top - btnHeight - 10)
        : Math.min(window.innerHeight - btnHeight - 12, rangeRect.bottom + 10);

      setPendingSelection({
        pageNumber,
        selectedText,
        rects: normalizedRects,
        anchor,
        buttonX,
        buttonY,
      });
    }, [selectionMode]);

    useEffect(() => {
      const onPointerUp = () => {
        // Delay slightly so browser finalizes selection range
        window.setTimeout(evaluateTextSelection, 20);
      };
      const onKeyUp = (e: KeyboardEvent) => {
        if (e.shiftKey || e.key === 'Escape') {
          if (e.key === 'Escape') setPendingSelection(null);
          else evaluateTextSelection();
        }
      };

      const container = scrollContainerRef.current;
      container?.addEventListener('mouseup', onPointerUp);
      container?.addEventListener('touchend', onPointerUp);
      window.addEventListener('keyup', onKeyUp);
      return () => {
        container?.removeEventListener('mouseup', onPointerUp);
        container?.removeEventListener('touchend', onPointerUp);
        window.removeEventListener('keyup', onKeyUp);
      };
    }, [evaluateTextSelection]);

    const handleConfirmAskGemini = (e: React.MouseEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (!pendingSelection) return;
      const sel = pendingSelection;
      setPendingSelection(null);
      window.getSelection()?.removeAllRanges();
      onCreateTextThread(sel.pageNumber, sel.selectedText, sel.rects, sel.anchor);
    };

    const pageNumbers = useMemo(
      () => Array.from({ length: numPages }, (_, i) => i + 1),
      [numPages]
    );

    return (
      <div
        ref={scrollContainerRef}
        id="pdf-scroll-container"
        className="relative flex-1 overflow-auto px-3 py-6 sm:px-6"
        onMouseDown={(e) => {
          // Dismiss floating Ask Gemini pill if clicking elsewhere
          const target = e.target as HTMLElement;
          if (!target.closest('#ask-gemini-floating-btn')) {
            setPendingSelection(null);
          }
        }}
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
                selectionMode={selectionMode}
                threads={threadsByPage.get(pageNumber) ?? EMPTY_THREADS}
                activeThreadId={activeThreadId}
                onPageMeasured={handlePageMeasured}
                onOpenThread={onOpenThread}
                onCreateBoxThread={onCreateBoxThread}
                registerPageElement={registerPageElement}
              />
            );
          })}
        </div>

        {/* Floating "Ask Gemini" Action Button for Text Selection */}
        {selectionMode === 'text' && pendingSelection && (
          <button
            id="ask-gemini-floating-btn"
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleConfirmAskGemini}
            className="animate-popup-in fixed z-50 flex items-center gap-1.5 rounded-full bg-[#0f766e] px-3.5 py-2 text-xs font-semibold text-white shadow-[0_10px_28px_rgba(15,23,42,0.28)] ring-1 ring-white/20 transition-colors hover:bg-[#0d645d] active:scale-[0.98]"
            style={{
              left: `${pendingSelection.buttonX}px`,
              top: `${pendingSelection.buttonY}px`,
            }}
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>Ask Gemini</span>
          </button>
        )}
      </div>
    );
  }
);

const EMPTY_THREADS: HighlightThread[] = [];

PdfViewer.displayName = 'PdfViewer';
