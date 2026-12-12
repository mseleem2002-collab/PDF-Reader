import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, MessageSquare, Sparkles } from 'lucide-react';
import { detectTouchDevice } from '../lib/device';
import {
  computeHighlightHierarchy,
  getDepthColorToken,
  pointHitsThread,
  sortOverlappingThreadsForSwitcher,
  threadsOverlap,
  type HighlightHierarchyNode,
} from '../lib/hierarchy';
import {
  pdfjsLib,
  cropCanvasRegion,
  getThreadBoundingBox,
  type PDFDocumentProxy,
} from '../lib/pdf';
import {
  assembleWordsText,
  extractWordBoxesFromTextContent,
  extractWordBoxesFromTextLayer,
  findNearestWordIndex,
  mergeWordBoxesToLineRects,
  type PageWordBox,
} from '../lib/wordBoxes';
import type { HighlightThread, NormalizedRect, SelectionMode, SwipeInputMode } from '../types';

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
  mountTextLayer: boolean;
  selectionMode: SelectionMode;
  swipeInputMode: SwipeInputMode;
  threads: HighlightThread[];
  activeThreadId: string | null;
  pendingThreadIds: ReadonlySet<string>;
  unreadThreadIds: ReadonlySet<string>;
  onPageMeasured: (pageNumber: number, width: number, height: number) => void;
  onOpenThread: (
    thread: HighlightThread,
    anchor: AnchorBox,
    overlappingThreads?: HighlightThread[]
  ) => void;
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
  registerPageElement: (pageNumber: number, el: HTMLDivElement | null) => void;
}

interface DraftBox {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

interface SwipeSession {
  pointerId: number;
  pointerType: string;
  startClientX: number;
  startClientY: number;
  startWordIdx: number;
  currentWordIdx: number;
  moved: boolean;
  captureEl: HTMLElement | null;
  rafId: number;
  pendingNx: number;
  pendingNy: number;
  hasPendingPoint: boolean;
}

interface TouchWithType extends Touch {
  touchType?: string;
}

function hasStylusTouch(touches: TouchList | null | undefined): boolean {
  if (!touches || touches.length === 0) return false;
  for (let i = 0; i < touches.length; i++) {
    const t = touches[i] as TouchWithType;
    if (t.touchType === 'stylus') return true;
  }
  return false;
}

function renderSwipePreviewIntoElement(
  previewEl: HTMLDivElement | null,
  rects: readonly NormalizedRect[]
): void {
  if (!previewEl) return;
  while (previewEl.childNodes.length > rects.length) {
    previewEl.lastChild?.remove();
  }
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    let node = previewEl.children[i] as HTMLDivElement | undefined;
    if (!node) {
      node = document.createElement('div');
      node.setAttribute('data-swipe-preview-rect', 'true');
      node.style.position = 'absolute';
      node.style.pointerEvents = 'none';
      node.style.borderRadius = '3px';
      node.style.backgroundColor = 'rgba(250, 204, 21, 0.36)';
      node.style.borderBottom = '2px solid #d97706';
      previewEl.appendChild(node);
    }
    node.style.left = `${r.x * 100}%`;
    node.style.top = `${r.y * 100}%`;
    node.style.width = `${r.width * 100}%`;
    node.style.height = `${r.height * 100}%`;
  }
}

interface HighlightOverlaysLayerProps {
  sortedForRender: HighlightThread[];
  pageHierarchy: Map<string, HighlightHierarchyNode>;
  overlappingIds: Set<string>;
  activeThreadId: string | null;
  pendingThreadIds: ReadonlySet<string>;
  unreadThreadIds: ReadonlySet<string>;
  onBadgeClick: (e: React.MouseEvent, thread: HighlightThread) => void;
}

/**
 * Memoized highlight overlay layer. Uses lightweight translucent rgba fills + crisp 2px level
 * underlines (no expensive `mix-blend-mode: multiply` compositing) for smooth iPadOS Safari repaints.
 */
const HighlightOverlaysLayer: React.FC<HighlightOverlaysLayerProps> = React.memo(
  ({
    sortedForRender,
    pageHierarchy,
    overlappingIds,
    activeThreadId,
    pendingThreadIds,
    unreadThreadIds,
    onBadgeClick,
  }) => {
    if (sortedForRender.length === 0) return null;

    return (
      <div className="pointer-events-none absolute inset-0 z-[28]">
        {sortedForRender.map((thread) => {
          const isActive = thread.id === activeThreadId;
          const isOverlapping = overlappingIds.has(thread.id);
          const isPending = pendingThreadIds.has(thread.id);
          const isUnread = unreadThreadIds.has(thread.id);
          const node = pageHierarchy.get(thread.id);
          const depth = node?.depth ?? 0;
          const color = node?.color ?? getDepthColorToken(depth);
          const bbox = getThreadBoundingBox(thread.rects, thread.box);
          const msgCount = thread.messages.length;

          return (
            <React.Fragment key={thread.id}>
              {thread.type === 'text' &&
                thread.rects.map((r, idx) => (
                  <div
                    key={`${thread.id}-r-${idx}`}
                    data-thread-id={thread.id}
                    data-highlight-depth={depth}
                    data-highlight-color={color.name}
                    data-overlapping={isOverlapping ? 'true' : undefined}
                    data-pending={isPending ? 'true' : undefined}
                    className={`pointer-events-none absolute transition-colors duration-150 ${
                      depth >= 1 ? 'rounded-[3px]' : 'rounded-[2px]'
                    } ${isPending ? 'animate-highlight-pulse' : ''}`}
                    style={{
                      left: `${r.x * 100}%`,
                      top: `${r.y * 100}%`,
                      width: `${r.width * 100}%`,
                      height: `${r.height * 100}%`,
                      backgroundColor: isActive ? color.activeFill : color.fill,
                      borderBottom:
                        depth >= 1 || isActive ? `2px solid ${color.accent}` : 'none',
                      boxShadow: isActive ? `0 0 0 2px ${color.accent}` : 'none',
                    }}
                  />
                ))}

              {thread.type === 'box' && thread.box && (
                <div
                  data-thread-id={thread.id}
                  data-highlight-depth={depth}
                  data-highlight-color={color.name}
                  data-overlapping={isOverlapping ? 'true' : undefined}
                  data-pending={isPending ? 'true' : undefined}
                  className={`pointer-events-none absolute rounded-[4px] border-2 transition-all duration-150 ${
                    isPending ? 'animate-highlight-pulse' : ''
                  }`}
                  style={{
                    left: `${thread.box.x * 100}%`,
                    top: `${thread.box.y * 100}%`,
                    width: `${thread.box.width * 100}%`,
                    height: `${thread.box.height * 100}%`,
                    backgroundColor: isActive ? color.boxActiveFill : color.boxFill,
                    borderColor: color.accent,
                    borderStyle: isActive || depth >= 1 ? 'solid' : 'dashed',
                    boxShadow: isActive ? `0 0 0 2px ${color.accent}` : 'none',
                  }}
                />
              )}

              {/* Subtle clickable message count / status badge anchored at top-right of highlight/box */}
              {bbox && (
                <button
                  type="button"
                  data-thread-badge={thread.id}
                  data-highlight-depth={depth}
                  title={
                    isPending
                      ? 'Gemini is generating a reply…'
                      : isUnread
                        ? `New reply ready (${msgCount} message${msgCount === 1 ? '' : 's'})`
                        : msgCount > 0
                          ? `Open conversation (${msgCount} message${msgCount === 1 ? '' : 's'})`
                          : 'Open Gemini note'
                  }
                  onClick={(e) => onBadgeClick(e, thread)}
                  className={`pointer-events-auto absolute z-30 flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white shadow-sm transition-transform hover:scale-110 ${
                    isActive ? 'ring-2 ring-white dark:ring-neutral-900' : ''
                  }`}
                  style={{
                    left: `${Math.min(97, (bbox.x + bbox.width) * 100)}%`,
                    top: `${Math.max(0.5, bbox.y * 100)}%`,
                    transform: 'translate(-40%, -55%)',
                    backgroundColor: isActive ? color.accent : 'rgba(23, 27, 32, 0.88)',
                  }}
                >
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ backgroundColor: isActive ? '#ffffff' : color.accent }}
                  />
                  {isPending ? (
                    <Loader2 className="h-2.5 w-2.5 animate-spin" />
                  ) : msgCount > 0 ? (
                    <>
                      <MessageSquare className="h-2.5 w-2.5" />
                      <span>{msgCount}</span>
                    </>
                  ) : (
                    <Sparkles className="h-2.5 w-2.5" />
                  )}
                  {isUnread && !isPending && (
                    <span
                      data-unread-dot={thread.id}
                      className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-teal-400 ring-2 ring-white dark:ring-neutral-900"
                      aria-label="Unread reply"
                    />
                  )}
                </button>
              )}
            </React.Fragment>
          );
        })}
      </div>
    );
  }
);

HighlightOverlaysLayer.displayName = 'HighlightOverlaysLayer';

export const PdfPage: React.FC<PdfPageProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    scale,
    baseWidth,
    baseHeight,
    isVisible,
    mountTextLayer,
    selectionMode,
    swipeInputMode,
    threads,
    activeThreadId,
    pendingThreadIds,
    unreadThreadIds,
    onPageMeasured,
    onOpenThread,
    onCreateTextThread,
    onCreateBoxThread,
    registerPageElement,
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const swipePreviewRef = useRef<HTMLDivElement | null>(null);

    const wordBoxesRef = useRef<PageWordBox[]>([]);
    const swipeSessionRef = useRef<SwipeSession | null>(null);
    const lastSwipeEndAtRef = useRef<number>(0);
    const boxDraggingRef = useRef<boolean>(false);
    const draftBoxRef = useRef<DraftBox | null>(null);

    const [isRendered, setIsRendered] = useState(false);
    const [draftBox, setDraftBox] = useState<DraftBox | null>(null);

    const displayWidth = Math.max(1, Math.round(baseWidth * scale));
    const displayHeight = Math.max(1, Math.round(baseHeight * scale));

    // Deterministic per-page nesting hierarchy, depth colors, and ascending depth render order
    const { pageHierarchy, sortedForRender, overlappingIds } = useMemo(() => {
      const hierarchy = computeHighlightHierarchy(threads);

      const overlapSet = new Set<string>();
      for (let i = 0; i < threads.length; i++) {
        for (let j = i + 1; j < threads.length; j++) {
          if (threadsOverlap(threads[i], threads[j])) {
            overlapSet.add(threads[i].id);
            overlapSet.add(threads[j].id);
          }
        }
      }

      // Render in strict ascending depth order: Level 0 underneath, Level 1 above, Level 2 above that
      const ordered = [...threads].sort((a, b) => {
        const na = hierarchy.get(a.id);
        const nb = hierarchy.get(b.id);
        const depthDiff = (na?.depth ?? 0) - (nb?.depth ?? 0);
        if (depthDiff !== 0) return depthDiff;
        const areaDiff = (nb?.area ?? 0) - (na?.area ?? 0);
        if (Math.abs(areaDiff) > 1e-9) return areaDiff;
        return a.createdAt - b.createdAt;
      });

      return {
        pageHierarchy: hierarchy as Map<string, HighlightHierarchyNode>,
        sortedForRender: ordered,
        overlappingIds: overlapSet,
      };
    }, [threads]);

    useEffect(() => {
      registerPageElement(pageNumber, containerRef.current);
      return () => registerPageElement(pageNumber, null);
    }, [pageNumber, registerPageElement]);

    // 1. Render PDF canvas when page is mounted & visible; cap DPR and release buffer on cleanup
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!isVisible) {
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        return;
      }

      let cancelled = false;
      let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;

      async function renderCanvas() {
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
          const currentCanvas = canvasRef.current;
          if (!currentCanvas || cancelled) return;

          // Cap DPR at 1.5 on touch/iPad to reduce GPU memory & repaint cost, <= 2 on desktop
          const maxDpr = detectTouchDevice() ? 1.5 : 2;
          const outputScale = Math.min(window.devicePixelRatio || 1, maxDpr);
          currentCanvas.width = Math.floor(viewport.width * outputScale);
          currentCanvas.height = Math.floor(viewport.height * outputScale);
          currentCanvas.style.width = `${Math.floor(viewport.width)}px`;
          currentCanvas.style.height = `${Math.floor(viewport.height)}px`;

          const transform =
            outputScale !== 1 ? [outputScale, 0, 0, outputScale, 0, 0] : undefined;

          renderTask = page.render({
            canvas: currentCanvas,
            viewport,
            transform,
          });

          await renderTask.promise;
          if (cancelled) return;

          setIsRendered(true);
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

      void renderCanvas();

      return () => {
        cancelled = true;
        if (renderTask) {
          try {
            renderTask.cancel();
          } catch {
            // ignore
          }
        }
        // Release GPU backing buffer immediately when unmounting or changing scale
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      };
    }, [pdfDoc, pageNumber, scale, isVisible, baseWidth, baseHeight, onPageMeasured]);

    const selectionModeRef = useRef(selectionMode);
    useEffect(() => {
      selectionModeRef.current = selectionMode;
    }, [selectionMode]);

    // 2. Mount `.textLayer` DOM spans ONLY for visible page(s) within ±1 of active page.
    //    Do NOT extract Swipe word boxes eagerly during normal scrolling—extract lazily only in Swipe mode!
    useEffect(() => {
      const textDiv = textLayerRef.current;
      if (!isVisible || !mountTextLayer) {
        if (textDiv && textDiv.childNodes.length > 0) {
          textDiv.innerHTML = '';
        }
        return;
      }

      let cancelled = false;
      let textLayerInstance: { cancel: () => void; render: () => Promise<unknown> } | null = null;

      async function renderTextLayer() {
        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) return;

          const viewport = page.getViewport({ scale });
          const div = textLayerRef.current;
          if (!div || cancelled) return;

          div.innerHTML = '';
          div.style.setProperty('--total-scale-factor', String(scale));
          const textContent = await page.getTextContent();
          if (cancelled) return;

          textLayerInstance = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: div,
            viewport,
          });
          await textLayerInstance.render();
          if (cancelled) return;

          // Only cache Swipe word boxes eagerly if user is already in Swipe mode
          if (selectionModeRef.current === 'swipe') {
            const pageEl = containerRef.current;
            if (pageEl) {
              const extracted = extractWordBoxesFromTextLayer(div, pageEl);
              if (extracted.length > 0) {
                wordBoxesRef.current = extracted;
              } else {
                const baseVp = page.getViewport({ scale: 1 });
                wordBoxesRef.current = extractWordBoxesFromTextContent(
                  textContent.items as Array<{
                    str?: string;
                    transform?: number[];
                    width?: number;
                    height?: number;
                  }>,
                  baseVp.width,
                  baseVp.height
                );
              }
            }
          }
        } catch (err: unknown) {
          const name =
            err && typeof err === 'object' && 'name' in err
              ? (err as { name?: string }).name
              : '';
          if (name !== 'RenderingCancelledException' && !cancelled) {
            console.error(`Failed rendering PDF text layer on page ${pageNumber}:`, err);
          }
        }
      }

      void renderTextLayer();

      return () => {
        cancelled = true;
        if (textLayerInstance) {
          try {
            textLayerInstance.cancel();
          } catch {
            // ignore
          }
        }
      };
    }, [pdfDoc, pageNumber, scale, isVisible, mountTextLayer]);

    // 2b. Lazily populate Swipe word-box cache if user toggles into Swipe mode on an already-rendered page
    useEffect(() => {
      if (selectionMode !== 'swipe' || !isVisible || !mountTextLayer) return;
      if (wordBoxesRef.current.length > 0) return;
      const div = textLayerRef.current;
      const pageEl = containerRef.current;
      if (div && pageEl && div.childNodes.length > 0) {
        const extracted = extractWordBoxesFromTextLayer(div, pageEl);
        if (extracted.length > 0) {
          wordBoxesRef.current = extracted;
        }
      }
    }, [selectionMode, isVisible, mountTextLayer]);

    // 3. iPadOS Safari non-passive touch listeners:
    //    - In Swipe `pen-only` mode: call preventDefault() ONLY when touchType === 'stylus',
    //      leaving 1-finger scrolling, 2-finger pinch-zoom, and finger taps 100% native!
    //    - In Box mode: prevent page scrolling underneath while drawing a box.
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const isPenOnlySwipe = selectionMode === 'swipe' && swipeInputMode === 'pen-only';
      const isBoxMode = selectionMode === 'box';

      if (!isPenOnlySwipe && !isBoxMode) return;

      const onTouchStart = (e: TouchEvent) => {
        if (isPenOnlySwipe && (hasStylusTouch(e.touches) || hasStylusTouch(e.changedTouches))) {
          e.preventDefault();
        }
      };

      const onTouchMove = (e: TouchEvent) => {
        if (isPenOnlySwipe) {
          if (hasStylusTouch(e.touches) || hasStylusTouch(e.changedTouches)) {
            e.preventDefault();
          }
        } else if (isBoxMode && boxDraggingRef.current) {
          e.preventDefault();
        }
      };

      el.addEventListener('touchstart', onTouchStart, { passive: false });
      el.addEventListener('touchmove', onTouchMove, { passive: false });
      return () => {
        el.removeEventListener('touchstart', onTouchStart);
        el.removeEventListener('touchmove', onTouchMove);
      };
    }, [selectionMode, swipeInputMode]);

    const computeAnchorFromNormalized = useCallback((rect: NormalizedRect): AnchorBox => {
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
    }, []);

    const openExistingHighlightAtClientPoint = useCallback(
      (clientX: number, clientY: number): boolean => {
        if (threads.length === 0) return false;
        const el = containerRef.current;
        if (!el) return false;
        const pr = el.getBoundingClientRect();
        if (pr.width <= 0 || pr.height <= 0) return false;

        const nx = (clientX - pr.left) / pr.width;
        const ny = (clientY - pr.top) / pr.height;
        const tolX = 4 / pr.width;
        const tolY = 4 / pr.height;

        const matches = threads.filter((t) => pointHitsThread(t, nx, ny, tolX, tolY));
        if (matches.length === 0) return false;

        // Pick innermost match first: highest depth, then smallest area, then newest created
        matches.sort((a, b) => {
          const na = pageHierarchy.get(a.id);
          const nb = pageHierarchy.get(b.id);
          const depthDiff = (nb?.depth ?? 0) - (na?.depth ?? 0);
          if (depthDiff !== 0) return depthDiff;
          const areaDiff = (na?.area ?? 1) - (nb?.area ?? 1);
          if (Math.abs(areaDiff) > 1e-9) return areaDiff;
          return b.createdAt - a.createdAt;
        });

        const primary = matches[0];
        const bbox = getThreadBoundingBox(primary.rects, primary.box);
        if (!bbox) return false;

        const orderedForSwitcher = sortOverlappingThreadsForSwitcher(matches, pageHierarchy);
        onOpenThread(primary, computeAnchorFromNormalized(bbox), orderedForSwitcher);
        return true;
      },
      [threads, pageHierarchy, onOpenThread, computeAnchorFromNormalized]
    );

    // Page-level hit-testing (Text mode & Swipe pen-only finger taps) so highlight overlays stay
    // pointer-events: none and users can freely select text inside any existing highlight.
    const handlePageClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        if (selectionMode === 'box') return;
        if (selectionMode === 'swipe' && swipeInputMode === 'touch-and-pen') return;
        if (performance.now() - lastSwipeEndAtRef.current < 260) return;
        if (threads.length === 0) return;

        // Ignore clicks on message-count badges (they handle their own clicks directly)
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-thread-badge]')) return;

        // Ignore clicks when text is actively selected so sub-phrase selection never hijacks into popup
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
          return;
        }

        openExistingHighlightAtClientPoint(e.clientX, e.clientY);
      },
      [selectionMode, swipeInputMode, threads.length, openExistingHighlightAtClientPoint]
    );

    const handleBadgeClick = useCallback(
      (e: React.MouseEvent, thread: HighlightThread) => {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
          return;
        }
        e.stopPropagation();
        const bbox = getThreadBoundingBox(thread.rects, thread.box);
        if (!bbox) return;

        // Include any overlapping threads alongside the clicked badge's thread in hierarchy order
        const overlapping = threads.filter((t) => t.id === thread.id || threadsOverlap(thread, t));
        const orderedForSwitcher = sortOverlappingThreadsForSwitcher(overlapping, pageHierarchy);

        onOpenThread(
          thread,
          computeAnchorFromNormalized(bbox),
          orderedForSwitcher.length > 1 ? orderedForSwitcher : undefined
        );
      },
      [threads, pageHierarchy, onOpenThread, computeAnchorFromNormalized]
    );

    // --- 60fps Word-Snapping Swipe Engine (Zero React re-renders during drag) ---
    const clearSwipePreview = useCallback(() => {
      const previewEl = swipePreviewRef.current;
      if (previewEl && previewEl.childNodes.length > 0) {
        previewEl.innerHTML = '';
      }
    }, []);

    const drawSwipePreview = useCallback((rects: NormalizedRect[]) => {
      renderSwipePreviewIntoElement(swipePreviewRef.current, rects);
    }, []);

    const ensureWordBoxesReady = useCallback((): PageWordBox[] => {
      if (wordBoxesRef.current.length > 0) return wordBoxesRef.current;
      const textDiv = textLayerRef.current;
      const pageEl = containerRef.current;
      if (textDiv && pageEl && textDiv.childNodes.length > 0) {
        const extracted = extractWordBoxesFromTextLayer(textDiv, pageEl);
        if (extracted.length > 0) {
          wordBoxesRef.current = extracted;
          return extracted;
        }
      }
      return wordBoxesRef.current;
    }, []);

    const shouldAcceptSwipePointer = useCallback(
      (pointerType: string): boolean => {
        if (selectionMode !== 'swipe') return false;
        if (swipeInputMode === 'touch-and-pen') {
          return pointerType === 'touch' || pointerType === 'pen' || pointerType === 'mouse';
        }
        // `pen-only`: strictly accept 'pen' on touch/iPadOS devices (allow 'mouse' on desktop for testing)
        if (pointerType === 'pen') return true;
        if (pointerType === 'mouse' && !detectTouchDevice()) return true;
        return false;
      },
      [selectionMode, swipeInputMode]
    );

    const flushSwipePreviewFrame = useCallback(() => {
      const session = swipeSessionRef.current;
      if (!session) return;
      session.rafId = 0;

      if (!session.hasPendingPoint) return;
      session.hasPendingPoint = false;

      const words = wordBoxesRef.current;
      if (words.length === 0) return;

      const hitIdx = findNearestWordIndex(words, session.pendingNx, session.pendingNy);
      if (hitIdx < 0) return;

      if (session.startWordIdx < 0) {
        session.startWordIdx = hitIdx;
      }
      session.currentWordIdx = hitIdx;

      const from = Math.min(session.startWordIdx, session.currentWordIdx);
      const to = Math.max(session.startWordIdx, session.currentWordIdx);
      const rects = mergeWordBoxesToLineRects(words.slice(from, to + 1));
      drawSwipePreview(rects);
    }, [drawSwipePreview]);

    const cancelActiveSwipeSession = useCallback(() => {
      const session = swipeSessionRef.current;
      if (!session) return;
      if (session.rafId) {
        cancelAnimationFrame(session.rafId);
      }
      if (session.captureEl) {
        try {
          if (session.captureEl.hasPointerCapture(session.pointerId)) {
            session.captureEl.releasePointerCapture(session.pointerId);
          }
        } catch {
          // ignore
        }
      }
      swipeSessionRef.current = null;
      clearSwipePreview();
    }, [clearSwipePreview]);

    useEffect(() => {
      return () => {
        cancelActiveSwipeSession();
      };
    }, [cancelActiveSwipeSession, selectionMode, swipeInputMode]);

    const handleSwipePointerDown = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (selectionMode !== 'swipe') return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;

        // Let badge buttons handle their own clicks cleanly
        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-thread-badge]')) return;

        if (!shouldAcceptSwipePointer(e.pointerType)) return;

        const pageEl = containerRef.current;
        if (!pageEl) return;
        const pr = pageEl.getBoundingClientRect();
        if (pr.width <= 0 || pr.height <= 0) return;

        e.preventDefault();
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // Synthetic pointer events in tests may not have an active pointerId to capture
        }

        const words = ensureWordBoxesReady();
        const nx = Math.max(0, Math.min(1, (e.clientX - pr.left) / pr.width));
        const ny = Math.max(0, Math.min(1, (e.clientY - pr.top) / pr.height));
        const startWordIdx = findNearestWordIndex(words, nx, ny);

        swipeSessionRef.current = {
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startWordIdx,
          currentWordIdx: startWordIdx,
          moved: false,
          captureEl: e.currentTarget,
          rafId: 0,
          pendingNx: nx,
          pendingNy: ny,
          hasPendingPoint: false,
        };

        if (startWordIdx >= 0 && words[startWordIdx]) {
          drawSwipePreview(mergeWordBoxesToLineRects([words[startWordIdx]]));
        }
      },
      [selectionMode, shouldAcceptSwipePointer, ensureWordBoxesReady, drawSwipePreview]
    );

    const handleSwipePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const session = swipeSessionRef.current;
        if (!session || session.pointerId !== e.pointerId) return;

        const pageEl = containerRef.current;
        if (!pageEl) return;
        const pr = pageEl.getBoundingClientRect();
        if (pr.width <= 0 || pr.height <= 0) return;

        const dist = Math.hypot(e.clientX - session.startClientX, e.clientY - session.startClientY);
        if (dist >= 6) {
          session.moved = true;
        }

        session.pendingNx = Math.max(0, Math.min(1, (e.clientX - pr.left) / pr.width));
        session.pendingNy = Math.max(0, Math.min(1, (e.clientY - pr.top) / pr.height));
        session.hasPendingPoint = true;

        if (!session.rafId) {
          session.rafId = requestAnimationFrame(flushSwipePreviewFrame);
        }
      },
      [flushSwipePreviewFrame]
    );

    const handleSwipePointerUp = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const session = swipeSessionRef.current;
        if (!session || session.pointerId !== e.pointerId) return;

        if (session.rafId) {
          cancelAnimationFrame(session.rafId);
          session.rafId = 0;
        }
        try {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        } catch {
          // ignore
        }

        const pageEl = containerRef.current;
        const words = wordBoxesRef.current;

        // Incorporate the final pointerup coordinates accurately
        if (pageEl && words.length > 0) {
          const pr = pageEl.getBoundingClientRect();
          if (pr.width > 0 && pr.height > 0) {
            const dist = Math.hypot(
              e.clientX - session.startClientX,
              e.clientY - session.startClientY
            );
            if (dist >= 6) {
              session.moved = true;
            }
            const nx = Math.max(0, Math.min(1, (e.clientX - pr.left) / pr.width));
            const ny = Math.max(0, Math.min(1, (e.clientY - pr.top) / pr.height));
            const hitIdx = findNearestWordIndex(words, nx, ny);
            if (hitIdx >= 0) {
              if (session.startWordIdx < 0) session.startWordIdx = hitIdx;
              session.currentWordIdx = hitIdx;
            }
          }
        }

        swipeSessionRef.current = null;
        clearSwipePreview();

        // Short tap (< 6px): treat as a tap to open an existing highlight instead of creating a new one
        if (!session.moved) {
          lastSwipeEndAtRef.current = performance.now();
          openExistingHighlightAtClientPoint(e.clientX, e.clientY);
          return;
        }

        if (
          words.length === 0 ||
          session.startWordIdx < 0 ||
          session.currentWordIdx < 0
        ) {
          return;
        }

        const from = Math.min(session.startWordIdx, session.currentWordIdx);
        const to = Math.max(session.startWordIdx, session.currentWordIdx);
        const selectedWords = words.slice(from, to + 1);
        if (selectedWords.length === 0) return;

        const selectedText = assembleWordsText(selectedWords);
        const rects = mergeWordBoxesToLineRects(selectedWords);
        const bbox = getThreadBoundingBox(rects, null);
        if (!selectedText || rects.length === 0 || !bbox) return;

        lastSwipeEndAtRef.current = performance.now();
        onCreateTextThread(pageNumber, selectedText, rects, computeAnchorFromNormalized(bbox));
      },
      [
        clearSwipePreview,
        openExistingHighlightAtClientPoint,
        onCreateTextThread,
        pageNumber,
        computeAnchorFromNormalized,
      ]
    );

    const handleSwipePointerCancel = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const session = swipeSessionRef.current;
        if (!session || session.pointerId !== e.pointerId) return;
        cancelActiveSwipeSession();
      },
      [cancelActiveSwipeSession]
    );

    // Box / Region Selection Pointer Handlers
    const handleBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (selectionMode !== 'box') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const el = containerRef.current;
      if (!el) return;
      e.preventDefault();
      boxDraggingRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore synthetic events
      }
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const initial: DraftBox = { startX: x, startY: y, currX: x, currY: y };
      draftBoxRef.current = initial;
      setDraftBox(initial);
    };

    const handleBoxPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      const current = draftBoxRef.current;
      if (!current) return;
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const updated: DraftBox = { ...current, currX: x, currY: y };
      draftBoxRef.current = updated;
      setDraftBox(updated);
    };

    const handleBoxPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      boxDraggingRef.current = false;
      const finished = draftBoxRef.current;
      draftBoxRef.current = null;
      setDraftBox(null);
      if (!finished) return;
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }
      const el = containerRef.current;
      const canvas = canvasRef.current;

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

    const isPenOnlySwipe = selectionMode === 'swipe' && swipeInputMode === 'pen-only';
    const isTouchAndPenSwipe = selectionMode === 'swipe' && swipeInputMode === 'touch-and-pen';

    return (
      <div
        ref={containerRef}
        data-page-number={pageNumber}
        onClick={handlePageClick}
        onPointerDown={isPenOnlySwipe ? handleSwipePointerDown : undefined}
        onPointerMove={isPenOnlySwipe ? handleSwipePointerMove : undefined}
        onPointerUp={isPenOnlySwipe ? handleSwipePointerUp : undefined}
        onPointerCancel={isPenOnlySwipe ? handleSwipePointerCancel : undefined}
        className={`pdf-page-container relative mx-auto mb-5 select-none overflow-hidden rounded-[3px] border border-black/12 bg-white dark:border-white/12 ${
          selectionMode === 'box' ? 'box-mode-active' : ''
        } ${selectionMode === 'swipe' ? 'swipe-mode-active' : ''}`}
        style={{
          width: `${displayWidth}px`,
          height: `${displayHeight}px`,
          contain: 'layout style',
          touchAction: isPenOnlySwipe ? 'pan-x pan-y pinch-zoom' : undefined,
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

        {/* PDF.js Text Layer (mounted only for activePage ± 1) */}
        <div
          ref={textLayerRef}
          className="textLayer"
          style={{ '--total-scale-factor': scale } as React.CSSProperties}
        />

        {/* Saved Highlights & Boxes Overlay (memoized, pointer-events-none, zero multiply blend) */}
        <HighlightOverlaysLayer
          sortedForRender={sortedForRender}
          pageHierarchy={pageHierarchy}
          overlappingIds={overlappingIds}
          activeThreadId={activeThreadId}
          pendingThreadIds={pendingThreadIds}
          unreadThreadIds={unreadThreadIds}
          onBadgeClick={handleBadgeClick}
        />

        {/* Real-time 60fps Swipe Preview Layer (mutated directly via DOM inside rAF, 0 React re-renders) */}
        <div
          ref={swipePreviewRef}
          data-swipe-preview-page={pageNumber}
          className="pointer-events-none absolute inset-0 z-[24]"
        />

        {/* Swipe Capture Surface for `touch-and-pen` mode (blocks native scroll/handles cleanly) */}
        {isTouchAndPenSwipe && (
          <div
            data-swipe-capture-page={pageNumber}
            onPointerDown={handleSwipePointerDown}
            onPointerMove={handleSwipePointerMove}
            onPointerUp={handleSwipePointerUp}
            onPointerCancel={handleSwipePointerCancel}
            className="absolute inset-0 z-[25] cursor-text touch-none select-none"
          />
        )}

        {/* Box / Region Capture Surface */}
        {selectionMode === 'box' && (
          <div
            data-box-capture-page={pageNumber}
            onPointerDown={handleBoxPointerDown}
            onPointerMove={handleBoxPointerMove}
            onPointerUp={handleBoxPointerUp}
            onPointerCancel={() => {
              boxDraggingRef.current = false;
              draftBoxRef.current = null;
              setDraftBox(null);
            }}
            className="absolute inset-0 z-[35] cursor-crosshair touch-none select-none"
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
