import type { NormalizedRect } from '../types';

export interface PageWordBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  lineIndex: number;
}

/**
 * Extracts zoom-invariant normalized (0..1) word bounding boxes from a rendered PDF.js `.textLayer`.
 * Runs once per page render (< 3ms) so 60fps Swipe highlighting can hit-test purely in memory
 * without touching the DOM or causing layout thrashing during pointer moves.
 */
export function extractWordBoxesFromTextLayer(
  textLayerEl: HTMLElement,
  pageEl: HTMLElement
): PageWordBox[] {
  const pageRect = pageEl.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return [];

  const rawWords: Array<Omit<PageWordBox, 'lineIndex'>> = [];
  const range = document.createRange();
  const walker = document.createTreeWalker(textLayerEl, NodeFilter.SHOW_TEXT);

  let textNode: Node | null;
  while ((textNode = walker.nextNode())) {
    const content = textNode.textContent ?? '';
    if (!content.trim()) continue;

    const regex = /\S+/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(content)) !== null) {
      const wordText = match[0];
      const start = match.index;
      const end = start + wordText.length;

      try {
        range.setStart(textNode, start);
        range.setEnd(textNode, end);
      } catch {
        continue;
      }

      const rect = range.getBoundingClientRect();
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

  // Sort primarily by vertical center (grouping words on the same visual line), then left-to-right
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

  // Ensure strict left-to-right order within each assigned line
  result.sort((a, b) => a.lineIndex - b.lineIndex || a.x - b.x);
  return result;
}

/**
 * Finds the best snapped word index for a normalized (0..1) pointer coordinate.
 * Returns -1 only if the pointer is far away from all text on the page.
 */
export function findNearestWordIndex(
  words: readonly PageWordBox[],
  nx: number,
  ny: number,
  maxDistance = 0.08
): number {
  if (words.length === 0) return -1;

  // 1. Direct hit (with tiny padding for comfortable finger/pencil snapping)
  const padX = 0.006;
  const padY = 0.005;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (
      nx >= w.x - padX &&
      nx <= w.x + w.width + padX &&
      ny >= w.y - padY &&
      ny <= w.y + w.height + padY
    ) {
      return i;
    }
  }

  // 2. Nearest word, strongly preferring words on the same horizontal line as the pointer
  let bestIdx = -1;
  let bestScore = Infinity;

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const clampedX = Math.max(w.x, Math.min(w.x + w.width, nx));
    const clampedY = Math.max(w.y, Math.min(w.y + w.height, ny));
    const dx = nx - clampedX;
    const dy = ny - clampedY;
    // Weight vertical distance higher so horizontal sweeps stay locked to the intended line
    const weightedDist = Math.hypot(dx, dy * 2.4);
    if (weightedDist < bestScore) {
      bestScore = weightedDist;
      bestIdx = i;
    }
  }

  return bestScore <= maxDistance ? bestIdx : -1;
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
    // Break into a separate rect on line change or large multi-column horizontal jump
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
 * Assembles clean readable text from a snapped sequence of word boxes (joining hyphenated line wraps).
 */
export function assembleWordsText(selectedWords: readonly PageWordBox[]): string {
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
  return out.replace(/\s+/g, ' ').trim();
}
