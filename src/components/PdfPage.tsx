import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, MessageSquare, Sparkles } from 'lucide-react';
import { computeMarginBadgeLayout } from '../lib/badgeLayout';
import {
  computeHighlightHierarchy,
  getThreadBoxRectsOnPage,
  getThreadRectsOnPage,
  getThreadTextRectsOnPage,
  mergeSameLineRects,
  pointHitsThread,
  rectsIntersect,
  resolveHighlightLevelStyle,
  sortOverlappingThreadsForSwitcher,
  threadsOverlap,
  type HighlightHierarchyNode,
} from '../lib/hierarchy';
import {
  computePdfRenderOutputScale,
  pdfjsLib,
  cropCanvasRegion,
  getCachedPageLinkAnnotations,
  getThreadBoundingBox,
  normalizeAndMergeClientRects,
  resolvePdfLinkDestinationPage,
  type PDFDocumentProxy,
  type PdfPageLinkAnnotation,
} from '../lib/pdf';
import {
  assembleWordGeometryText,
  buildWordGeometryFromOcrWords,
  buildWordGeometryFromTextLayer,
  extractBoxNativeText,
  extractTextBoxSelection,
  getCachedPageWordGeometry,
  getContiguousBlockWords,
  getPageWordGeometry,
  hitTestWordGeometry,
  mergeWordGeometryRects,
  sliceWordGeometryRange,
  type WordGeometry,
} from '../lib/pdfWordGeometry';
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
  HighlightPaletteSettings,
  HighlightThread,
  NormalizedRect,
  PdfReadingFilter,
  PdfRenderSharpness,
  PencilOnlyModes,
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
  smartWordPaintSwipe: boolean;
  tapRangeAndDoubleTapBlock: boolean;
  ipadNativeTextStabilization: boolean;
  boxNativeTextExtraction: boolean;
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
  pencilOnlyModes: PencilOnlyModes;
  pdfRenderSharpness?: PdfRenderSharpness;
  highlightPalette?: HighlightPaletteSettings;
  globalHierarchyMap?: Map<string, HighlightHierarchyNode>;
  aiContextRects?: readonly NormalizedRect[];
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
  searchHighlightQuery?: string;
  activeSearchMatchIndexOnPage?: number | null;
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
  onNotify?: (message: string) => void;
  onNavigateInternalLink?: (targetPage: number, fromPage: number) => void;
  registerPageElement: (pageNumber: number, el: HTMLDivElement | null) => void;
}

interface DraftBox {
  startX: number;
  startY: number;
  currX: number;
  currY: number;
}

interface TapAnchorState {
  wordIdx: number;
  rect: NormalizedRect;
  timestamp: number;
}

interface SwipeSession {
  pointerId: number;
  pointerType: string;
  startClientX: number;
  startClientY: number;
  startWordIdx: number;
  currentWordIdx: number;
  columnBounds: ColumnBounds | null;
  useSmartGeometry: boolean;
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

/**
 * Live AI Context Shading Layer rendered strictly UNDERNEATH highlight fills (`pointer-events: none`).
 * Uses a calm cool blue-slate wash plus a crisp thin left-edge bar per contiguous vertical block
 * so it never collides visually with yellow/colored or nested highlights.
 */
const AiContextOverlayLayer: React.FC<{
  pageNumber: number;
  rects?: readonly NormalizedRect[];
  displayWidth: number;
  displayHeight: number;
  pdfReadingFilter: PdfReadingFilter;
}> = React.memo(({ pageNumber, rects, displayWidth, displayHeight, pdfReadingFilter }) => {
  const blocks = useMemo(() => {
    if (!rects || rects.length === 0) return [];
    const sorted = [...rects].sort((a, b) => (Math.abs(a.y - b.y) > 0.002 ? a.y - b.y : a.x - b.x));
    const grouped: Array<{ minX: number; minY: number; maxY: number }> = [];
    for (const r of sorted) {
      const prev = grouped[grouped.length - 1];
      if (prev && r.y - prev.maxY <= 0.035 && Math.abs(r.x - prev.minX) <= 0.25) {
        prev.minX = Math.min(prev.minX, r.x);
        prev.maxY = Math.max(prev.maxY, r.y + r.height);
      } else {
        grouped.push({ minX: r.x, minY: r.y, maxY: r.y + r.height });
      }
    }
    return grouped;
  }, [rects]);

  if (!rects || rects.length === 0) return null;
  const isSmartDark = pdfReadingFilter === 'smart_dark';
  const blendMode: React.CSSProperties['mixBlendMode'] = isSmartDark ? 'screen' : 'multiply';

  return (
    <svg
      aria-hidden="true"
      data-pdf-ai-context-svg={pageNumber}
      width={displayWidth}
      height={displayHeight}
      viewBox={`0 0 ${displayWidth} ${displayHeight}`}
      className="pointer-events-none absolute top-0 left-0 overflow-visible"
    >
      {/* Calm cool blue-slate wash (single composited group -> zero double-darkened seams) */}
      <g
        opacity={isSmartDark ? 0.2 : 0.12}
        style={{ mixBlendMode: blendMode }}
      >
        {rects.map((r, idx) => (
          <rect
            key={`ctx-r-${idx}`}
            x={Math.max(0, r.x * displayWidth - 1.5)}
            y={Math.max(0, r.y * displayHeight - 1)}
            width={Math.max(2, r.width * displayWidth + 3)}
            height={Math.max(2, r.height * displayHeight + 2)}
            rx={2}
            ry={2}
            fill={isSmartDark ? '#60a5fa' : '#475569'}
          />
        ))}
      </g>

      {/* Crisp thin left-edge indicator bar per contiguous context block */}
      <g opacity={isSmartDark ? 0.72 : 0.58}>
        {blocks.map((b, idx) => {
          const barX = Math.max(1, b.minX * displayWidth - 5);
          const barY = Math.max(0, b.minY * displayHeight - 1);
          const barH = Math.max(6, (b.maxY - b.minY) * displayHeight + 2);
          return (
            <rect
              key={`ctx-bar-${idx}`}
              x={barX}
              y={barY}
              width={2.25}
              height={barH}
              rx={1.125}
              fill={isSmartDark ? '#60a5fa' : '#3b82f6'}
            />
          );
        })}
      </g>
    </svg>
  );
});

AiContextOverlayLayer.displayName = 'AiContextOverlayLayer';

interface HighlightOverlaysLayerProps {
  pageNumber: number;
  sortedForRender: HighlightThread[];
  pageHierarchy: Map<string, HighlightHierarchyNode>;
  globalHierarchyMap?: Map<string, HighlightHierarchyNode>;
  highlightPalette?: HighlightPaletteSettings;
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
  style: ReturnType<typeof resolveHighlightLevelStyle>;
  mergedRects: NormalizedRect[];
  punchOutRects: NormalizedRect[];
  maskId: string | null;
}

/**
 * Memoized non-stacking SVG highlight & right-margin docked badge overlay layer.
 * - Renders each PDF text highlight (primary + appended areas on this page) inside a single `<g>`
 *   using the shared `resolveHighlightLevelStyle` helper (matching Settings Model Piece 1:1).
 * - Merges overlapping/adjacent same-line rects before rendering.
 * - Computes SVG `<mask>` punch-outs on parent/lower highlights for any overlapping child/higher
 *   highlights so nested colors never blend into mud.
 * - Renders optional crisp `L1–L3` Nested Accent (`underline`, `border`, or `ring`).
 * - Strict `pointer-events: none` on highlight shapes so native selection & innermost-child tap hit-testing
 *   work accurately without interference.
 */
const HighlightOverlaysLayer: React.FC<HighlightOverlaysLayerProps> = React.memo(
  ({
    pageNumber,
    sortedForRender,
    pageHierarchy,
    globalHierarchyMap,
    highlightPalette,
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

    const resolveThreadDepth = useCallback(
      (thread: HighlightThread): number => {
        if (thread.pageNumber !== pageNumber) {
          return globalHierarchyMap?.get(thread.id)?.depth ?? 0;
        }
        return (
          pageHierarchy.get(thread.id)?.depth ??
          globalHierarchyMap?.get(thread.id)?.depth ??
          0
        );
      },
      [pageNumber, pageHierarchy, globalHierarchyMap]
    );

    const primaryPageThreads = useMemo(
      () => sortedForRender.filter((t) => t.pageNumber === pageNumber),
      [sortedForRender, pageNumber]
    );

    const badgeLayout = useMemo(() => {
      if (!badgePrefs.showThreadBadges || primaryPageThreads.length === 0) return [];
      return computeMarginBadgeLayout({
        threads: primaryPageThreads,
        pageWidthPx: displayWidth,
        pageHeightPx: displayHeight,
        badgeSize: badgePrefs.badgeSize,
      });
    }, [
      badgePrefs.showThreadBadges,
      badgePrefs.badgeSize,
      primaryPageThreads,
      displayWidth,
      displayHeight,
    ]);

    // Precompute merged same-line rects and nested/overlapping punch-out masks in render order
    const preparedTextHighlights = useMemo<PreparedSvgHighlight[]>(() => {
      if (sortedForRender.length === 0) return [];

      const textItems = sortedForRender
        .map((thread) => {
          const rawTextRects = getThreadTextRectsOnPage(thread, pageNumber);
          if (rawTextRects.length === 0) return null;
          const depth = resolveThreadDepth(thread);
          const style = resolveHighlightLevelStyle(depth, highlightPalette);
          const mergedRects = mergeSameLineRects(rawTextRects);
          return { thread, depth, style, mergedRects };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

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
    }, [sortedForRender, pageNumber, resolveThreadDepth, highlightPalette]);

    const boxEntries = useMemo(() => {
      const list: Array<{ thread: HighlightThread; box: NormalizedRect; key: string }> = [];
      for (const thread of sortedForRender) {
        const boxes = getThreadBoxRectsOnPage(thread, pageNumber);
        for (let i = 0; i < boxes.length; i++) {
          list.push({ thread, box: boxes[i], key: `${thread.id}-box-${i}` });
        }
      }
      return list;
    }, [sortedForRender, pageNumber]);

    if (sortedForRender.length === 0) return null;

    // Gracefully clamp gutter badges inward when page is zoomed wider than viewport
    const isZoomedBeyondViewport = viewportWidth > 0 && displayWidth > viewportWidth - 48;
    const isEdgePin = badgePrefs.badgePlacement === 'edge_pin' || isZoomedBeyondViewport;
    const badgeHeightPx = badgePrefs.badgeSize === 'standard' ? 24 : 20;
    const badgeAnchorX = isEdgePin ? displayWidth - 6 : displayWidth + 6;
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

            {/* Group-composited highlight fill layers (zero seam stacking, zero muddy nested overlap) */}
            {preparedTextHighlights.map((item) => {
              const { thread, depth, style, mergedRects, maskId } = item;
              const { color } = style;
              const isActive = thread.id === activeThreadId;
              const isHovered = thread.id === hoveredThreadId;
              const isPulsing = thread.id === pulsingThreadId;
              const isOverlapping = overlappingIds.has(thread.id);
              const isPending = pendingThreadIds.has(thread.id);
              const groupOpacity =
                isActive || isHovered || isPulsing
                  ? color.activeGroupOpacity
                  : color.groupOpacity;
              const cornerRadius = depth >= 1 ? 2.5 : 2;

              return (
                <g
                  key={`fill-${thread.id}`}
                  data-thread-id={thread.id}
                  data-highlight-depth={depth}
                  data-highlight-color={color.name}
                  data-active={isActive ? 'true' : undefined}
                  data-overlapping={isOverlapping ? 'true' : undefined}
                  data-masked={maskId ? 'true' : undefined}
                  data-pending={isPending ? 'true' : undefined}
                  opacity={groupOpacity}
                  mask={maskId ? `url(#${maskId})` : undefined}
                  className={
                    isPending
                      ? 'animate-highlight-pulse transition-opacity duration-150'
                      : 'transition-opacity duration-150'
                  }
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

            {/* Optional Crisp Nested Accent Strokes for L1–L3 (rendered above fills, matching Model Piece 1:1) */}
            {preparedTextHighlights.map((item) => {
              const { thread, depth, style, mergedRects } = item;
              if (!style.showNestedAccent) return null;
              const { color, nestedAccent } = style;
              const strokeW = Math.max(1.25, Number((1.5 * nestedAccent.borderContrast).toFixed(2)));
              return (
                <g
                  key={`accent-${thread.id}`}
                  data-nested-accent={nestedAccent.style}
                  data-highlight-depth={depth}
                  pointerEvents="none"
                >
                  {mergedRects.map((r, idx) => {
                    const x = r.x * displayWidth;
                    const y = r.y * displayHeight;
                    const w = Math.max(1, r.width * displayWidth);
                    const h = Math.max(1, r.height * displayHeight);

                    if (nestedAccent.style === 'underline') {
                      const lineY = y + h - Math.max(0.75, strokeW * 0.45);
                      return (
                        <line
                          key={`${thread.id}-acc-${idx}`}
                          x1={x + 1}
                          y1={lineY}
                          x2={x + w - 1}
                          y2={lineY}
                          stroke={color.accent}
                          strokeWidth={strokeW}
                          strokeLinecap="round"
                          opacity={0.88}
                        />
                      );
                    }
                    if (nestedAccent.style === 'border') {
                      return (
                        <rect
                          key={`${thread.id}-acc-${idx}`}
                          x={x}
                          y={y}
                          width={w}
                          height={h}
                          rx={2.5}
                          ry={2.5}
                          fill="none"
                          stroke={color.accent}
                          strokeWidth={Math.max(1, strokeW * 0.75)}
                          opacity={0.82}
                        />
                      );
                    }
                    // 'ring'
                    return (
                      <rect
                        key={`${thread.id}-acc-${idx}`}
                        x={x - 1}
                        y={y - 1}
                        width={w + 2}
                        height={h + 2}
                        rx={3.5}
                        ry={3.5}
                        fill="none"
                        stroke={color.accent}
                        strokeWidth={Math.max(1.25, strokeW * 0.85)}
                        opacity={0.78}
                      />
                    );
                  })}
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
                data-connector-mode={badgePrefs.badgeConnector}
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
                  const depth = resolveThreadDepth(item.thread);
                  const { color } = resolveHighlightLevelStyle(depth, highlightPalette);
                  const startX = Math.min(item.highlightRightPx, displayWidth - 2);
                  const startY = item.highlightAnchorYPx;
                  const endX = isEdgePin ? displayWidth - 24 : displayWidth + 4;
                  const endY = item.badgeTopPx + badgeHeightPx / 2;
                  // Skip degenerate zero-length connectors when highlight already touches the badge
                  if (endX - startX < 4 && Math.abs(endY - startY) < 4) return null;
                  const ctrlOffset = Math.max(8, Math.min(28, Math.abs(endX - startX) * 0.45));
                  const c1x = endX >= startX ? startX + ctrlOffset : startX - ctrlOffset;
                  const c2x = endX >= startX ? endX - ctrlOffset : endX + ctrlOffset;
                  const isEmphasized = isHovered || isActive;
                  return (
                    <path
                      key={`conn-${item.thread.id}`}
                      data-connector-thread={item.thread.id}
                      d={`M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${endY}, ${endX} ${endY}`}
                      fill="none"
                      stroke={color.accent}
                      strokeLinecap="round"
                      strokeWidth={isEmphasized ? 1.35 : 1}
                      strokeDasharray={isEmphasized ? undefined : '3 3'}
                      opacity={isEmphasized ? 0.52 : 0.3}
                    />
                  );
                })}
              </svg>
            )}

          {/* Box Region Highlights — primary + appended boxes (strictly pointer-events-none) */}
          {boxEntries.map(({ thread, box, key }) => {
            const isActive = thread.id === activeThreadId;
            const isHovered = thread.id === hoveredThreadId;
            const isPulsing = thread.id === pulsingThreadId;
            const isOverlapping = overlappingIds.has(thread.id);
            const isPending = pendingThreadIds.has(thread.id);
            const depth = resolveThreadDepth(thread);
            const { color } = resolveHighlightLevelStyle(depth, highlightPalette);

            return (
              <div
                key={key}
                data-thread-id={thread.id}
                data-highlight-depth={depth}
                data-highlight-color={color.name}
                data-overlapping={isOverlapping ? 'true' : undefined}
                data-pending={isPending ? 'true' : undefined}
                className={`pointer-events-none absolute rounded-[4px] border-2 transition-all duration-150 ${
                  isPending ? 'animate-highlight-pulse' : ''
                } ${isPulsing ? 'animate-pdf-jump-pulse' : ''}`}
                style={{
                  left: `${box.x * 100}%`,
                  top: `${box.y * 100}%`,
                  width: `${box.width * 100}%`,
                  height: `${box.height * 100}%`,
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
              const depth = resolveThreadDepth(thread);
              const { color } = resolveHighlightLevelStyle(depth, highlightPalette);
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
    pencilOnlyModes,
    pdfRenderSharpness = 'sharp',
    highlightPalette,
    globalHierarchyMap,
    aiContextRects,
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
    searchHighlightQuery = '',
    activeSearchMatchIndexOnPage = null,
    onPageMeasured,
    onPageTextDensityDetected,
    onOpenThread,
    onCreateTextThread,
    onCreateBoxThread,
    onNotify,
    onNavigateInternalLink,
    registerPageElement,
  }) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const swipePreviewRef = useRef<HTMLDivElement | null>(null);
    const activeSearchMarkRef = useRef<HTMLDivElement | null>(null);

    const wordBoxesRef = useRef<PageWordBox[]>([]);
    const wordGeometryRef = useRef<WordGeometry[]>([]);
    const activeTouchPointersRef = useRef<Set<number>>(new Set());
    const swipeSessionRef = useRef<SwipeSession | null>(null);
    const lastSwipeEndAtRef = useRef<number>(0);
    const lastLinkFollowAtRef = useRef<number>(0);
    const linkTapStartRef = useRef<{
      pointerId: number;
      pointerType: string;
      x: number;
      y: number;
    } | null>(null);
    const activeLinkFlashTimerRef = useRef<number | null>(null);
    const boxDraggingRef = useRef<boolean>(false);
    const draftBoxRef = useRef<DraftBox | null>(null);
    const textBoxDraggingRef = useRef<boolean>(false);
    const textBoxPointerIdRef = useRef<number | null>(null);
    const textBoxDraftRef = useRef<DraftBox | null>(null);
    const textBoxPreviewRafRef = useRef<number>(0);

    const [isRendered, setIsRendered] = useState(false);
    const [textLayerRenderTick, setTextLayerRenderTick] = useState(0);
    const [pageLinks, setPageLinks] = useState<PdfPageLinkAnnotation[]>([]);
    const [hoveredLinkId, setHoveredLinkId] = useState<string | null>(null);
    const [activeLinkId, setActiveLinkId] = useState<string | null>(null);
    const [searchMatchBoxes, setSearchMatchBoxes] = useState<
      Array<{ matchIndex: number; rects: NormalizedRect[] }>
    >([]);
    const [draftBox, setDraftBox] = useState<DraftBox | null>(null);
    const [textBoxDraft, setTextBoxDraft] = useState<DraftBox | null>(null);
    const [tapAnchor, setTapAnchor] = useState<TapAnchorState | null>(null);
    const activeTapAnchor =
      selectionMode === 'swipe' && selectionPrefs.tapRangeAndDoubleTapBlock ? tapAnchor : null;
    const tapAnchorRef = useRef<TapAnchorState | null>(null);
    useEffect(() => {
      tapAnchorRef.current = activeTapAnchor;
    }, [activeTapAnchor]);

    useEffect(() => {
      if (!isVisible) return;
      let cancelled = false;
      void getCachedPageLinkAnnotations(pdfDoc, pageNumber).then((links) => {
        if (!cancelled) setPageLinks(links);
      });
      return () => {
        cancelled = true;
      };
    }, [pdfDoc, pageNumber, isVisible]);

    useEffect(() => {
      return () => {
        if (activeLinkFlashTimerRef.current !== null) {
          window.clearTimeout(activeLinkFlashTimerRef.current);
        }
      };
    }, []);

    const displayWidth = Math.max(1, Math.floor(baseWidth * scale));
    const displayHeight = Math.max(1, Math.floor(baseHeight * scale));

    const activeRenderTaskRef = useRef<{ cancel: () => void; promise: Promise<void> } | null>(null);

    const { pageHierarchy, sortedForRender, overlappingIds } = useMemo(() => {
      const hierarchy = computeHighlightHierarchy(threads, pageNumber);
      const overlapSet = new Set<string>();
      for (let i = 0; i < threads.length; i++) {
        for (let j = i + 1; j < threads.length; j++) {
          if (threadsOverlap(threads[i], threads[j], pageNumber)) {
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
    }, [threads, pageNumber]);

    useEffect(() => {
      registerPageElement(pageNumber, containerRef.current);
      return () => registerPageElement(pageNumber, null);
    }, [pageNumber, registerPageElement]);

    // 1. Render HiDPI/Retina PDF canvas cleanly, canceling any in-flight render task immediately
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!isVisible) {
        if (activeRenderTaskRef.current) {
          try {
            activeRenderTaskRef.current.cancel();
          } catch {
            // ignore
          }
          activeRenderTaskRef.current = null;
        }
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
          if (activeRenderTaskRef.current) {
            try {
              activeRenderTaskRef.current.cancel();
            } catch {
              // ignore
            }
            activeRenderTaskRef.current = null;
          }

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

          const outputScale = computePdfRenderOutputScale(
            viewport.width,
            viewport.height,
            pdfRenderSharpness,
            window.devicePixelRatio || 1
          );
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
          activeRenderTaskRef.current = renderTask;

          await renderTask.promise;
          if (activeRenderTaskRef.current === renderTask) {
            activeRenderTaskRef.current = null;
          }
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
          if (activeRenderTaskRef.current === renderTask) {
            activeRenderTaskRef.current = null;
          }
        }
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
      };
    }, [
      pdfDoc,
      pageNumber,
      scale,
      pdfRenderSharpness,
      isVisible,
      baseWidth,
      baseHeight,
      onPageMeasured,
    ]);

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
          setTextLayerRenderTick((t) => t + 1);

          if (
            (selectionModeRef.current === 'swipe' ||
              selectionModeRef.current === 'box' ||
              selectionModeRef.current === 'textbox') &&
            !ocrPage
          ) {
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
              const geo = buildWordGeometryFromTextLayer(div, pageEl);
              if (geo.length > 0) {
                wordGeometryRef.current = geo;
              } else {
                const cached = await getPageWordGeometry(pdfDoc, pageNumber);
                if (!cancelled && cached.length > 0) {
                  wordGeometryRef.current = cached;
                }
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

    // 2a. Compute non-mutating overlay rects for Unified Search matches on the visible text layer
    useEffect(() => {
      const trimmed = searchHighlightQuery.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!trimmed || !isVisible || !mountTextLayer) {
        return;
      }

      const textDiv = textLayerRef.current;
      const pageEl = containerRef.current;
      if (!textDiv || !pageEl) {
        return;
      }

      const frameId = requestAnimationFrame(() => {
        const pageRect = pageEl.getBoundingClientRect();
        if (pageRect.width <= 0 || pageRect.height <= 0) return;

        const chars: string[] = [];
        const nodes: Array<Text | null> = [];
        const offsets: number[] = [];

        const walker = document.createTreeWalker(textDiv, NodeFilter.SHOW_TEXT);
        let currentNode = walker.nextNode() as Text | null;
        while (currentNode) {
          const val = currentNode.nodeValue || '';
          if (val.length > 0) {
            const firstCharIsWs = /^\s/.test(val.replace(/\u00a0/g, ' '));
            if (chars.length > 0 && chars[chars.length - 1] !== ' ' && !firstCharIsWs) {
              chars.push(' ');
              nodes.push(null);
              offsets.push(-1);
            }
            for (let i = 0; i < val.length; i++) {
              const rawCh = val[i];
              const ch = rawCh === '\u00a0' ? ' ' : rawCh;
              if (/\s/.test(ch)) {
                if (chars.length > 0 && chars[chars.length - 1] !== ' ') {
                  chars.push(' ');
                  nodes.push(currentNode);
                  offsets.push(i);
                }
              } else {
                chars.push(ch.toLowerCase());
                nodes.push(currentNode);
                offsets.push(i);
              }
            }
          }
          currentNode = walker.nextNode() as Text | null;
        }

        const haystack = chars.join('');
        if (!haystack) {
          setSearchMatchBoxes([]);
          return;
        }

        const boxes: Array<{ matchIndex: number; rects: NormalizedRect[] }> = [];
        let cursor = 0;
        let matchIdx = 0;
        while (cursor <= haystack.length - trimmed.length && matchIdx < 40) {
          const found = haystack.indexOf(trimmed, cursor);
          if (found === -1) break;
          let sIdx = found;
          let eIdx = found + trimmed.length - 1;
          while (sIdx <= eIdx && !nodes[sIdx]) sIdx += 1;
          while (eIdx >= sIdx && !nodes[eIdx]) eIdx -= 1;

          if (sIdx <= eIdx && nodes[sIdx] && nodes[eIdx]) {
            try {
              const range = document.createRange();
              range.setStart(nodes[sIdx]!, offsets[sIdx]);
              range.setEnd(nodes[eIdx]!, offsets[eIdx] + 1);
              const rects = normalizeAndMergeClientRects(range.getClientRects(), pageRect);
              if (rects.length > 0) {
                boxes.push({ matchIndex: matchIdx, rects });
              }
            } catch {
              // Ignore range errors on detached nodes
            }
          }
          matchIdx += 1;
          cursor = found + Math.max(1, trimmed.length);
        }

        setSearchMatchBoxes(boxes);
      });

      return () => cancelAnimationFrame(frameId);
    }, [searchHighlightQuery, textLayerRenderTick, scale, isVisible, mountTextLayer]);

    // Smoothly scroll the active search match into view when navigating to a PDF result
    useEffect(() => {
      if (activeSearchMatchIndexOnPage === null || activeSearchMatchIndexOnPage === undefined) return;
      if (searchMatchBoxes.length === 0) return;
      const el = activeSearchMarkRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.top < 76 || rect.bottom > window.innerHeight - 40) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    }, [activeSearchMatchIndexOnPage, searchMatchBoxes]);

    // 2b. Sync OCR word boxes & WordGeometry into Swipe engine when an OCR page is active
    useEffect(() => {
      if (ocrPage && ocrPage.words.length > 0) {
        wordBoxesRef.current = buildWordBoxesFromOcrWords(ocrPage.words);
        wordGeometryRef.current = buildWordGeometryFromOcrWords(ocrPage.words);
      } else if (!ocrPage) {
        wordBoxesRef.current = [];
        wordGeometryRef.current = [];
      }
    }, [ocrPage]);

    // 2c. Lazily populate Swipe / Box / Text Box word-box & WordGeometry cache
    useEffect(() => {
      if (
        (selectionMode !== 'swipe' && selectionMode !== 'box' && selectionMode !== 'textbox') ||
        !isVisible
      ) {
        return;
      }
      if (ocrPage && ocrPage.words.length > 0) {
        if (wordBoxesRef.current.length === 0) {
          wordBoxesRef.current = buildWordBoxesFromOcrWords(ocrPage.words);
        }
        if (wordGeometryRef.current.length === 0) {
          wordGeometryRef.current = buildWordGeometryFromOcrWords(ocrPage.words);
        }
        return;
      }
      const div = textLayerRef.current;
      const pageEl = containerRef.current;
      if (mountTextLayer && div && pageEl && div.childNodes.length > 0) {
        if (wordBoxesRef.current.length === 0) {
          const extracted = extractWordBoxesFromTextLayer(div, pageEl);
          if (extracted.length > 0) wordBoxesRef.current = extracted;
        }
        if (wordGeometryRef.current.length === 0) {
          const geo = buildWordGeometryFromTextLayer(div, pageEl);
          if (geo.length > 0) {
            wordGeometryRef.current = geo;
            return;
          }
        }
      }
      if (wordGeometryRef.current.length === 0) {
        const cached = getCachedPageWordGeometry(pdfDoc, pageNumber);
        if (cached && cached.length > 0) {
          wordGeometryRef.current = cached;
          return;
        }
        let cancelled = false;
        void getPageWordGeometry(pdfDoc, pageNumber).then((geo) => {
          if (!cancelled && geo.length > 0 && wordGeometryRef.current.length === 0) {
            wordGeometryRef.current = geo;
          }
        });
        return () => {
          cancelled = true;
        };
      }
    }, [pdfDoc, pageNumber, selectionMode, isVisible, mountTextLayer, ocrPage]);

    // Clear pending Tap-Start anchor on Escape key
    useEffect(() => {
      if (!activeTapAnchor) return;
      const onKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') setTapAnchor(null);
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [activeTapAnchor]);

    const isTextPencilLocked = selectionMode === 'text' && Boolean(pencilOnlyModes.text);
    const isPenOnlySwipe =
      selectionMode === 'swipe' && (Boolean(pencilOnlyModes.swipe) || swipeInputMode === 'pen-only');
    const isTouchAndPenSwipe = selectionMode === 'swipe' && !isPenOnlySwipe;
    const isPenOnlyBox =
      (selectionMode === 'box' || selectionMode === 'textbox') && pencilOnlyModes[selectionMode];

    const lastTextInputKindRef = useRef<'mouse' | 'pen' | 'touch'>('mouse');

    // 3. iPadOS Safari Per-Mode Apple Pencil Lock & non-passive touch listeners for Text, Swipe, Text Box, and Box modes
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;

      const isSmartTouchSwipe =
        isTouchAndPenSwipe && selectionPrefs.smartWordPaintSwipe;
      const isBoxMode = selectionMode === 'box';
      const isTextBoxMode = selectionMode === 'textbox';

      // Ensure stale finger-block class is cleared whenever Text Pencil Lock is OFF
      if (!isTextPencilLocked) {
        el.classList.remove('text-finger-blocked');
      }

      if (
        !isTextPencilLocked &&
        !isPenOnlySwipe &&
        !isSmartTouchSwipe &&
        !isBoxMode &&
        !isTextBoxMode
      ) {
        return;
      }

      const onPointerDownCapture = (e: PointerEvent) => {
        if (!isTextPencilLocked) return;
        if (e.pointerType === 'pen') {
          lastTextInputKindRef.current = 'pen';
          el.classList.remove('text-finger-blocked');
        } else if (e.pointerType === 'mouse') {
          lastTextInputKindRef.current = 'mouse';
          el.classList.remove('text-finger-blocked');
        } else if (e.pointerType === 'touch') {
          lastTextInputKindRef.current = 'touch';
          el.classList.add('text-finger-blocked');
        }
      };

      const onSelectStart = (e: Event) => {
        if (isTextPencilLocked && lastTextInputKindRef.current === 'touch') {
          e.preventDefault();
        }
      };

      const onTouchStart = (e: TouchEvent) => {
        const isStylus = hasStylusTouch(e.changedTouches);
        if (isPenOnlyBox || isPenOnlySwipe) {
          // A resting Pencil must not make a simultaneous finger gesture non-scrollable.
          if (isStylus && e.cancelable) e.preventDefault();
          return;
        }
        if (isTextPencilLocked) {
          if (isStylus) {
            lastTextInputKindRef.current = 'pen';
            el.classList.remove('text-finger-blocked');
          } else {
            lastTextInputKindRef.current = 'touch';
            el.classList.add('text-finger-blocked');
          }
          // Never preventDefault on finger touch in Text mode so native scrolling/pinch-zoom work smoothly
          return;
        }

        if (isSmartTouchSwipe && e.touches.length >= 2) {
          // Two-finger pan / pinch-to-zoom: immediately yield active single-finger swipe
          const session = swipeSessionRef.current;
          if (session) {
            if (session.rafId) cancelAnimationFrame(session.rafId);
            swipeSessionRef.current = null;
            const previewEl = swipePreviewRef.current;
            if (previewEl && previewEl.childNodes.length > 0) previewEl.innerHTML = '';
          }
        } else if (isTextBoxMode && e.touches.length >= 2) {
          // Two-finger pan / pinch-to-zoom: immediately yield active single-finger Text Box drag
          if (textBoxDraggingRef.current || textBoxDraftRef.current) {
            textBoxDraggingRef.current = false;
            textBoxPointerIdRef.current = null;
            textBoxDraftRef.current = null;
            if (textBoxPreviewRafRef.current) {
              cancelAnimationFrame(textBoxPreviewRafRef.current);
              textBoxPreviewRafRef.current = 0;
            }
            setTextBoxDraft(null);
            const previewEl = swipePreviewRef.current;
            if (previewEl && previewEl.childNodes.length > 0) previewEl.innerHTML = '';
          }
        }
      };

      const onTouchMove = (e: TouchEvent) => {
        const isStylus = hasStylusTouch(e.changedTouches);
        if (isPenOnlyBox || isPenOnlySwipe) {
          // A resting Pencil must not make a simultaneous finger gesture non-scrollable.
          if (isStylus && e.cancelable) e.preventDefault();
          return;
        }
        if (isTextPencilLocked) {
          return;
        }
        if (isSmartTouchSwipe) {
          if (e.touches.length === 1 && swipeSessionRef.current) {
            // Lock 1-finger drag to painting while letting 2-finger pan/pinch pass through
            e.preventDefault();
          }
        } else if (isTextBoxMode) {
          if (e.touches.length === 1 && textBoxDraggingRef.current) {
            // Lock 1-finger drag to Text Box marquee while letting 2-finger pan/pinch pass through
            e.preventDefault();
          }
        } else if (isBoxMode && !isPenOnlyBox && boxDraggingRef.current) {
          e.preventDefault();
        }
      };

      el.addEventListener('pointerdown', onPointerDownCapture, { capture: true, passive: true });
      el.addEventListener('selectstart', onSelectStart);
      el.addEventListener('touchstart', onTouchStart, { passive: false, capture: true });
      el.addEventListener('touchmove', onTouchMove, { passive: false });
      return () => {
        el.removeEventListener('pointerdown', onPointerDownCapture, { capture: true });
        el.removeEventListener('selectstart', onSelectStart);
        el.removeEventListener('touchstart', onTouchStart, { capture: true });
        el.removeEventListener('touchmove', onTouchMove);
        el.classList.remove('text-finger-blocked');
      };
    }, [
      selectionMode,
      isTextPencilLocked,
      isPenOnlySwipe,
      isTouchAndPenSwipe,
      isPenOnlyBox,
      selectionPrefs.smartWordPaintSwipe,
    ]);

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

        const matches = threads.filter((t) => pointHitsThread(t, nx, ny, tolX, tolY, pageNumber));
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
        const rectsOnPage = getThreadRectsOnPage(primary, pageNumber);
        const bbox = getThreadBoundingBox(rectsOnPage, null);
        if (!bbox) return false;

        const orderedForSwitcher = sortOverlappingThreadsForSwitcher(matches, pageHierarchy);
        onOpenThread(primary, computeAnchorFromNormalized(bbox), orderedForSwitcher);
        return true;
      },
      [threads, pageNumber, pageHierarchy, onOpenThread, computeAnchorFromNormalized]
    );

    const findLinkAtClientPoint = useCallback(
      (clientX: number, clientY: number): PdfPageLinkAnnotation | null => {
        if (pageLinks.length === 0) return null;
        const pageEl = containerRef.current;
        if (!pageEl) return null;
        const rect = pageEl.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        const xPct = ((clientX - rect.left) / rect.width) * 100;
        const yPct = ((clientY - rect.top) / rect.height) * 100;
        if (xPct < 0 || xPct > 100 || yPct < 0 || yPct > 100) return null;

        // Small tolerance (~0.25%) makes compact TOC/superscript links comfortable to tap on iPad
        const pad = 0.25;
        for (const link of pageLinks) {
          if (
            xPct >= link.leftPct - pad &&
            xPct <= link.leftPct + link.widthPct + pad &&
            yPct >= link.topPct - pad &&
            yPct <= link.topPct + link.heightPct + pad
          ) {
            return link;
          }
        }
        return null;
      },
      [pageLinks]
    );

    const followPdfLink = useCallback(
      (link: PdfPageLinkAnnotation) => {
        lastLinkFollowAtRef.current = performance.now();
        setActiveLinkId(link.id);
        if (activeLinkFlashTimerRef.current !== null) {
          window.clearTimeout(activeLinkFlashTimerRef.current);
        }
        activeLinkFlashTimerRef.current = window.setTimeout(() => {
          setActiveLinkId((cur) => (cur === link.id ? null : cur));
        }, 280);

        if (link.url) {
          window.open(link.url, '_blank', 'noopener,noreferrer');
          return;
        }
        if (typeof link.targetPage === 'number' && link.targetPage >= 1) {
          onNavigateInternalLink?.(link.targetPage, pageNumber);
          return;
        }
        if (link.dest) {
          void resolvePdfLinkDestinationPage(pdfDoc, link.dest).then((resolved) => {
            if (resolved !== null) {
              onNavigateInternalLink?.(resolved, pageNumber);
            }
          });
        }
      },
      [onNavigateInternalLink, pageNumber, pdfDoc]
    );

    const handlePageClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        if (selectionMode === 'box' && !isPenOnlyBox) return;
        if (selectionMode === 'textbox') {
          if (!isPenOnlyBox) return;
          // Pen and mouse taps are already handled on pointerup by the capture surface.
          const kind = (e.nativeEvent as PointerEvent).pointerType;
          if (kind === 'pen' || kind === 'mouse') return;
        }
        if (isTouchAndPenSwipe) return;
        if (performance.now() - lastSwipeEndAtRef.current < 260) return;
        if (performance.now() - lastLinkFollowAtRef.current < 320) return;
        if (threads.length === 0) return;

        const target = e.target as HTMLElement | null;
        if (target?.closest('[data-thread-badge]')) return;

        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
          return;
        }

        openExistingHighlightAtClientPoint(e.clientX, e.clientY);
      },
      [
        selectionMode,
        isPenOnlyBox,
        isTouchAndPenSwipe,
        threads.length,
        openExistingHighlightAtClientPoint,
      ]
    );

    const handleBadgeClick = useCallback(
      (e: React.MouseEvent, thread: HighlightThread) => {
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
          return;
        }
        e.stopPropagation();
        const rectsOnPage = getThreadRectsOnPage(thread, pageNumber);
        const bbox = getThreadBoundingBox(rectsOnPage, thread.box);
        if (!bbox) return;

        const overlapping = threads.filter(
          (t) => t.id === thread.id || threadsOverlap(thread, t, pageNumber)
        );
        const orderedForSwitcher = sortOverlappingThreadsForSwitcher(overlapping, pageHierarchy);

        onOpenThread(
          thread,
          computeAnchorFromNormalized(bbox),
          orderedForSwitcher.length > 1 ? orderedForSwitcher : undefined
        );
      },
      [threads, pageNumber, pageHierarchy, onOpenThread, computeAnchorFromNormalized]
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

    const ensureWordGeometryReady = useCallback((): WordGeometry[] => {
      if (wordGeometryRef.current.length > 0) return wordGeometryRef.current;
      if (ocrPage && ocrPage.words.length > 0) {
        wordGeometryRef.current = buildWordGeometryFromOcrWords(ocrPage.words);
        return wordGeometryRef.current;
      }
      const textDiv = textLayerRef.current;
      const pageEl = containerRef.current;
      if (textDiv && pageEl && textDiv.childNodes.length > 0) {
        const geo = buildWordGeometryFromTextLayer(textDiv, pageEl);
        if (geo.length > 0) {
          wordGeometryRef.current = geo;
          return geo;
        }
      }
      const cached = getCachedPageWordGeometry(pdfDoc, pageNumber);
      if (cached && cached.length > 0) {
        wordGeometryRef.current = cached;
        return cached;
      }
      return wordGeometryRef.current;
    }, [ocrPage, pdfDoc, pageNumber]);

    const shouldAcceptSwipePointer = useCallback(
      (pointerType: string): boolean => {
        if (selectionMode !== 'swipe') return false;
        if (!isPenOnlySwipe) {
          return pointerType === 'touch' || pointerType === 'pen' || pointerType === 'mouse';
        }
        // Windows PC safeguard: when Pencil-locked, block finger 'touch' while ALWAYS allowing 'pen' and 'mouse'
        return pointerType === 'pen' || pointerType === 'mouse';
      },
      [selectionMode, isPenOnlySwipe]
    );

    const flushSwipePreviewFrame = useCallback(() => {
      const session = swipeSessionRef.current;
      if (!session) return;
      session.rafId = 0;

      if (!session.hasPendingPoint) return;
      session.hasPendingPoint = false;

      if (session.useSmartGeometry) {
        const geo = wordGeometryRef.current;
        const pageEl = containerRef.current;
        if (geo.length === 0 || !pageEl) return;
        const pr = pageEl.getBoundingClientRect();
        if (pr.width <= 0 || pr.height <= 0) return;

        const hitIdx = hitTestWordGeometry(geo, session.pendingNx, session.pendingNy, pr.width, pr.height, {
          allowNearestFallback: true,
          sensitivity: selectionPrefs.swipeSnapSensitivity,
        });
        if (hitIdx < 0) return;

        if (session.startWordIdx < 0) {
          session.startWordIdx = hitIdx;
        }
        session.currentWordIdx = hitIdx;

        const sliced = sliceWordGeometryRange(geo, session.startWordIdx, session.currentWordIdx);
        drawSwipePreview(mergeWordGeometryRects(sliced));
        return;
      }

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
        if (target?.closest('[data-thread-badge]') || target?.closest('[data-tap-anchor-hint]')) {
          return;
        }

        if (e.pointerType === 'touch') {
          activeTouchPointersRef.current.add(e.pointerId);
          if (activeTouchPointersRef.current.size >= 2) {
            // Allow 2-finger pan / pinch-to-zoom to pass through cleanly
            cancelActiveSwipeSession();
            return;
          }
        }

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

        const nx = Math.max(0, Math.min(1, (e.clientX - pr.left) / pr.width));
        const ny = Math.max(0, Math.min(1, (e.clientY - pr.top) / pr.height));
        const useSmart = selectionPrefs.smartWordPaintSwipe;

        if (useSmart) {
          const geo = ensureWordGeometryReady();
          const startWordIdx = hitTestWordGeometry(geo, nx, ny, pr.width, pr.height, {
            allowNearestFallback: true,
            sensitivity: selectionPrefs.swipeSnapSensitivity,
          });

          swipeSessionRef.current = {
            pointerId: e.pointerId,
            pointerType: e.pointerType,
            startClientX: e.clientX,
            startClientY: e.clientY,
            startWordIdx,
            currentWordIdx: startWordIdx,
            columnBounds: null,
            useSmartGeometry: true,
            moved: false,
            captureEl: e.currentTarget,
            rafId: 0,
            pendingNx: nx,
            pendingNy: ny,
            hasPendingPoint: false,
          };

          if (startWordIdx >= 0 && geo[startWordIdx] && !tapAnchorRef.current) {
            drawSwipePreview(mergeWordGeometryRects([geo[startWordIdx]]));
          }
          return;
        }

        const words = ensureWordBoxesReady();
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
          useSmartGeometry: false,
          moved: false,
          captureEl: e.currentTarget,
          rafId: 0,
          pendingNx: nx,
          pendingNy: ny,
          hasPendingPoint: false,
        };

        if (startWordIdx >= 0 && words[startWordIdx] && !tapAnchorRef.current) {
          drawSwipePreview(mergeWordBoxesToLineRects([words[startWordIdx]]));
        }
      },
      [
        selectionMode,
        shouldAcceptSwipePointer,
        cancelActiveSwipeSession,
        ensureWordGeometryReady,
        ensureWordBoxesReady,
        drawSwipePreview,
        selectionPrefs.smartWordPaintSwipe,
        selectionPrefs.swipeSnapSensitivity,
        selectionPrefs.tableColumnContainment,
      ]
    );

    const handleSwipePointerMove = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        const session = swipeSessionRef.current;
        if (!session || session.pointerId !== e.pointerId) return;

        if (e.pointerType === 'touch' && activeTouchPointersRef.current.size >= 2) {
          cancelActiveSwipeSession();
          return;
        }

        const pageEl = containerRef.current;
        if (!pageEl) return;
        const pr = pageEl.getBoundingClientRect();
        if (pr.width <= 0 || pr.height <= 0) return;

        const moveThreshold = selectionPrefs.tapRangeAndDoubleTapBlock ? 8 : 6;
        const dist = Math.hypot(e.clientX - session.startClientX, e.clientY - session.startClientY);
        if (dist >= moveThreshold) {
          session.moved = true;
          if (tapAnchorRef.current) {
            setTapAnchor(null);
          }
        }

        session.pendingNx = Math.max(0, Math.min(1, (e.clientX - pr.left) / pr.width));
        session.pendingNy = Math.max(0, Math.min(1, (e.clientY - pr.top) / pr.height));
        session.hasPendingPoint = true;

        if (!session.rafId) {
          session.rafId = requestAnimationFrame(flushSwipePreviewFrame);
        }
      },
      [flushSwipePreviewFrame, cancelActiveSwipeSession, selectionPrefs.tapRangeAndDoubleTapBlock]
    );

    const handleSwipePointerUp = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.pointerType === 'touch') {
          activeTouchPointersRef.current.delete(e.pointerId);
        }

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
        const pr = pageEl?.getBoundingClientRect();
        const hasValidRect = Boolean(pr && pr.width > 0 && pr.height > 0);
        const moveThreshold = selectionPrefs.tapRangeAndDoubleTapBlock ? 8 : 6;

        if (hasValidRect && pr) {
          const dist = Math.hypot(
            e.clientX - session.startClientX,
            e.clientY - session.startClientY
          );
          if (dist >= moveThreshold) {
            session.moved = true;
          }
        }

        const nx = hasValidRect && pr ? Math.max(0, Math.min(1, (e.clientX - pr.left) / pr.width)) : 0;
        const ny = hasValidRect && pr ? Math.max(0, Math.min(1, (e.clientY - pr.top) / pr.height)) : 0;

        const useSmart = session.useSmartGeometry;
        const columnBounds = session.columnBounds;
        let startWordIdx = session.startWordIdx;
        let currentWordIdx = session.currentWordIdx;
        const moved = session.moved;

        if (hasValidRect && pr && moved) {
          if (useSmart) {
            const geo = wordGeometryRef.current;
            if (geo.length > 0) {
              const hitIdx = hitTestWordGeometry(geo, nx, ny, pr.width, pr.height, {
                allowNearestFallback: true,
                sensitivity: selectionPrefs.swipeSnapSensitivity,
              });
              if (hitIdx >= 0) {
                if (startWordIdx < 0) startWordIdx = hitIdx;
                currentWordIdx = hitIdx;
              }
            }
          } else {
            const words = wordBoxesRef.current;
            if (words.length > 0) {
              const hitIdx = findNearestWordIndex(words, nx, ny, {
                sensitivity: selectionPrefs.swipeSnapSensitivity,
                columnBounds,
              });
              if (hitIdx >= 0) {
                if (startWordIdx < 0) startWordIdx = hitIdx;
                currentWordIdx = hitIdx;
              }
            }
          }
        }

        swipeSessionRef.current = null;
        clearSwipePreview();

        // Tap handling (minimal movement)
        if (!moved) {
          lastSwipeEndAtRef.current = performance.now();
          const tapTravel = Math.hypot(
            e.clientX - session.startClientX,
            e.clientY - session.startClientY
          );

          // In Swipe mode, Apple Pencil (`pen`) always highlights; a short finger/mouse tap (< 6px)
          // without a pending tap-range anchor follows any PDF link cleanly.
          if (e.pointerType !== 'pen' && tapTravel < 6 && !tapAnchorRef.current) {
            const hitLink = findLinkAtClientPoint(e.clientX, e.clientY);
            if (hitLink) {
              followPdfLink(hitLink);
              return;
            }
          }

          if (selectionPrefs.tapRangeAndDoubleTapBlock && hasValidRect && pr) {
            const geo = ensureWordGeometryReady();
            const tapHitIdx = hitTestWordGeometry(geo, nx, ny, pr.width, pr.height, {
              allowNearestFallback: false,
            });
            const existingAnchor = tapAnchorRef.current;
            const now = performance.now();

            if (existingAnchor) {
              // Tapping empty whitespace cancels the pending anchor
              if (tapHitIdx < 0) {
                setTapAnchor(null);
                return;
              }

              // Double-tap on the same word (< 320 ms): select contiguous visual block
              if (
                tapHitIdx === existingAnchor.wordIdx &&
                now - existingAnchor.timestamp < 320
              ) {
                setTapAnchor(null);
                const blockWords = getContiguousBlockWords(geo, tapHitIdx);
                if (blockWords.length > 0) {
                  const selectedText = assembleWordGeometryText(
                    blockWords,
                    selectionPrefs.normalizeSelectionSpaces
                  );
                  const rects = mergeWordGeometryRects(blockWords);
                  const bbox = getThreadBoundingBox(rects, null);
                  if (selectedText && rects.length > 0 && bbox) {
                    onCreateTextThread(
                      pageNumber,
                      selectedText,
                      rects,
                      computeAnchorFromNormalized(bbox)
                    );
                  }
                }
                return;
              }

              // Second tap on another word (or > 320ms): Tap-Start -> Tap-End visual range
              setTapAnchor(null);
              const rangeWords = sliceWordGeometryRange(geo, existingAnchor.wordIdx, tapHitIdx);
              if (rangeWords.length > 0) {
                const selectedText = assembleWordGeometryText(
                  rangeWords,
                  selectionPrefs.normalizeSelectionSpaces
                );
                const rects = mergeWordGeometryRects(rangeWords);
                const bbox = getThreadBoundingBox(rects, null);
                if (selectedText && rects.length > 0 && bbox) {
                  onCreateTextThread(
                    pageNumber,
                    selectedText,
                    rects,
                    computeAnchorFromNormalized(bbox)
                  );
                }
              }
              return;
            }

            // No pending anchor yet: open existing highlight if tapped, else set start anchor
            if (openExistingHighlightAtClientPoint(e.clientX, e.clientY)) {
              return;
            }

            if (tapHitIdx >= 0 && geo[tapHitIdx]) {
              setTapAnchor({
                wordIdx: tapHitIdx,
                rect: geo[tapHitIdx].normRect,
                timestamp: now,
              });
            }
            return;
          }

          openExistingHighlightAtClientPoint(e.clientX, e.clientY);
          return;
        }

        // Drag completed: commit highlight
        if (useSmart) {
          const geo = wordGeometryRef.current;
          if (geo.length === 0 || startWordIdx < 0 || currentWordIdx < 0) return;

          const selectedWords = sliceWordGeometryRange(geo, startWordIdx, currentWordIdx);
          if (selectedWords.length === 0) return;

          const selectedText = assembleWordGeometryText(
            selectedWords,
            selectionPrefs.normalizeSelectionSpaces
          );
          const rects = mergeWordGeometryRects(selectedWords);
          const bbox = getThreadBoundingBox(rects, null);
          if (!selectedText || rects.length === 0 || !bbox) return;

          lastSwipeEndAtRef.current = performance.now();
          onCreateTextThread(pageNumber, selectedText, rects, computeAnchorFromNormalized(bbox));
          return;
        }

        const words = wordBoxesRef.current;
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
        ensureWordGeometryReady,
        findLinkAtClientPoint,
        followPdfLink,
        openExistingHighlightAtClientPoint,
        onCreateTextThread,
        pageNumber,
        computeAnchorFromNormalized,
        selectionPrefs.swipeSnapSensitivity,
        selectionPrefs.normalizeSelectionSpaces,
        selectionPrefs.tapRangeAndDoubleTapBlock,
      ]
    );

    const handleSwipePointerCancel = useCallback(
      (e: React.PointerEvent<HTMLDivElement>) => {
        if (e.pointerType === 'touch') {
          activeTouchPointersRef.current.delete(e.pointerId);
        }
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
      // Per-Mode Apple Pencil Lock for Box mode: block finger touch, always allow Apple Pencil ('pen') & 'mouse'
      if (isPenOnlyBox && e.pointerType === 'touch') return;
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

      const cropDataUrl = cropCanvasRegion(canvas, normalizedBox, 1024, 0.78);
      if (!cropDataUrl) return;
      const anchor = computeAnchorFromNormalized(normalizedBox);

      // Upgrade 4: Instant Native Text Extraction for Box crops when toggle is ON and OCR (Forced) is OFF
      const allowFastNativeBox =
        selectionPrefs.boxNativeTextExtraction && !ocrPage?.forced;

      if (!allowFastNativeBox) {
        onCreateBoxThread(pageNumber, normalizedBox, cropDataUrl, anchor, undefined);
        return;
      }

      const finishBoxWithGeometry = (geo: WordGeometry[]) => {
        if (geo.length > 0) {
          const extracted = extractBoxNativeText(
            geo,
            normalizedBox,
            selectionPrefs.normalizeSelectionSpaces
          );
          if (extracted.nonWhitespaceChars >= 12) {
            onCreateBoxThread(pageNumber, normalizedBox, cropDataUrl, anchor, extracted.text);
            return;
          }
        }
        onCreateBoxThread(pageNumber, normalizedBox, cropDataUrl, anchor, undefined);
      };

      const readyGeo = ensureWordGeometryReady();
      if (readyGeo.length > 0) {
        finishBoxWithGeometry(readyGeo);
        return;
      }

      void getPageWordGeometry(pdfDoc, pageNumber)
        .then((geo) => {
          if (geo.length > 0 && wordGeometryRef.current.length === 0) {
            wordGeometryRef.current = geo;
          }
          finishBoxWithGeometry(geo);
        })
        .catch(() => {
          onCreateBoxThread(pageNumber, normalizedBox, cropDataUrl, anchor, undefined);
        });
    };

    // Text Box Selection Pointer Handlers (drag-rectangle ergonomics, tight text highlights, strictly zero image/OCR)
    const cancelActiveTextBoxSession = useCallback(() => {
      textBoxDraggingRef.current = false;
      textBoxPointerIdRef.current = null;
      textBoxDraftRef.current = null;
      if (textBoxPreviewRafRef.current) {
        cancelAnimationFrame(textBoxPreviewRafRef.current);
        textBoxPreviewRafRef.current = 0;
      }
      setTextBoxDraft(null);
      clearSwipePreview();
    }, [clearSwipePreview]);

    useEffect(() => {
      if (selectionMode !== 'textbox') {
        textBoxDraggingRef.current = false;
        textBoxPointerIdRef.current = null;
        textBoxDraftRef.current = null;
        if (textBoxPreviewRafRef.current) {
          cancelAnimationFrame(textBoxPreviewRafRef.current);
          textBoxPreviewRafRef.current = 0;
        }
        clearSwipePreview();
      }
    }, [selectionMode, clearSwipePreview]);

    const flushTextBoxLivePreview = useCallback(() => {
      textBoxPreviewRafRef.current = 0;
      const draft = textBoxDraftRef.current;
      const el = containerRef.current;
      if (!draft || !el) {
        clearSwipePreview();
        return;
      }
      const pr = el.getBoundingClientRect();
      if (pr.width <= 0 || pr.height <= 0) return;

      const x1 = Math.min(draft.startX, draft.currX);
      const y1 = Math.min(draft.startY, draft.currY);
      const w = Math.abs(draft.currX - draft.startX);
      const h = Math.abs(draft.currY - draft.startY);
      if (w < 4 && h < 4) {
        clearSwipePreview();
        return;
      }

      const normBox: NormalizedRect = {
        x: Math.max(0, Math.min(1, x1 / pr.width)),
        y: Math.max(0, Math.min(1, y1 / pr.height)),
        width: Math.max(0.002, Math.min(1 - x1 / pr.width, w / pr.width)),
        height: Math.max(0.002, Math.min(1 - y1 / pr.height, h / pr.height)),
      };

      const geo = ensureWordGeometryReady();
      if (geo.length === 0) {
        clearSwipePreview();
        return;
      }

      const preview = extractTextBoxSelection(geo, normBox, {
        normalizeSpaces: selectionPrefs.normalizeSelectionSpaces,
        overlapThreshold: 0.3,
      });
      drawSwipePreview(preview.rects);
    }, [
      clearSwipePreview,
      drawSwipePreview,
      ensureWordGeometryReady,
      selectionPrefs.normalizeSelectionSpaces,
    ]);

    const handleTextBoxPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (selectionMode !== 'textbox') return;
      if (isPenOnlyBox && e.pointerType === 'touch') return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.pointerType === 'touch') {
        activeTouchPointersRef.current.add(e.pointerId);
        if (activeTouchPointersRef.current.size >= 2) {
          cancelActiveTextBoxSession();
          return;
        }
      }
      const el = containerRef.current;
      if (!el) return;
      e.preventDefault();
      textBoxDraggingRef.current = true;
      textBoxPointerIdRef.current = e.pointerId;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const initial: DraftBox = { startX: x, startY: y, currX: x, currY: y };
      textBoxDraftRef.current = initial;
      setTextBoxDraft(initial);

      // Warm up word geometry so live preview snaps immediately on first move
      const readyGeo = ensureWordGeometryReady();
      if (readyGeo.length === 0) {
        void getPageWordGeometry(pdfDoc, pageNumber).then((geo) => {
          if (geo.length > 0 && wordGeometryRef.current.length === 0) {
            wordGeometryRef.current = geo;
            if (textBoxDraggingRef.current && textBoxDraftRef.current) {
              flushTextBoxLivePreview();
            }
          }
        });
      }
    };

    const handleTextBoxPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (!textBoxDraggingRef.current || textBoxPointerIdRef.current !== e.pointerId) return;
      if (e.pointerType === 'touch' && activeTouchPointersRef.current.size >= 2) {
        cancelActiveTextBoxSession();
        return;
      }
      const current = textBoxDraftRef.current;
      if (!current) return;
      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
      const y = Math.max(0, Math.min(rect.height, e.clientY - rect.top));
      const updated: DraftBox = { ...current, currX: x, currY: y };
      textBoxDraftRef.current = updated;
      setTextBoxDraft(updated);

      if (!textBoxPreviewRafRef.current) {
        textBoxPreviewRafRef.current = requestAnimationFrame(flushTextBoxLivePreview);
      }
    };

    const handleTextBoxPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'touch') {
        activeTouchPointersRef.current.delete(e.pointerId);
      }
      try {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) {
          e.currentTarget.releasePointerCapture(e.pointerId);
        }
      } catch {
        // ignore
      }

      if (textBoxPointerIdRef.current !== e.pointerId) return;
      const finished = textBoxDraftRef.current;
      cancelActiveTextBoxSession();

      if (!finished) return;

      const el = containerRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const x1 = Math.min(finished.startX, finished.currX);
      const y1 = Math.min(finished.startY, finished.currY);
      const w = Math.abs(finished.currX - finished.startX);
      const h = Math.abs(finished.currY - finished.startY);

      // Tap without drag: allow opening an existing highlight under the tap
      if (w < 8 && h < 8) {
        openExistingHighlightAtClientPoint(e.clientX, e.clientY);
        return;
      }
      if (w < 10 || h < 10) return;

      const normalizedBox: NormalizedRect = {
        x: Math.max(0, Math.min(1, x1 / rect.width)),
        y: Math.max(0, Math.min(1, y1 / rect.height)),
        width: Math.max(0.005, Math.min(1 - x1 / rect.width, w / rect.width)),
        height: Math.max(0.005, Math.min(1 - y1 / rect.height, h / rect.height)),
      };

      const commitTextBoxWithGeometry = (geo: WordGeometry[]) => {
        const extracted = extractTextBoxSelection(geo, normalizedBox, {
          normalizeSpaces: selectionPrefs.normalizeSelectionSpaces,
          overlapThreshold: 0.3,
        });
        if (extracted.rects.length === 0 || extracted.nonWhitespaceChars === 0) {
          onNotify?.('No selectable text in this area — use Box for image/OCR.');
          return;
        }
        const bbox = getThreadBoundingBox(extracted.rects, null) ?? normalizedBox;
        const anchor = computeAnchorFromNormalized(bbox);
        // Strictly pure text highlight: never capture, store, or send any canvas image
        onCreateTextThread(pageNumber, extracted.text, extracted.rects, anchor);
      };

      const readyGeo = ensureWordGeometryReady();
      if (readyGeo.length > 0) {
        commitTextBoxWithGeometry(readyGeo);
        return;
      }

      void getPageWordGeometry(pdfDoc, pageNumber)
        .then((geo) => {
          if (geo.length > 0 && wordGeometryRef.current.length === 0) {
            wordGeometryRef.current = geo;
          }
          commitTextBoxWithGeometry(geo);
        })
        .catch(() => {
          onNotify?.('No selectable text in this area — use Box for image/OCR.');
        });
    };

    const handleTextBoxPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.pointerType === 'touch') {
        activeTouchPointersRef.current.delete(e.pointerId);
      }
      if (textBoxPointerIdRef.current === e.pointerId) {
        cancelActiveTextBoxSession();
      }
    };

    const linksInteractive =
      isPenOnlyBox || (selectionMode !== 'box' && selectionMode !== 'textbox');
    const hoveredLink = useMemo(
      () => (hoveredLinkId ? pageLinks.find((l) => l.id === hoveredLinkId) ?? null : null),
      [hoveredLinkId, pageLinks]
    );

    const handleContainerPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      if (isPenOnlySwipe) {
        handleSwipePointerDown(e);
      }
      if (!linksInteractive || pageLinks.length === 0) return;
      if (selectionMode === 'swipe' && e.pointerType === 'pen') return;
      // In Pencil-locked Box mode, only finger touches ('touch') follow links; pen & mouse draw boxes
      if (isPenOnlyBox && e.pointerType !== 'touch') return;
      if (isTouchAndPenSwipe) return; // handled in handleSwipePointerUp for touch-and-pen swipe
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-thread-badge]')) return;
      linkTapStartRef.current = {
        pointerId: e.pointerId,
        pointerType: e.pointerType,
        x: e.clientX,
        y: e.clientY,
      };
    };

    const handleContainerPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
      if (isPenOnlySwipe) {
        handleSwipePointerMove(e);
      }
      if (!linksInteractive || isPenOnlyBox || pageLinks.length === 0) {
        if (hoveredLinkId !== null) setHoveredLinkId(null);
        return;
      }
      if (e.pointerType === 'mouse') {
        const hit = findLinkAtClientPoint(e.clientX, e.clientY);
        const nextId = hit ? hit.id : null;
        if (nextId !== hoveredLinkId) setHoveredLinkId(nextId);
      }
    };

    const handleContainerPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
      if (isPenOnlySwipe) {
        handleSwipePointerUp(e);
      }
      const start = linkTapStartRef.current;
      linkTapStartRef.current = null;
      if (!start || start.pointerId !== e.pointerId) return;
      if (!linksInteractive || pageLinks.length === 0) return;
      if (selectionMode === 'swipe' && e.pointerType === 'pen') return;
      if (isPenOnlyBox && e.pointerType !== 'touch') return;
      if (isTouchAndPenSwipe) return;

      const travel = Math.hypot(e.clientX - start.x, e.clientY - start.y);
      if (travel >= 6) return;

      const sel = window.getSelection();
      if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
        return;
      }

      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-thread-badge]')) return;

      const hit = findLinkAtClientPoint(e.clientX, e.clientY);
      if (hit) {
        followPdfLink(hit);
      }
    };

    const handleContainerPointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
      if (isPenOnlySwipe) {
        handleSwipePointerCancel(e);
      }
      if (linkTapStartRef.current?.pointerId === e.pointerId) {
        linkTapStartRef.current = null;
      }
    };

    const readingFilterClass =
      pdfReadingFilter !== 'original' ? `pdf-filter-${pdfReadingFilter}` : '';

    return (
      <div
        ref={containerRef}
        data-page-number={pageNumber}
        title={linksInteractive && hoveredLink ? hoveredLink.title : undefined}
        onClick={handlePageClick}
        onPointerDown={handleContainerPointerDown}
        onPointerMove={handleContainerPointerMove}
        onPointerUp={handleContainerPointerUp}
        onPointerCancel={handleContainerPointerCancel}
        onPointerLeave={() => {
          if (hoveredLinkId !== null) setHoveredLinkId(null);
        }}
        className={`pdf-page-container relative mx-auto mb-5 select-none overflow-visible rounded-[3px] border border-black/12 bg-white dark:border-white/12 ${readingFilterClass} ${
          selectionMode === 'box' ? 'box-mode-active' : ''
        } ${selectionMode === 'textbox' ? 'textbox-mode-active' : ''} ${
          selectionMode === 'swipe' ? 'swipe-mode-active' : ''
        } ${
          selectionPrefs.ipadNativeTextStabilization ? 'text-layer-stabilized' : ''
        }`}
        style={{
          width: `${displayWidth}px`,
          height: `${displayHeight}px`,
          contain: 'layout style',
          touchAction:
            isPenOnlySwipe || isPenOnlyBox || isTextPencilLocked
              ? 'pan-x pan-y pinch-zoom'
              : undefined,
          cursor: linksInteractive && !isPenOnlyBox && hoveredLink ? 'pointer' : undefined,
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

        {/* Live AI Context Visualization Layer (strictly UNDERNEATH highlight fills, pointer-events: none) */}
        <AiContextOverlayLayer
          pageNumber={pageNumber}
          rects={aiContextRects}
          displayWidth={displayWidth}
          displayHeight={displayHeight}
          pdfReadingFilter={pdfReadingFilter}
        />

        {/* Saved Highlights (non-stacking SVG blended directly onto canvas), Boxes & Right-Margin Docked Badges */}
        <HighlightOverlaysLayer
          pageNumber={pageNumber}
          sortedForRender={sortedForRender}
          pageHierarchy={pageHierarchy}
          globalHierarchyMap={globalHierarchyMap}
          highlightPalette={highlightPalette}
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

        {/* Subtle PDF Hyperlink Overlay (percentage-based so zoom & Fit stay aligned; pointer-events-none keeps native text drag & pen swipes unobstructed) */}
        {pageLinks.length > 0 && (
          <div
            data-pdf-links-layer={pageNumber}
            className="pointer-events-none absolute inset-0 z-[15]"
          >
            {pageLinks.map((link) => {
              const isHighlighted =
                linksInteractive && (hoveredLinkId === link.id || activeLinkId === link.id);
              return (
                <div
                  key={link.id}
                  data-pdf-link-id={link.id}
                  data-pdf-link-kind={link.url ? 'external' : 'internal'}
                  data-pdf-link-target={link.targetPage ?? undefined}
                  aria-hidden="true"
                  className={`pointer-events-none absolute rounded-[2px] transition-colors duration-100 ${
                    isHighlighted
                      ? 'bg-[#0f766e]/16 ring-1 ring-[#0f766e]/40'
                      : 'bg-transparent'
                  }`}
                  style={{
                    left: `${link.leftPct}%`,
                    top: `${link.topPct}%`,
                    width: `${link.widthPct}%`,
                    height: `${link.heightPct}%`,
                  }}
                />
              );
            })}
          </div>
        )}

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

        {/* Unified Search Match Highlight Overlay (pointer-events-none, non-mutating) */}
        {searchHighlightQuery.trim().length > 0 &&
          isVisible &&
          mountTextLayer &&
          searchMatchBoxes.length > 0 && (
            <div
              aria-hidden="true"
              data-pdf-search-highlights={pageNumber}
              className="pointer-events-none absolute inset-0 z-[26]"
            >
              {searchMatchBoxes.map((entry) => {
                const isActiveMatch =
                  activeSearchMatchIndexOnPage !== null &&
                  activeSearchMatchIndexOnPage !== undefined &&
                  entry.matchIndex === activeSearchMatchIndexOnPage;
                return entry.rects.map((r, rIdx) => (
                  <div
                    key={`sm-${entry.matchIndex}-${rIdx}`}
                    ref={isActiveMatch && rIdx === 0 ? activeSearchMarkRef : undefined}
                    data-search-match-active={isActiveMatch ? 'true' : undefined}
                    className={`pointer-events-none absolute rounded-[2px] transition-colors duration-150 ${
                      isActiveMatch
                        ? 'bg-orange-400/55 ring-2 ring-orange-600 dark:bg-orange-400/50 dark:ring-orange-300'
                        : 'bg-amber-300/45 ring-1 ring-amber-500/45 dark:bg-amber-400/35'
                    }`}
                    style={{
                      left: `${r.x * 100}%`,
                      top: `${r.y * 100}%`,
                      width: `${Math.max(0.3, r.width * 100)}%`,
                      height: `${Math.max(0.5, r.height * 100)}%`,
                    }}
                  />
                ));
              })}
            </div>
          )}

        {/* Tap-Start -> Tap-End Anchor Indicator & Dismissible Hint Pill */}
        {activeTapAnchor && (
          <>
            <div
              data-tap-anchor-word="true"
              className="pointer-events-none absolute z-[26] rounded-[3px] bg-amber-400/35 ring-2 ring-amber-500"
              style={{
                left: `${activeTapAnchor.rect.x * 100}%`,
                top: `${activeTapAnchor.rect.y * 100}%`,
                width: `${activeTapAnchor.rect.width * 100}%`,
                height: `${activeTapAnchor.rect.height * 100}%`,
              }}
            />
            <div
              data-tap-anchor-hint="true"
              className="animate-popup-in absolute z-[32] flex items-center gap-1.5 rounded-full bg-[#171b20]/92 px-2.5 py-1 text-[10.5px] font-medium text-white shadow-md backdrop-blur-xs"
              style={{
                left: `${Math.min(Math.max(activeTapAnchor.rect.x * 100, 4), 60)}%`,
                top:
                  activeTapAnchor.rect.y > 0.08
                    ? `calc(${activeTapAnchor.rect.y * 100}% - 30px)`
                    : `calc(${(activeTapAnchor.rect.y + activeTapAnchor.rect.height) * 100}% + 6px)`,
              }}
            >
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
              <span className="whitespace-nowrap">
                Tap end word to highlight · Tap outside to cancel
              </span>
              <button
                type="button"
                aria-label="Cancel tap anchor"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.preventDefault();
                  setTapAnchor(null);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  setTapAnchor(null);
                }}
                className="ml-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full text-white/75 hover:bg-white/15 hover:text-white"
              >
                ×
              </button>
            </div>
          </>
        )}

        {/* Swipe Capture Surface for `touch-and-pen` mode */}
        {isTouchAndPenSwipe && (
          <div
            data-swipe-capture-page={pageNumber}
            onPointerDown={handleSwipePointerDown}
            onPointerMove={handleSwipePointerMove}
            onPointerUp={handleSwipePointerUp}
            onPointerCancel={handleSwipePointerCancel}
            className="swipe-capture-overlay absolute inset-0 z-[25] cursor-text select-none"
            style={{
              touchAction: selectionPrefs.smartWordPaintSwipe ? 'pinch-zoom' : 'none',
              WebkitTouchCallout: 'none',
              WebkitUserSelect: 'none',
              userSelect: 'none',
            }}
          />
        )}

        {/* Text Box Capture Surface (pure text highlights, strictly zero image/OCR) */}
        {selectionMode === 'textbox' && (
          <div
            data-textbox-capture-page={pageNumber}
            data-textbox-pencil-locked={isPenOnlyBox || undefined}
            onPointerDown={handleTextBoxPointerDown}
            onPointerMove={handleTextBoxPointerMove}
            onPointerUp={handleTextBoxPointerUp}
            onPointerCancel={handleTextBoxPointerCancel}
            className="absolute inset-0 z-[35] cursor-crosshair select-none"
            style={{
              touchAction: isPenOnlyBox ? 'pan-x pan-y pinch-zoom' : textBoxDraft ? 'none' : 'pinch-zoom',
              WebkitTouchCallout: 'none',
              WebkitUserSelect: 'none',
              userSelect: 'none',
            }}
          >
            {textBoxDraft && (
              <div
                data-textbox-marquee="true"
                className="pointer-events-none absolute rounded-[3px] border border-dashed border-amber-600/80 bg-amber-400/10 dark:border-amber-400/80 dark:bg-amber-300/10"
                style={{
                  left: `${Math.min(textBoxDraft.startX, textBoxDraft.currX)}px`,
                  top: `${Math.min(textBoxDraft.startY, textBoxDraft.currY)}px`,
                  width: `${Math.abs(textBoxDraft.currX - textBoxDraft.startX)}px`,
                  height: `${Math.abs(textBoxDraft.currY - textBoxDraft.startY)}px`,
                }}
              />
            )}
          </div>
        )}

        {/* Box / Region Capture Surface */}
        {selectionMode === 'box' && (
          <div
            data-box-capture-page={pageNumber}
            data-box-pencil-locked={isPenOnlyBox ? 'true' : undefined}
            onPointerDown={handleBoxPointerDown}
            onPointerMove={handleBoxPointerMove}
            onPointerUp={handleBoxPointerUp}
            onPointerCancel={() => {
              boxDraggingRef.current = false;
              draftBoxRef.current = null;
              setDraftBox(null);
            }}
            className={`absolute inset-0 z-[35] cursor-crosshair select-none ${
              isPenOnlyBox ? '' : 'touch-none'
            }`}
            style={{
              touchAction: isPenOnlyBox ? 'pan-x pan-y pinch-zoom' : 'none',
              WebkitTouchCallout: 'none',
              WebkitUserSelect: 'none',
              userSelect: 'none',
            }}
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
