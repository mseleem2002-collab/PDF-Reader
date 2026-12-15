import type { BadgeSize, HighlightThread, NormalizedRect } from '../types';
import { getThreadBoundingBox } from './pdf';

export interface MarginBadgeLayoutItem {
  thread: HighlightThread;
  /** Original highlight anchor coordinates (normalized 0..1) */
  anchorX: number;
  anchorY: number;
  /** Final collision-resolved Y center for the right-margin badge (in px) */
  badgeTopPx: number;
  /** Horizontal right edge of highlight in px */
  highlightRightPx: number;
  /** Vertical center of highlight top line in px */
  highlightAnchorYPx: number;
}

/**
 * Deterministic vertical anti-collision layout pass for margin-docked thread badges.
 * Anchors all badges cleanly inside the right margin gutter vertically aligned to each
 * highlight's Y position, stacking closely spaced highlights (e.g. dense medical tables)
 * without overlap.
 */
export function computeMarginBadgeLayout(params: {
  threads: HighlightThread[];
  pageWidthPx: number;
  pageHeightPx: number;
  badgeSize: BadgeSize;
}): MarginBadgeLayoutItem[] {
  const { threads, pageWidthPx, pageHeightPx, badgeSize } = params;
  if (threads.length === 0 || pageWidthPx <= 0 || pageHeightPx <= 0) return [];

  const badgeHeightPx = badgeSize === 'standard' ? 24 : 20;
  const minGapPx = badgeSize === 'standard' ? 6 : 4;
  const minStepPx = badgeHeightPx + minGapPx;
  const padTopPx = 10;
  const padBottomPx = Math.max(padTopPx, pageHeightPx - badgeHeightPx - 12);

  interface RawItem {
    thread: HighlightThread;
    bbox: NormalizedRect;
    desiredY: number;
    anchorX: number;
    anchorY: number;
  }

  const raw: RawItem[] = [];
  for (const thread of threads) {
    const bbox = getThreadBoundingBox(thread.rects, thread.box);
    if (!bbox) continue;
    const anchorX = Math.min(1, bbox.x + bbox.width);
    const anchorY = Math.max(0, Math.min(1, bbox.y + Math.min(bbox.height * 0.35, 0.02)));
    raw.push({
      thread,
      bbox,
      desiredY: Math.max(padTopPx, Math.min(padBottomPx, anchorY * pageHeightPx - badgeHeightPx / 2)),
      anchorX,
      anchorY,
    });
  }

  // Deterministic sort: top-to-bottom, tie-break by createdAt ascending then id
  raw.sort((a, b) => {
    const dy = a.desiredY - b.desiredY;
    if (Math.abs(dy) > 0.5) return dy;
    if (a.thread.createdAt !== b.thread.createdAt) return a.thread.createdAt - b.thread.createdAt;
    return a.thread.id.localeCompare(b.thread.id);
  });

  // Forward pass: push overlapping badges downward cleanly
  const placedY: number[] = raw.map((r) => r.desiredY);
  for (let i = 1; i < placedY.length; i++) {
    if (placedY[i] < placedY[i - 1] + minStepPx) {
      placedY[i] = placedY[i - 1] + minStepPx;
    }
  }

  // Backward clamping pass: if the last badge overflowed bottom, shift tightly upward
  if (placedY.length > 0 && placedY[placedY.length - 1] > padBottomPx) {
    placedY[placedY.length - 1] = padBottomPx;
    for (let i = placedY.length - 2; i >= 0; i--) {
      if (placedY[i] > placedY[i + 1] - minStepPx) {
        placedY[i] = Math.max(padTopPx, placedY[i + 1] - minStepPx);
      }
    }
  }

  return raw.map((item, idx) => ({
    thread: item.thread,
    anchorX: item.anchorX,
    anchorY: item.anchorY,
    badgeTopPx: Math.round(placedY[idx]),
    highlightRightPx: Math.round(item.anchorX * pageWidthPx),
    highlightAnchorYPx: Math.round(item.anchorY * pageHeightPx),
  }));
}
