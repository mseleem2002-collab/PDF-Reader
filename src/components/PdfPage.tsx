import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, MessageSquare, Sparkles } from 'lucide-react';
import { computeMarginBadgeLayout } from '../lib/badgeLayout';
import { detectTouchDevice } from '../lib/device';
import {
  computeHighlightHierarchy,
  getDepthColorToken,
  mergeSameLineRects,
  pointHitsThread,
  rectsIntersect,
  sortOverlappingThreadsForSwitcher,
  subtractUnderlineIntervals,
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
  buildWordBoxesFromOcrWords,
  detectColumnBoundsAroundWord,
  extractWordBoxesFromTextContent,
  extractWordBoxesFromTextLayer,
  findNearestWordIndex,
  mergeWordBoxesToLineRects,
  sliceSelectedWords,
  type ColumnBounds,
  type PageWordBox,
} from '../lib/wordBoxes';
import type {
  BadgeConnectorBehavior,
  BadgePlacement,
  BadgeSize,
  BadgeStyle,
  HighlightThread,
  NormalizedRect,
  PdfReadingFilter,
  SelectionMode,
  StoredOcrPage,
  SwipeInputMode,
  SwipeSnapSensitivity,
} from '../types';

export interface AnchorBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface PageBadgePreferences {
  showThreadBadges: boolean;
  badgePlacement: BadgePlacement;
  badgeSize: BadgeSize;
  badgeStyle: BadgeStyle;
  badgeConnector: BadgeConnectorBehavior;
  borderContrast: number;
}

export interface PageSelectionPreferences {
  swipeSnapSensitivity: SwipeSnapSensitivity;
  tableColumnContainment: boolean;
  normalizeSelectionSpaces: boolean;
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
  pulsingThreadId?: string | null;
  pendingThreadIds: ReadonlySet<string>;
  unreadThreadIds: ReadonlySet<string>;
  ocrPage?: StoredOcrPage | null;
  pdfReadingFilter?: PdfReadingFilter;
  badgePrefs: PageBadgePreferences;
  selectionPrefs: PageSelectionPreferences;
  viewportWidth?: number;
  onPageMeasured: (pageNumber: number, width: number, height: number) => void;
  onPageTextDensityDetected?: (pageNumber: number, nonWhitespaceChars: number) => void;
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
    anchor: AnchorBox,
    nativeBoxText?: string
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
  columnBounds: ColumnBounds | null;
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
  pageNumber: number;
  sortedForRender: HighlightThread[];
  pageHierarchy: Map<string, HighlightHierarchyNode>;
  overlappingIds: Set<string>;
  activeThreadId: string | null;
  pulsingThreadId?: string | null;
  pendingThreadIds: ReadonlySet<string>;
  unreadThreadIds: ReadonlySet<string>;
  displayWidth: number;
  displayHeight: number;
  viewportWidth: number;
  pdfReadingFilter: PdfReadingFilter;
  badgePrefs: PageBadgePreferences;
  onBadgeClick: (e: React.MouseEvent, thread: HighlightThread) => void;
}

interface PreparedSvgHighlight {
  thread: HighlightThread;
  depth: number;
  color: ReturnType<typeof getDepthColorToken>;
  mergedRects: NormalizedRect[];
  punchOutRects: NormalizedRect[];
  maskId: string | null;
}

/**
 * Memoized non-stacking SVG highlight & right-margin docked badge overlay layer.
 * - Renders each PDF text highlight inside a single `<g>` with group-level opacity (~0.24–0.30)
 *   and `mix-blend-mode: multiply` (or `screen` on smart-dark inverted pages) so overlapping
 *   multi-line rects never produce darker horizontal seams.
 * - Merges overlapping/adjacent same-line rects before rendering.
 * - Computes SVG `<mask>` punch-outs on parent/lower highlights for any overlapping child/higher
 *   highlights so nested colors never blend into mud.
 * - Adds crisp subtle 1.5px bottom underlines per highlight line with parent/child interval subtraction.
 * - Strict `pointer-events: none` on highlight shapes so native selection & innermost-child tap hit-testing
 *   work accurately without interference.
 */
const HighlightOverlaysLayer: React.FC<HighlightOverlaysLayerProps> = React.memo(
  ({
    pageNumber,
    sortedForRender,
    pageHierarchy,
    overlappingIds,
    activeThreadId,
    pulsingThreadId,
    pendingThreadIds,
    unreadThreadIds,
    displayWidth,
    displayHeight,
    viewportWidth,
    pdfReadingFilter,
    badgePrefs,
    onBadgeClick,
  }) => {
    const [hoveredThreadId, setHoveredThreadId] = useState<string | null>(null);

    const badgeLayout = useMemo(() => {
      if (!badgePrefs.showThreadBadges || sortedForRender.length === 0) return [];
      return computeMarginBadgeLayout({
        threads: sortedForRender,
        pageWidthPx: displayWidth,
        pageHeightPx: displayHeight,
        badgeSize: badgePrefs.badgeSize,
      });
    }, [
      badgePrefs.showThreadBadges,
      badgePrefs.badgeSize,
      sortedForRender,
      displayWidth,
      displayHeight,
    ]);

    // Precompute merged same-line rects and nested/overlapping punch-out masks in render order
    const preparedTextHighlights = useMemo<PreparedSvgHighlight[]>(() => {
      if (sortedForRender.length === 0) return [];

      const textItems = sortedForRender
        .filter((t) => t.type === 'text' && t.rects.length > 0)
        .map((thread) => {
          const node = pageHierarchy.get(thread.id);
          const depth = node?.depth ?? 0;
          const color = node?.color ?? getDepthColorToken(depth);
          const mergedRects = mergeSameLineRects(thread.rects);
          return { thread, depth, color, mergedRects };
        });

      return textItems.map((item, idx) => {
        const punchOutRects: NormalizedRect[] = [];
        // Any text highlight rendered ABOVE this item (higher depth or smaller overlapping) punches out of this item's mask
        for (let j = idx + 1; j < textItems.length; j++) {
          const higher = textItems[j];
          for (const hr of higher.mergedRects) {
            if (item.mergedRects.some((r) => rectsIntersect(r, hr))) {
              punchOutRects.push(hr);
            }
          }
        }
        const safeId = item.thread.id.replace(/[^a-zA-Z0-9_-]/g, '_');
        const maskId =
          punchOutRects.length > 0 ? `hl-mask-p${pageNumber}-${safeId}` : null;
        return {
          ...item,
          punchOutRects,
          maskId,
        };
      });
    }, [sortedForRender, pageHierarchy, pageNumber]);

    const boxThreads = useMemo(
      () => sortedForRender.filter((t) => t.type === 'box' && Boolean(t.box)),
      [sortedForRender]
    );

    if (sortedForRender.length === 0) return null;

    // Gracefully clamp gutter badges inward when page is zoomed wider than viewport
    const isZoomedBeyondViewport = viewportWidth > 0 && displayWidth > viewportWidth - 48;
    const isEdgePin = badgePrefs.badgePlacement === 'edge_pin' || isZoomedBeyondViewport;
    const badgeHeightPx = badgePrefs.badgeSize === 'standard' ? 24 : 20;
    const badgeAnchorX = isEdgePin ? displayWidth - 6 : displayWidth + 6;
    const contrast = badgePrefs.borderContrast || 1;
    const underlineStrokeWidth = Number((1.5 * Math.min(1.4, Math.max(0.75, contrast))).toFixed(2));
    const activeUnderlineStrokeWidth = Number(Math.max(2, underlineStrokeWidth + 0.5).toFixed(2));
    const isSmartDark = pdfReadingFilter === 'smart_dark';
    const blendMode: React.CSSProperties['mixBlendMode'] = isSmartDark ? 'screen' : 'multiply';

    return (
      <>
        {/* Clean, Non-Stacking SVG PDF Highlight Layer (z-index: auto so mix-blend-mode blends directly with <canvas>) */}
        {preparedTextHighlights.length > 0 && (
          <svg
            aria-hidden="true"
            data-pdf-highlight-svg={pageNumber}
            width={displayWidth}
            height={displayHeight}
            viewBox={`0 0 ${displayWidth} ${displayHeight}`}
            className="pointer-events-none absolute top-0 left-0 overflow-visible"
          >
            <defs>
              {preparedTextHighlights.map((item) => {
                if (!item.maskId || item.punchOutRects.length === 0) return null;
                return (
                  <mask
                    key={item.maskId}
                    id={item.maskId}
                    maskUnits="userSpaceOnUse"
                    x={0}
                    y={0}
                    width={displayWidth}
                    height={displayHeight}
                  >
                    <rect x={0} y={0} width={displayWidth} height={displayHeight} fill="white" />
                    {item.punchOutRects.map((pr, k) => (
                      <rect
                        key={k}
                        x={pr.x * displayWidth}
                        y={pr.y * displayHeight}
                        width={pr.width * displayWidth}
                        height={pr.height * displayHeight}
                        rx={2.5}
                        ry={2.5}
                        fill="black"
                      />
                    ))}
                  </mask>
                );
              })}
            </defs>

            {/* 1. Group-composited highlight fill layers (zero seam stacking, zero muddy nested overlap) */}
            {preparedTextHighlights.map((item) => {
              const { thread, depth, color, mergedRects, maskId } = item;
              const isActive = thread.id === activeThreadId;
              const isHovered = thread.id === hoveredThreadId;
              const isOverlapping = overlappingIds.has(thread.id);
              const isPending = pendingThreadIds.has(thread.id);
              const groupOpacity =
                isActive || isHovered ? color.activeGroupOpacity : color.groupOpacity;
              const cornerRadius = depth >= 1 ? 2.5 : 2;

              return (
                <g
                  key={`fill-${thread.id}`}
                  data-thread-id={thread.id}
                  data-highlight-depth={depth}
                  data-highlight-color={color.name}
                  data-overlapping={isOverlapping ? 'true' : undefined}
                  data-masked={maskId ? 'true' : undefined}
                  data-pending={isPending ? 'true' : undefined}
                  opacity={groupOpacity}
                  mask={maskId ? `url(#${maskId})` : undefined}
                  className={isPending ? 'animate-highlight-pulse' : undefined}
                  style={{ mixBlendMode: blendMode }}
                >
                  {mergedRects.map((r, idx) => (
                    <rect
                      key={`${thread.id}-r-${idx}`}
                      x={r.x * displayWidth}
                      y={r.y * displayHeight}
                      width={Math.max(1, r.width * displayWidth)}
                      height={Math.max(1, r.height * displayHeight)}
                      rx={cornerRadius}
                      ry={cornerRadius}
                      fill={color.solidFill}
                    />
                  ))}
                </g>
              );
            })}

            {/* 2. Crisp subtle bottom underlines per highlight line (non-overlapping parent/child boundaries) */}
            {preparedTextHighlights.map((item) => {
              const { thread, depth, color, mergedRects, punchOutRects } = item;
              const isActive = thread.id === activeThreadId;
              const isHovered = thread.id === hoveredThreadId;
              const isPulsing = thread.id === pulsingThreadId;
              const strokeW =
                isActive || isHovered ? activeUnderlineStrokeWidth : underlineStrokeWidth;
              const strokeOp = isActive || isHovered ? 0.95 : depth >= 1 ? 0.85 : 0.65;

              return (
                <g
                  key={`ul-${thread.id}`}
                  data-thread-underline={thread.id}
                  data-highlight-depth={depth}
                >
                  {mergedRects.map((r, idx) => {
                    const y = (r.y + r.height) * displayHeight + 1.25;
                    const segments = subtractUnderlineIntervals(r, punchOutRects);
                    return segments.map((seg, sIdx) => (
                      <line
                        key={`${thread.id}-ul-${idx}-${sIdx}`}
                        x1={seg.x1 * displayWidth}
                        y1={y}
                        x2={seg.x2 * displayWidth}
                        y2={y}
                        stroke={color.accent}
                        strokeWidth={strokeW}
                        strokeOpacity={strokeOp}
                        strokeLinecap="round"
                      />
                    ));
                  })}
                  {(isActive || isHovered || isPulsing) &&
                    mergedRects.map((r, idx) => (
                      <rect
                        key={`${thread.id}-ring-${idx}`}
                        x={r.x * displayWidth}
                        y={r.y * displayHeight}
                        width={Math.max(1, r.width * displayWidth)}
                        height={Math.max(1, r.height * displayHeight)}
                        rx={depth >= 1 ? 2.5 : 2}
                        ry={depth >= 1 ? 2.5 : 2}
                        fill="none"
                        stroke={color.accent}
                        strokeWidth={isPulsing ? 2.5 : 1.5}
                        strokeOpacity={isPulsing ? 1 : 0.85}
                        mask={item.maskId ? `url(#${item.maskId})` : undefined}
                        className={isPulsing ? 'animate-pdf-svg-pulse' : undefined}
                      />
                    ))}
                </g>
              );
            })}
          </svg>
        )}

        {/* Box Regions, Margin Connector Lines & Docked Thread Badges (z-28, above capture layers) */}
        <div className="pointer-events-none absolute inset-0 z-[28]">
          {/* Subtle SVG Connector Lines linking margin-docked badges to highlights */}
          {badgePrefs.showThreadBadges &&
            badgePrefs.badgeConnector !== 'off' &&
            badgeLayout.length > 0 && (
              <svg
                aria-hidden="true"
                width={displayWidth + 44}
                height={displayHeight}
                className="pointer-events-none absolute top-0 left-0 overflow-visible"
              >
                {badgeLayout.map((item) => {
                  const isActive = item.thread.id === activeThreadId;
                  const isHovered = item.thread.id === hoveredThreadId;
                  const showLine =
                    badgePrefs.badgeConnector === 'always' || isActive || isHovered;
                  if (!showLine) return null;
                  const node = pageHierarchy.get(item.thread.id);
                  const color = node?.color ?? getDepthColorToken(node?.depth ?? 0);
                  const endX = isEdgePin ? displayWidth - 22 : displayWidth + 4;
                  const endY = item.badgeTopPx + badgeHeightPx / 2;
                  return (
                    <path
                      key={`conn-${item.thread.id}`}
                      d={`M ${item.highlightRightPx} ${item.highlightAnchorYPx} C ${
                        item.highlightRightPx + 18
                      } ${item.highlightAnchorYPx}, ${endX - 18} ${endY}, ${endX} ${endY}`}
                      fill="none"
                      stroke={color.accent}
                      strokeWidth={isHovered || isActive ? 1.6 : 1.1}
                      strokeDasharray={isHovered || isActive ? undefined : '3 2'}
                      opacity={isHovered || isActive ? 0.85 : 0.45}
                    />
                  );
                })}
              </svg>
            )}

          {/* Box Region Highlights (strictly pointer-events-none) */}
          {boxThreads.map((thread) => {
            if (!thread.box) return null;
            const isActive = thread.id === activeThreadId;
            const isHovered = thread.id === hoveredThreadId;
            const isPulsing = thread.id === pulsingThreadId;
            const isOverlapping = overlappingIds.has(thread.id);
            const isPending = pendingThreadIds.has(thread.id);
            const node = pageHierarchy.get(thread.id);
            const depth = node?.depth ?? 0;
            const color = node?.color ?? getDepthColorToken(depth);

            return (
              <div
                key={thread.id}
                data-thread-id={thread.id}
                data-highlight-depth={depth}
                data-highlight-color={color.name}
                data-overlapping={isOverlapping ? 'true' : undefined}
                data-pending={isPending ? 'true' : undefined}
                className={`pointer-events-none absolute rounded-[4px] border-2 transition-all duration-150 ${
                  isPending ? 'animate-highlight-pulse' : ''
                } ${isPulsing ? 'animate-pdf-jump-pulse' : ''}`}
                style={{
                  left: `${thread.box.x * 100}%`,
                  top: `${thread.box.y * 100}%`,
                  width: `${thread.box.width * 100}%`,
                  height: `${thread.box.height * 100}%`,
                  backgroundColor: isActive || isHovered ? color.boxActiveFill : color.boxFill,
                  borderColor: color.accent,
                  borderStyle: isActive || isHovered || depth >= 1 ? 'solid' : 'dashed',
                  boxShadow: isActive || isHovered ? `0 0 0 2px ${color.accent}` : 'none',
                }}
              />
            );
          })}

          {/* Right-Margin Gutter Docked Comment / Thread Badges (Zero overlap with body text) */}
          {badgePrefs.showThreadBadges &&
            badgeLayout.map((item) => {
              const { thread } = item;
              const isActive = thread.id === activeThreadId;
              const isPending = pendingThreadIds.has(thread.id);
              const isUnread = unreadThreadIds.has(thread.id);
              const node = pageHierarchy.get(thread.id);
              const depth = node?.depth ?? 0;
              const color = node?.color ?? getDepthColorToken(depth);
              const msgCount = thread.messages.length;
              const isMinimalDot = badgePrefs.badgeStyle === 'dot';
              const isStandardSize = badgePrefs.badgeSize === 'standard';

              return (
                <button
                  key={`badge-${thread.id}`}
                  type="button"
                  data-thread-badge={thread.id}
                  data-highlight-depth={depth}
                  data-badge-docked={isEdgePin ? 'edge_pin' : 'margin_gutter'}
                  onMouseEnter={() => setHoveredThreadId(thread.id)}
                  onMouseLeave={() =>
                    setHoveredThreadId((cur) => (cur === thread.id ? null : cur))
                  }
                  title={
                    isPending
                      ? 'AI is generating a reply…'
                      : isUnread
                        ? `New reply ready (${msgCount} message${msgCount === 1 ? '' : 's'})`
                        : msgCount > 0
                          ? `Open conversation (${msgCount} message${msgCount === 1 ? '' : 's'})`
                          : 'Open study note'
                  }
                  onClick={(e) => onBadgeClick(e, thread)}
                  className={`pointer-events-auto absolute z-30 flex items-center justify-center gap-1 rounded-full font-semibold leading-none text-white shadow-sm transition-transform hover:scale-110 ${
                    isMinimalDot
                      ? isStandardSize
                        ? 'h-4 w-4 p-0'
                        : 'h-3 w-3 p-0'
                      : isStandardSize
                        ? 'h-6 min-w-[28px] px-2 text-[11px]'
                        : 'h-5 min-w-[22px] px-1.5 text-[10px]'
                  } ${isActive ? 'ring-2 ring-white dark:ring-neutral-900' : ''}`}
                  style={{
                    left: `${badgeAnchorX}px`,
                    top: `${item.badgeTopPx}px`,
                    transform: isEdgePin ? 'translateX(-100%)' : 'translateX(0)',
                    backgroundColor: isMinimalDot
                      ? color.accent
                      : isActive
                        ? color.accent
                        : 'rgba(23, 27, 32, 0.88)',
                  }}
                >
                  {!isMinimalDot && (
                    <>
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
                    </>
                  )}
                  {isUnread && !isPending && (
                    <span
                      data-unread-dot={thread.id}
                      className="absolute -top-1 -right-1 h-2.5 w-2.5 rounded-full bg-teal-400 ring-2 ring-white dark:ring-neutral-900"
                      aria-label="Unread reply"
                    />
                  )}
                </button>
              );
            })}
        </div>
      </>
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
    pulsingThreadId,
    pendingThreadIds,
    unreadThreadIds,
    ocrPage,
    pdfReadingFilter = 'original',
    badgePrefs,
    selectionPrefs,
    viewportWidth = 900,
    onPageMeasured,
    onPageTextDensityDetected,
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

    // 1. Render PDF canvas cleanly, canceling stale off-screen render tasks immediately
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

    // 2. Mount `.textLayer` DOM spans & piggyback on PDF.js's single getTextContent() for scanned-page detection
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

          // Zero-impact scanned-page detection piggybacking solely on existing getTextContent()
          if (onPageTextDensityDetected) {
            let nonWsChars = 0;
            for (const item of textContent.items) {
              if ('str' in item && typeof item.str === 'string') {
                nonWsChars += item.str.replace(/\s+/g, '').length;
                if (nonWsChars >= 25) break;
              }
            }
            onPageTextDensityDetected(pageNumber, nonWsChars);
          }

          textLayerInstance = new pdfjsLib.TextLayer({
            textContentSource: textContent,
            container: div,
            viewport,
          });
          await textLayerInstance.render();
          if (cancelled) return;

          if (selectionModeRef.current === 'swipe' && !ocrPage) {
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
    }, [pdfDoc, pageNumber, scale, isVisible, mountTextLayer, onPageTextDensityDetected, ocrPage]);

    // 2b. Sync OCR word boxes into Swipe engine when an OCR page is active
    useEffect(() => {
      if (ocrPage && ocrPage.words.length > 0) {
        wordBoxesRef.current = buildWordBoxesFromOcrWords(ocrPage.words);
      } else if (!ocrPage) {
        wordBoxesRef.current = [];
      }
    }, [ocrPage]);

    // 2c. Lazily populate Swipe word-box cache if user toggles into Swipe mode
    useEffect(() => {
      if (selectionMode !== 'swipe' || !isVisible || !mountTextLayer) return;
      if (wordBoxesRef.current.length > 0) return;
      if (ocrPage && ocrPage.words.length > 0) {
        wordBoxesRef.current = buildWordBoxesFromOcrWords(ocrPage.words);
        return;
      }
      const div = textLayerRef.current;
      const pageEl = containerRef.current;
      if (div && pageEl && div.childNodes.length > 0) {
        const extracted = extractWordBoxesFromTextLayer(div, pageEl);
        if (extracted.length > 0) {
          wordBoxesRef.current = extracted;
        }
      }
    }, [selectionMode, isVisible, mountTextLayer, ocrPage]);

    // 3. iPadOS Safari non-passive touch listeners for Pencil-only Swipe and Box mode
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

    const handlePageClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        if (selectionMode === 'box') return;
        if (selectionMode === 'swipe' && swipeInputMode === 'touch-and-pen') return;
        if (performance.now() - lastSwipeEndAtRef.current < 260) return;
        if (threads.length === 0) return;

        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-thread-badge]')) return;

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

    // --- 60fps Column-Aware Word-Snapping Swipe Engine ---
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
      if (ocrPage && ocrPage.words.length > 0) {
        wordBoxesRef.current = buildWordBoxesFromOcrWords(ocrPage.words);
        return wordBoxesRef.current;
      }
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
    }, [ocrPage]);

    const shouldAcceptSwipePointer = useCallback(
      (pointerType: string): boolean => {
        if (selectionMode !== 'swipe') return false;
        if (swipeInputMode === 'touch-and-pen') {
          return pointerType === 'touch' || pointerType === 'pen' || pointerType === 'mouse';
        }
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

      const hitIdx = findNearestWordIndex(words, session.pendingNx, session.pendingNy, {
        sensitivity: selectionPrefs.swipeSnapSensitivity,
        columnBounds: session.columnBounds,
      });
      if (hitIdx < 0) return;

      if (session.startWordIdx < 0) {
        session.startWordIdx = hitIdx;
        if (selectionPrefs.tableColumnContainment) {
          session.columnBounds = detectColumnBoundsAroundWord(words, hitIdx);
        }
      }
      session.currentWordIdx = hitIdx;

      const sliced = sliceSelectedWords(
        words,
        session.startWordIdx,
        session.currentWordIdx,
        session.columnBounds
      );
      const rects = mergeWordBoxesToLineRects(sliced);
      drawSwipePreview(rects);
    }, [drawSwipePreview, selectionPrefs.swipeSnapSensitivity, selectionPrefs.tableColumnContainment]);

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
          // ignore
        }

        const words = ensureWordBoxesReady();
        const nx = Math.max(0, Math.min(1, (e.clientX - pr.left) / pr.width));
        const ny = Math.max(0, Math.min(1, (e.clientY - pr.top) / pr.height));
        const startWordIdx = findNearestWordIndex(words, nx, ny, {
          sensitivity: selectionPrefs.swipeSnapSensitivity,
        });
        const columnBounds =
          selectionPrefs.tableColumnContainment && startWordIdx >= 0
            ? detectColumnBoundsAroundWord(words, startWordIdx)
            : null;

        swipeSessionRef.current = {
          pointerId: e.pointerId,
          pointerType: e.pointerType,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startWordIdx,
          currentWordIdx: startWordIdx,
          columnBounds,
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
      [
        selectionMode,
        shouldAcceptSwipePointer,
        ensureWordBoxesReady,
        drawSwipePreview,
        selectionPrefs.swipeSnapSensitivity,
        selectionPrefs.tableColumnContainment,
      ]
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
            const hitIdx = findNearestWordIndex(words, nx, ny, {
              sensitivity: selectionPrefs.swipeSnapSensitivity,
              columnBounds: session.columnBounds,
            });
            if (hitIdx >= 0) {
              if (session.startWordIdx < 0) session.startWordIdx = hitIdx;
              session.currentWordIdx = hitIdx;
            }
          }
        }

        const columnBounds = session.columnBounds;
        const startWordIdx = session.startWordIdx;
        const currentWordIdx = session.currentWordIdx;
        const moved = session.moved;

        swipeSessionRef.current = null;
        clearSwipePreview();

        if (!moved) {
          lastSwipeEndAtRef.current = performance.now();
          openExistingHighlightAtClientPoint(e.clientX, e.clientY);
          return;
        }

        if (words.length === 0 || startWordIdx < 0 || currentWordIdx < 0) {
          return;
        }

        const selectedWords = sliceSelectedWords(words, startWordIdx, currentWordIdx, columnBounds);
        if (selectedWords.length === 0) return;

        const selectedText = assembleWordsText(
          selectedWords,
          selectionPrefs.normalizeSelectionSpaces
        );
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
        selectionPrefs.swipeSnapSensitivity,
        selectionPrefs.normalizeSelectionSpaces,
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
        // ignore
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

      // Check for clean native text inside the boxed region (keeps readable PDF boxes text-only unless sparse)
      let nativeBoxText = '';
      const words = ensureWordBoxesReady();
      if (words.length > 0) {
        const inside = words.filter((wb) => {
          const cx = wb.x + wb.width * 0.5;
          const cy = wb.y + wb.height * 0.5;
          return (
            cx >= normalizedBox.x &&
            cx <= normalizedBox.x + normalizedBox.width &&
            cy >= normalizedBox.y &&
            cy <= normalizedBox.y + normalizedBox.height
          );
        });
        if (inside.length > 0) {
          nativeBoxText = assembleWordsText(inside, selectionPrefs.normalizeSelectionSpaces);
        }
      }

      const cropDataUrl = cropCanvasRegion(canvas, normalizedBox, 1024, 0.8);
      if (!cropDataUrl) return;

      onCreateBoxThread(
        pageNumber,
        normalizedBox,
        cropDataUrl,
        computeAnchorFromNormalized(normalizedBox),
        nativeBoxText || undefined
      );
    };

    const isPenOnlySwipe = selectionMode === 'swipe' && swipeInputMode === 'pen-only';
    const isTouchAndPenSwipe = selectionMode === 'swipe' && swipeInputMode === 'touch-and-pen';
    const readingFilterClass =
      pdfReadingFilter !== 'original' ? `pdf-filter-${pdfReadingFilter}` : '';

    return (
      <div
        ref={containerRef}
        data-page-number={pageNumber}
        onClick={handlePageClick}
        onPointerDown={isPenOnlySwipe ? handleSwipePointerDown : undefined}
        onPointerMove={isPenOnlySwipe ? handleSwipePointerMove : undefined}
        onPointerUp={isPenOnlySwipe ? handleSwipePointerUp : undefined}
        onPointerCancel={isPenOnlySwipe ? handleSwipePointerCancel : undefined}
        className={`pdf-page-container relative mx-auto mb-5 select-none overflow-visible rounded-[3px] border border-black/12 bg-white dark:border-white/12 ${readingFilterClass} ${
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
          <div className="absolute inset-0 flex items-center justify-center rounded-[3px] bg-[#faf9f6] text-xs font-medium text-neutral-400">
            Page {pageNumber}
          </div>
        )}

        {/* PDF Canvas */}
        <canvas
          ref={canvasRef}
          className="block rounded-[3px] select-none"
          style={{ width: `${displayWidth}px`, height: `${displayHeight}px` }}
        />

        {/* Saved Highlights (non-stacking SVG blended directly onto canvas), Boxes & Right-Margin Docked Badges */}
        <HighlightOverlaysLayer
          pageNumber={pageNumber}
          sortedForRender={sortedForRender}
          pageHierarchy={pageHierarchy}
          overlappingIds={overlappingIds}
          activeThreadId={activeThreadId}
          pulsingThreadId={pulsingThreadId}
          pendingThreadIds={pendingThreadIds}
          unreadThreadIds={unreadThreadIds}
          displayWidth={displayWidth}
          displayHeight={displayHeight}
          viewportWidth={viewportWidth}
          pdfReadingFilter={pdfReadingFilter}
          badgePrefs={badgePrefs}
          onBadgeClick={handleBadgeClick}
        />

        {/* PDF.js Native Text Layer (hidden when active OCR overlay takes over) */}
        <div
          ref={textLayerRef}
          className="textLayer"
          style={
            {
              '--total-scale-factor': scale,
              ...(ocrPage && ocrPage.words.length > 0 ? { pointerEvents: 'none', opacity: 0 } : {}),
            } as React.CSSProperties
          }
        />

        {/* Zero-Impact Guardrail: Renders NULL on all untouched readable pages */}
        {ocrPage && ocrPage.words.length > 0 ? (
          <div
            data-ocr-layer-page={pageNumber}
            className="ocr-text-layer"
            aria-label={`OCR selectable text for page ${pageNumber}`}
          >
            {ocrPage.words.map((w, idx) => (
              <span
                key={idx}
                style={{
                  left: `${w.x * 100}%`,
                  top: `${w.y * 100}%`,
                  width: `${w.width * 100}%`,
                  height: `${w.height * 100}%`,
                  fontSize: `${Math.max(8, Math.round(w.height * displayHeight * 0.85))}px`,
                }}
              >
                {w.text}{' '}
              </span>
            ))}
          </div>
        ) : null}

        {/* Real-time 60fps Swipe Preview Layer */}
        <div
          ref={swipePreviewRef}
          data-swipe-preview-page={pageNumber}
          className="pointer-events-none absolute inset-0 z-[24]"
        />

        {/* Swipe Capture Surface for `touch-and-pen` mode */}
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

        {/* Subtle page number watermark */}
        <div className="pointer-events-none absolute right-2 bottom-1.5 z-10 rounded bg-black/5 px-1.5 py-0.5 font-mono-code text-[10px] text-neutral-500">
          {pageNumber}
        </div>
      </div>
    );
  }
);

PdfPage.displayName = 'PdfPage';
