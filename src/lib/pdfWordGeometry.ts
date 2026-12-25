import type { NormalizedRect, SwipeSnapSensitivity } from '../types';
import { getItemCharOffsets, measureTextNode, readTextNode } from './glyphWidths';
import { pdfjsLib, type PDFDocumentProxy } from './pdf';
import { organizeWordGeometrySelection } from './pdfTextOrganizer';
import { readSmallCaps } from './smallCaps';

export interface WordGeometry {
  text: string;
  normRect: NormalizedRect;
  lineIndex: number;
  blockIndex: number;
  visualOrder: number;
  /** See `OcrWordBox.flatY`. */
  flatY?: number;
}

interface RawWordRect {
  text: string;
  normRect: NormalizedRect;
}

interface LineSegment {
  lineIndex: number;
  words: Array<{ text: string; normRect: NormalizedRect; lineIndex: number }>;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  height: number;
  blockIndex: number;
}

interface BlockGroup {
  blockIndex: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  segments: LineSegment[];
}

const pageWordGeometryCache = new WeakMap<PDFDocumentProxy, Map<number, WordGeometry[]>>();
const pageWordGeometryInFlight = new WeakMap<
  PDFDocumentProxy,
  Map<number, Promise<WordGeometry[]>>
>();

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

function isBulletStart(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^[•▪▫◦‣⁃●○■□◆◇★☆✓✔→⇒➢➣➤\-–—*·]$/.test(trimmed)) return true;
  if (/^[•▪▫◦‣⁃●○■□◆◇→⇒]/.test(trimmed)) return true;
  if (/^(?:\(?\d{1,2}[.)]|[a-zA-Z][.)]|\([a-zA-Z0-9]{1,3}\))$/.test(trimmed)) return true;
  return false;
}

function horizontalOverlapRatio(aMin: number, aMax: number, bMin: number, bMax: number): number {
  const overlap = Math.max(0, Math.min(aMax, bMax) - Math.max(aMin, bMin));
  const minWidth = Math.max(1e-5, Math.min(aMax - aMin, bMax - bMin));
  return overlap / minWidth;
}

/**
 * Sorts raw word rectangles into visual reading order:
 * 1. Groups words into visual lines by vertical overlap tolerance (left-to-right within each line).
 * 2. Splits distinct table columns/blocks when horizontal gap exceeds a clear column threshold.
 * 3. Groups vertically adjacent same-column segments into contiguous blocks (paragraphs / bullets / cells).
 * 4. Orders blocks in visual reading order (left column before right column within multi-column bands)
 *    so tabular and multi-column medical PDFs never scramble across columns.
 */
export function buildVisualWordIndex(rawWords: readonly RawWordRect[]): WordGeometry[] {
  if (rawWords.length === 0) return [];

  // 1. Initial top-to-bottom, left-to-right sort for visual line clustering
  const prelim = [...rawWords].sort((a, b) => {
    const cyA = a.normRect.y + a.normRect.height * 0.5;
    const cyB = b.normRect.y + b.normRect.height * 0.5;
    const tol = Math.max(a.normRect.height, b.normRect.height) * 0.5;
    if (Math.abs(cyA - cyB) > tol) return cyA - cyB;
    return a.normRect.x - b.normRect.x;
  });

  // Group into visual lines by vertical overlap tolerance
  const lines: Array<{
    centerY: number;
    height: number;
    words: Array<{ text: string; normRect: NormalizedRect; lineIndex: number }>;
  }> = [];

  for (const w of prelim) {
    const r = w.normRect;
    const cy = r.y + r.height * 0.5;
    let matchedLineIdx = -1;

    // Check recent lines (usually the last 1-3 lines) for vertical overlap
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
      const ln = lines[i];
      const maxH = Math.max(ln.height, r.height);
      const minH = Math.min(ln.height, r.height);
      const lnTop = ln.centerY - ln.height * 0.5;
      const lnBottom = ln.centerY + ln.height * 0.5;
      const vOverlap = Math.max(0, Math.min(lnBottom, r.y + r.height) - Math.max(lnTop, r.y));
      if (Math.abs(cy - ln.centerY) <= maxH * 0.58 || vOverlap >= minH * 0.45) {
        matchedLineIdx = i;
        break;
      }
    }

    if (matchedLineIdx === -1) {
      lines.push({
        centerY: cy,
        height: r.height,
        words: [{ text: w.text, normRect: r, lineIndex: lines.length }],
      });
    } else {
      const ln = lines[matchedLineIdx];
      ln.words.push({ text: w.text, normRect: r, lineIndex: matchedLineIdx });
      const count = ln.words.length;
      ln.centerY = (ln.centerY * (count - 1) + cy) / count;
      ln.height = Math.max(ln.height, r.height);
    }
  }

  // Sort lines top-to-bottom and assign final lineIndex, sorting each line left-to-right
  lines.sort((a, b) => a.centerY - b.centerY);

  // 2. Split each visual line into column/cell segments when horizontal gap exceeds column threshold
  const segments: LineSegment[] = [];
  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const ln = lines[lineIdx];
    ln.words.sort((a, b) => a.normRect.x - b.normRect.x);
    for (const w of ln.words) {
      w.lineIndex = lineIdx;
    }

    const colGapThreshold = Math.max(0.034, ln.height * 2.35);
    let currentWords = [ln.words[0]];
    let segMinX = ln.words[0].normRect.x;
    let segMaxX = ln.words[0].normRect.x + ln.words[0].normRect.width;
    let segMinY = ln.words[0].normRect.y;
    let segMaxY = ln.words[0].normRect.y + ln.words[0].normRect.height;

    for (let i = 1; i < ln.words.length; i++) {
      const prev = ln.words[i - 1];
      const cur = ln.words[i];
      const gap = cur.normRect.x - (prev.normRect.x + prev.normRect.width);
      if (gap >= colGapThreshold) {
        segments.push({
          lineIndex: lineIdx,
          words: currentWords,
          minX: segMinX,
          maxX: segMaxX,
          minY: segMinY,
          maxY: segMaxY,
          height: Math.max(0.004, segMaxY - segMinY),
          blockIndex: -1,
        });
        currentWords = [cur];
        segMinX = cur.normRect.x;
        segMaxX = cur.normRect.x + cur.normRect.width;
        segMinY = cur.normRect.y;
        segMaxY = cur.normRect.y + cur.normRect.height;
      } else {
        currentWords.push(cur);
        segMinX = Math.min(segMinX, cur.normRect.x);
        segMaxX = Math.max(segMaxX, cur.normRect.x + cur.normRect.width);
        segMinY = Math.min(segMinY, cur.normRect.y);
        segMaxY = Math.max(segMaxY, cur.normRect.y + cur.normRect.height);
      }
    }

    segments.push({
      lineIndex: lineIdx,
      words: currentWords,
      minX: segMinX,
      maxX: segMaxX,
      minY: segMinY,
      maxY: segMaxY,
      height: Math.max(0.004, segMaxY - segMinY),
      blockIndex: -1,
    });
  }

  // 3. Group segments into contiguous visual blocks (paragraphs, bullet items, table cells)
  const blocks: BlockGroup[] = [];

  for (const seg of segments) {
    const firstWordText = seg.words[0]?.text ?? '';
    const startsNewBullet = isBulletStart(firstWordText);
    let bestBlock: BlockGroup | null = null;
    let bestScore = Infinity;

    if (!startsNewBullet) {
      for (let i = blocks.length - 1; i >= Math.max(0, blocks.length - 12); i--) {
        const blk = blocks[i];
        const lastSeg = blk.segments[blk.segments.length - 1];
        if (lastSeg.lineIndex === seg.lineIndex) continue; // same line -> different column

        const vGap = seg.minY - lastSeg.maxY;
        const refHeight = Math.max(lastSeg.height, seg.height);
        if (vGap < -refHeight * 0.4 || vGap > refHeight * 1.15) continue;

        const overlap = horizontalOverlapRatio(blk.minX, blk.maxX, seg.minX, seg.maxX);
        const leftAligned = Math.abs(seg.minX - blk.minX) <= 0.045;
        if (overlap < 0.2 && !leftAligned) continue;

        // Avoid merging narrow column segment into a full-width header/paragraph or vice versa
        const blkWidth = blk.maxX - blk.minX;
        const segWidth = seg.maxX - seg.minX;
        const widthDisparity =
          blkWidth > 0.55 && segWidth < 0.25 && seg.minX > blk.minX + 0.22;
        if (widthDisparity) continue;

        const score = Math.max(0, vGap) + Math.abs(seg.minX - blk.minX) * 0.5;
        if (score < bestScore) {
          bestScore = score;
          bestBlock = blk;
        }
      }
    }

    if (bestBlock) {
      seg.blockIndex = bestBlock.blockIndex;
      bestBlock.segments.push(seg);
      bestBlock.minX = Math.min(bestBlock.minX, seg.minX);
      bestBlock.maxX = Math.max(bestBlock.maxX, seg.maxX);
      bestBlock.minY = Math.min(bestBlock.minY, seg.minY);
      bestBlock.maxY = Math.max(bestBlock.maxY, seg.maxY);
    } else {
      const idx = blocks.length;
      seg.blockIndex = idx;
      blocks.push({
        blockIndex: idx,
        minX: seg.minX,
        maxX: seg.maxX,
        minY: seg.minY,
        maxY: seg.maxY,
        segments: [seg],
      });
    }
  }

  // 4. Sort blocks into visual reading order:
  // Group vertically overlapping blocks into horizontal bands; within a band, read left-to-right
  // (column by column), and top-to-bottom within each block.
  const orderedBlocks = [...blocks].sort((a, b) => a.minY - b.minY || a.minX - b.minX);
  const bands: Array<{ minY: number; maxY: number; blocks: BlockGroup[] }> = [];

  for (const blk of orderedBlocks) {
    const lastBand = bands[bands.length - 1];
    if (lastBand) {
      const vOverlap = Math.min(lastBand.maxY, blk.maxY) - Math.max(lastBand.minY, blk.minY);
      const minBandH = Math.min(lastBand.maxY - lastBand.minY, blk.maxY - blk.minY);
      if (vOverlap > Math.max(0.008, minBandH * 0.25)) {
        lastBand.blocks.push(blk);
        lastBand.minY = Math.min(lastBand.minY, blk.minY);
        lastBand.maxY = Math.max(lastBand.maxY, blk.maxY);
        continue;
      }
    }
    bands.push({ minY: blk.minY, maxY: blk.maxY, blocks: [blk] });
  }

  const finalWords: WordGeometry[] = [];
  let visualOrder = 0;

  for (const band of bands) {
    // Within a multi-column band, sort left column before right column, then top-to-bottom
    band.blocks.sort((a, b) => {
      const hOverlap = horizontalOverlapRatio(a.minX, a.maxX, b.minX, b.maxX);
      if (hOverlap > 0.35) {
        return a.minY - b.minY || a.minX - b.minX;
      }
      return a.minX - b.minX || a.minY - b.minY;
    });

    for (const blk of band.blocks) {
      blk.segments.sort((a, b) => a.lineIndex - b.lineIndex || a.minX - b.minX);
      for (const seg of blk.segments) {
        for (const w of seg.words) {
          finalWords.push({
            text: w.text,
            normRect: w.normRect,
            lineIndex: w.lineIndex,
            blockIndex: blk.blockIndex,
            visualOrder: visualOrder++,
          });
        }
      }
    }
  }

  return finalWords;
}

/**
 * Extracts normalized [0..1] word geometry directly from PDF.js `page.getTextContent()`,
 * mapping each item via `pdfjsLib.Util.transform(viewport.transform, item.transform)` and
 * splitting multi-word text items proportionally by character offset/width.
 * Cached per `(pdfDoc, pageNumber)` in a WeakMap so it is automatically released on close.
 */
export async function getPageWordGeometry(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): Promise<WordGeometry[]> {
  let docCache = pageWordGeometryCache.get(pdfDoc);
  if (docCache?.has(pageNumber)) {
    return docCache.get(pageNumber)!;
  }

  let docInFlight = pageWordGeometryInFlight.get(pdfDoc);
  if (docInFlight?.has(pageNumber)) {
    return docInFlight.get(pageNumber)!;
  }

  if (!docCache) {
    docCache = new Map();
    pageWordGeometryCache.set(pdfDoc, docCache);
  }
  if (!docInFlight) {
    docInFlight = new Map();
    pageWordGeometryInFlight.set(pdfDoc, docInFlight);
  }

  const task = (async () => {
    try {
      const page = await pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const vpWidth = viewport.width;
      const vpHeight = viewport.height;
      if (vpWidth <= 0 || vpHeight <= 0) return [];

      const textContent = await page.getTextContent();
      const rawWords: RawWordRect[] = [];

      const smallCaps = readSmallCaps(textContent.items);
      for (const [index, item] of textContent.items.entries()) {
        if (!('str' in item) || typeof item.str !== 'string') continue;
        const str = smallCaps.get(index) ?? item.str;
        if (!str.trim() || !Array.isArray(item.transform) || item.transform.length < 6) continue;

        const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        const fontHeight = Math.max(
          Math.hypot(tx[2], tx[3]),
          Math.hypot(tx[0], tx[1]),
          Math.abs(typeof item.height === 'number' ? item.height : 0),
          6
        );
        const totalWidth =
          typeof item.width === 'number' && item.width > 0
            ? item.width
            : str.length * fontHeight * 0.48;

        const originX = tx[4];
        const baselineY = tx[5];
        const topY = baselineY - fontHeight * 0.85;
        const boxHeight = fontHeight * 1.1;

        const offsets = getItemCharOffsets(pdfDoc, item);
        const regex = /\S+/g;
        let match: RegExpExecArray | null;
        while ((match = regex.exec(str)) !== null) {
          const wordText = match[0];
          const matchEnd = match.index + wordText.length;
          const fracStart = offsets ? offsets[match.index] : match.index / str.length;
          const fracLen = (offsets ? offsets[matchEnd] : matchEnd / str.length) - fracStart;

          const x = clamp01((originX + totalWidth * fracStart) / vpWidth);
          const y = clamp01(topY / vpHeight);
          const width = Math.max(0.002, Math.min(1 - x, (totalWidth * fracLen) / vpWidth));
          const height = Math.max(0.004, Math.min(1 - y, boxHeight / vpHeight));

          rawWords.push({
            text: wordText,
            normRect: { x, y, width, height },
          });
        }
      }

      const indexed = buildVisualWordIndex(rawWords);
      docCache!.set(pageNumber, indexed);
      return indexed;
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
 * Synchronous cache lookup for already-computed page word geometry.
 */
export function getCachedPageWordGeometry(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): WordGeometry[] | null {
  return pageWordGeometryCache.get(pdfDoc)?.get(pageNumber) ?? null;
}

/**
 * Measures rendered `.textLayer` DOM spans into the shared `WordGeometry[]` index.
 */
export function buildWordGeometryFromTextLayer(
  textLayerEl: HTMLElement,
  pageEl: HTMLElement
): WordGeometry[] {
  const pageRect = pageEl.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return [];

  const rawWords: RawWordRect[] = [];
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

      const x = clamp01((rect.left - pageRect.left) / pageRect.width);
      const y = clamp01((rect.top - pageRect.top) / pageRect.height);
      const width = Math.max(0.001, Math.min(1 - x, rect.width / pageRect.width));
      const height = Math.max(0.001, Math.min(1 - y, rect.height / pageRect.height));

      rawWords.push({ text: wordText, normRect: { x, y, width, height } });
    }
  }

  return buildVisualWordIndex(rawWords);
}

/**
 * Converts cached OCR word boxes into the shared `WordGeometry[]` index.
 */
export function buildWordGeometryFromOcrWords(
  ocrWords: ReadonlyArray<{ text: string; x: number; y: number; width: number; height: number; flatY?: number }>
): WordGeometry[] {
  if (!ocrWords.length) return [];
  // Lines are found where the page is flat, then every word goes back to its real place.
  const real = new Map<NormalizedRect, { rect: NormalizedRect; flatY?: number }>();
  const flat = ocrWords.map(({ text, x, y, width, height, flatY }) => {
    const normRect = { x, y: flatY ?? y, width, height };
    real.set(normRect, { rect: { x, y, width, height }, flatY });
    return { text, normRect };
  });
  return buildVisualWordIndex(flat).map((w) => {
    const { rect, flatY } = real.get(w.normRect)!;
    return flatY === undefined ? { ...w, normRect: rect } : { ...w, normRect: rect, flatY };
  });
}

/** On a curved line one long rect would cover the lines beside it, so it is cut into steps. */
function leavesStep(minY: number, maxY: number, w: WordGeometry): boolean {
  if (w.flatY === undefined) return false;
  const { y, height } = w.normRect;
  return Math.max(maxY, y + height) - Math.min(minY, y) > Math.max(height, 0.012) * 1.45;
}

/**
 * Tolerant hit-testing against `WordGeometry[]` with generous vertical padding (~10 px scaled
 * to viewport) and slight horizontal padding (~4 px scaled to viewport).
 */
export function hitTestWordGeometry(
  words: readonly WordGeometry[],
  nx: number,
  ny: number,
  pageWidthPx: number,
  pageHeightPx: number,
  options?: {
    allowNearestFallback?: boolean;
    sensitivity?: SwipeSnapSensitivity;
    restrictBlockIndex?: number | null;
  }
): number {
  if (words.length === 0 || pageWidthPx <= 0 || pageHeightPx <= 0) return -1;

  const padX = Math.max(0.004, 4 / pageWidthPx);
  const padY = Math.max(0.008, 10 / pageHeightPx);
  const restrictBlock =
    typeof options?.restrictBlockIndex === 'number' ? options.restrictBlockIndex : null;

  // 1. Direct padded hit — pick the closest center among all words whose padded rect contains (nx, ny)
  let bestHitIdx = -1;
  let bestHitScore = Infinity;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (restrictBlock !== null && w.blockIndex !== restrictBlock) continue;
    const r = w.normRect;
    if (
      nx >= r.x - padX &&
      nx <= r.x + r.width + padX &&
      ny >= r.y - padY &&
      ny <= r.y + r.height + padY
    ) {
      const clampedX = Math.max(r.x, Math.min(r.x + r.width, nx));
      const clampedY = Math.max(r.y, Math.min(r.y + r.height, ny));
      const score = Math.hypot(nx - clampedX, (ny - clampedY) * 2.2);
      if (score < bestHitScore) {
        bestHitScore = score;
        bestHitIdx = i;
      }
    }
  }

  if (bestHitIdx >= 0) return bestHitIdx;
  if (options?.allowNearestFallback === false) return -1;

  // 2. Fallback nearest word during active drag so slight misses never drop or jump selection
  const sensitivity = options?.sensitivity ?? 'medium';
  const maxDist = sensitivity === 'high' ? 0.12 : sensitivity === 'low' ? 0.065 : 0.09;
  const vWeight = sensitivity === 'high' ? 3.0 : sensitivity === 'low' ? 1.8 : 2.4;

  let bestIdx = -1;
  let bestScore = Infinity;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (restrictBlock !== null && w.blockIndex !== restrictBlock) continue;
    const r = w.normRect;
    const clampedX = Math.max(r.x, Math.min(r.x + r.width, nx));
    const clampedY = Math.max(r.y, Math.min(r.y + r.height, ny));
    const dist = Math.hypot(nx - clampedX, (ny - clampedY) * vWeight);
    if (dist < bestScore) {
      bestScore = dist;
      bestIdx = i;
    }
  }

  return bestScore <= maxDist ? bestIdx : -1;
}

/**
 * Selects all words in visual reading order between `startIdx` and `endIdx`
 * (supporting both forward and backward selection).
 */
export function sliceWordGeometryRange(
  words: readonly WordGeometry[],
  startIdx: number,
  endIdx: number,
  restrictBlockIndex?: number | null
): WordGeometry[] {
  if (words.length === 0 || startIdx < 0 || endIdx < 0) return [];
  const from = Math.max(0, Math.min(startIdx, endIdx));
  const to = Math.min(words.length - 1, Math.max(startIdx, endIdx));
  const slice = words.slice(from, to + 1);
  if (typeof restrictBlockIndex === 'number') {
    const filtered = slice.filter((w) => w.blockIndex === restrictBlockIndex);
    if (filtered.length > 0) return filtered;
  }
  return slice;
}

/**
 * Returns all words belonging to the contiguous visual block (bullet, paragraph, or table cell)
 * containing `wordIdx`, in visual reading order.
 */
export function getContiguousBlockWords(
  words: readonly WordGeometry[],
  wordIdx: number
): WordGeometry[] {
  if (wordIdx < 0 || wordIdx >= words.length) return [];
  const targetBlock = words[wordIdx].blockIndex;
  return words.filter((w) => w.blockIndex === targetBlock);
}

/**
 * Moves the ends of a highlight's rects onto the nearest word edge when they are only slightly off.
 * Highlights saved before the real letter widths were known sit a few points to one side.
 */
export function snapRectsToWords(
  rects: readonly NormalizedRect[],
  words: readonly WordGeometry[]
): NormalizedRect[] {
  const MAX_SHIFT = 0.009;
  const nearest = (edge: number, options: number[]) => {
    const best = options.reduce((a, b) => (Math.abs(b - edge) < Math.abs(a - edge) ? b : a), Infinity);
    return Math.abs(best - edge) <= MAX_SHIFT ? best : edge;
  };
  return rects.map((rect) => {
    const line = words.map((w) => w.normRect).filter((w) => {
      const middle = w.y + w.height / 2;
      return middle > rect.y && middle < rect.y + rect.height;
    });
    const x = nearest(rect.x, line.map((w) => w.x));
    const right = nearest(rect.x + rect.width, line.map((w) => w.x + w.width));
    return right > x ? { ...rect, x, width: right - x } : rect;
  });
}

/**
 * Merges a sequence of `WordGeometry` items into tidy per-line `NormalizedRect[]` overlays.
 */
export function mergeWordGeometryRects(selectedWords: readonly WordGeometry[]): NormalizedRect[] {
  if (selectedWords.length === 0) return [];

  const merged: NormalizedRect[] = [];
  let curLine = selectedWords[0].lineIndex;
  let curBlock = selectedWords[0].blockIndex;
  let minX = selectedWords[0].normRect.x;
  let minY = selectedWords[0].normRect.y;
  let maxX = selectedWords[0].normRect.x + selectedWords[0].normRect.width;
  let maxY = selectedWords[0].normRect.y + selectedWords[0].normRect.height;

  for (let i = 1; i < selectedWords.length; i++) {
    const w = selectedWords[i];
    const r = w.normRect;
    const wMaxX = r.x + r.width;
    const wMaxY = r.y + r.height;
    const sameSegment =
      w.lineIndex === curLine &&
      w.blockIndex === curBlock &&
      r.x - maxX <= 0.08;

    if (sameSegment) {
      if (leavesStep(minY, maxY, w)) {
        merged.push({ x: minX, y: minY, width: Math.max(maxX, r.x) - minX, height: maxY - minY });
        [minX, minY, maxX, maxY] = [r.x, r.y, wMaxX, wMaxY];
        continue;
      }
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, wMaxX);
      maxY = Math.max(maxY, wMaxY);
    } else {
      merged.push({ x: minX, y: minY, width: maxX - minX, height: maxY - minY });
      curLine = w.lineIndex;
      curBlock = w.blockIndex;
      minX = r.x;
      minY = r.y;
      maxX = wMaxX;
      maxY = wMaxY;
    }
  }

  merged.push({ x: minX, y: minY, width: maxX - minX, height: maxY - minY });
  return merged;
}

/**
 * Assembles clean readable text from visually ordered `WordGeometry[]`,
 * joining hyphenated line wraps and optionally normalizing punctuation spaces.
 */
export function assembleWordGeometryText(
  selectedWords: readonly WordGeometry[],
  normalizeSpaces = true
): string {
  if (selectedWords.length === 0) return '';
  return organizeWordGeometrySelection(selectedWords, { normalizeSpaces });
}

export interface BoxNativeTextResult {
  text: string;
  nonWhitespaceChars: number;
  wordCount: number;
}

/**
 * Intersects a normalized `Box` rectangle with `WordGeometry[]` (including words whose center
 * or >= 40% area falls inside the box) and reconstructs clean text geometrically
 * (tables row-by-row with ` | `, multi-column prose column-by-column, bullets & paragraphs preserved).
 */
export function extractBoxNativeText(
  words: readonly WordGeometry[],
  box: NormalizedRect,
  normalizeSpaces = true
): BoxNativeTextResult {
  if (words.length === 0) {
    return { text: '', nonWhitespaceChars: 0, wordCount: 0 };
  }

  const boxRight = box.x + box.width;
  const boxBottom = box.y + box.height;

  const matched: WordGeometry[] = [];
  for (const w of words) {
    const r = w.normRect;
    const cx = r.x + r.width * 0.5;
    const cy = r.y + r.height * 0.5;
    const centerInside = cx >= box.x && cx <= boxRight && cy >= box.y && cy <= boxBottom;

    if (centerInside) {
      matched.push(w);
      continue;
    }

    const interX = Math.max(0, Math.min(boxRight, r.x + r.width) - Math.max(box.x, r.x));
    const interY = Math.max(0, Math.min(boxBottom, r.y + r.height) - Math.max(box.y, r.y));
    const wordArea = Math.max(1e-7, r.width * r.height);
    if ((interX * interY) / wordArea >= 0.4) {
      matched.push(w);
    }
  }

  if (matched.length === 0) {
    return { text: '', nonWhitespaceChars: 0, wordCount: 0 };
  }

  const text = organizeWordGeometrySelection(matched, { normalizeSpaces });
  const nonWhitespaceChars = text.replace(/\s+/g, '').length;
  return {
    text,
    nonWhitespaceChars,
    wordCount: matched.length,
  };
}

export interface TextBoxSelectionResult {
  matchedWords: WordGeometry[];
  rects: NormalizedRect[];
  text: string;
  nonWhitespaceChars: number;
  wordCount: number;
}

/**
 * Intersects a normalized `Text Box` drag rectangle against `WordGeometry[]`:
 * - Matches words whose center lies inside the rectangle or whose area overlaps by >= `overlapThreshold` (default 30%).
 * - Groups matched words by visual row (top-to-bottom, left-to-right) and splits across wide horizontal
 *   column gaps so multi-column tables highlight tightly around each cell without bridging empty whitespace.
 * - Produces both tight per-line/per-column highlight rects and geometrically organized reading-order text.
 */
export function extractTextBoxSelection(
  words: readonly WordGeometry[],
  box: NormalizedRect,
  options?: {
    normalizeSpaces?: boolean;
    overlapThreshold?: number;
  }
): TextBoxSelectionResult {
  if (words.length === 0) {
    return { matchedWords: [], rects: [], text: '', nonWhitespaceChars: 0, wordCount: 0 };
  }

  const normalizeSpaces = options?.normalizeSpaces ?? true;
  const overlapThreshold = options?.overlapThreshold ?? 0.3;
  const boxRight = box.x + box.width;
  const boxBottom = box.y + box.height;

  const matched: WordGeometry[] = [];
  for (const w of words) {
    const r = w.normRect;
    const cx = r.x + r.width * 0.5;
    const cy = r.y + r.height * 0.5;
    const centerInside = cx >= box.x && cx <= boxRight && cy >= box.y && cy <= boxBottom;

    if (centerInside) {
      matched.push(w);
      continue;
    }

    const interX = Math.max(0, Math.min(boxRight, r.x + r.width) - Math.max(box.x, r.x));
    const interY = Math.max(0, Math.min(boxBottom, r.y + r.height) - Math.max(box.y, r.y));
    const wordArea = Math.max(1e-7, r.width * r.height);
    if ((interX * interY) / wordArea >= overlapThreshold) {
      matched.push(w);
    }
  }

  if (matched.length === 0) {
    return { matchedWords: [], rects: [], text: '', nonWhitespaceChars: 0, wordCount: 0 };
  }

  // Group matched words by visual row (lineIndex) top-to-bottom, left-to-right within each row
  const rowsMap = new Map<number, WordGeometry[]>();
  for (const w of matched) {
    const list = rowsMap.get(w.lineIndex);
    if (list) list.push(w);
    else rowsMap.set(w.lineIndex, [w]);
  }

  const orderedRows = [...rowsMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([, rowWords]) => rowWords.sort((a, b) => a.normRect.x - b.normRect.x));

  const rects: NormalizedRect[] = [];
  const padX = 0.0012;
  const padY = 0.0006;

  const pushCellRun = (cellWords: WordGeometry[]) => {
    if (cellWords.length === 0) return;
    let minX = cellWords[0].normRect.x;
    let minY = cellWords[0].normRect.y;
    let maxX = cellWords[0].normRect.x + cellWords[0].normRect.width;
    let maxY = cellWords[0].normRect.y + cellWords[0].normRect.height;

    for (let k = 1; k < cellWords.length; k++) {
      const r = cellWords[k].normRect;
      if (leavesStep(minY, maxY, cellWords[k])) {
        pushCellRun(cellWords.slice(0, k));
        pushCellRun(cellWords.slice(k));
        return;
      }
      minX = Math.min(minX, r.x);
      minY = Math.min(minY, r.y);
      maxX = Math.max(maxX, r.x + r.width);
      maxY = Math.max(maxY, r.y + r.height);
    }

    const rx = clamp01(minX - padX);
    const ry = clamp01(minY - padY);
    const rw = Math.max(0.002, Math.min(1 - rx, maxX - minX + padX * 2));
    const rh = Math.max(0.004, Math.min(1 - ry, maxY - minY + padY * 2));
    rects.push({ x: rx, y: ry, width: rw, height: rh });
  };

  for (const row of orderedRows) {
    if (row.length === 0) continue;
    let avgHeight = 0;
    for (const w of row) avgHeight += w.normRect.height;
    avgHeight /= row.length;
    const colGapThreshold = Math.max(0.032, avgHeight * 2.2);

    let currentCellWords: WordGeometry[] = [row[0]];

    for (let i = 1; i < row.length; i++) {
      const prev = row[i - 1];
      const cur = row[i];
      const gap = cur.normRect.x - (prev.normRect.x + prev.normRect.width);
      if (gap >= colGapThreshold) {
        pushCellRun(currentCellWords);
        currentCellWords = [cur];
      } else {
        currentCellWords.push(cur);
      }
    }

    pushCellRun(currentCellWords);
  }

  const text = organizeWordGeometrySelection(matched, { normalizeSpaces });
  const nonWhitespaceChars = text.replace(/\s+/g, '').length;
  return {
    matchedWords: matched,
    rects,
    text,
    nonWhitespaceChars,
    wordCount: matched.length,
  };
}

