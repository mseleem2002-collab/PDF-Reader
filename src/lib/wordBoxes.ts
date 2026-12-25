import type { NormalizedRect, SwipeSnapSensitivity } from '../types';
import { measureTextNode, readTextNode } from './glyphWidths';

export interface PageWordBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  lineIndex: number;
  /** Real top of a word on a curved page, while lines are sorted by its flat place. */
  realY?: number;
}

/**
 * Normalizes missing whitespace across PDF span/punctuation boundaries (e.g., `"mucositis,dermatitis"` ->
 * `"mucositis, dermatitis"`) WITHOUT breaking hyphenated medical terms (`beta-blocker`, `non-small`),
 * decimals (`3.5`, `0.9%`), ratios (`1:10`), or URLs/abbreviations (`e.g.`).
 */
export function normalizeMedicalSelectionSpaces(raw: string): string {
  if (!raw) return '';
  let out = raw.replace(/\s+/g, ' ').trim();
  // Insert space after comma/semicolon/colon followed immediately by a letter (not digits like 1,000 or 1:10)
  out = out.replace(/([,;:])([A-Za-z])/g, '$1 $2');
  // Insert space after period followed by an uppercase letter + lowercase word (sentence boundary, not e.g. / 3.5)
  out = out.replace(/([a-z]{2,})\.([A-Z][a-z])/g, '$1. $2');
  // Insert space after closing paren followed immediately by a letter/digit
  out = out.replace(/\)([A-Za-z0-9])/g, ') $1');
  // Insert space before opening paren preceded directly by a word character (skip function-like short tokens <=2 chars)
  out = out.replace(/([A-Za-z]{3,})\(/g, '$1 (');
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * Extracts zoom-invariant normalized (0..1) word bounding boxes from a rendered PDF.js `.textLayer`
 * or an OCR overlay layer. Runs once per page render (< 3ms) so 60fps Swipe highlighting can
 * hit-test purely in memory without touching the DOM during pointer moves.
 */
export function extractWordBoxesFromTextLayer(
  textLayerEl: HTMLElement,
  pageEl: HTMLElement
): PageWordBox[] {
  const pageRect = pageEl.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return [];

  const rawWords: Array<Omit<PageWordBox, 'lineIndex'>> = [];
  const walker = document.createTreeWalker(textLayerEl, NodeFilter.SHOW_TEXT);

  let textNode: Node | null;
  while ((textNode = walker.nextNode())) {
    const content = readTextNode(textNode);
    if (!content.trim()) continue;

    const regex = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      const wordText = match[0];
      const start = match.index;
      const end = start + wordText.length;

      const rect = measureTextNode(textNode as Text, start, end);
      if (rect.width < 1 || rect.height < 1) continue;

      const x = Math.max(0, Math.min(1, (rect.left - pageRect.left) / pageRect.width));
      const y = Math.max(0, Math.min(1, (rect.top - pageRect.top) / pageRect.height));
      const width = Math.max(0.001, Math.min(1 - x, rect.width / pageRect.width));
      const height = Math.max(0.001, Math.min(1 - y, rect.height / pageRect.height));

      rawWords.push({ text: wordText, x, y, width, height });
    }
  }

  return sortAndAssignLines(rawWords);
}

/**
 * Converts cached OCR word boxes directly into `PageWordBox[]` for Swipe & column-aware selection.
 */
export function buildWordBoxesFromOcrWords(
  ocrWords: ReadonlyArray<{ text: string; x: number; y: number; width: number; height: number; flatY?: number }>
): PageWordBox[] {
  if (!ocrWords.length) return [];
  return sortAndAssignLines(
    // Sorted by the flat place, which tells lines apart on a curved page.
    ocrWords.map(({ text, x, y, width, height, flatY }) => ({ text, x, y: flatY ?? y, width, height, realY: y }))
  ).map(({ realY, ...w }) => ({ ...w, y: realY ?? w.y }));
}

/**
 * Fallback word-box extraction directly from PDF.js `page.getTextContent()` items in case
 * `.textLayer` spans are not mounted yet.
 */
export function extractWordBoxesFromTextContent(
  items: ReadonlyArray<{
    str?: string;
    transform?: number[];
    width?: number;
    height?: number;
  }>,
  baseWidth: number,
  baseHeight: number
): PageWordBox[] {
  if (baseWidth <= 0 || baseHeight <= 0) return [];

  const rawWords: Array<Omit<PageWordBox, 'lineIndex'>> = [];

  for (const item of items) {
    const str = item.str ?? '';
    if (!str.trim() || !item.transform || item.transform.length < 6) continue;

    const tx = item.transform[4];
    const ty = item.transform[5];
    const fontH = Math.max(
      Math.abs(item.height ?? 0),
      Math.hypot(item.transform[2], item.transform[3]),
      Math.hypot(item.transform[0], item.transform[1]),
      8
    );
    const totalW = Math.max(item.width ?? 0, str.length * fontH * 0.45);
    const topPx = baseHeight - ty - fontH * 0.85;

    const regex = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(str)) !== null) {
      const wordText = match[0];
      const fracStart = match.index / Math.max(1, str.length);
      const fracLen = wordText.length / Math.max(1, str.length);

      const wx = Math.max(0, Math.min(1, (tx + totalW * fracStart) / baseWidth));
      const wy = Math.max(0, Math.min(1, topPx / baseHeight));
      const ww = Math.max(0.002, Math.min(1 - wx, (totalW * fracLen) / baseWidth));
      const wh = Math.max(0.004, Math.min(1 - wy, (fontH * 1.1) / baseHeight));

      rawWords.push({ text: wordText, x: wx, y: wy, width: ww, height: wh });
    }
  }

  return sortAndAssignLines(rawWords);
}

function sortAndAssignLines(rawWords: Array<Omit<PageWordBox, 'lineIndex'>>): PageWordBox[] {
  if (rawWords.length === 0) return [];

  const sorted = [...rawWords].sort((a, b) => {
    const cyA = a.y + a.height * 0.5;
    const cyB = b.y + b.height * 0.5;
    const lineTol = Math.max(a.height, b.height) * 0.55;
    if (Math.abs(cyA - cyB) > lineTol) return cyA - cyB;
    return a.x - b.x;
  });

  const result: PageWordBox[] = [];
  let currentLine = 0;
  let lineCenterY = sorted[0].y + sorted[0].height * 0.5;
  let lineHeight = sorted[0].height;

  for (const w of sorted) {
    const cy = w.y + w.height * 0.5;
    if (Math.abs(cy - lineCenterY) > Math.max(lineHeight, w.height) * 0.65) {
      currentLine += 1;
      lineCenterY = cy;
      lineHeight = w.height;
    } else {
      lineCenterY = (lineCenterY + cy) * 0.5;
      lineHeight = Math.max(lineHeight, w.height);
    }
    result.push({ ...w, lineIndex: currentLine });
  }

  result.sort((a, b) => a.lineIndex - b.lineIndex || a.x - b.x);
  return result;
}

export interface ColumnBounds {
  minX: number;
  maxX: number;
  isMultiColumn: boolean;
}

/**
 * Detects local table/multi-column X-boundaries around `startWordIdx` by scanning horizontal gaps
 * on nearby visual lines (±8 lines). When a clear vertical gutter (> 3.2% page width) separates
 * columns, returns the active column's `[minX, maxX]` so vertical drags stay contained in that cell/column.
 */
export function detectColumnBoundsAroundWord(
  words: readonly PageWordBox[],
  startWordIdx: number
): ColumnBounds {
  if (startWordIdx < 0 || startWordIdx >= words.length) {
    return { minX: 0, maxX: 1, isMultiColumn: false };
  }
  const anchor = words[startWordIdx];
  const anchorCenterX = anchor.x + anchor.width * 0.5;
  const lineMin = anchor.lineIndex - 8;
  const lineMax = anchor.lineIndex + 8;

  // Group nearby words by line to look for consistent horizontal gutters
  const byLine = new Map<number, PageWordBox[]>();
  for (const w of words) {
    if (w.lineIndex >= lineMin && w.lineIndex <= lineMax) {
      const list = byLine.get(w.lineIndex);
      if (list) list.push(w);
      else byLine.set(w.lineIndex, [w]);
    }
  }

  // Find column gaps on the anchor line first
  const anchorLineWords = byLine.get(anchor.lineIndex) ?? [anchor];
  const GAP_THRESHOLD = 0.032; // 3.2% of page width indicates column/cell gutter
  let colMinX = 0;
  let colMaxX = 1;
  let foundLeftGutter = false;
  let foundRightGutter = false;

  for (let i = 0; i < anchorLineWords.length - 1; i++) {
    const left = anchorLineWords[i];
    const right = anchorLineWords[i + 1];
    const gap = right.x - (left.x + left.width);
    if (gap >= GAP_THRESHOLD) {
      const gutterMid = left.x + left.width + gap * 0.5;
      if (gutterMid <= anchorCenterX && gutterMid > colMinX) {
        colMinX = gutterMid;
        foundLeftGutter = true;
      } else if (gutterMid >= anchorCenterX && gutterMid < colMaxX) {
        colMaxX = gutterMid;
        foundRightGutter = true;
      }
    }
  }

  // Confirm gutter aligns across at least 1 other nearby line so single-line wide spacing isn't misread
  const isMultiColumn = (foundLeftGutter || foundRightGutter) && colMaxX - colMinX < 0.78;
  if (!isMultiColumn) {
    return { minX: 0, maxX: 1, isMultiColumn: false };
  }

  let supportingLines = 0;
  for (const [ln, lnWords] of byLine.entries()) {
    if (ln === anchor.lineIndex) continue;
    const crossesBoundary = lnWords.some((w) => {
      const leftEdge = w.x;
      const rightEdge = w.x + w.width;
      return (
        (foundLeftGutter && leftEdge < colMinX - 0.008 && rightEdge > colMinX + 0.008) ||
        (foundRightGutter && leftEdge < colMaxX - 0.008 && rightEdge > colMaxX + 0.008)
      );
    });
    if (!crossesBoundary) supportingLines++;
  }

  if (supportingLines < 1 && byLine.size >= 3) {
    return { minX: 0, maxX: 1, isMultiColumn: false };
  }

  // Add subtle cell-edge padding buffer (0.012)
  return {
    minX: Math.max(0, colMinX - 0.012),
    maxX: Math.min(1, colMaxX + 0.012),
    isMultiColumn: true,
  };
}

function getSnapWeights(sensitivity: SwipeSnapSensitivity): {
  padX: number;
  padY: number;
  verticalWeight: number;
  maxDist: number;
} {
  switch (sensitivity) {
    case 'high':
      return { padX: 0.011, padY: 0.009, verticalWeight: 3.1, maxDist: 0.11 };
    case 'low':
      return { padX: 0.004, padY: 0.003, verticalWeight: 1.7, maxDist: 0.06 };
    case 'medium':
    default:
      return { padX: 0.008, padY: 0.006, verticalWeight: 2.5, maxDist: 0.085 };
  }
}

/**
 * Finds the best snapped word index for a normalized (0..1) pointer coordinate.
 * Supports optional table-column containment and configurable line-snap sensitivity.
 */
export function findNearestWordIndex(
  words: readonly PageWordBox[],
  nx: number,
  ny: number,
  options?: {
    maxDistance?: number;
    sensitivity?: SwipeSnapSensitivity;
    columnBounds?: ColumnBounds | null;
  }
): number {
  if (words.length === 0) return -1;

  const snap = getSnapWeights(options?.sensitivity ?? 'medium');
  const maxDistance = options?.maxDistance ?? snap.maxDist;
  const col = options?.columnBounds?.isMultiColumn ? options.columnBounds : null;

  const isInCol = (w: PageWordBox) => {
    if (!col) return true;
    const cx = w.x + w.width * 0.5;
    return cx >= col.minX && cx <= col.maxX;
  };

  // 1. Direct hit (with subtle cell-edge padding buffer)
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!isInCol(w)) continue;
    if (
      nx >= w.x - snap.padX &&
      nx <= w.x + w.width + snap.padX &&
      ny >= w.y - snap.padY &&
      ny <= w.y + w.height + snap.padY
    ) {
      return i;
    }
  }

  // 2. Nearest word, weighting vertical distance higher for gentle line-snap assist
  let bestIdx = -1;
  let bestScore = Infinity;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!isInCol(w)) continue;
    const clampedX = Math.max(w.x, Math.min(w.x + w.width, nx));
    const clampedY = Math.max(w.y, Math.min(w.y + w.height, ny));
    const dx = nx - clampedX;
    const dy = ny - clampedY;
    const weightedDist = Math.hypot(dx, dy * snap.verticalWeight);
    if (weightedDist < bestScore) {
      bestScore = weightedDist;
      bestIdx = i;
    }
  }

  return bestScore <= maxDistance ? bestIdx : -1;
}

/**
 * Selects words between `startIdx` and `endIdx`, optionally filtering strictly to `columnBounds`
 * so vertical drags inside a table cell do not grab neighboring columns.
 */
export function sliceSelectedWords(
  words: readonly PageWordBox[],
  startIdx: number,
  endIdx: number,
  columnBounds?: ColumnBounds | null
): PageWordBox[] {
  if (words.length === 0 || startIdx < 0 || endIdx < 0) return [];
  const from = Math.min(startIdx, endIdx);
  const to = Math.max(startIdx, endIdx);
  const slice = words.slice(from, to + 1);
  if (!columnBounds?.isMultiColumn) return slice;
  return slice.filter((w) => {
    const cx = w.x + w.width * 0.5;
    return cx >= columnBounds.minX && cx <= columnBounds.maxX;
  });
}

/**
 * Merges a contiguous slice of snapped word boxes into clean per-line normalized rectangles.
 */
export function mergeWordBoxesToLineRects(selectedWords: readonly PageWordBox[]): NormalizedRect[] {
  if (selectedWords.length === 0) return [];

  const merged: NormalizedRect[] = [];
  let curLine = selectedWords[0].lineIndex;
  let minX = selectedWords[0].x;
  let minY = selectedWords[0].y;
  let maxX = selectedWords[0].x + selectedWords[0].width;
  let maxY = selectedWords[0].y + selectedWords[0].height;

  for (let i = 1; i < selectedWords.length; i++) {
    const w = selectedWords[i];
    const wMaxX = w.x + w.width;
    const wMaxY = w.y + w.height;
    const sameLine = w.lineIndex === curLine && w.x - maxX <= 0.12;
    if (sameLine) {
      minX = Math.min(minX, w.x);
      minY = Math.min(minY, w.y);
      maxX = Math.max(maxX, wMaxX);
      maxY = Math.max(maxY, wMaxY);
    } else {
      merged.push({ x: minX, y: minY, width: maxX - minX, height: maxY - minY });
      curLine = w.lineIndex;
      minX = w.x;
      minY = w.y;
      maxX = wMaxX;
      maxY = wMaxY;
    }
  }

  merged.push({ x: minX, y: minY, width: maxX - minX, height: maxY - minY });
  return merged;
}

/**
 * Assembles clean readable text from a snapped sequence of word boxes (joining hyphenated line wraps
 * and optionally normalizing missing punctuation spaces).
 */
export function assembleWordsText(
  selectedWords: readonly PageWordBox[],
  normalizeSpaces = true
): string {
  if (selectedWords.length === 0) return '';
  let out = selectedWords[0].text;
  for (let i = 1; i < selectedWords.length; i++) {
    const prev = selectedWords[i - 1];
    const cur = selectedWords[i];
    if (cur.lineIndex !== prev.lineIndex && out.endsWith('-') && /^[a-z]/.test(cur.text)) {
      out = out.slice(0, -1) + cur.text;
    } else {
      out += ` ${cur.text}`;
    }
  }
  return normalizeSpaces ? normalizeMedicalSelectionSpaces(out) : out.replace(/\s+/g, ' ').trim();
}
