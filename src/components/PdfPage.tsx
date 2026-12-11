import React, { useEffect, useMemo, useRef, useState } from 'react';
import { MessageSquare, Sparkles } from 'lucide-react';
import { pdfjsLib, cropCanvasRegion, getThreadBoundingBox, type PDFDocumentProxy } from '../lib/pdf';
import type { HighlightThread, NormalizedRect, SelectionMode } from '../types';

export interface AnchorBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

interface PdfPageProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  baseWidth: number;
  baseHeight: number;
  isVisible: boolean;
  selectionMode: SelectionMode;
  threads: HighlightThread[];
  activeThreadId: string | null;
  onPageMeasured: (pageNumber: number, width: number, height: number) => void;
  onOpenThread: (
    thread: HighlightThread,
    anchor: AnchorBox,
    overlappingThreads?: HighlightThread[]
  ) => void;
  onCreateBoxThread: (
    pageNumber: number,
    box: NormalizedRect,
    cropDataUrl: string,
    anchor: AnchorBox
  ) => void;
  registerPageElement: (pageNumber: number, el: HTMLDivElement | null) => void;
}

interface DraftBox {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

function getThreadRects(thread: HighlightThread): NormalizedRect[] {
  if (thread.type === 'box' && thread.box) return [thread.box];
  return thread.rects;
}

function computeThreadArea(thread: HighlightThread): number {
  const rects = getThreadRects(thread);
  if (rects.length === 0) return 1;
  const total = rects.reduce((sum, r) => sum + r.width * r.height, 0);
  return Math.max(0.000001, total);
}

function rectsIntersect(a: NormalizedRect, b: NormalizedRect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function threadsOverlap(a: HighlightThread, b: HighlightThread): boolean {
  const ra = getThreadRects(a);
  const rb = getThreadRects(b);
  for (const r1 of ra) {
    for (const r2 of rb) {
      if (rectsIntersect(r1, r2)) return true;
    }
  }
  return false;
}

function pointHitsThread(
  thread: HighlightThread,
  nx: number,
  ny: number,
  tolX: number,
  tolY: number
): boolean {
  for (const r of getThreadRects(thread)) {
    if (
      nx >= r.x - tolX &&
      nx <= r.x + r.width + tolX &&
      ny >= r.y - tolY &&
      ny <= r.y + r.height + tolY
    ) {
      return true;
    }
  }
  return false;
}

export const PdfPage: React.FC<PdfPageProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    scale,
    baseWidth,
    baseHeight,
    isVisible,
    selectionMode,
    threads,
    activeThreadId,
    onPageMeasured,
    onOpenThread,
    onCreateBoxThread,
    registerPageElement,
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const [isRendered, setIsRendered] = useState(false);
    const [draftBox, setDraftBox] = useState<DraftBox | null>(null);

    const displayWidth = Math.max(1, Math.round(baseWidth * scale));
    const displayHeight = Math.max(1, Math.round(baseHeight * scale));

    // Precompute render order (largest area first -> smallest nested highlight paints on top)
    // and identify overlapping/nested threads for subtle visual distinction.
    const { sortedForRender, overlappingIds, areaById } = useMemo(() => {
      const areaMap = new Map<string, number>();
      for (const t of threads) {
        areaMap.set(t.id, computeThreadArea(t));
      }

      const overlapSet = new Set<string>();
      for (let i = 0; i < threads.length; i++) {
        for (let j = i + 1; j < threads.length; j++) {
          if (threadsOverlap(threads[i], threads[j])) {
            overlapSet.add(threads[i].id);
            overlapSet.add(threads[j].id);
          }
        }
      }

      // Largest area first, oldest first on ties -> smaller/newer nested highlights paint on top
      const ordered = [...threads].sort((a, b) => {
        const diff = (areaMap.get(b.id) ?? 0) - (areaMap.get(a.id) ?? 0);
        if (Math.abs(diff) > 1e-7) return diff;
        return a.createdAt - b.createdAt;
      });

      return { sortedForRender: ordered, overlappingIds: overlapSet, areaById: areaMap };
    }, [threads]);

    useEffect(() => {
      registerPageElement(pageNumber, containerRef.current);
      return () => registerPageElement(pageNumber, null);
    }, [pageNumber, registerPageElement]);

    // Render canvas + PDF.js TextLayer only when page is within viewport/buffer
    useEffect(() => {
      if (!isVisible) {
        const canvas = canvasRef.current;
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        if (textLayerRef.current) {
          textLayerRef.current.innerHTML = '';
        }
        return;
      }

      let cancelled = false;
      let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
      let textLayerInstance: { cancel: () => void; render: () => Promise<unknown> } | null = null;

      async function renderPage() {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const baseViewport = page.getViewport({ scale: 1 });
          if (
            Math.abs(baseViewport.width - baseWidth) > 1 ||
            Math.abs(baseViewport.height - baseHeight) > 1
          ) {
            onPageMeasured(pageNumber, baseViewport.width, baseViewport.height);
          }

          const viewport = page.getViewport({ scale });
          const canvas = canvasRef.current;
          if (!canvas || cancelled) return;

          const outputScale = Math.min(window.devicePixelRatio || 1, 2);
          canvas.width = Math.floor(viewport.width * outputScale);
          canvas.height = Math.floor(viewport.height * outputScale);
          canvas.style.width = `${Math.floor(viewport.width)}px`;
          canvas.style.height = `${Math.floor(viewport.height)}px`;

          const transform =
            outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

          renderTask = page.render({
            canvas,
            viewport,
            transform,
          });

          await renderTask.promise;
          if (cancelled) return;

          setIsRendered(true);

          // Render selectable TextLayer over the canvas
          const textDiv = textLayerRef.current;
          if (textDiv && !cancelled) {
            textDiv.innerHTML = '';
            textDiv.style.setProperty('--total-scale-factor', String(scale));
            const textContent = await page.getTextContent();
            if (cancelled) return;

            textLayerInstance = new pdfjsLib.TextLayer({
              textContentSource: textContent,
              container: textDiv,
              viewport,
            });
            await textLayerInstance.render();
          }
        } catch (err: unknown) {
          const name =
            err && typeof err === 'object' && 'name' in err
              ? (err as { name?: string }).name
              : '';
          if (name !== 'RenderingCancelledException' && !cancelled) {
            console.error(`Failed rendering PDF page ${pageNumber}:`, err);
          }
        }
      }

      void renderPage();

      return () => {
        cancelled = true;
        if (renderTask) {
          try {
            renderTask.cancel();
          } catch {
            // ignore
          }
        }
        if (textLayerInstance) {
          try {
            textLayerInstance.cancel();
          } catch {
            // ignore
          }
        }
      };
    }, [pdfDoc, pageNumber, scale, isVisible, baseWidth, baseHeight, onPageMeasured]);

    const computeAnchorFromNormalized = (rect: NormalizedRect): AnchorBox => {
      const pageEl = containerRef.current;
      if (!pageEl) {
        return { left: 100, top: 100, right: 200, bottom: 140, width: 100, height: 40 };
      }
      const pr = pageEl.getBoundingClientRect();
      const left = pr.left + rect.x * pr.width;
      const top = pr.top + rect.y * pr.height;
      const width = rect.width * pr.width;
      const height = rect.height * pr.height;
      return {
        left,
        top,
        right: left + width,
        bottom: top + height,
        width,
        height,
      };
    };

    // Page-level hit-testing (Text mode only) so highlight overlays stay pointer-events: none
    // and users can freely select text inside any existing highlight.
    const handlePageClick = (e: React.MouseEvent<HTMLDivElement>) => {
      if (selectionMode !== 'text' || threads.length === 0) return;

      // Ignore clicks on message-count badges (they handle their own clicks directly)
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-thread-badge]')) return;

      // Ignore clicks when text is actively selected so sub-phrase selection never hijacks into popup
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        return;
      }

      const el = containerRef.current;
      if (!el) return;
      const pr = el.getBoundingClientRect();
      if (pr.width <= 0 || pr.height <= 0) return;

      const nx = (e.clientX - pr.left) / pr.width;
      const ny = (e.clientY - pr.top) / pr.height;
      const tolX = 4 / pr.width;
      const tolY = 4 / pr.height;

      const matches = threads.filter((t) => pointHitsThread(t, nx, ny, tolX, tolY));
      if (matches.length === 0) return;

      // Sort by smallest total highlight area first; tie-break by most recently created
      matches.sort((a, b) => {
        const diff = (areaById.get(a.id) ?? 1) - (areaById.get(b.id) ?? 1);
        if (Math.abs(diff) > 1e-7) return diff;
        return b.createdAt - a.createdAt;
      });

      const primary = matches[0];
      const bbox = getThreadBoundingBox(primary.rects, primary.box);
      if (bbox) {
        onOpenThread(primary, computeAnchorFromNormalized(bbox), matches);
      }
    };

    const handleBadgeClick = (e: React.MouseEvent, thread: HighlightThread) => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        return;
      }
      e.stopPropagation();
      const bbox = getThreadBoundingBox(thread.rects, thread.box);
      if (!bbox) return;

      // Include any overlapping threads alongside the clicked badge's thread (clicked thread first)
      const overlapping = threads
        .filter((t) => t.id === thread.id || threadsOverlap(thread, t))
        .sort((a, b) => {
          if (a.id === thread.id) return -1;
          if (b.id === thread.id) return 1;
          const diff = (areaById.get(a.id) ?? 1) - (areaById.get(b.id) ?? 1);
          return Math.abs(diff) > 1e-7 ? diff : b.createdAt - a.createdAt;
        });

      onOpenThread(
        thread,
        computeAnchorFromNormalized(bbox),
        overlapping.length > 1 ? overlapping : undefined
      );
    };

    // Box / Region Selection Pointer Handlers
    const handleBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (selectionMode !== 'box' || e.button !== 0) return;
      const el = containerRef.current;
      if (!el) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      setDraftBox({ startX: x, startY: y, currX: x, currY: y });
    };

    const handleBoxPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draftBox) return;
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      setDraftBox((prev) => (prev ? { ...prev, currX: x, currY: y } : null));
    };

    const handleBoxPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draftBox) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      const el = containerRef.current;
      const canvas = canvasRef.current;
      const finished = draftBox;
      setDraftBox(null);

      if (!el || !canvas || canvas.width === 0 || canvas.height === 0) return;
      const rect = el.getBoundingClientRect();
      const x1 = Math.min(finished.startX, finished.currX);
      const y1 = Math.min(finished.startY, finished.currY);
      const w = Math.abs(finished.currX - finished.startX);
      const h = Math.abs(finished.currY - finished.startY);

      if (w < 14 || h < 14 || rect.width <= 0 || rect.height <= 0) return;

      const normalizedBox: NormalizedRect = {
        x: Math.max(0, Math.min(1, x1 / rect.width)),
        y: Math.max(0, Math.min(1, y1 / rect.height)),
        width: Math.max(0.005, Math.min(1 - x1 / rect.width, w / rect.width)),
        height: Math.max(0.005, Math.min(1 - y1 / rect.height, h / rect.height)),
      };

      const cropDataUrl = cropCanvasRegion(canvas, normalizedBox, 1024, 0.8);
      if (!cropDataUrl) return;

      onCreateBoxThread(
        pageNumber,
        normalizedBox,
        cropDataUrl,
        computeAnchorFromNormalized(normalizedBox)
      );
    };

    return (
      <div
        ref={containerRef}
        data-page-number={pageNumber}
        onClick={handlePageClick}
        className={`pdf-page-container relative mx-auto mb-5 select-none overflow-hidden rounded-[4px] bg-white shadow-[0_2px_12px_rgba(15,23,42,0.10)] ring-1 ring-black/8 dark:shadow-[0_4px_20px_rgba(0,0,0,0.45)] dark:ring-white/10 ${
          selectionMode === 'box' ? 'box-mode-active' : ''
        }`}
        style={{
          width: `${displayWidth}px`,
          height: `${displayHeight}px`,
        }}
      >
        {/* Subtle page placeholder before render */}
        {(!isVisible || !isRendered) && (
          <div className="absolute inset-0 flex items-center justify-center bg-[#faf9f6] text-xs font-medium text-neutral-400">
            Page {pageNumber}
          </div>
        )}

        {/* PDF Canvas */}
        <canvas
          ref={canvasRef}
          className="block select-none"
          style={{ width: `${displayWidth}px`, height: `${displayHeight}px` }}
        />

        {/* PDF.js Text Layer */}
        <div
          ref={textLayerRef}
          className="textLayer"
          style={{ '--total-scale-factor': scale } as React.CSSProperties}
        />

        {/* Saved Highlights & Boxes Overlay (pointer-events-none so nested selection works freely!) */}
        <div className="pointer-events-none absolute inset-0 z-20">
          {sortedForRender.map((thread) => {
            const isActive = thread.id === activeThreadId;
            const isOverlapping = overlappingIds.has(thread.id);
            const bbox = getThreadBoundingBox(thread.rects, thread.box);
            const msgCount = thread.messages.length;

            return (
              <React.Fragment key={thread.id}>
                {thread.type === 'text' &&
                  thread.rects.map((r, idx) => (
                    <div
                      key={`${thread.id}-r-${idx}`}
                      data-thread-id={thread.id}
                      data-overlapping={isOverlapping ? 'true' : undefined}
                      className="pointer-events-none absolute rounded-[2px] transition-colors duration-150"
                      style={{
                        left: `${r.x * 100}%`,
                        top: `${r.y * 100}%`,
                        width: `${r.width * 100}%`,
                        height: `${r.height * 100}%`,
                        backgroundColor: isActive
                          ? 'var(--highlight-bg-active)'
                          : 'var(--highlight-bg)',
                        mixBlendMode: 'multiply',
                        borderBottom: isActive
                          ? '2px solid rgba(15, 118, 110, 0.95)'
                          : isOverlapping
                            ? '2px solid rgba(15, 118, 110, 0.55)'
                            : 'none',
                        boxShadow: isActive ? '0 0 0 1.5px rgba(15, 118, 110, 0.75)' : 'none',
                      }}
                    />
                  ))}

                {thread.type === 'box' && thread.box && (
                  <div
                    data-thread-id={thread.id}
                    data-overlapping={isOverlapping ? 'true' : undefined}
                    className="pointer-events-none absolute rounded-[4px] border-2 transition-all duration-150"
                    style={{
                      left: `${thread.box.x * 100}%`,
                      top: `${thread.box.y * 100}%`,
                      width: `${thread.box.width * 100}%`,
                      height: `${thread.box.height * 100}%`,
                      backgroundColor: isActive ? 'var(--box-bg-active)' : 'var(--box-bg)',
                      borderColor: 'var(--box-border)',
                      borderStyle: isActive ? 'solid' : 'dashed',
                      boxShadow: isActive ? '0 0 0 1.5px rgba(15, 118, 110, 0.55)' : 'none',
                    }}
                  />
                )}

                {/* Subtle clickable message count badge anchored at top-right of highlight/box */}
                {bbox && (
                  <button
                    type="button"
                    data-thread-badge={thread.id}
                    title={
                      msgCount > 0
                        ? `Open conversation (${msgCount} message${msgCount === 1 ? '' : 's'})`
                        : 'Open Gemini note'
                    }
                    onClick={(e) => handleBadgeClick(e, thread)}
                    className={`pointer-events-auto absolute z-30 flex items-center gap-0.5 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none shadow-sm transition-transform hover:scale-110 ${
                      isActive
                        ? 'bg-[#0f766e] text-white ring-2 ring-white dark:ring-neutral-900'
                        : 'bg-[#171b20]/85 text-white hover:bg-[#0f766e]'
                    }`}
                    style={{
                      left: `${Math.min(97, (bbox.x + bbox.width) * 100)}%`,
                      top: `${Math.max(0.5, bbox.y * 100)}%`,
                      transform: 'translate(-40%, -55%)',
                    }}
                  >
                    {msgCount > 0 ? (
                      <>
                        <MessageSquare className="h-2.5 w-2.5" />
                        <span>{msgCount}</span>
                      </>
                    ) : (
                      <Sparkles className="h-2.5 w-2.5" />
                    )}
                  </button>
                )}
              </React.Fragment>
            );
          })}
        </div>

        {/* Box / Region Capture Surface */}
        {selectionMode === 'box' && (
          <div
            data-box-capture-page={pageNumber}
            onPointerDown={handleBoxPointerDown}
            onPointerMove={handleBoxPointerMove}
            onPointerUp={handleBoxPointerUp}
            onPointerCancel={() => setDraftBox(null)}
            className="absolute inset-0 z-30 cursor-crosshair touch-none"
          >
            {draftBox && (
              <div
                className="pointer-events-none absolute rounded-[3px] border-2 border-[#0f766e] bg-[#0f766e]/15"
                style={{
                  left: `${Math.min(draftBox.startX, draftBox.currX)}px`,
                  top: `${Math.min(draftBox.startY, draftBox.currY)}px`,
                  width: `${Math.abs(draftBox.currX - draftBox.startX)}px`,
                  height: `${Math.abs(draftBox.currY - draftBox.startY)}px`,
                }}
              />
            )}
          </div>
        )}

        {/* Subtle page number watermark in bottom-right corner */}
        <div className="pointer-events-none absolute right-2 bottom-1.5 z-10 rounded bg-black/5 px-1.5 py-0.5 font-mono-code text-[10px] text-neutral-500">
          {pageNumber}
        </div>
      </div>
    );
  }
);

PdfPage.displayName = 'PdfPage';
