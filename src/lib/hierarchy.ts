import type { HighlightPaletteSettings, HighlightThread, NormalizedRect } from '../types';

export interface DepthColorToken {
  level: number;
  name: string;
  semanticLabel?: string;
  fill: string;
  activeFill: string;
  /** Solid opaque fill used inside single-group SVG highlight rendering */
  solidFill: string;
  /** Group-level opacity applied once per highlight <g> (~0.24–0.30) */
  groupOpacity: number;
  /** Slightly elevated group-level opacity when active or hovered */
  activeGroupOpacity: number;
  accent: string;
  softBg: string;
  boxFill: string;
  boxActiveFill: string;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 217,
      g: parseInt(clean[1] + clean[1], 16) || 119,
      b: parseInt(clean[2] + clean[2], 16) || 6,
    };
  }
  if (clean.length === 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16) || 217,
      g: parseInt(clean.slice(2, 4), 16) || 119,
      b: parseInt(clean.slice(4, 6), 16) || 6,
    };
  }
  return { r: 217, g: 119, b: 6 };
}

/**
 * Maps default accent hexes to vivid highlighter fills so SVG multiply blending stays luminous,
 * while preserving exact custom user-picked hex colors.
 */
const DEFAULT_VIVID_FILL_MAP: Record<string, string> = {
  '#d97706': '#f59e0b',
  '#0284c7': '#38bdf8',
  '#db2777': '#f472b6',
  '#059669': '#34d399',
};

function buildTokenFromHex(
  level: number,
  name: string,
  hex: string,
  semanticLabel?: string,
  baseOpacity = 0.27
): DepthColorToken {
  const normalizedHex = hex.trim().toLowerCase();
  const solidFill = DEFAULT_VIVID_FILL_MAP[normalizedHex] ?? hex;
  const { r, g, b } = hexToRgb(solidFill);
  const clampedOp = Math.max(0.14, Math.min(0.55, baseOpacity));
  const activeOp = Math.min(0.62, clampedOp + 0.13);
  return {
    level,
    name,
    semanticLabel,
    fill: `rgba(${r}, ${g}, ${b}, ${clampedOp.toFixed(2)})`,
    activeFill: `rgba(${r}, ${g}, ${b}, ${activeOp.toFixed(2)})`,
    solidFill,
    groupOpacity: Number(clampedOp.toFixed(2)),
    activeGroupOpacity: Number(activeOp.toFixed(2)),
    accent: hex,
    softBg: `rgba(${r}, ${g}, ${b}, 0.14)`,
    boxFill: `rgba(${r}, ${g}, ${b}, ${Math.max(0.1, clampedOp * 0.56).toFixed(2)})`,
    boxActiveFill: `rgba(${r}, ${g}, ${b}, ${clampedOp.toFixed(2)})`,
  };
}

/**
 * Fixed high-contrast default color tokens per nesting depth (cycles cleanly beyond 4 levels).
 * Level 0: Amber | Level 1: Sky Blue | Level 2: Rose | Level 3: Emerald
 */
export const DEPTH_COLOR_PALETTE: readonly DepthColorToken[] = [
  {
    level: 0,
    name: 'Amber',
    semanticLabel: 'Key Fact',
    fill: 'rgba(245, 158, 11, 0.27)',
    activeFill: 'rgba(245, 158, 11, 0.40)',
    solidFill: '#f59e0b',
    groupOpacity: 0.27,
    activeGroupOpacity: 0.4,
    accent: '#d97706',
    softBg: 'rgba(217, 119, 6, 0.14)',
    boxFill: 'rgba(245, 158, 11, 0.15)',
    boxActiveFill: 'rgba(245, 158, 11, 0.27)',
  },
  {
    level: 1,
    name: 'Sky Blue',
    semanticLabel: 'Mechanism',
    fill: 'rgba(56, 189, 248, 0.27)',
    activeFill: 'rgba(56, 189, 248, 0.40)',
    solidFill: '#38bdf8',
    groupOpacity: 0.27,
    activeGroupOpacity: 0.4,
    accent: '#0284c7',
    softBg: 'rgba(2, 132, 199, 0.14)',
    boxFill: 'rgba(56, 189, 248, 0.15)',
    boxActiveFill: 'rgba(56, 189, 248, 0.27)',
  },
  {
    level: 2,
    name: 'Rose',
    semanticLabel: 'Side Effect',
    fill: 'rgba(244, 114, 182, 0.27)',
    activeFill: 'rgba(244, 114, 182, 0.40)',
    solidFill: '#f472b6',
    groupOpacity: 0.27,
    activeGroupOpacity: 0.4,
    accent: '#db2777',
    softBg: 'rgba(219, 39, 119, 0.14)',
    boxFill: 'rgba(244, 114, 182, 0.15)',
    boxActiveFill: 'rgba(244, 114, 182, 0.27)',
  },
  {
    level: 3,
    name: 'Emerald',
    semanticLabel: 'Exam Trap',
    fill: 'rgba(52, 211, 153, 0.27)',
    activeFill: 'rgba(52, 211, 153, 0.40)',
    solidFill: '#34d399',
    groupOpacity: 0.27,
    activeGroupOpacity: 0.4,
    accent: '#059669',
    softBg: 'rgba(5, 150, 105, 0.14)',
    boxFill: 'rgba(52, 211, 153, 0.15)',
    boxActiveFill: 'rgba(52, 211, 153, 0.27)',
  },
] as const;

let activePaletteTokens: readonly DepthColorToken[] = DEPTH_COLOR_PALETTE;
let activeDefaultOffset = 0;

export function setActiveHighlightPalette(palette?: HighlightPaletteSettings): void {
  if (!palette || !Array.isArray(palette.colors) || palette.colors.length === 0) {
    activePaletteTokens = DEPTH_COLOR_PALETTE;
    activeDefaultOffset = 0;
    return;
  }
  activeDefaultOffset = Math.max(0, Math.min(palette.colors.length - 1, palette.defaultColorIndex || 0));
  activePaletteTokens = palette.colors.map((c, idx) =>
    buildTokenFromHex(idx, c.name || `Color ${idx + 1}`, c.hex || '#d97706', c.semanticLabel, palette.nestedOpacity)
  );
}

export function getDepthColorToken(depth: number): DepthColorToken {
  const len = activePaletteTokens.length;
  const idx = (((Math.floor(depth) + activeDefaultOffset) % len) + len) % len;
  return activePaletteTokens[idx];
}

export interface HighlightHierarchyNode {
  threadId: string;
  parentId: string | null;
  childIds: string[];
  depth: number;
  area: number;
  color: DepthColorToken;
}

export function getThreadRects(thread: HighlightThread): NormalizedRect[] {
  if (thread.type === 'box' && thread.box) return [thread.box];
  return thread.rects;
}

/**
 * Computes the exact union area of a set of normalized rectangles using vertical strip integration.
 * Prevents double-counting when multi-line text rects slightly overlap vertically or horizontally.
 */
export function computeUnionArea(rects: NormalizedRect[]): number {
  const valid = rects.filter((r) => r.width > 0 && r.height > 0);
  if (valid.length === 0) return 0;
  if (valid.length === 1) return valid[0].width * valid[0].height;

  const xsSet = new Set<number>();
  for (const r of valid) {
    xsSet.add(r.x);
    xsSet.add(r.x + r.width);
  }
  const xs = Array.from(xsSet).sort((a, b) => a - b);

  let totalArea = 0;
  for (let i = 0; i < xs.length - 1; i++) {
    const x1 = xs[i];
    const x2 = xs[i + 1];
    const dx = x2 - x1;
    if (dx <= 1e-12) continue;

    const yIntervals: Array<[number, number]> = [];
    for (const r of valid) {
      if (r.x <= x1 + 1e-12 && r.x + r.width >= x2 - 1e-12) {
        yIntervals.push([r.y, r.y + r.height]);
      }
    }
    if (yIntervals.length === 0) continue;

    yIntervals.sort((a, b) => a[0] - b[0]);
    let mergedHeight = 0;
    let curStart = yIntervals[0][0];
    let curEnd = yIntervals[0][1];
    for (let k = 1; k < yIntervals.length; k++) {
      const [s, e] = yIntervals[k];
      if (s <= curEnd) {
        curEnd = Math.max(curEnd, e);
      } else {
        mergedHeight += curEnd - curStart;
        curStart = s;
        curEnd = e;
      }
    }
    mergedHeight += curEnd - curStart;
    totalArea += dx * mergedHeight;
  }

  return totalArea;
}

/**
 * Computes the exact overlapping area between two rectangle lists: Area(Union(rectsA) ∩ Union(rectsB)).
 */
export function computeOverlapArea(rectsA: NormalizedRect[], rectsB: NormalizedRect[]): number {
  if (rectsA.length === 0 || rectsB.length === 0) return 0;
  const intersections: NormalizedRect[] = [];
  for (const a of rectsA) {
    for (const b of rectsB) {
      const x1 = Math.max(a.x, b.x);
      const y1 = Math.max(a.y, b.y);
      const x2 = Math.min(a.x + a.width, b.x + b.width);
      const y2 = Math.min(a.y + a.height, b.y + b.height);
      if (x2 > x1 && y2 > y1) {
        intersections.push({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 });
      }
    }
  }
  return computeUnionArea(intersections);
}

export function computeThreadArea(thread: HighlightThread): number {
  const area = computeUnionArea(getThreadRects(thread));
  return Math.max(1e-7, area);
}

export function rectsIntersect(a: NormalizedRect, b: NormalizedRect): boolean {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

export function threadsOverlap(a: HighlightThread, b: HighlightThread): boolean {
  const ra = getThreadRects(a);
  const rb = getThreadRects(b);
  for (const r1 of ra) {
    for (const r2 of rb) {
      if (rectsIntersect(r1, r2)) return true;
    }
  }
  return false;
}

export function pointHitsThread(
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

/**
 * Deterministically computes parent-child containment and nesting depth for all threads on a single page.
 *
 * Rules:
 * 1. Sort threads on the page by total area descending (tie-break by createdAt ascending, then id ascending)
 *    so parent-child cycles are mathematically impossible.
 * 2. Thread B is a child of the smallest thread A (area(A) > area(B)) where >= 50% of B's area overlaps A.
 * 3. depth(B) = parent ? depth(parent) + 1 : 0.
 */
export function computeHighlightHierarchy(
  threadsOnPage: HighlightThread[]
): Map<string, HighlightHierarchyNode> {
  const result = new Map<string, HighlightHierarchyNode>();
  if (threadsOnPage.length === 0) return result;

  const entries = threadsOnPage.map((thread) => ({
    thread,
    rects: getThreadRects(thread),
    area: computeThreadArea(thread),
  }));

  entries.sort((a, b) => {
    const areaDiff = b.area - a.area;
    if (Math.abs(areaDiff) > 1e-9) return areaDiff;
    if (a.thread.createdAt !== b.thread.createdAt) return a.thread.createdAt - b.thread.createdAt;
    return a.thread.id.localeCompare(b.thread.id);
  });

  for (let i = 0; i < entries.length; i++) {
    const child = entries[i];
    let bestParentId: string | null = null;
    let bestParentArea = Infinity;

    // Because entries are sorted descending by area, inspect all earlier entries with area(A) > area(B)
    for (let j = i - 1; j >= 0; j--) {
      const candidate = entries[j];
      if (candidate.area <= child.area + 1e-9) continue;

      const overlap = computeOverlapArea(child.rects, candidate.rects);
      const ratio = overlap / child.area;
      if (ratio >= 0.5 && candidate.area < bestParentArea - 1e-9) {
        bestParentId = candidate.thread.id;
        bestParentArea = candidate.area;
        // Since j walks from smaller areas upward to larger areas, the first valid parent
        // strictly larger than child is already the smallest qualifying parent.
        break;
      }
    }

    const parentNode = bestParentId ? result.get(bestParentId) : undefined;
    const depth = parentNode ? parentNode.depth + 1 : 0;

    const node: HighlightHierarchyNode = {
      threadId: child.thread.id,
      parentId: parentNode ? parentNode.threadId : null,
      childIds: [],
      depth,
      area: child.area,
      color: getDepthColorToken(depth),
    };
    result.set(child.thread.id, node);
    if (parentNode) {
      parentNode.childIds.push(child.thread.id);
    }
  }

  return result;
}

/**
 * Computes deterministic highlight hierarchy across all pages in a PDF.
 */
export function computeHierarchyForAllPages(
  threads: HighlightThread[]
): Map<string, HighlightHierarchyNode> {
  const combined = new Map<string, HighlightHierarchyNode>();
  const byPage = new Map<number, HighlightThread[]>();
  for (const t of threads) {
    const list = byPage.get(t.pageNumber);
    if (list) list.push(t);
    else byPage.set(t.pageNumber, [t]);
  }
  for (const pageThreads of byPage.values()) {
    const pageMap = computeHighlightHierarchy(pageThreads);
    for (const [id, node] of pageMap.entries()) {
      combined.set(id, node);
    }
  }
  return combined;
}

/**
 * Sorts overlapping threads in consistent hierarchy order for the popup overlap switcher:
 * Level 0 > Level 1 > Level 2 (depth ascending, then area descending, then createdAt ascending).
 */
export function sortOverlappingThreadsForSwitcher(
  threads: HighlightThread[],
  hierarchyMap: Map<string, HighlightHierarchyNode>
): HighlightThread[] {
  return [...threads].sort((a, b) => {
    const na = hierarchyMap.get(a.id);
    const nb = hierarchyMap.get(b.id);
    const depthDiff = (na?.depth ?? 0) - (nb?.depth ?? 0);
    if (depthDiff !== 0) return depthDiff;
    const areaDiff = (nb?.area ?? 0) - (na?.area ?? 0);
    if (Math.abs(areaDiff) > 1e-9) return areaDiff;
    return a.createdAt - b.createdAt;
  });
}

export interface SidebarHierarchyItem {
  thread: HighlightThread;
  depth: number;
  parentId: string | null;
  color: DepthColorToken;
  visualDepth: number;
}

function getTopY(thread: HighlightThread): number {
  const rects = getThreadRects(thread);
  if (rects.length === 0) return 0;
  let minY = Infinity;
  for (const r of rects) {
    if (r.y < minY) minY = r.y;
  }
  return Number.isFinite(minY) ? minY : 0;
}

/**
 * Builds a pre-order hierarchical list grouped by page so nested child highlights appear
 * directly beneath their parent with visual indentation in the Threads sidebar.
 */
export function buildSidebarHierarchyList(
  visibleThreads: HighlightThread[],
  hierarchyMap: Map<string, HighlightHierarchyNode>
): SidebarHierarchyItem[] {
  const visibleIds = new Set(visibleThreads.map((t) => t.id));
  const byPage = new Map<number, HighlightThread[]>();
  for (const t of visibleThreads) {
    const list = byPage.get(t.pageNumber);
    if (list) list.push(t);
    else byPage.set(t.pageNumber, [t]);
  }

  const sortedPages = Array.from(byPage.keys()).sort((a, b) => a - b);
  const output: SidebarHierarchyItem[] = [];

  const sortSiblings = (list: HighlightThread[]) =>
    [...list].sort((a, b) => {
      const yDiff = getTopY(a) - getTopY(b);
      if (Math.abs(yDiff) > 0.008) return yDiff;
      return a.createdAt - b.createdAt;
    });

  for (const pageNum of sortedPages) {
    const pageThreads = byPage.get(pageNum) ?? [];
    const byId = new Map(pageThreads.map((t) => [t.id, t]));
    const childrenMap = new Map<string, HighlightThread[]>();
    const roots: HighlightThread[] = [];

    for (const t of pageThreads) {
      const node = hierarchyMap.get(t.id);
      // If a parent was filtered out by search, promote this thread as a local root while preserving its true depth color
      let effectiveParentId = node?.parentId ?? null;
      while (effectiveParentId && !visibleIds.has(effectiveParentId)) {
        effectiveParentId = hierarchyMap.get(effectiveParentId)?.parentId ?? null;
      }

      if (effectiveParentId && byId.has(effectiveParentId)) {
        const list = childrenMap.get(effectiveParentId);
        if (list) list.push(t);
        else childrenMap.set(effectiveParentId, [t]);
      } else {
        roots.push(t);
      }
    }

    const visited = new Set<string>();
    const visit = (thread: HighlightThread, visualDepth: number) => {
      if (visited.has(thread.id)) return;
      visited.add(thread.id);
      const node = hierarchyMap.get(thread.id);
      const trueDepth = node?.depth ?? 0;
      output.push({
        thread,
        depth: trueDepth,
        parentId: node?.parentId ?? null,
        color: node?.color ?? getDepthColorToken(trueDepth),
        visualDepth,
      });
      const kids = sortSiblings(childrenMap.get(thread.id) ?? []);
      for (const kid of kids) {
        visit(kid, visualDepth + 1);
      }
    };

    for (const root of sortSiblings(roots)) {
      visit(root, 0);
    }
  }

  return output;
}

/**
 * Merges overlapping or adjacent normalized rectangles on the same visual line before SVG rendering.
 * Keeps horizontal seams clean and ensures one continuous subtle bottom underline per visual line.
 */
export function mergeSameLineRects(rects: readonly NormalizedRect[]): NormalizedRect[] {
  const valid = rects.filter((r) => r.width > 1e-5 && r.height > 1e-5);
  if (valid.length <= 1) return valid.map((r) => ({ ...r }));

  // Group rectangles into visual lines using vertical center proximity or >=50% vertical overlap
  const sortedByY = [...valid].sort((a, b) => {
    const cyA = a.y + a.height * 0.5;
    const cyB = b.y + b.height * 0.5;
    if (Math.abs(cyA - cyB) > 1e-4) return cyA - cyB;
    return a.x - b.x;
  });

  const lineGroups: Array<{ cy: number; maxH: number; rects: NormalizedRect[] }> = [];
  for (const r of sortedByY) {
    const cy = r.y + r.height * 0.5;
    let matchedGroup: (typeof lineGroups)[number] | null = null;

    for (let i = lineGroups.length - 1; i >= Math.max(0, lineGroups.length - 4); i--) {
      const g = lineGroups[i];
      const maxH = Math.max(g.maxH, r.height);
      const centerClose = Math.abs(cy - g.cy) <= maxH * 0.45;
      const sample = g.rects[0];
      const overlapY =
        Math.min(sample.y + sample.height, r.y + r.height) - Math.max(sample.y, r.y);
      const minH = Math.min(sample.height, r.height);
      const strongVertOverlap = minH > 0 && overlapY >= minH * 0.5;

      if (centerClose || strongVertOverlap) {
        matchedGroup = g;
        break;
      }
    }

    if (matchedGroup) {
      matchedGroup.rects.push(r);
      matchedGroup.cy =
        (matchedGroup.cy * (matchedGroup.rects.length - 1) + cy) / matchedGroup.rects.length;
      matchedGroup.maxH = Math.max(matchedGroup.maxH, r.height);
    } else {
      lineGroups.push({ cy, maxH: r.height, rects: [r] });
    }
  }

  const merged: NormalizedRect[] = [];
  const HORIZONTAL_MERGE_GAP = 0.01;

  for (const group of lineGroups) {
    const row = group.rects.sort((a, b) => a.x - b.x);
    let cur: NormalizedRect = { ...row[0] };
    for (let i = 1; i < row.length; i++) {
      const next = row[i];
      if (next.x <= cur.x + cur.width + HORIZONTAL_MERGE_GAP) {
        const x1 = Math.min(cur.x, next.x);
        const y1 = Math.min(cur.y, next.y);
        const x2 = Math.max(cur.x + cur.width, next.x + next.width);
        const y2 = Math.max(cur.y + cur.height, next.y + next.height);
        cur = { x: x1, y: y1, width: x2 - x1, height: y2 - y1 };
      } else {
        merged.push(cur);
        cur = { ...next };
      }
    }
    merged.push(cur);
  }

  return merged.sort((a, b) => (Math.abs(a.y - b.y) > 0.002 ? a.y - b.y : a.x - b.x));
}

/**
 * Subtracts horizontal X-intervals covered by higher-layer (child/overlapping) highlight rects
 * from a parent highlight line's bottom underline so parent and child underlines never clash.
 */
export function subtractUnderlineIntervals(
  lineRect: NormalizedRect,
  higherRects: readonly NormalizedRect[]
): Array<{ x1: number; x2: number }> {
  let intervals: Array<{ x1: number; x2: number }> = [
    { x1: lineRect.x, x2: lineRect.x + lineRect.width },
  ];
  if (higherRects.length === 0) return intervals;

  const lineTop = lineRect.y;
  const lineBottom = lineRect.y + lineRect.height;

  for (const hr of higherRects) {
    // Only subtract if higher rect substantially occupies this same visual line (>=40% vertical overlap)
    const hrTop = hr.y;
    const hrBottom = hr.y + hr.height;
    const overlapY = Math.min(lineBottom, hrBottom) - Math.max(lineTop, hrTop);
    const minH = Math.min(lineRect.height, hr.height);
    if (minH <= 0 || overlapY < minH * 0.4) continue;

    const cutStart = hr.x;
    const cutEnd = hr.x + hr.width;
    const next: Array<{ x1: number; x2: number }> = [];

    for (const seg of intervals) {
      if (cutEnd <= seg.x1 || cutStart >= seg.x2) {
        next.push(seg);
      } else {
        if (cutStart > seg.x1 + 0.001) {
          next.push({ x1: seg.x1, x2: cutStart });
        }
        if (cutEnd < seg.x2 - 0.001) {
          next.push({ x1: cutEnd, x2: seg.x2 });
        }
      }
    }
    intervals = next;
    if (intervals.length === 0) break;
  }

  return intervals;
}

