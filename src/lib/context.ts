import type {
  ContextRadiusOption,
  HighlightThread,
  NormalizedRect,
  OutlineEntry,
  ResolvedStudyContext,
  ThreadContextSnapshot,
  TopicSource,
} from '../types';
import { getThreadBoundingBox, pdfjsLib, type PDFDocumentProxy } from './pdf';

export const PREV_PAGE_HEAD_CHARS = 1000;
export const PREV_PAGE_TAIL_CHARS = 2500;
export const CURRENT_PAGE_MAX_CHARS = 6000;
export const NEXT_PAGE_HEAD_CHARS = 1500;
export const SPARSE_PAGE_TEXT_THRESHOLD = 150;
export const FULL_PAGE_FALLBACK_MAX_WIDTH = 900;
export const FULL_PAGE_FALLBACK_QUALITY = 0.65;

interface NormalizedTextItem {
  str: string;
  hasEOL: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize: number;
  isBold: boolean;
}

interface PageLayoutData {
  pageNumber: number;
  plainText: string;
  items: NormalizedTextItem[];
}

export interface PdfContextCache {
  layouts: Map<number, PageLayoutData>;
  headings: Map<number, { topic: string; source: TopicSource }>;
  fullPageJpegs: Map<number, string>;
}

export function createPdfContextCache(): PdfContextCache {
  return {
    layouts: new Map(),
    headings: new Map(),
    fullPageJpegs: new Map(),
  };
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

function cleanPdfFilenameToTopic(pdfName: string): string {
  return pdfName
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Resolves a PDF's outline/bookmarks tree into a flat sorted list of { title, pageNumber, level }.
 */
export async function extractPdfOutline(pdfDoc: PDFDocumentProxy): Promise<OutlineEntry[]> {
  try {
    const rawOutline = await pdfDoc.getOutline();
    if (!rawOutline || rawOutline.length === 0) return [];

    const results: OutlineEntry[] = [];

    const walk = async (
      nodes: Awaited<ReturnType<PDFDocumentProxy['getOutline']>>,
      level: number
    ) => {
      if (!nodes) return;
      for (const node of nodes) {
        const title = (node.title || '').replace(/\s+/g, ' ').trim();
        let pageNumber: number | null = null;

        try {
          let dest: unknown = node.dest;
          if (typeof dest === 'string') {
            dest = await pdfDoc.getDestination(dest);
          }
          if (Array.isArray(dest) && dest.length > 0) {
            const ref = dest[0];
            if (typeof ref === 'number') {
              pageNumber = ref + 1;
            } else if (ref && typeof ref === 'object') {
              const idx = await pdfDoc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
              pageNumber = idx + 1;
            }
          }
        } catch {
          // Ignore unresolvable outline destination
        }

        if (title && pageNumber !== null && pageNumber >= 1 && pageNumber <= pdfDoc.numPages) {
          results.push({ title, pageNumber, level });
        }

        if (Array.isArray(node.items) && node.items.length > 0) {
          await walk(node.items, level + 1);
        }
      }
    };

    await walk(rawOutline, 0);
    return results.sort((a, b) => a.pageNumber - b.pageNumber);
  } catch {
    return [];
  }
}

/**
 * Extracts normalized (0..1 top-left) text items + readable plain text for a single PDF page.
 * Cached per loaded PDF for fast repeated lookups.
 */
async function getPageLayout(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  cache: PdfContextCache
): Promise<PageLayoutData> {
  const cached = cache.layouts.get(pageNumber);
  if (cached) return cached;

  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const textContent = await page.getTextContent();

  const items: NormalizedTextItem[] = [];
  const chunks: string[] = [];
  let lastRawY: number | null = null;

  const styles = textContent.styles ?? {};

  for (const rawItem of textContent.items) {
    if (!('str' in rawItem)) continue;
    const str = rawItem.str;
    const rawTransform = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0];
    const rawY = rawTransform[5];

    if (lastRawY !== null && Math.abs(rawY - lastRawY) > 5) {
      chunks.push('\n');
    } else if (chunks.length > 0 && str && !str.startsWith(' ')) {
      const prev = chunks[chunks.length - 1];
      if (prev && !prev.endsWith('\n') && !prev.endsWith(' ')) {
        chunks.push(' ');
      }
    }
    chunks.push(str);
    if ('hasEOL' in rawItem && rawItem.hasEOL) {
      chunks.push('\n');
    }
    lastRawY = rawY;

    if (!str.trim()) continue;

    // Transform PDF coordinates (bottom-left origin) into normalized top-left viewport space (0..1)
    const tx = pdfjsLib.Util.transform(viewport.transform, rawTransform);
    const fontSize = Math.hypot(tx[2], tx[3]) || Math.hypot(tx[0], tx[1]) || rawItem.height || 10;
    const itemWidth =
      typeof rawItem.width === 'number' && rawItem.width > 0
        ? rawItem.width
        : Math.max(fontSize * 0.45 * str.length, 4);

    const leftPx = tx[4];
    const topPx = Math.max(0, tx[5] - fontSize);

    const fontName = typeof rawItem.fontName === 'string' ? rawItem.fontName : '';
    const fontFamily = styles[fontName]?.fontFamily || '';
    const isBold = /bold|black|heavy|demi|semi/i.test(`${fontName} ${fontFamily}`);

    items.push({
      str,
      hasEOL: Boolean('hasEOL' in rawItem && rawItem.hasEOL),
      x: clamp01(leftPx / Math.max(1, viewport.width)),
      y: clamp01(topPx / Math.max(1, viewport.height)),
      width: clamp01(itemWidth / Math.max(1, viewport.width)),
      height: clamp01(fontSize / Math.max(1, viewport.height)),
      fontSize,
      isBold,
    });
  }

  const plainText = chunks
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  const layout: PageLayoutData = { pageNumber, plainText, items };
  cache.layouts.set(pageNumber, layout);
  return layout;
}

interface VisualLine {
  text: string;
  y: number;
  x: number;
  maxFontSize: number;
  isBold: boolean;
}

function groupItemsIntoLines(items: NormalizedTextItem[]): VisualLine[] {
  if (items.length === 0) return [];
  const sorted = [...items].sort((a, b) => (Math.abs(a.y - b.y) > 0.01 ? a.y - b.y : a.x - b.x));

  const lines: Array<{ items: NormalizedTextItem[]; y: number }> = [];
  for (const item of sorted) {
    const lineTol = Math.max(0.01, item.height * 0.65);
    let matched = false;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 4); i--) {
      if (Math.abs(lines[i].y - item.y) <= lineTol) {
        lines[i].items.push(item);
        matched = true;
        break;
      }
    }
    if (!matched) {
      lines.push({ items: [item], y: item.y });
    }
  }

  return lines
    .map((ln) => {
      ln.items.sort((a, b) => a.x - b.x);
      let text = '';
      let maxFontSize = 0;
      let boldCount = 0;

      for (let i = 0; i < ln.items.length; i++) {
        const curr = ln.items[i];
        maxFontSize = Math.max(maxFontSize, curr.fontSize);
        if (curr.isBold) boldCount++;
        if (i > 0) {
          const prev = ln.items[i - 1];
          const gap = curr.x - (prev.x + prev.width);
          if (gap > 0.003 && !text.endsWith(' ') && !curr.str.startsWith(' ')) {
            text += ' ';
          }
        }
        text += curr.str;
      }

      return {
        text: text.replace(/\s+/g, ' ').trim(),
        y: ln.y,
        x: ln.items[0]?.x ?? 0,
        maxFontSize,
        isBold: boldCount >= Math.ceil(ln.items.length / 2),
      };
    })
    .filter((ln) => ln.text.length > 0)
    .sort((a, b) => a.y - b.y);
}

function isLikelyNoiseHeading(text: string): boolean {
  const t = text.trim();
  if (t.length < 3 || t.length > 130) return true;
  if (/^\d+$/.test(t)) return true;
  if (/^(page|p\.?|pp\.?)\s*\d+(\s*of\s*\d+)?$/i.test(t)) return true;
  if (/^(figure|fig\.?|table|box)\s*\d*[:.\-\s]/i.test(t)) return true;
  return false;
}

function detectProminentHeadingOnPage(
  layout: PageLayoutData,
  preferLastOnPage: boolean
): string | null {
  const lines = groupItemsIntoLines(layout.items);
  if (lines.length === 0) return null;

  // Estimate body font size from median of medium/long lines
  const bodySizes = lines
    .filter((l) => l.text.length >= 16)
    .map((l) => l.maxFontSize)
    .sort((a, b) => a - b);
  const allSizes = lines.map((l) => l.maxFontSize).sort((a, b) => a - b);
  const medianSize =
    bodySizes.length > 0
      ? bodySizes[Math.floor(bodySizes.length / 2)]
      : allSizes[Math.floor(allSizes.length / 2)] || 10;

  const candidates = lines.filter((l) => {
    if (isLikelyNoiseHeading(l.text)) return false;
    const isSignificantlyLarger = l.maxFontSize >= medianSize * 1.15;
    const isProminentTopBold = l.isBold && l.maxFontSize >= medianSize * 1.04 && l.y <= 0.35;
    return isSignificantlyLarger || isProminentTopBold;
  });

  if (candidates.length === 0) return null;

  const maxCandidateFont = Math.max(...candidates.map((c) => c.maxFontSize));
  const topTier = candidates.filter((c) => c.maxFontSize >= maxCandidateFont * 0.9);

  // Merge consecutive wrapped heading lines (e.g. a 2-line title at the same font size)
  const mergedHeadings: Array<{ text: string; y: number; fontSize: number }> = [];
  for (const c of topTier) {
    const prev = mergedHeadings[mergedHeadings.length - 1];
    if (
      prev &&
      Math.abs(c.y - prev.y) < 0.055 &&
      Math.abs(c.maxFontSize - prev.fontSize) < 1.5 &&
      prev.text.length + c.text.length < 130
    ) {
      prev.text = `${prev.text} ${c.text}`.trim();
      prev.y = c.y;
    } else {
      mergedHeadings.push({ text: c.text, y: c.y, fontSize: c.maxFontSize });
    }
  }

  if (mergedHeadings.length === 0) return null;
  if (preferLastOnPage) {
    return mergedHeadings[mergedHeadings.length - 1].text;
  }
  return mergedHeadings[0].text;
}

/**
 * Auto-detects the active lesson/chapter heading for `pageNumber`:
 * 1. Uses the nearest preceding PDF outline/bookmark entry if within 4 pages.
 * 2. Otherwise scans backward up to 4 pages using text font sizes/heights (`transform`)
 *    to locate the nearest prominent heading.
 * 3. Falls back to an earlier outline entry (if any) or cleaned PDF filename.
 */
export async function detectLessonHeading(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  outline: OutlineEntry[],
  pdfName: string,
  cache: PdfContextCache
): Promise<{ topic: string; source: TopicSource }> {
  const cached = cache.headings.get(pageNumber);
  if (cached) return cached;

  // Find nearest preceding outline entry (deepest/last match at the highest page <= pageNumber)
  let nearestOutline: OutlineEntry | null = null;
  for (const entry of outline) {
    if (entry.pageNumber <= pageNumber) {
      nearestOutline = entry;
    } else {
      break;
    }
  }

  if (nearestOutline && pageNumber - nearestOutline.pageNumber <= 4) {
    const res: { topic: string; source: TopicSource } = {
      topic: nearestOutline.title,
      source: 'outline',
    };
    cache.headings.set(pageNumber, res);
    return res;
  }

  // Scan backward up to 4 pages for the nearest prominent heading by font size/transform
  const minScanPage = Math.max(1, pageNumber - 4);
  for (let p = pageNumber; p >= minScanPage; p--) {
    try {
      const layout = await getPageLayout(pdfDoc, p, cache);
      const heading = detectProminentHeadingOnPage(layout, p < pageNumber);
      if (heading) {
        const res: { topic: string; source: TopicSource } = {
          topic: heading,
          source: 'heading',
        };
        cache.headings.set(pageNumber, res);
        return res;
      }
    } catch {
      // Continue scanning backward on transient page read failure
    }
  }

  if (nearestOutline) {
    const res: { topic: string; source: TopicSource } = {
      topic: nearestOutline.title,
      source: 'outline',
    };
    cache.headings.set(pageNumber, res);
    return res;
  }

  const fallback: { topic: string; source: TopicSource } = {
    topic: cleanPdfFilenameToTopic(pdfName) || 'Study Passage',
    source: 'fallback',
  };
  cache.headings.set(pageNumber, fallback);
  return fallback;
}

/**
 * Builds a normalized-lowercase string from raw page text along with a character index map
 * back to the original string, collapsing whitespace and de-hyphenating line breaks.
 */
function buildNormalizedIndex(raw: string): { norm: string; toOrig: number[] } {
  const chars: string[] = [];
  const toOrig: number[] = [];
  let prevWasSpace = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];

    // Collapse hyphenated line breaks ("vaso-\nconstriction" -> "vasoconstriction")
    if (ch === '-' && i + 1 < raw.length && (raw[i + 1] === '\n' || raw[i + 1] === '\r')) {
      while (i + 1 < raw.length && /\s/.test(raw[i + 1])) {
        i++;
      }
      continue;
    }

    if (/\s/.test(ch)) {
      if (!prevWasSpace && chars.length > 0) {
        chars.push(' ');
        toOrig.push(i);
        prevWasSpace = true;
      }
    } else {
      chars.push(ch.toLowerCase());
      toOrig.push(i);
      prevWasSpace = false;
    }
  }

  return { norm: chars.join(''), toOrig };
}

function normalizeNeedle(text: string): string {
  return text
    .replace(/-\s*\n\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function expandToBoundaryBackward(text: string, targetIdx: number, minIdx: number): number {
  const start = Math.max(0, targetIdx);
  const floor = Math.max(0, minIdx);
  if (start <= 0) return 0;

  // Prefer paragraph break near target
  const windowSlice = text.slice(floor, start);
  const paraBreak = windowSlice.lastIndexOf('\n\n');
  if (paraBreak !== -1) {
    return floor + paraBreak + 2;
  }

  // Next prefer sentence boundary (. ! ? followed by whitespace)
  const sentenceMatches = Array.from(windowSlice.matchAll(/[.!?]\s+/g));
  if (sentenceMatches.length > 0) {
    const last = sentenceMatches[sentenceMatches.length - 1];
    if (last.index !== undefined) {
      return floor + last.index + last[0].length;
    }
  }

  // Next prefer newline or word boundary
  const nl = windowSlice.lastIndexOf('\n');
  if (nl !== -1) return floor + nl + 1;
  const sp = windowSlice.lastIndexOf(' ');
  if (sp !== -1) return floor + sp + 1;

  return start;
}

function expandToBoundaryForward(text: string, targetIdx: number, maxIdx: number): number {
  const end = Math.min(text.length, targetIdx);
  const ceiling = Math.min(text.length, maxIdx);
  if (end >= text.length) return text.length;

  const windowSlice = text.slice(end, ceiling);
  const paraBreak = windowSlice.indexOf('\n\n');
  if (paraBreak !== -1) {
    return end + paraBreak;
  }

  const sentenceMatch = /[.!?](?:\s|$)/.exec(windowSlice);
  if (sentenceMatch && sentenceMatch.index !== undefined) {
    return end + sentenceMatch.index + 1;
  }

  const nl = windowSlice.indexOf('\n');
  if (nl !== -1) return end + nl;
  const sp = windowSlice.indexOf(' ');
  if (sp !== -1) return end + sp;

  return end;
}

function extractSpatialRegionText(
  items: NormalizedTextItem[],
  region: NormalizedRect,
  verticalMargin: number,
  horizontalMargin: number,
  maxChars: number
): string {
  const yMin = clamp01(region.y - verticalMargin);
  const yMax = clamp01(region.y + region.height + verticalMargin);

  // For wide regions (> 45% page width), span full width; otherwise focus on the box's column neighborhood
  const isWide = region.width >= 0.45;
  const xMin = isWide ? 0 : clamp01(region.x - horizontalMargin);
  const xMax = isWide ? 1 : clamp01(region.x + region.width + horizontalMargin);

  const inRegion = items.filter((it) => {
    const ix1 = it.x;
    const ix2 = it.x + it.width;
    const iy1 = it.y;
    const iy2 = it.y + it.height;
    return ix2 >= xMin && ix1 <= xMax && iy2 >= yMin && iy1 <= yMax;
  });

  if (inRegion.length === 0) return '';

  const lines = groupItemsIntoLines(inRegion);
  const joined = lines
    .map((l) => l.text)
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return joined.slice(0, maxChars);
}

function getContextRadiusChars(radius: ContextRadiusOption = 'standard'): {
  before: number;
  after: number;
  maxBoxChars: number;
  skipSurrounding: boolean;
} {
  switch (radius) {
    case 'highlight_only':
      return { before: 0, after: 0, maxBoxChars: 0, skipSurrounding: true };
    case 'tight':
      return { before: 400, after: 400, maxBoxChars: 900, skipSurrounding: false };
    case 'wide':
      return { before: 3500, after: 3500, maxBoxChars: 4200, skipSurrounding: false };
    case 'standard':
    default:
      return { before: 1500, after: 1500, maxBoxChars: 2000, skipSurrounding: false };
  }
}

/**
 * Layer 2: Extracts immediate surrounding paragraph/bullet context around either a Text Highlight
 * or a Box / Region crop, respecting the user's configured surrounding context radius.
 */
function extractImmediateSurroundingContext(
  thread: HighlightThread,
  layout: PageLayoutData,
  contextRadius: ContextRadiusOption = 'standard'
): { text: string; source: 'text-match' | 'spatial' | 'box-region' | 'none' } {
  const rad = getContextRadiusChars(contextRadius);
  if (rad.skipSurrounding) {
    return { text: '', source: 'none' };
  }

  // Box / Region mode: use spatial neighborhood around normalized box
  if (thread.type === 'box' && thread.box) {
    const text = extractSpatialRegionText(layout.items, thread.box, 0.15, 0.14, rad.maxBoxChars);
    return text ? { text, source: 'box-region' } : { text: '', source: 'none' };
  }

  // Text Highlight mode: match highlighted snippet in current page text
  const rawText = layout.plainText;
  const needle = normalizeNeedle(thread.selectedText);

  if (rawText && needle.length >= 3) {
    const { norm, toOrig } = buildNormalizedIndex(rawText);
    let matchStart = norm.indexOf(needle);
    let matchEnd = matchStart !== -1 ? matchStart + needle.length : -1;

    if (matchStart === -1 && needle.length > 40) {
      const headProbe = needle.slice(0, 32);
      const tailProbe = needle.slice(-32);
      const hIdx = norm.indexOf(headProbe);
      if (hIdx !== -1) {
        matchStart = hIdx;
        const tIdx = norm.indexOf(tailProbe, hIdx);
        matchEnd = tIdx !== -1 ? tIdx + tailProbe.length : Math.min(norm.length, hIdx + needle.length);
      }
    }

    if (matchStart !== -1 && matchEnd > matchStart) {
      const origStart = toOrig[matchStart] ?? 0;
      const origEnd = (toOrig[Math.min(toOrig.length - 1, matchEnd - 1)] ?? origStart) + 1;

      const sliceStart = expandToBoundaryBackward(
        rawText,
        origStart - rad.before,
        origStart - Math.round(rad.before * 1.25)
      );
      const sliceEnd = expandToBoundaryForward(
        rawText,
        origEnd + rad.after,
        origEnd + Math.round(rad.after * 1.25)
      );

      const excerpt = rawText.slice(sliceStart, sliceEnd).trim();
      if (excerpt) {
        return { text: excerpt, source: 'text-match' };
      }
    }
  }

  const bbox = getThreadBoundingBox(thread.rects, thread.box);
  if (bbox && layout.items.length > 0) {
    const spatial = extractSpatialRegionText(layout.items, bbox, 0.18, 0.15, rad.maxBoxChars);
    if (spatial) {
      return { text: spatial, source: 'spatial' };
    }
  }

  return { text: '', source: 'none' };
}

function buildPreviousPageExcerpt(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= PREV_PAGE_HEAD_CHARS + PREV_PAGE_TAIL_CHARS) {
    return trimmed;
  }
  const head = trimmed.slice(0, PREV_PAGE_HEAD_CHARS).trimEnd();
  const tail = trimmed.slice(-PREV_PAGE_TAIL_CHARS).trimStart();
  return `${head}\n\n[... middle of page omitted ...]\n\n${tail}`;
}

/**
 * Renders a downscaled full-page JPEG (<= 900px wide, quality ~0.65) for scanned/sparse-text pages.
 */
async function renderFullPageFallbackJpeg(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  cache: PdfContextCache
): Promise<string | null> {
  const cached = cache.fullPageJpegs.get(pageNumber);
  if (cached) return cached;

  try {
    const page = await pdfDoc.getPage(pageNumber);
    const baseVp = page.getViewport({ scale: 1 });
    const targetScale =
      baseVp.width > 0 ? Math.min(1.5, FULL_PAGE_FALLBACK_MAX_WIDTH / baseVp.width) : 1;
    const viewport = page.getViewport({ scale: targetScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderTask = page.render({ canvas, viewport });
    await renderTask.promise;

    const dataUrl = canvas.toDataURL('image/jpeg', FULL_PAGE_FALLBACK_QUALITY);
    canvas.width = 0;
    canvas.height = 0;

    if (dataUrl) {
      cache.fullPageJpegs.set(pageNumber, dataUrl);
      return dataUrl;
    }
    return null;
  } catch (err) {
    console.warn(`Failed rendering full-page fallback image for page ${pageNumber}:`, err);
    return null;
  }
}

function formatPageRangeLabel(startPage: number, endPage: number): string {
  return startPage === endPage ? `p. ${startPage}` : `pp. ${startPage}–${endPage}`;
}

/**
 * Builds the full 3-layer study context (Topic + Immediate Surrounding Context + Rolling 3-Page Context
 * + Scanned/Sparse-Text Full-Page Image Fallback) for any highlight or box thread.
 */
export async function buildStudyContext(params: {
  pdfDoc: PDFDocumentProxy;
  pdfName: string;
  outline: OutlineEntry[];
  pinnedTopic: string | null;
  thread: HighlightThread;
  cache: PdfContextCache;
  includeFullPageImage?: boolean;
  contextRadius?: ContextRadiusOption;
  ocrTextByPage?: ReadonlyMap<number, string>;
}): Promise<ResolvedStudyContext> {
  const {
    pdfDoc,
    pdfName,
    outline,
    pinnedTopic,
    thread,
    cache,
    includeFullPageImage = true,
    contextRadius = 'standard',
    ocrTextByPage,
  } = params;

  const pageNumber = Math.max(1, Math.min(pdfDoc.numPages, thread.pageNumber));
  const prevPageNum = pageNumber > 1 ? pageNumber - 1 : null;
  const nextPageNum = pageNumber < pdfDoc.numPages ? pageNumber + 1 : null;

  const [rawCurrLayout, prevLayout, nextLayout, detectedHeading] = await Promise.all([
    getPageLayout(pdfDoc, pageNumber, cache),
    prevPageNum ? getPageLayout(pdfDoc, prevPageNum, cache).catch(() => null) : Promise.resolve(null),
    nextPageNum ? getPageLayout(pdfDoc, nextPageNum, cache).catch(() => null) : Promise.resolve(null),
    pinnedTopic?.trim()
      ? Promise.resolve({ topic: pinnedTopic.trim(), source: 'pinned' as TopicSource })
      : detectLessonHeading(pdfDoc, pageNumber, outline, pdfName, cache),
  ]);

  const ocrCurr = ocrTextByPage?.get(pageNumber)?.trim();
  const currLayout: PageLayoutData = ocrCurr
    ? { ...rawCurrLayout, plainText: ocrCurr }
    : rawCurrLayout;

  const surrounding = extractImmediateSurroundingContext(thread, currLayout, contextRadius);
  const prevPlain = (prevPageNum && ocrTextByPage?.get(prevPageNum)) || prevLayout?.plainText || '';
  const nextPlain = (nextPageNum && ocrTextByPage?.get(nextPageNum)) || nextLayout?.plainText || '';

  const previousPageExcerpt =
    contextRadius === 'highlight_only' ? '' : buildPreviousPageExcerpt(prevPlain);
  const currentPageText =
    contextRadius === 'highlight_only' ? '' : currLayout.plainText.slice(0, CURRENT_PAGE_MAX_CHARS);
  const nextPageExcerpt =
    contextRadius === 'highlight_only' ? '' : nextPlain.slice(0, NEXT_PAGE_HEAD_CHARS).trim();

  const pageRangeStart = prevPageNum ?? pageNumber;
  const pageRangeEnd = nextPageNum ?? pageNumber;
  const pageRangeLabel = formatPageRangeLabel(pageRangeStart, pageRangeEnd);

  const isSparsePage = currLayout.plainText.trim().length < SPARSE_PAGE_TEXT_THRESHOLD;
  let fullPageFallbackDataUrl: string | null = null;
  if (isSparsePage && includeFullPageImage) {
    fullPageFallbackDataUrl = await renderFullPageFallbackJpeg(pdfDoc, pageNumber, cache);
  }
  const usedFullPageFallback = isSparsePage && (includeFullPageImage ? Boolean(fullPageFallbackDataUrl) : true);

  let summaryBadge: string;
  if (usedFullPageFallback) {
    summaryBadge = `Full-page image fallback · ${pageRangeLabel}`;
  } else if (ocrCurr) {
    summaryBadge = `OCR text + Topic + ${pageRangeLabel}`;
  } else if (surrounding.text) {
    summaryBadge = `Topic + Surrounding ${thread.type === 'box' ? 'text' : 'para'} + ${pageRangeLabel}`;
  } else {
    summaryBadge = `Topic + ${pageRangeLabel}`;
  }

  return {
    pdfName,
    pageNumber,
    topic: detectedHeading.topic,
    topicSource: detectedHeading.source,
    surroundingContext: surrounding.text,
    surroundingSource: surrounding.source,
    previousPageExcerpt,
    currentPageText,
    nextPageExcerpt,
    pageRangeStart,
    pageRangeEnd,
    pageRangeLabel,
    usedFullPageFallback,
    fullPageFallbackDataUrl,
    summaryBadge,
  };
}

export function toThreadContextSnapshot(ctx: ResolvedStudyContext): ThreadContextSnapshot {
  return {
    topic: ctx.topic,
    topicSource: ctx.topicSource,
    surroundingContext: ctx.surroundingContext,
    pageRangeLabel: ctx.pageRangeLabel,
    usedFullPageFallback: ctx.usedFullPageFallback,
    summaryBadge: ctx.summaryBadge,
  };
}
