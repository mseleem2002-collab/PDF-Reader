import { pdfjsLib, type PDFDocumentProxy } from './pdf';
import { readSmallCaps } from './smallCaps';

/**
 * Real letter positions inside a run of PDF text.
 *
 * PDF.js gives one box per run and draws the selectable text in a stand-in font stretched to fit, so
 * word edges inside a run drift by several points. The finished page drawing knows each glyph's true
 * width. Those widths are kept here per font and used to place words where they are printed.
 */

/** Glyph advances in 1/1000 em, by character. */
type FontWidths = Map<string, number>;

interface TextRun {
  widths: Map<string, FontWidths>;
  fontName: string;
  /** Run width in 1/1000 em. */
  totalWidth: number;
}

interface TextItemLike {
  str?: string;
  fontName?: string;
  width?: number;
  transform?: number[];
}

const widthsByDoc = new WeakMap<PDFDocumentProxy, Map<string, FontWidths>>();
const runBySpan = new WeakMap<Element, TextRun>();
const correctedTextBySpan = new WeakMap<Element, string>();

function getDocWidths(pdfDoc: PDFDocumentProxy): Map<string, FontWidths> {
  let fonts = widthsByDoc.get(pdfDoc);
  if (!fonts) {
    fonts = new Map();
    widthsByDoc.set(pdfDoc, fonts);
  }
  return fonts;
}

/**
 * Learns glyph widths from a page that has just been drawn. The drawing commands are not public in
 * PDF.js, so everything is checked: if they move, words fall back to the approximate positions.
 */
export function learnGlyphWidths(pdfDoc: PDFDocumentProxy, renderTask: unknown): void {
  const list = (
    renderTask as { _internalRenderTask?: { operatorList?: { fnArray?: number[]; argsArray?: unknown[] } } }
  )?._internalRenderTask?.operatorList;
  if (!Array.isArray(list?.fnArray) || !Array.isArray(list.argsArray)) return;

  const fonts = getDocWidths(pdfDoc);
  const { setFont, showText } = pdfjsLib.OPS;
  let current: FontWidths | null = null;

  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    if (fn !== setFont && fn !== showText) continue;
    const arg = (list.argsArray[i] as unknown[] | null)?.[0];
    if (fn === setFont) {
      if (typeof arg !== 'string') {
        current = null;
        continue;
      }
      current = fonts.get(arg) ?? new Map();
      fonts.set(arg, current);
      continue;
    }
    if (!current || !Array.isArray(arg)) continue;
    for (const glyph of arg as Array<{ unicode?: unknown; width?: unknown } | number | null>) {
      if (!glyph || typeof glyph !== 'object') continue;
      if (typeof glyph.unicode !== 'string' || typeof glyph.width !== 'number') continue;
      // A ligature is one glyph but several characters in the extracted text
      const chars = pdfjsLib.normalizeUnicode(glyph.unicode);
      for (const ch of chars) {
        if (current.has(ch)) continue;
        current.set(ch, glyph.width / chars.length);
      }
    }
  }
}

/**
 * Fraction (0..1) of the run's width at which each character starts, plus a final 1.
 * Null when the font is unknown or the widths do not add up, so callers can fall back.
 */
function computeOffsets(text: string, run: TextRun): number[] | null {
  const font = run.widths.get(run.fontName);
  if (!font || font.size === 0 || !(run.totalWidth > 0)) return null;

  const advances: number[] = [];
  let sum = 0;
  let spaces = 0;
  let unknown = 0;
  for (let i = 0; i < text.length; i++) {
    const isSpace = /\s/.test(text[i]);
    const width = font.get(text[i]) ?? font.get(isSpace ? ' ' : '');
    if (isSpace) spaces++;
    else if (width === undefined) unknown++;
    advances.push(width ?? 0);
    sum += width ?? 0;
  }
  if (unknown > 0 || sum <= 0) return null;

  // Justified lines stretch only the spaces. Anything that would make a space absurd is scaling instead.
  const extra = spaces > 0 ? (run.totalWidth - sum) / spaces : 0;
  const stretchSpaces =
    spaces > 0 && advances.every((w, i) => !/\s/.test(text[i]) || (w + extra >= 0 && w + extra <= 3000));
  const total = stretchSpaces ? run.totalWidth : sum;

  const offsets: number[] = [0];
  let x = 0;
  for (let i = 0; i < text.length; i++) {
    x += advances[i] + (stretchSpaces && /\s/.test(text[i]) ? extra : 0);
    offsets.push(Math.min(1, x / total));
  }
  return offsets;
}

function toRun(pdfDoc: PDFDocumentProxy, item: TextItemLike): TextRun | null {
  const t = item.transform;
  if (!item.fontName || !item.width || !Array.isArray(t) || t.length < 6) return null;
  // Only level left-to-right text; anything rotated keeps the measured box
  if (Math.abs(t[1]) > 1e-3 || Math.abs(t[2]) > 1e-3 || !(t[0] > 0)) return null;
  return {
    widths: getDocWidths(pdfDoc),
    fontName: item.fontName,
    totalWidth: (item.width / t[0]) * 1000,
  };
}

/** Character offsets for a text item, or null when they are not known. */
export function getItemCharOffsets(pdfDoc: PDFDocumentProxy, item: TextItemLike): number[] | null {
  const run = toRun(pdfDoc, item);
  return run && item.str ? computeOffsets(item.str, run) : null;
}

/** Links each selectable text span to the PDF text item it was made from. */
export function registerTextLayerRuns(
  pdfDoc: PDFDocumentProxy,
  textDivs: readonly Element[],
  items: readonly unknown[]
): void {
  const textItems = (items as TextItemLike[]).filter((item) => item && item.str !== undefined);
  const smallCaps = readSmallCaps(textItems);
  textDivs.forEach((div, i) => {
    const corrected = smallCaps.get(i);
    if (corrected?.length === div.textContent?.length) correctedTextBySpan.set(div, corrected!);
    const item = textItems[i];
    const run = item && div.textContent === item.str ? toRun(pdfDoc, item) : null;
    if (run) runBySpan.set(div, run);
  });
}

/** Text of a selectable span, with small-capital headings put back in their real case. */
export function readTextNode(node: Node): string {
  return (node.parentElement && correctedTextBySpan.get(node.parentElement)) || (node.textContent ?? '');
}

/** Screen box of characters `start` to `end` of a text node, using real glyph widths when known. */
export function measureTextNode(node: Text, start: number, end: number): DOMRect {
  const range = document.createRange();
  const run = node.parentElement ? runBySpan.get(node.parentElement) : undefined;
  const offsets = run ? computeOffsets(node.data, run) : null;
  if (offsets) {
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    const left = box.left + box.width * offsets[start];
    return new DOMRect(left, box.top, box.left + box.width * offsets[end] - left, box.height);
  }
  range.setStart(node, start);
  range.setEnd(node, end);
  return range.getBoundingClientRect();
}

/** Like `range.getClientRects()`, but with text edges where the letters are printed. */
export function measureRange(range: Range): DOMRect[] {
  const root = range.commonAncestorContainer;
  const nodes: Text[] = [];
  if (root instanceof Text) {
    nodes.push(root);
  } else {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (range.intersectsNode(node)) nodes.push(node);
    }
  }
  const rects: DOMRect[] = [];
  for (const node of nodes) {
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : node.length;
    if (end > start && node.data.slice(start, end).trim()) rects.push(measureTextNode(node, start, end));
  }
  return rects;
}
