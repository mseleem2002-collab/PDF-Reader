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

export interface ContextExtentStopMeta {
  id: ContextRadiusOption;
  index: number;
  label: string;
  shortLabel: string;
  description: string;
  defaultMaxChars: number;
  minChars: number;
  maxChars: number;
  stepChars: number;
  multiPage: boolean;
}

export const CONTEXT_EXTENT_STOPS: readonly ContextExtentStopMeta[] = [
  {
    id: 'highlight_only',
    index: 0,
    label: 'Highlight only',
    shortLabel: 'Highlight only',
    description: '0 surrounding context — sends only your highlight and active topic.',
    defaultMaxChars: 0,
    minChars: 0,
    maxChars: 0,
    stepChars: 100,
    multiPage: false,
  },
  {
    id: 'tight',
    index: 1,
    label: 'Tight',
    shortLabel: 'Tight',
    description: '~600–800 chars — immediate paragraph or table rows around the highlight.',
    defaultMaxChars: 700,
    minChars: 200,
    maxChars: 1600,
    stepChars: 100,
    multiPage: false,
  },
  {
    id: 'standard',
    index: 2,
    label: 'Balanced — Current Page',
    shortLabel: 'Balanced',
    description:
      '~1,500–2,000 chars — capped strictly to the current page so adjacent topics never bleed in.',
    defaultMaxChars: 1800,
    minChars: 600,
    maxChars: 4500,
    stepChars: 100,
    multiPage: false,
  },
  {
    id: 'wide',
    index: 3,
    label: 'Wide — Multi-Page',
    shortLabel: 'Wide (±1p)',
    description: '±1 adjacent page (~4,000–6,000 chars) — includes neighboring page lead-in and continuation.',
    defaultMaxChars: 5000,
    minChars: 2000,
    maxChars: 12000,
    stepChars: 250,
    multiPage: true,
  },
] as const;

export function getContextExtentMeta(radius: ContextRadiusOption = 'standard'): ContextExtentStopMeta {
  return CONTEXT_EXTENT_STOPS.find((s) => s.id === radius) ?? CONTEXT_EXTENT_STOPS[2];
}

export function stepContextExtent(
  current: ContextRadiusOption,
  delta: -1 | 1
): ContextRadiusOption {
  const curIdx = getContextExtentMeta(current).index;
  const nextIdx = Math.max(0, Math.min(CONTEXT_EXTENT_STOPS.length - 1, curIdx + delta));
  return CONTEXT_EXTENT_STOPS[nextIdx].id;
}

export function clampContextMaxChars(
  radius: ContextRadiusOption,
  rawMaxChars?: number | null
): number {
  const meta = getContextExtentMeta(radius);
  if (radius === 'highlight_only') return 0;
  if (typeof rawMaxChars !== 'number' || !Number.isFinite(rawMaxChars) || rawMaxChars <= 0) {
    return meta.defaultMaxChars;
  }
  return Math.max(meta.minChars, Math.min(meta.maxChars, Math.round(rawMaxChars)));
}

export function estimateTokensFromChars(chars: number): number {
  if (!Number.isFinite(chars) || chars <= 0) return 0;
  return Math.max(1, Math.round(chars / 4));
}

export function formatContextBudgetReadout(chars: number): string {
  const safe = Math.max(0, Math.round(chars));
  const tokens = estimateTokensFromChars(safe);
  if (safe === 0) return '0 chars · ~0 tokens';
  return `~${safe.toLocaleString()} chars · ~${tokens.toLocaleString()} tokens`;
}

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

/**
 * Snaps a candidate start index cleanly to a paragraph, sentence, line, or word boundary
 * inside `[floor, ceiling]` without cutting mid-word.
 */
function snapStartToCleanBoundary(
  text: string,
  targetIdx: number,
  floorIdx: number,
  ceilingIdx: number
): number {
  const target = Math.max(0, Math.min(text.length, targetIdx));
  const floor = Math.max(0, Math.min(target, floorIdx));
  const ceiling = Math.max(target, Math.min(text.length, ceilingIdx));
  if (target <= 0) return 0;

  // 1. Prefer paragraph boundary within [floor, ceiling] closest to target
  const windowSlice = text.slice(floor, ceiling);
  let bestPara = -1;
  let searchPos = 0;
  while (searchPos < windowSlice.length) {
    const idx = windowSlice.indexOf('\n\n', searchPos);
    if (idx === -1) break;
    const candidate = floor + idx + 2;
    if (bestPara === -1 || Math.abs(candidate - target) < Math.abs(bestPara - target)) {
      bestPara = candidate;
    }
    searchPos = idx + 2;
  }
  if (bestPara !== -1) return bestPara;

  // 2. Prefer sentence start after `. `, `! `, `? ` closest to target
  const sentenceMatches = Array.from(windowSlice.matchAll(/[.!?](?:["')\]]+)?\s+/g));
  let bestSentence = -1;
  for (const m of sentenceMatches) {
    if (m.index === undefined) continue;
    const candidate = floor + m.index + m[0].length;
    if (bestSentence === -1 || Math.abs(candidate - target) < Math.abs(bestSentence - target)) {
      bestSentence = candidate;
    }
  }
  if (bestSentence !== -1) return bestSentence;

  // 3. Prefer newline boundary
  const nlBack = text.slice(floor, target).lastIndexOf('\n');
  if (nlBack !== -1) return floor + nlBack + 1;
  const nlFwd = text.slice(target, ceiling).indexOf('\n');
  if (nlFwd !== -1) return target + nlFwd + 1;

  // 4. Never cut mid-word: advance past partial word or step back to whitespace
  if (target > 0 && !/\s/.test(text[target - 1]) && !/\s/.test(text[target] ?? ' ')) {
    const spFwd = text.slice(target, ceiling).search(/\s/);
    if (spFwd !== -1) return target + spFwd + 1;
    const spBack = text.slice(floor, target).lastIndexOf(' ');
    if (spBack !== -1) return floor + spBack + 1;
  }

  return target;
}

/**
 * Snaps a candidate end index cleanly to a paragraph, sentence, line, or word boundary
 * inside `[floor, ceiling]` without cutting mid-word.
 */
function snapEndToCleanBoundary(
  text: string,
  targetIdx: number,
  floorIdx: number,
  ceilingIdx: number
): number {
  const target = Math.max(0, Math.min(text.length, targetIdx));
  const floor = Math.max(0, Math.min(target, floorIdx));
  const ceiling = Math.max(target, Math.min(text.length, ceilingIdx));
  if (target >= text.length) return text.length;

  const windowSlice = text.slice(floor, ceiling);

  // 1. Prefer paragraph boundary closest to target
  let bestPara = -1;
  let searchPos = 0;
  while (searchPos < windowSlice.length) {
    const idx = windowSlice.indexOf('\n\n', searchPos);
    if (idx === -1) break;
    const candidate = floor + idx;
    if (bestPara === -1 || Math.abs(candidate - target) < Math.abs(bestPara - target)) {
      bestPara = candidate;
    }
    searchPos = idx + 2;
  }
  if (bestPara !== -1) return bestPara;

  // 2. Prefer sentence boundary closest to target
  const sentenceMatches = Array.from(windowSlice.matchAll(/[.!?](?:["')\]]+)?(?=\s|$)/g));
  let bestSentence = -1;
  for (const m of sentenceMatches) {
    if (m.index === undefined) continue;
    const candidate = floor + m.index + m[0].length;
    if (bestSentence === -1 || Math.abs(candidate - target) < Math.abs(bestSentence - target)) {
      bestSentence = candidate;
    }
  }
  if (bestSentence !== -1) return bestSentence;

  // 3. Prefer newline boundary
  const nlBack = text.slice(floor, target).lastIndexOf('\n');
  if (nlBack !== -1) return floor + nlBack;
  const nlFwd = text.slice(target, ceiling).indexOf('\n');
  if (nlFwd !== -1) return target + nlFwd;

  // 4. Never cut mid-word
  if (target < text.length && !/\s/.test(text[target - 1] ?? ' ') && !/\s/.test(text[target])) {
    const spBack = text.slice(floor, target).lastIndexOf(' ');
    if (spBack !== -1) return floor + spBack;
    const spFwd = text.slice(target, ceiling).search(/\s/);
    if (spFwd !== -1) return target + spFwd;
  }

  return target;
}

/**
 * Trims text from the start (keeping the head) to fit cleanly within `maxChars` on a paragraph/sentence/word boundary.
 */
export function trimHeadAtBoundary(raw: string, maxChars: number): string {
  const trimmed = raw.trim();
  if (!trimmed || maxChars <= 0) return '';
  if (trimmed.length <= maxChars) return trimmed;
  const floor = Math.max(0, Math.floor(maxChars * 0.68));
  const ceiling = Math.min(trimmed.length, Math.round(maxChars * 1.06));
  const end = snapEndToCleanBoundary(trimmed, maxChars, floor, ceiling);
  return trimmed.slice(0, end).trimEnd();
}

/**
 * Trims text from the end (keeping the tail, e.g. previous page lead-in) to fit cleanly within `maxChars`
 * on a paragraph/sentence/word boundary.
 */
export function trimTailAtBoundary(raw: string, maxChars: number): string {
  const trimmed = raw.trim();
  if (!trimmed || maxChars <= 0) return '';
  if (trimmed.length <= maxChars) return trimmed;
  const targetStart = Math.max(0, trimmed.length - maxChars);
  const floor = Math.max(0, targetStart - Math.round(maxChars * 0.06));
  const ceiling = Math.min(trimmed.length, targetStart + Math.floor(maxChars * 0.32));
  const start = snapStartToCleanBoundary(trimmed, targetStart, floor, ceiling);
  return trimmed.slice(start).trimStart();
}

function extractSpatialRegionText(
  items: NormalizedTextItem[],
  region: NormalizedRect,
  verticalMargin: number,
  horizontalMargin: number,
  maxChars: number
): string {
  if (maxChars <= 0) return '';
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

  return trimHeadAtBoundary(joined, maxChars);
}

/**
 * Layer 2: Extracts immediate surrounding paragraph/table/bullet context around either a Text Highlight
 * or a Box / Region crop, respecting the user's configured extent and max-character cap and snapping
 * cleanly to sentence or paragraph boundaries.
 */
function extractImmediateSurroundingContext(
  thread: HighlightThread,
  layout: PageLayoutData,
  contextRadius: ContextRadiusOption = 'standard',
  currentPageBudgetChars: number
): { text: string; source: 'text-match' | 'spatial' | 'box-region' | 'none' } {
  if (contextRadius === 'highlight_only' || currentPageBudgetChars <= 0) {
    return { text: '', source: 'none' };
  }

  const verticalMargin = contextRadius === 'tight' ? 0.1 : contextRadius === 'wide' ? 0.36 : 0.22;
  const horizontalMargin = contextRadius === 'tight' ? 0.1 : 0.16;

  // Box / Region mode: use spatial neighborhood around normalized box
  if (thread.type === 'box' && thread.box) {
    const text = extractSpatialRegionText(
      layout.items,
      thread.box,
      verticalMargin,
      horizontalMargin,
      currentPageBudgetChars
    );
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
        matchEnd =
          tIdx !== -1 ? tIdx + tailProbe.length : Math.min(norm.length, hIdx + needle.length);
      }
    }

    if (matchStart !== -1 && matchEnd > matchStart) {
      const origStart = toOrig[matchStart] ?? 0;
      const origEnd = (toOrig[Math.min(toOrig.length - 1, matchEnd - 1)] ?? origStart) + 1;
      const highlightLen = origEnd - origStart;

      // Distribute surrounding budget symmetrically around the highlight, redistributing edge slack
      const surroundingPool = Math.max(120, currentPageBudgetChars - highlightLen);
      let beforeTarget = Math.floor(surroundingPool * 0.5);
      let afterTarget = surroundingPool - beforeTarget;

      const availBefore = origStart;
      const availAfter = rawText.length - origEnd;
      if (availBefore < beforeTarget) {
        afterTarget += beforeTarget - availBefore;
        beforeTarget = availBefore;
      } else if (availAfter < afterTarget) {
        beforeTarget = Math.min(availBefore, beforeTarget + (afterTarget - availAfter));
        afterTarget = availAfter;
      }

      const idealStart = Math.max(0, origStart - beforeTarget);
      const idealEnd = Math.min(rawText.length, origEnd + afterTarget);
      const slack = Math.min(180, Math.max(40, Math.round(surroundingPool * 0.18)));

      const sliceStart =
        idealStart === 0
          ? 0
          : snapStartToCleanBoundary(
              rawText,
              idealStart,
              Math.max(0, idealStart - slack),
              Math.min(origStart, idealStart + slack)
            );
      const sliceEnd =
        idealEnd === rawText.length
          ? rawText.length
          : snapEndToCleanBoundary(
              rawText,
              idealEnd,
              Math.max(origEnd, idealEnd - slack),
              Math.min(rawText.length, idealEnd + slack)
            );

      const excerpt = rawText.slice(sliceStart, sliceEnd).trim();
      if (excerpt) {
        return { text: excerpt, source: 'text-match' };
      }
    }
  }

  const bbox = getThreadBoundingBox(thread.rects, thread.box);
  if (bbox && layout.items.length > 0) {
    const spatial = extractSpatialRegionText(
      layout.items,
      bbox,
      verticalMargin,
      horizontalMargin,
      currentPageBudgetChars
    );
    if (spatial) {
      return { text: spatial, source: 'spatial' };
    }
  }

  return { text: '', source: 'none' };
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
 * Builds the study context respecting the user's configured PDF Context Window extent & max-char cap:
 * - `highlight_only`: 0 surrounding context (highlight + topic only).
 * - `tight`: immediate paragraph/table neighborhood on the current page (~600–800 chars default).
 * - `standard` (`Balanced — Current Page`): strictly capped to the current page (~1,500–2,000 chars default)
 *   so unrelated topics on adjacent pages never bleed in.
 * - `wide` (`Wide — Multi-Page`): ±1 adjacent page lead-in/continuation (~4,000–6,000 chars default).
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
  contextMaxChars?: number;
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
    contextMaxChars,
    ocrTextByPage,
  } = params;

  const stopMeta = getContextExtentMeta(contextRadius);
  const effectiveMaxChars = clampContextMaxChars(contextRadius, contextMaxChars);
  const includeAdjacentPages = stopMeta.multiPage && effectiveMaxChars > 0;

  const pageNumber = Math.max(1, Math.min(pdfDoc.numPages, thread.pageNumber));
  const prevPageNum = includeAdjacentPages && pageNumber > 1 ? pageNumber - 1 : null;
  const nextPageNum = includeAdjacentPages && pageNumber < pdfDoc.numPages ? pageNumber + 1 : null;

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

  let surrounding: { text: string; source: 'text-match' | 'spatial' | 'box-region' | 'none' } = {
    text: '',
    source: 'none',
  };
  let previousPageExcerpt = '';
  let currentPageText = '';
  let nextPageExcerpt = '';

  if (contextRadius !== 'highlight_only' && effectiveMaxChars > 0) {
    if (includeAdjacentPages) {
      const prevPlain =
        (prevPageNum && ocrTextByPage?.get(prevPageNum)) || prevLayout?.plainText || '';
      const nextPlain =
        (nextPageNum && ocrTextByPage?.get(nextPageNum)) || nextLayout?.plainText || '';

      const hasPrev = Boolean(prevPlain.trim());
      const hasNext = Boolean(nextPlain.trim());

      // Budget total characters cleanly across current page and ±1 adjacent pages
      const prevRatio = hasPrev ? (hasNext ? 0.25 : 0.35) : 0;
      const nextRatio = hasNext ? (hasPrev ? 0.2 : 0.3) : 0;
      const currRatio = 1 - prevRatio - nextRatio;

      const currBudget = Math.round(effectiveMaxChars * currRatio);
      surrounding = extractImmediateSurroundingContext(thread, currLayout, contextRadius, currBudget);

      if (!surrounding.text && currLayout.plainText.trim()) {
        currentPageText = trimHeadAtBoundary(currLayout.plainText, currBudget);
      }

      const usedCurr = surrounding.text.length + currentPageText.length;
      const remainingPool = Math.max(0, effectiveMaxChars - usedCurr);

      if (hasPrev && remainingPool > 120) {
        const prevBudget = hasNext
          ? Math.round(remainingPool * (prevRatio / (prevRatio + nextRatio)))
          : remainingPool;
        previousPageExcerpt = trimTailAtBoundary(prevPlain, prevBudget);
      }

      const remainingAfterPrev = Math.max(0, remainingPool - previousPageExcerpt.length);
      if (hasNext && remainingAfterPrev > 120) {
        nextPageExcerpt = trimHeadAtBoundary(nextPlain, remainingAfterPrev);
      }
    } else {
      // Strictly current page only (`tight` and `Balanced — Current Page`)
      surrounding = extractImmediateSurroundingContext(
        thread,
        currLayout,
        contextRadius,
        effectiveMaxChars
      );
      // Fallback to cleanly trimmed current-page text only if highlight wasn't located spatially/textually
      if (!surrounding.text && currLayout.plainText.trim()) {
        currentPageText = trimHeadAtBoundary(currLayout.plainText, effectiveMaxChars);
      }
    }
  }

  const pageRangeStart = previousPageExcerpt && prevPageNum ? prevPageNum : pageNumber;
  const pageRangeEnd = nextPageExcerpt && nextPageNum ? nextPageNum : pageNumber;
  const pageRangeLabel = formatPageRangeLabel(pageRangeStart, pageRangeEnd);

  const isSparsePage = currLayout.plainText.trim().length < SPARSE_PAGE_TEXT_THRESHOLD;
  let fullPageFallbackDataUrl: string | null = null;
  if (isSparsePage && includeFullPageImage) {
    fullPageFallbackDataUrl = await renderFullPageFallbackJpeg(pdfDoc, pageNumber, cache);
  }
  const usedFullPageFallback =
    isSparsePage && (includeFullPageImage ? Boolean(fullPageFallbackDataUrl) : true);

  const contextChars =
    surrounding.text.length +
    previousPageExcerpt.length +
    currentPageText.length +
    nextPageExcerpt.length;
  const estimatedTokens = estimateTokensFromChars(contextChars);

  let summaryBadge: string;
  if (usedFullPageFallback) {
    summaryBadge = `Full-page image fallback · ${pageRangeLabel}`;
  } else if (contextRadius === 'highlight_only') {
    summaryBadge = `Highlight only · ${pageRangeLabel}`;
  } else if (ocrCurr) {
    summaryBadge = `OCR · ${stopMeta.shortLabel} · ${pageRangeLabel}`;
  } else {
    summaryBadge = `${stopMeta.shortLabel} · ${pageRangeLabel}`;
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
    contextRadius,
    contextMaxChars: effectiveMaxChars,
    contextChars,
    estimatedTokens,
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
    contextRadius: ctx.contextRadius,
    contextMaxChars: ctx.contextMaxChars,
    contextChars: ctx.contextChars,
    estimatedTokens: ctx.estimatedTokens,
  };
}

/**
 * Storage-protected context snapshot persisted on `HighlightThread` rows in IndexedDB & Supabase:
 * retains ONLY topic/page/budget metadata and omits multi-page raw `surroundingContext` text.
 */
export function toPersistedThreadContextSnapshot(
  ctx: ResolvedStudyContext | ThreadContextSnapshot
): ThreadContextSnapshot {
  return {
    topic: ctx.topic,
    topicSource: ctx.topicSource,
    surroundingContext: '',
    pageRangeLabel: ctx.pageRangeLabel,
    usedFullPageFallback: ctx.usedFullPageFallback,
    summaryBadge: ctx.summaryBadge,
    contextRadius: ctx.contextRadius,
    contextMaxChars: ctx.contextMaxChars,
    contextChars: ctx.contextChars,
    estimatedTokens: ctx.estimatedTokens,
  };
}
