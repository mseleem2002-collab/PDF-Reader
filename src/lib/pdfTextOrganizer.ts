import type { HighlightThread, NormalizedRect, SideQuestionThread } from '../types';
import { getItemCharOffsets } from './glyphWidths';
import { buildCombinedThreadExcerpt, pdfjsLib, type PDFDocumentProxy } from './pdf';
import type { WordGeometry } from './pdfWordGeometry';
import { readSmallCaps } from './smallCaps';
import { normalizeMedicalSelectionSpaces } from './wordBoxes';

export interface GeometricTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize?: number;
  hasEOL?: boolean;
  fontName?: string;
  /** Printed in small capitals, which marks a heading */
  isSmallCaps?: boolean;
  /** Where each character starts (0..1 of the width), when the font's real widths are known */
  getCharOffsets?: () => number[] | null;
}

export interface OrganizeTextOptions {
  /** Normalize tight punctuation spacing (e.g. `mucositis,dermatitis` -> `mucositis, dermatitis`). Default: true */
  normalizeSpaces?: boolean;
}

const pageGeometricItemsCache = new WeakMap<PDFDocumentProxy, Map<number, GeometricTextItem[]>>();
const pageGeometricItemsInFlight = new WeakMap<
  PDFDocumentProxy,
  Map<number, Promise<GeometricTextItem[]>>
>();

const BULLET_LINE_REGEX =
  /^(?:[•▪▫◦‣⁃●○■□◆◇★☆✓✔→⇒\u2794-\u27BE·]\s*|[-–—*]\s+|\(?\d{1,2}[.)]\s+|[a-zA-Z][.)]\s+|\([a-zA-Z0-9]{1,3}\)\s+)/;

/** A bullet on its own, printed well to the left of its text. Symbol fonts use private-use characters. */
const LONE_BULLET_REGEX = /^(?:[•▪▫◦‣⁃●○■□◆◇★☆✓✔→⇒\u2794-\u27BE·\uE000-\uF8FF–—-]|\(?\d{1,2}[.)])$/;

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

/**
 * Normalizes Unicode ligatures (`ﬁ`→`fi`, `ﬂ`→`fl`, `ﬀ`→`ff`, etc.), strips soft hyphens
 * and zero-width characters, fixes common Latin-1 mojibake, and cleans exotic spaces.
 */
export function normalizePdfTextArtifacts(raw: string): string {
  if (!raw) return '';
  return String(raw)
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/[\uFB05\uFB06]/g, 'st')
    .replace(/\u0133/g, 'ij')
    .replace(/\u0132/g, 'IJ')
    // Strip soft hyphens, zero-width joiners/spaces, and BOM
    .replace(/[\u00AD\u200B-\u200D\uFEFF]/g, '')
    // Normalize common UTF-8-as-Latin-1 mojibake
    .replace(/\u00C2\u00A0/g, ' ')
    .replace(/Â(?=\s|[,.;:!?)}\]\-–—•·°±µ®©]|$)/g, ' ')
    .replace(/Â·/g, '·')
    .replace(/Â±/g, '±')
    .replace(/Â°/g, '°')
    .replace(/Âµ/g, 'µ')
    .replace(/Â®/g, '®')
    .replace(/Â©/g, '©')
    .replace(/â€™|â€˜/g, "'")
    .replace(/â€œ|â€\u009d/g, '"')
    .replace(/â€“/g, '–')
    .replace(/â€”/g, '—')
    .replace(/â€¢/g, '•')
    // Normalize NBSP and exotic Unicode spaces to standard space
    .replace(/[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g, ' ');
}

function cleanSegmentSpacing(text: string, normalizeSpaces: boolean): string {
  let out = normalizePdfTextArtifacts(text)
    .replace(/^\s*[\uE000-\uF8FF]\s*(?=\S)/, '• ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\s+([,.;:!?%])/g, '$1')
    .replace(/([([{])\s+/g, '$1')
    .replace(/\s+([)\]}])/g, '$1')
    .trim();
  if (normalizeSpaces) {
    out = normalizeMedicalSelectionSpaces(out);
  }
  return out;
}

/**
 * Rejoins wrapped hyphenation (`brady-\narrhythmias` -> `bradyarrhythmias`) across two consecutive lines.
 */
function joinTwoLines(prev: string, next: string): string {
  const p = prev.trimEnd();
  const n = next.trimStart();
  if (!p) return n;
  if (!n) return p;
  // Mid-word hyphen wrap: trailing ASCII/Unicode hyphen preceded by a letter and followed by lowercase word
  if (/[A-Za-z][-‐‑]$/.test(p) && /^[a-z]/.test(n)) {
    return `${p.slice(0, -1)}${n}`;
  }
  return `${p} ${n}`;
}

interface VisualSegment {
  lineIndex: number;
  items: GeometricTextItem[];
  text: string;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  centerY: number;
  height: number;
}

interface VisualLineCluster {
  lineIndex: number;
  centerY: number;
  minY: number;
  maxY: number;
  height: number;
  items: GeometricTextItem[];
  segments: VisualSegment[];
}

function assembleLineSegmentText(
  items: readonly GeometricTextItem[],
  normalizeSpaces: boolean
): string {
  if (items.length === 0) return '';
  let totalCharWidth = 0;
  let charSamples = 0;
  let avgHeight = 0;

  for (const item of items) {
    const cleanLen = item.str.trim().length;
    avgHeight += item.height;
    if (cleanLen > 0 && item.width > 0) {
      totalCharWidth += item.width / cleanLen;
      charSamples++;
    }
  }
  avgHeight /= items.length;
  const estCharW = charSamples > 0 ? totalCharWidth / charSamples : Math.max(0.004, avgHeight * 0.42);
  const spaceGapThreshold = Math.max(0.0018, estCharW * 0.34);

  let out = normalizePdfTextArtifacts(items[0].str);
  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1];
    const curr = items[i];
    const currStr = normalizePdfTextArtifacts(curr.str);
    if (!currStr) continue;

    const gap = curr.x - (prev.x + prev.width);
    const alreadySeparated = out.endsWith(' ') || currStr.startsWith(' ');
    const startsWithClosingPunct = /^[,.;:!?%)\]}]/.test(currStr);
    const endsWithOpeningDelim = /[([{/]$/.test(out);

    if (!alreadySeparated && !startsWithClosingPunct && !endsWithOpeningDelim && gap > spaceGapThreshold) {
      out += ' ';
    }
    out += currStr;
  }

  return cleanSegmentSpacing(out, normalizeSpaces);
}

/**
 * Slices geometric text items to only the portions intersecting `filterRects`,
 * splitting multi-word runs proportionally when a highlight covers only part of an item.
 */
function intersectItemsWithRects(
  items: readonly GeometricTextItem[],
  filterRects: readonly NormalizedRect[]
): GeometricTextItem[] {
  if (filterRects.length === 0) return [...items];

  const matched: GeometricTextItem[] = [];
  const padX = 0.003;
  const padY = 0.004;

  // The word's middle must lie inside a rect. Touching one is not enough: boxes of neighbouring
  // lines overlap, so an area test also picks up words from the line above or below.
  const rectMatches = (x: number, y: number, w: number, h: number): boolean => {
    const cx = x + w * 0.5;
    const cy = y + h * 0.5;
    return filterRects.some(
      (r) => cx >= r.x && cx <= r.x + r.width && cy >= r.y && cy <= r.y + r.height
    );
  };

  for (const item of items) {
    if (!item.str.trim()) continue;
    // Fast-path bounding rejection against all filter rects
    let overlapsAny = false;
    for (const r of filterRects) {
      if (
        item.x + item.width >= r.x - padX &&
        item.x <= r.x + r.width + padX &&
        item.y + item.height >= r.y - padY &&
        item.y <= r.y + r.height + padY
      ) {
        overlapsAny = true;
        break;
      }
    }
    if (!overlapsAny) continue;

    // If the entire item is inside a rect (or is a single token), keep it directly
    if (rectMatches(item.x, item.y, item.width, item.height) && !/\s/.test(item.str.trim())) {
      matched.push(item);
      continue;
    }

    // Split multi-word item proportionally so partial-line highlights stay exact
    const str = item.str;
    const totalLen = Math.max(1, str.length);
    const offsets = item.getCharOffsets?.() ?? null;
    const regex = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = regex.exec(str)) !== null) {
      const token = m[0];
      const tokenEnd = m.index + token.length;
      const fracStart = offsets ? offsets[m.index] : m.index / totalLen;
      const fracLen = (offsets ? offsets[tokenEnd] : tokenEnd / totalLen) - fracStart;
      const wx = clamp01(item.x + item.width * fracStart);
      const ww = Math.max(0.001, Math.min(1 - wx, item.width * fracLen));
      if (rectMatches(wx, item.y, ww, item.height)) {
        matched.push({
          ...item,
          str: token,
          x: wx,
          width: ww,
        });
      }
    }
  }

  return matched;
}

/** Every word of the page on its own, in the order of the file. */
export const splitIntoWords = (items: readonly GeometricTextItem[]) =>
  intersectItemsWithRects(items, [{ x: -1, y: -1, width: 3, height: 3 }]);

function clusterItemsIntoVisualLines(
  items: readonly GeometricTextItem[],
  normalizeSpaces: boolean
): VisualLineCluster[] {
  const valid = items.filter((it) => normalizePdfTextArtifacts(it.str).trim().length > 0);
  if (valid.length === 0) return [];

  const sorted = [...valid].sort((a, b) => {
    const cyA = a.y + a.height * 0.5;
    const cyB = b.y + b.height * 0.5;
    const tol = Math.max(a.height, b.height) * 0.45;
    if (Math.abs(cyA - cyB) > tol) return cyA - cyB;
    return a.x - b.x;
  });

  const rawLines: Array<{
    centerY: number;
    minY: number;
    maxY: number;
    height: number;
    items: GeometricTextItem[];
  }> = [];

  for (const item of sorted) {
    const cy = item.y + item.height * 0.5;
    let matchedIdx = -1;

    for (let i = rawLines.length - 1; i >= Math.max(0, rawLines.length - 5); i--) {
      const ln = rawLines[i];
      const maxH = Math.max(ln.height, item.height);
      const minH = Math.min(ln.height, item.height);
      const vOverlap = Math.max(0, Math.min(ln.maxY, item.y + item.height) - Math.max(ln.minY, item.y));
      if (Math.abs(cy - ln.centerY) <= maxH * 0.55 || vOverlap >= minH * 0.42) {
        matchedIdx = i;
        break;
      }
    }

    if (matchedIdx === -1) {
      rawLines.push({
        centerY: cy,
        minY: item.y,
        maxY: item.y + item.height,
        height: Math.max(0.004, item.height),
        items: [item],
      });
    } else {
      const ln = rawLines[matchedIdx];
      ln.items.push(item);
      const n = ln.items.length;
      ln.centerY = (ln.centerY * (n - 1) + cy) / n;
      ln.minY = Math.min(ln.minY, item.y);
      ln.maxY = Math.max(ln.maxY, item.y + item.height);
      ln.height = Math.max(ln.height, item.height);
    }
  }

  rawLines.sort((a, b) => a.centerY - b.centerY);

  return rawLines.map((ln, lineIndex) => {
    ln.items.sort((a, b) => a.x - b.x);
    const colGapThreshold = Math.max(0.025, ln.height * 1.9);

    const segments: VisualSegment[] = [];
    let currentItems: GeometricTextItem[] = [ln.items[0]];
    let segMinX = ln.items[0].x;
    let segMaxX = ln.items[0].x + ln.items[0].width;
    let segMinY = ln.items[0].y;
    let segMaxY = ln.items[0].y + ln.items[0].height;

    const flushSegment = () => {
      const text = assembleLineSegmentText(currentItems, normalizeSpaces);
      if (text) {
        segments.push({
          lineIndex,
          items: currentItems,
          text,
          minX: segMinX,
          maxX: segMaxX,
          minY: segMinY,
          maxY: segMaxY,
          centerY: (segMinY + segMaxY) * 0.5,
          height: Math.max(0.004, segMaxY - segMinY),
        });
      }
    };

    for (let i = 1; i < ln.items.length; i++) {
      const prev = ln.items[i - 1];
      const curr = ln.items[i];
      const gap = curr.x - (prev.x + prev.width);
      const isLoneBullet =
        currentItems.length === 1 && LONE_BULLET_REGEX.test(normalizePdfTextArtifacts(prev.str).trim());
      if (gap >= colGapThreshold && !isLoneBullet) {
        flushSegment();
        currentItems = [curr];
        segMinX = curr.x;
        segMaxX = curr.x + curr.width;
        segMinY = curr.y;
        segMaxY = curr.y + curr.height;
      } else {
        currentItems.push(curr);
        segMinX = Math.min(segMinX, curr.x);
        segMaxX = Math.max(segMaxX, curr.x + curr.width);
        segMinY = Math.min(segMinY, curr.y);
        segMaxY = Math.max(segMaxY, curr.y + curr.height);
      }
    }
    flushSegment();

    return {
      lineIndex,
      centerY: ln.centerY,
      minY: ln.minY,
      maxY: ln.maxY,
      height: ln.height,
      items: ln.items,
      segments,
    };
  }).filter((ln) => ln.segments.length > 0);
}

const isSmallCapsLine = (seg: VisualSegment) => seg.items.every((item) => item.isSmallCaps);

/** Font used by most of a line's letters. */
function mainFont(seg: VisualSegment): string | undefined {
  const letters = new Map<string | undefined, number>();
  for (const { fontName, str } of seg.items) letters.set(fontName, (letters.get(fontName) ?? 0) + str.length);
  return [...letters].sort((a, b) => b[1] - a[1])[0]?.[0];
}

/** True when the page itself starts a new line here, so the two lines must not be run together. */
function isDeliberateBreak(prev: VisualSegment, curr: VisualSegment, colMaxX: number): boolean {
  const prevIsHeading = isSmallCapsLine(prev);
  const currIsHeading = isSmallCapsLine(curr);
  if (prevIsHeading || currIsHeading) return prevIsHeading !== currIsHeading;
  if (/^[a-z]/.test(curr.text) || /[,(\-‐‑–]$/.test(prev.text)) return false;

  // The next word would have fitted on the line above, so the line ended on purpose
  const firstWord = curr.text.split(/\s/, 1)[0].length;
  const charWidth = (curr.maxX - curr.minX) / Math.max(1, curr.text.length);
  const room = colMaxX - prev.maxX;
  const fontChanged = mainFont(prev) !== mainFont(curr);
  return room > (firstWord + (fontChanged ? 2 : 6)) * charWidth;
}

/**
 * Formats a sequential list of single-column visual segments into clean prose with
 * preserved bullet items, paragraph breaks, and de-hyphenated wrapped lines.
 */
function formatSingleColumnSegments(segments: readonly VisualSegment[]): string {
  if (segments.length === 0) return '';
  if (segments.length === 1) return segments[0].text;

  const heights = segments.map((s) => s.height).sort((a, b) => a - b);
  const medianHeight = heights[Math.floor(heights.length / 2)] || 0.014;
  const colMinX = Math.min(...segments.map((s) => s.minX));
  const colMaxX = Math.max(...segments.map((s) => s.maxX));
  const colWidth = Math.max(0.05, colMaxX - colMinX);

  const paragraphs: string[] = [];
  let current = segments[0].text;

  for (let i = 1; i < segments.length; i++) {
    const prev = segments[i - 1];
    const curr = segments[i];
    const vGap = curr.minY - prev.maxY;
    const isBullet = BULLET_LINE_REGEX.test(curr.text);
    const isLargeGap = vGap > medianHeight * 0.85;
    const prevWidthRatio = (prev.maxX - prev.minX) / colWidth;
    const prevEndsSentence = /[.!?:]["')\]]*$/.test(prev.text);
    const isIndentedStart = curr.minX - colMinX > Math.max(0.015, medianHeight * 1.1) && prevEndsSentence;
    const isHeadingLikeShortLine = prevEndsSentence && prevWidthRatio < 0.72 && !isBullet && vGap > medianHeight * 0.25;

    if (isBullet) {
      paragraphs.push(current);
      current = curr.text;
    } else if (isLargeGap || isIndentedStart || isHeadingLikeShortLine || isDeliberateBreak(prev, curr, colMaxX)) {
      paragraphs.push(current);
      current = curr.text;
    } else {
      current = joinTwoLines(current, curr.text);
    }
  }
  paragraphs.push(current);

  // Join bullet lists with single newlines and distinct paragraphs with blank lines
  const out: string[] = [];
  for (let i = 0; i < paragraphs.length; i++) {
    const p = paragraphs[i].trim();
    if (!p) continue;
    if (out.length === 0) {
      out.push(p);
      continue;
    }
    const prevP = out[out.length - 1];
    const currIsBullet = BULLET_LINE_REGEX.test(p);
    const prevIsBullet = BULLET_LINE_REGEX.test(prevP.split('\n').pop()!);
    if (currIsBullet && prevIsBullet) {
      out[out.length - 1] = `${prevP}\n${p}`;
    } else if (currIsBullet && /:$/.test(prevP)) {
      out[out.length - 1] = `${prevP}\n${p}`;
    } else {
      out.push(p);
    }
  }

  return out.join('\n\n').trim();
}

/**
 * Finds consistent vertical gutters (x coordinates where segments split cleanly across multiple rows).
 */
function detectConsistentGutters(lines: readonly VisualLineCluster[]): number[] {
  const multiLines = lines.filter((l) => l.segments.length >= 2);
  if (multiLines.length < 2) return [];

  // Collect candidate gap intervals [leftMaxX, rightMinX] from multi-segment lines
  const gapIntervals: Array<{ left: number; right: number; mid: number }> = [];
  for (const ln of multiLines) {
    for (let i = 0; i < ln.segments.length - 1; i++) {
      const left = ln.segments[i].maxX;
      const right = ln.segments[i + 1].minX;
      if (right > left) {
        gapIntervals.push({ left, right, mid: (left + right) * 0.5 });
      }
    }
  }

  if (gapIntervals.length === 0) return [];

  // Cluster overlapping gap intervals into consistent vertical gutters
  gapIntervals.sort((a, b) => a.mid - b.mid);
  const clusters: Array<{ left: number; right: number; mids: number[] }> = [];

  for (const g of gapIntervals) {
    const last = clusters[clusters.length - 1];
    if (last && g.left <= last.right + 0.015 && g.right >= last.left - 0.015) {
      last.left = Math.max(last.left, g.left);
      last.right = Math.min(last.right, g.right);
      last.mids.push(g.mid);
    } else {
      clusters.push({ left: g.left, right: g.right, mids: [g.mid] });
    }
  }

  const minSupport = Math.max(2, Math.ceil(multiLines.length * 0.45));
  const gutters: number[] = [];

  for (const c of clusters) {
    if (c.mids.length < minSupport) continue;
    const medianMid = c.mids.sort((a, b) => a - b)[Math.floor(c.mids.length / 2)];
    // Verify how many lines have a segment crossing straight through this gutter
    let crossedCount = 0;
    for (const ln of lines) {
      if (ln.segments.some((s) => s.minX + 0.008 < medianMid && s.maxX - 0.008 > medianMid)) {
        crossedCount++;
      }
    }
    if (crossedCount <= Math.floor(lines.length * 0.25)) {
      gutters.push(medianMid);
    }
  }

  return gutters.sort((a, b) => a - b);
}

/**
 * Classifies a multi-column band separated by consistent vertical gutters as either
 * multi-column prose (read Column 1 down before Column 2) or a structured table (read row-by-row with ` | `).
 */
function formatMultiColumnBand(lines: readonly VisualLineCluster[], gutters: readonly number[]): string {
  const numCols = gutters.length + 1;
  const colIndexForSegment = (seg: VisualSegment): number => {
    const cx = (seg.minX + seg.maxX) * 0.5;
    for (let i = 0; i < gutters.length; i++) {
      if (cx < gutters[i]) return i;
    }
    return gutters.length;
  };

  // Bucket segments by column
  const columns: VisualSegment[][] = Array.from({ length: numCols }, () => []);
  const rowCells: string[][] = [];

  for (const ln of lines) {
    const cells = Array.from({ length: numCols }, () => '');
    for (const seg of ln.segments) {
      const cIdx = colIndexForSegment(seg);
      columns[cIdx].push(seg);
      cells[cIdx] = cells[cIdx] ? `${cells[cIdx]} ${seg.text}` : seg.text;
    }
    rowCells.push(cells);
  }

  // Heuristic: distinguish multi-column textbook prose from structured tables
  const isProseColumns = (() => {
    if (numCols > 2) return false; // 3+ columns in medical PDF selections are almost always tables
    const col0 = columns[0];
    const col1 = columns[1];
    if (col0.length < 3 || col1.length < 2) return false;

    const col0Widths = col0.map((s) => s.maxX - s.minX);
    const col1Widths = col1.map((s) => s.maxX - s.minX);
    const medianW0 = [...col0Widths].sort((a, b) => a - b)[Math.floor(col0Widths.length / 2)] || 0;
    const medianW1 = [...col1Widths].sort((a, b) => a - b)[Math.floor(col1Widths.length / 2)] || 0;

    const avgChars0 = col0.reduce((sum, s) => sum + s.text.length, 0) / col0.length;
    const avgChars1 = col1.reduce((sum, s) => sum + s.text.length, 0) / col1.length;

    // Count how many lines in col0 wrap mid-sentence (not ending in punctuation, or hyphenated)
    let wrappedCol0 = 0;
    for (let i = 0; i < col0.length - 1; i++) {
      const t = col0[i].text;
      if (/[a-z,\-‐‑]$/.test(t)) wrappedCol0++;
    }
    const wrapRatio0 = wrappedCol0 / Math.max(1, col0.length - 1);

    // Classic 2-column prose: gutter near center, both columns wide (~>=0.26 page width), prose length & wrapping
    const gutterNearMiddle = gutters[0] >= 0.34 && gutters[0] <= 0.66;
    const bothColumnsWide = medianW0 >= 0.25 && medianW1 >= 0.22;
    const proseDensity = avgChars0 >= 26 && avgChars1 >= 22;
    const symmetricWidths = Math.abs(medianW0 - medianW1) <= 0.16;

    return gutterNearMiddle && bothColumnsWide && proseDensity && (wrapRatio0 >= 0.45 || symmetricWidths);
  })();

  if (isProseColumns) {
    return columns
      .map((colSegs) => formatSingleColumnSegments(colSegs))
      .filter(Boolean)
      .join('\n\n');
  }

  // Table formatting: row-by-row with ` | `, merging tightly wrapped continuation lines into the parent row
  const heights = lines.map((l) => l.height).sort((a, b) => a - b);
  const medianH = heights[Math.floor(heights.length / 2)] || 0.014;
  const mergedRows: Array<{ cells: string[]; maxY: number }> = [];

  for (let i = 0; i < rowCells.length; i++) {
    const cells = rowCells[i];
    const ln = lines[i];
    const populatedCols = cells
      .map((c, idx) => (c.trim() ? idx : -1))
      .filter((idx) => idx >= 0);

    const prev = mergedRows[mergedRows.length - 1];
    const vGap = prev ? ln.minY - prev.maxY : Infinity;
    const isContinuationRow =
      prev &&
      vGap <= medianH * 0.78 &&
      populatedCols.length < numCols &&
      !cells[0].trim() &&
      populatedCols.every((cIdx) => Boolean(prev.cells[cIdx]?.trim()) && !BULLET_LINE_REGEX.test(cells[cIdx]));

    if (isContinuationRow && prev) {
      for (const cIdx of populatedCols) {
        prev.cells[cIdx] = joinTwoLines(prev.cells[cIdx], cells[cIdx]);
      }
      prev.maxY = Math.max(prev.maxY, ln.maxY);
    } else {
      mergedRows.push({ cells: [...cells], maxY: ln.maxY });
    }
  }

  return mergedRows
    .map((row) => {
      const nonEmpty = row.cells.filter((c) => c.trim().length > 0);
      if (nonEmpty.length === 0) return '';
      if (nonEmpty.length === 1) return nonEmpty[0].trim();
      return row.cells
        .map((c) => c.trim())
        .filter((c, idx, arr) => {
          // Drop trailing completely empty columns while preserving middle column alignment if needed
          if (c.length > 0) return true;
          return arr.slice(idx + 1).some((later) => later.length > 0);
        })
        .join(' | ');
    })
    .filter(Boolean)
    .join('\n');
}

/**
 * Reconstructs clean reading-order text geometrically from PDF text items (with normalized
 * 0..1 top-left bounding boxes), optionally intersected by highlight/selection rects.
 */
export function reconstructGeometricPdfText(
  items: readonly GeometricTextItem[],
  filterRects?: readonly NormalizedRect[],
  options?: OrganizeTextOptions
): string {
  if (items.length === 0) return '';
  const normalizeSpaces = options?.normalizeSpaces ?? true;

  const scopedItems =
    filterRects && filterRects.length > 0
      ? intersectItemsWithRects(items, filterRects)
      : [...items];

  if (scopedItems.length === 0) return '';

  const lines = clusterItemsIntoVisualLines(scopedItems, normalizeSpaces);
  if (lines.length === 0) return '';

  // Partition vertical bands: contiguous multi-column/table runs vs single-column prose runs
  const gutters = detectConsistentGutters(lines);
  if (gutters.length === 0) {
    // Check if any single visual line has multiple distinct segments (e.g. single table row selected)
    const multiCount = lines.filter((l) => l.segments.length >= 2).length;
    if (multiCount > 0 && multiCount === lines.length && lines.length <= 2) {
      return lines
        .map((ln) => ln.segments.map((s) => s.text).join(' | '))
        .join('\n')
        .trim();
    }
    const allSegs = lines.flatMap((ln) => ln.segments);
    return formatSingleColumnSegments(allSegs);
  }

  // Split lines into full-width bands (crossing a gutter) and multi-column bands
  const sections: Array<{ type: 'single' | 'multi'; lines: VisualLineCluster[] }> = [];
  for (const ln of lines) {
    const crossesGutter = gutters.some((g) =>
      ln.segments.some((s) => s.minX + 0.008 < g && s.maxX - 0.008 > g)
    );
    const kind: 'single' | 'multi' = crossesGutter ? 'single' : 'multi';
    const last = sections[sections.length - 1];
    if (last && last.type === kind) {
      last.lines.push(ln);
    } else {
      sections.push({ type: kind, lines: [ln] });
    }
  }

  return sections
    .map((sec) => {
      if (sec.type === 'single') {
        return formatSingleColumnSegments(sec.lines.flatMap((l) => l.segments));
      }
      const subGutters = detectConsistentGutters(sec.lines);
      const activeGutters = subGutters.length > 0 ? subGutters : gutters;
      return formatMultiColumnBand(sec.lines, activeGutters);
    })
    .filter(Boolean)
    .join('\n\n')
    .trim();
}

/**
 * Converts PDF.js `page.getTextContent()` items + scale-1 viewport into normalized
 * `GeometricTextItem[]` (0..1 top-left coordinates).
 */
export function extractGeometricTextItemsFromTextContent(
  textContent: { items: ReadonlyArray<unknown> },
  viewport: { width: number; height: number; transform: number[] },
  pdfDoc?: PDFDocumentProxy
): GeometricTextItem[] {
  const vpW = Math.max(1, viewport.width);
  const vpH = Math.max(1, viewport.height);
  const out: GeometricTextItem[] = [];

  const smallCaps = readSmallCaps(textContent.items);
  for (const [index, raw] of textContent.items.entries()) {
    if (!raw || typeof raw !== 'object' || !('str' in raw)) continue;
    const item = raw as {
      str?: string;
      transform?: number[];
      width?: number;
      height?: number;
      hasEOL?: boolean;
      fontName?: string;
    };
    const str = smallCaps.get(index) ?? (typeof item.str === 'string' ? item.str : '');
    if (!str.trim() || !Array.isArray(item.transform) || item.transform.length < 6) continue;

    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontSize = Math.max(
      Math.hypot(tx[2], tx[3]),
      Math.hypot(tx[0], tx[1]),
      Math.abs(typeof item.height === 'number' ? item.height : 0),
      6
    );
    const itemWidth =
      typeof item.width === 'number' && item.width > 0
        ? item.width
        : Math.max(fontSize * 0.45 * str.length, 4);

    const originX = tx[4];
    const baselineY = tx[5];
    const topY = Math.max(0, baselineY - fontSize * 0.85);
    const boxH = fontSize * 1.1;

    const x = clamp01(originX / vpW);
    const y = clamp01(topY / vpH);
    const width = Math.max(0.001, Math.min(1 - x, itemWidth / vpW));
    const height = Math.max(0.004, Math.min(1 - y, boxH / vpH));

    out.push({
      str,
      x,
      y,
      width,
      height,
      fontSize,
      hasEOL: Boolean(item.hasEOL),
      fontName: item.fontName,
      isSmallCaps: smallCaps.has(index),
      ...(pdfDoc ? { getCharOffsets: () => getItemCharOffsets(pdfDoc, item) } : {}),
    });
  }

  return out;
}

/**
 * Fetches and caches normalized `GeometricTextItem[]` for a PDF page.
 */
export async function getPageGeometricTextItems(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): Promise<GeometricTextItem[]> {
  let docCache = pageGeometricItemsCache.get(pdfDoc);
  if (docCache?.has(pageNumber)) return docCache.get(pageNumber)!;

  let docInFlight = pageGeometricItemsInFlight.get(pdfDoc);
  if (docInFlight?.has(pageNumber)) return docInFlight.get(pageNumber)!;

  if (!docCache) {
    docCache = new Map();
    pageGeometricItemsCache.set(pdfDoc, docCache);
  }
  if (!docInFlight) {
    docInFlight = new Map();
    pageGeometricItemsInFlight.set(pdfDoc, docInFlight);
  }

  const task = (async () => {
    try {
      const page = await pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const items = extractGeometricTextItemsFromTextContent(textContent, viewport, pdfDoc);
      docCache!.set(pageNumber, items);
      return items;
    } catch {
      return [];
    } finally {
      docInFlight!.delete(pageNumber);
    }
  })();

  docInFlight.set(pageNumber, task);
  return task;
}

/**
 * Extracts geometrically organized reading-order text for highlight/box rects on a PDF page.
 * Returns `null` if the page has no native PDF text layer intersecting those rects.
 */
export async function extractOrganizedTextForRects(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  rects: readonly NormalizedRect[],
  options?: OrganizeTextOptions
): Promise<string | null> {
  if (!rects || rects.length === 0) return null;
  const items = await getPageGeometricTextItems(pdfDoc, pageNumber);
  if (items.length === 0) return null;
  const text = reconstructGeometricPdfText(items, rects, options);
  return text.trim() ? text : null;
}

/** Letters and digits only, in a fixed order, so case, layout, punctuation and reading order do not matter. */
export function textFingerprint(text: string): string {
  return [...normalizePdfTextArtifacts(text).normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase()].sort().join('');
}

/**
 * Tidied text for a new highlight. The version rebuilt from the page is used only when it holds
 * exactly what the reader selected; otherwise the selected words themselves are tidied.
 */
export async function organizeSelectedText(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  rects: readonly NormalizedRect[],
  selectedText: string,
  normalizeSpaces: boolean,
  /** The words read from a scan, when they stand in for the text of the file. */
  readWords?: readonly WordGeometry[]
): Promise<string> {
  if (readWords) {
    const marked = readWords.filter(({ normRect: w }) => {
      const [x, y] = [w.x + w.width / 2, w.y + w.height / 2];
      return rects.some((r) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height);
    });
    const text = organizeWordGeometrySelection(marked, { normalizeSpaces });
    if (text && textFingerprint(text) === textFingerprint(selectedText)) return text;
    return organizeRawExcerptFallback(selectedText, normalizeSpaces) || selectedText;
  }
  const rebuilt = await extractOrganizedTextForRects(pdfDoc, pageNumber, rects, { normalizeSpaces }).catch(
    () => null
  );
  if (rebuilt && textFingerprint(rebuilt) === textFingerprint(selectedText)) return rebuilt;
  return organizeRawExcerptFallback(selectedText, normalizeSpaces) || selectedText;
}

/**
 * Organizes an already-selected array of `WordGeometry` boxes (Swipe / Text Box / Box native text)
 * using the same geometric line, table, multi-column, bullet, and hyphenation rules.
 */
export function organizeWordGeometrySelection(
  words: readonly WordGeometry[],
  options?: OrganizeTextOptions
): string {
  if (words.length === 0) return '';
  const items: GeometricTextItem[] = words.map((w) => ({
    str: w.text,
    x: w.normRect.x,
    y: w.flatY ?? w.normRect.y,
    width: w.normRect.width,
    height: w.normRect.height,
  }));
  return reconstructGeometricPdfText(items, undefined, options);
}

/**
 * Text-only fallback organizer for legacy saved highlights or AI reply quotes when
 * PDF page geometry isn't loaded: normalizes ligatures & soft hyphens, rejoins wrapped
 * mid-word hyphens, cleans stray newlines, and preserves bullet points, tables (` | `), and paragraphs.
 */
export function organizeRawExcerptFallback(raw: string | null | undefined, normalizeSpaces = true): string {
  if (!raw) return '';
  const normalized = normalizePdfTextArtifacts(raw)
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    // Rejoin mid-word hyphenation across wrapped lines
    .replace(/([A-Za-z])[-‐‑][ \t]*\n[ \t]*([a-z])/g, '$1$2');

  const rawParagraphs = normalized.split(/\n{2,}/);
  const formattedParagraphs: string[] = [];

  for (const para of rawParagraphs) {
    const lines = para
      .split('\n')
      .map((l) => cleanSegmentSpacing(l, normalizeSpaces))
      .filter(Boolean);
    if (lines.length === 0) continue;

    const outLines: string[] = [lines[0]];
    for (let i = 1; i < lines.length; i++) {
      const prev = outLines[outLines.length - 1];
      const curr = lines[i];
      const keepNewline =
        BULLET_LINE_REGEX.test(curr) ||
        curr.includes(' | ') ||
        prev.includes(' | ') ||
        /:$/.test(prev);
      if (keepNewline) {
        outLines.push(curr);
      } else {
        outLines[outLines.length - 1] = joinTwoLines(prev, curr);
      }
    }
    formattedParagraphs.push(outLines.join('\n'));
  }

  return formattedParagraphs.join('\n\n').trim();
}

/**
 * Returns the active excerpt for display and AI prompts on a HighlightThread
 * (defaults to organized `selectedText`; returns `rawSelectedText` only when explicitly toggled to Raw).
 */
export function getEffectiveThreadExcerpt(
  thread: Pick<HighlightThread, 'selectedText' | 'rawSelectedText' | 'useRawExcerpt'> &
    Partial<Pick<HighlightThread, 'pageNumber' | 'type' | 'rects' | 'box' | 'extraAreas'>>
): string {
  if (thread.useRawExcerpt && thread.rawSelectedText?.trim()) {
    const raw = thread.rawSelectedText;
    // The raw words are those of the first area only
    const extraAreas = thread.extraAreas?.filter((a) => a.text?.trim() && !raw.includes(a.text.trim()));
    if (!extraAreas?.length) return raw;
    const { pageNumber = extraAreas[0].page, type = 'text', rects, box } = thread;
    return buildCombinedThreadExcerpt({ pageNumber, type, rects, box, selectedText: raw, extraAreas }, true);
  }
  return thread.selectedText;
}

/**
 * Returns the active excerpt for display and AI prompts on a SideQuestionThread
 * (defaults to organized `quotedText`; returns `rawQuotedText` only when explicitly toggled to Raw).
 */
export function getEffectiveSideQuestionExcerpt(
  sq: Pick<SideQuestionThread, 'quotedText' | 'rawQuotedText' | 'useRawExcerpt'>
): string {
  if (sq.useRawExcerpt && sq.rawQuotedText?.trim()) {
    return sq.rawQuotedText;
  }
  return sq.quotedText;
}
