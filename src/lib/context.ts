import type {
  AiContextPageGeometry,
  ContextRadiusOption,
  HighlightExtraArea,
  HighlightThread,
  LessonAnchor,
  NormalizedRect,
  OutlineEntry,
  ResolvedStudyContext,
  StoredOcrPage,
  ThreadContextSnapshot,
  TopicSource,
} from '../types';
import { mergeSameLineRects } from './hierarchy';
import { findOcrWord } from './ocrText';
import { readSmallCaps } from './smallCaps';
import { PAGE_CHAT_CHARS } from './pageChats';
import { markOnce, markRange } from './promptFocus';
import { getThreadBoundingBox, pdfjsLib, type PDFDocumentProxy } from './pdf';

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
  /** Exact character span inside PageLayoutData.plainText */
  plainStart: number;
  plainEnd: number;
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
 * Normalizes raw page chunks (`[ \t]+\n -> \n`, `\n{3,} -> \n\n`, `.trim()`) while maintaining
 * an exact raw-index -> plainText-index map so any slice of `plainText` maps directly back
 * to its PDF text-item geometry.
 */
function normalizeRawPageTextWithMap(raw: string): { plainText: string; rawToPlain: Int32Array } {
  const n = raw.length;
  const rawToPlain = new Int32Array(n + 1);
  const outChars: string[] = [];

  let i = 0;
  let consecutiveNewlines = 0;
  while (i < n) {
    const ch = raw[i];
    if (ch === ' ' || ch === '\t') {
      // Skip spaces/tabs immediately before a newline
      let j = i;
      while (j < n && (raw[j] === ' ' || raw[j] === '\t')) j++;
      if (j < n && raw[j] === '\n') {
        for (let k = i; k < j; k++) rawToPlain[k] = outChars.length;
        i = j;
        continue;
      }
    }
    if (ch === '\n') {
      consecutiveNewlines++;
      if (consecutiveNewlines <= 2) {
        rawToPlain[i] = outChars.length;
        outChars.push('\n');
      } else {
        rawToPlain[i] = outChars.length;
      }
      i++;
      continue;
    }
    consecutiveNewlines = 0;
    rawToPlain[i] = outChars.length;
    outChars.push(ch);
    i++;
  }
  rawToPlain[n] = outChars.length;

  // Apply equivalent of .trim() and adjust rawToPlain offsets cleanly
  let trimStart = 0;
  while (trimStart < outChars.length && /\s/.test(outChars[trimStart])) {
    trimStart++;
  }
  let trimEnd = outChars.length;
  while (trimEnd > trimStart && /\s/.test(outChars[trimEnd - 1])) {
    trimEnd--;
  }

  const trimmedLen = Math.max(0, trimEnd - trimStart);
  for (let k = 0; k <= n; k++) {
    rawToPlain[k] = Math.max(0, Math.min(trimmedLen, rawToPlain[k] - trimStart));
  }

  return {
    plainText: outChars.slice(trimStart, trimEnd).join(''),
    rawToPlain,
  };
}

/** The arrows and dots of a list often come out of a PDF as "Â". One character for one, so places in the text stay right. */
function readListMark(str: string, startsLine: boolean): string {
  const text = startsLine ? str.replace(/^(\s*)Â(?=\s|$)/, '$1•') : str;
  return text.replace(/Â(?=\s|$)/g, ' ');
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
  const rawSpans: Array<{ rawStart: number; rawEnd: number }> = [];
  const chunks: string[] = [];
  let rawLen = 0;
  let lastRawY: number | null = null;
  // Where the last piece of a small-capital heading ended: its next letters belong to the same word
  let smallCapsEnd: number | null = null;

  const pushChunk = (s: string) => {
    if (!s) return;
    chunks.push(s);
    rawLen += s.length;
  };

  const styles = textContent.styles ?? {};

  // Must read like the highlight's own text, or the highlight cannot be found on its page
  const smallCaps = readSmallCaps(textContent.items);
  for (const [index, rawItem] of textContent.items.entries()) {
    if (!('str' in rawItem)) continue;
    const rawTransform = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 1, 0, 0];
    const rawY = rawTransform[5];
    const isNewLine = lastRawY !== null && Math.abs(rawY - lastRawY) > 5;
    const startsLine = isNewLine || chunks.length === 0 || chunks[chunks.length - 1].endsWith('\n');
    const str = readListMark(smallCaps.get(index) ?? rawItem.str, startsLine);
    const continuesWord =
      smallCapsEnd !== null && smallCaps.has(index) &&
      Math.abs(rawTransform[4] - smallCapsEnd) < Math.abs(rawTransform[3]) * 0.12;
    smallCapsEnd = smallCaps.has(index) ? rawTransform[4] + (rawItem.width ?? 0) : null;

    if (isNewLine) {
      pushChunk('\n');
    } else if (continuesWord) {
      // No space inside a word
    } else if (chunks.length > 0 && str && !str.startsWith(' ')) {
      const prev = chunks[chunks.length - 1];
      if (prev && !prev.endsWith('\n') && !prev.endsWith(' ')) {
        pushChunk(' ');
      }
    }
    const itemRawStart = rawLen;
    pushChunk(str);
    const itemRawEnd = rawLen;
    if ('hasEOL' in rawItem && rawItem.hasEOL) {
      pushChunk('\n');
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

    rawSpans.push({ rawStart: itemRawStart, rawEnd: itemRawEnd });
    items.push({
      str,
      hasEOL: Boolean('hasEOL' in rawItem && rawItem.hasEOL),
      x: clamp01(leftPx / Math.max(1, viewport.width)),
      y: clamp01(topPx / Math.max(1, viewport.height)),
      width: clamp01(itemWidth / Math.max(1, viewport.width)),
      height: clamp01(fontSize / Math.max(1, viewport.height)),
      fontSize,
      isBold,
      plainStart: 0,
      plainEnd: 0,
    });
  }

  const { plainText, rawToPlain } = normalizeRawPageTextWithMap(chunks.join(''));
  for (let idx = 0; idx < items.length; idx++) {
    const sp = rawSpans[idx];
    items[idx].plainStart = rawToPlain[sp.rawStart] ?? 0;
    items[idx].plainEnd = rawToPlain[sp.rawEnd] ?? items[idx].plainStart;
  }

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
  items: NormalizedTextItem[];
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
        items: ln.items,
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

const lettersOf = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

/**
 * A new lesson can begin halfway down a page. What stands above its heading still belongs to the lesson before, and
 * naming the new one made the AI argue with the passage. When the heading cannot be found, both are named.
 */
function topicAt(
  found: { topic: string; source: TopicSource },
  outline: OutlineEntry[],
  layout: PageLayoutData,
  top: number | undefined
): { topic: string; source: TopicSource } {
  if (found.source !== 'outline' || top === undefined) return found;
  const first = outline.findIndex((e) => e.pageNumber === layout.pageNumber);
  const before = outline[first - 1];
  if (first < 0 || !before) return found;
  const lines = groupItemsIntoLines(layout.items).map((l) => ({ y: l.y, size: l.maxFontSize, text: lettersOf(l.text) }));
  let topic = before.title;
  for (const entry of outline.slice(first)) {
    if (entry.pageNumber !== layout.pageNumber) break;
    const title = lettersOf(entry.title).slice(0, 24);
    // The title may also stand small in the running header, so the largest one counts
    const heading = title && lines
      .filter((l) => l.text.startsWith(title) || (l.text.length >= 8 && title.startsWith(l.text)))
      .sort((a, b) => b.size - a.size)[0];
    if (!heading) return topic === entry.title ? found : { topic: `${topic} / ${entry.title}`, source: 'outline' };
    if (heading.y > top + 0.005) break;
    topic = entry.title;
  }
  return { topic, source: 'outline' };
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

    if (/[\s•]/.test(ch)) {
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
    .replace(/Â(?=\s|$)/g, ' ')
    .replace(/[\s•]+/g, ' ')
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

function trimHeadAtBoundaryWithRange(
  raw: string,
  maxChars: number
): { text: string; start: number; end: number } {
  const leadMatch = /^\s*/.exec(raw);
  const leadOffset = leadMatch ? leadMatch[0].length : 0;
  const trimmed = raw.trim();
  if (!trimmed || maxChars <= 0) return { text: '', start: leadOffset, end: leadOffset };
  if (trimmed.length <= maxChars) {
    return { text: trimmed, start: leadOffset, end: leadOffset + trimmed.length };
  }
  const floor = Math.max(0, Math.floor(maxChars * 0.68));
  const ceiling = Math.min(trimmed.length, Math.round(maxChars * 1.06));
  const end = snapEndToCleanBoundary(trimmed, maxChars, floor, ceiling);
  const sliced = trimmed.slice(0, end).trimEnd();
  return { text: sliced, start: leadOffset, end: leadOffset + sliced.length };
}

function trimTailAtBoundaryWithRange(
  raw: string,
  maxChars: number
): { text: string; start: number; end: number } {
  const leadMatch = /^\s*/.exec(raw);
  const leadOffset = leadMatch ? leadMatch[0].length : 0;
  const trimmed = raw.trim();
  if (!trimmed || maxChars <= 0) return { text: '', start: leadOffset, end: leadOffset };
  if (trimmed.length <= maxChars) {
    return { text: trimmed, start: leadOffset, end: leadOffset + trimmed.length };
  }
  const targetStart = Math.max(0, trimmed.length - maxChars);
  const floor = Math.max(0, targetStart - Math.round(maxChars * 0.06));
  const ceiling = Math.min(trimmed.length, targetStart + Math.floor(maxChars * 0.32));
  const start = snapStartToCleanBoundary(trimmed, targetStart, floor, ceiling);
  const afterStart = trimmed.slice(start);
  const innerLead = /^\s*/.exec(afterStart)?.[0].length ?? 0;
  const finalText = afterStart.trimStart();
  return {
    text: finalText,
    start: leadOffset + start + innerLead,
    end: leadOffset + trimmed.length,
  };
}

function itemsToMergedContextRects(items: readonly NormalizedTextItem[]): NormalizedRect[] {
  if (items.length === 0) return [];
  const rawRects: NormalizedRect[] = items
    .filter((it) => it.width > 1e-4 && it.height > 1e-4)
    .map((it) => ({
      x: clamp01(it.x),
      y: clamp01(it.y),
      width: clamp01(it.width),
      height: clamp01(it.height),
    }));
  return mergeSameLineRects(rawRects);
}

// OCR offsets refer to the recognized text, never to the underlying PDF
// spans. Only shade words we can align to that text in reading order.
function withOcrLayout(layout: PageLayoutData, ocr?: StoredOcrPage): PageLayoutData {
  const plainText = ocr?.text.trim();
  if (!ocr || !plainText) return layout;
  const items: NormalizedTextItem[] = [];
  let cursor = 0;
  for (const word of ocr.words) {
    const str = word.text.trim();
    if (!str) continue;
    const found = findOcrWord(plainText, str, cursor);
    if (!found) continue;
    const plainStart = found.start;
    cursor = found.end;
    items.push({
      ...word, str, plainStart, plainEnd: cursor, hasEOL: plainText[cursor] === '\n',
      fontSize: word.height, isBold: false,
    });
  }
  return { pageNumber: layout.pageNumber, plainText, items };
}

function collectRectsForPlainTextRange(
  layout: PageLayoutData,
  startIdx: number,
  endIdx: number
): NormalizedRect[] {
  if (layout.items.length === 0 || endIdx <= startIdx) return [];
  const matched = layout.items.filter((it) => it.plainEnd > startIdx && it.plainStart < endIdx);
  return itemsToMergedContextRects(matched);
}

function extractSpatialRegionText(
  items: NormalizedTextItem[],
  region: NormalizedRect,
  verticalMargin: number,
  horizontalMargin: number,
  maxChars: number
): { text: string; rects: NormalizedRect[] } {
  if (maxChars <= 0) return { text: '', rects: [] };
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

  if (inRegion.length === 0) return { text: '', rects: [] };

  const lines = groupItemsIntoLines(inRegion);
  const lineSpans: Array<{ line: VisualLine; start: number; end: number }> = [];
  let cursor = 0;
  for (let i = 0; i < lines.length; i++) {
    if (i > 0) cursor += 1; // '\n'
    const start = cursor;
    cursor += lines[i].text.length;
    lineSpans.push({ line: lines[i], start, end: cursor });
  }
  const joined = lines.map((l) => l.text).join('\n').trim();
  if (!joined) return { text: '', rects: [] };
  // Keep the selected line in view even when a dense region exceeds the budget.
  const centerY = region.y + region.height / 2;
  const closest = lineSpans.reduce((best, span) =>
    Math.abs(span.line.y - centerY) < Math.abs(best.line.y - centerY) ? span : best
  );
  const center = (closest.start + closest.end) / 2;
  const start = Math.max(0, Math.min(joined.length - maxChars, Math.floor(center - maxChars / 2)));
  const end = start + maxChars;
  const trimmed = { text: joined.slice(start, end).trim(), start, end };
  if (!trimmed.text) return { text: '', rects: [] };

  const matchedItems: NormalizedTextItem[] = [];
  for (const sp of lineSpans) {
    if (sp.end > trimmed.start && sp.start < trimmed.end) {
      matchedItems.push(...sp.line.items);
    }
  }
  return {
    text: trimmed.text,
    rects: itemsToMergedContextRects(matchedItems),
  };
}

interface AreaContextInput {
  kind: 'text' | 'box';
  text: string;
  rects: NormalizedRect[];
  box: NormalizedRect | null;
}

/** Resolve repeated phrases against the highlight's position on the full PDF page.
 * A nested selection must never inherit a parent's excerpt or its character offsets.
 */
function nearestPageMatch(
  norm: string,
  toOrig: number[],
  needle: string,
  layout: PageLayoutData,
  rect?: NormalizedRect
): number {
  const first = norm.indexOf(needle);
  if (first < 0 || !rect || norm.indexOf(needle, first + 1) < 0) return first;

  // Use vertical progress as a hint when word positions are unavailable.
  let target = rect.y * layout.plainText.length;
  let distance = Infinity;
  for (const item of layout.items) {
    const dx = Math.max(0, item.x - rect.x, rect.x - item.x - item.width);
    const dy = item.y + item.height / 2 - (rect.y + rect.height / 2);
    const score = dx * dx + dy * dy;
    if (score >= distance) continue;
    distance = score;
    const fraction = clamp01((rect.x - item.x) / Math.max(item.width, 1e-6));
    target = item.plainStart + fraction * (item.plainEnd - item.plainStart);
  }
  let best = first;
  for (let i = first; i >= 0; i = norm.indexOf(needle, i + 1)) {
    if (Math.abs(toOrig[i] - target) < Math.abs(toOrig[best] - target)) best = i;
  }
  return best;
}

/**
 * Extracts immediate surrounding paragraph/table/bullet context around a target text/box area
 * on a single page, returning BOTH the bounded context text AND the exact matched PDF text-item
 * geometry rects (merged cleanly per line).
 */
function extractImmediateContextForArea(
  area: AreaContextInput,
  layout: PageLayoutData,
  contextRadius: ContextRadiusOption,
  budgetChars: number
): {
  text: string;
  marked?: string;
  source: 'text-match' | 'spatial' | 'box-region' | 'none';
  rects: NormalizedRect[];
} {
  if (contextRadius === 'highlight_only' || budgetChars <= 0) {
    return { text: '', source: 'none', rects: [] };
  }

  const verticalMargin = contextRadius === 'tight' ? 0.1 : contextRadius === 'wide' ? 0.36 : 0.22;
  const horizontalMargin = contextRadius === 'tight' ? 0.1 : 0.16;

  // Box / Region mode: use spatial neighborhood around normalized box
  if (area.kind === 'box' && area.box) {
    const res = extractSpatialRegionText(
      layout.items,
      area.box,
      verticalMargin,
      horizontalMargin,
      budgetChars
    );
    return res.text
      ? { text: res.text, source: 'box-region', rects: res.rects }
      : { text: '', source: 'none', rects: [] };
  }

  // Text Highlight mode: match highlighted snippet in current page text
  const rawText = layout.plainText;
  const needle = normalizeNeedle(area.text);

  if (rawText && needle.length > 0) {
    const { norm, toOrig } = buildNormalizedIndex(rawText);
    let matchStart = nearestPageMatch(norm, toOrig, needle, layout, area.rects[0]);
    let matchEnd = matchStart !== -1 ? matchStart + needle.length : -1;

    if (matchStart === -1 && needle.length > 40) {
      const headProbe = needle.slice(0, 32);
      const tailProbe = needle.slice(-32);
      const hIdx = nearestPageMatch(norm, toOrig, headProbe, layout, area.rects[0]);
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
      const surroundingPool = Math.max(120, budgetChars - highlightLen);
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

      const snappedStart =
        idealStart === 0
          ? 0
          : snapStartToCleanBoundary(
              rawText,
              idealStart,
              Math.max(0, idealStart - slack),
              Math.min(origStart, idealStart + slack)
            );
      const snappedEnd =
        idealEnd === rawText.length
          ? rawText.length
          : snapEndToCleanBoundary(
              rawText,
              idealEnd,
              Math.max(origEnd, idealEnd - slack),
              Math.min(rawText.length, idealEnd + slack)
            );

      // Bound the text and shading to exactly the same page range.
      const sliceStart = Math.max(snappedStart, Math.min(origStart, snappedEnd - budgetChars));
      const sliceEnd = Math.min(snappedEnd, sliceStart + budgetChars);
      const excerpt = rawText.slice(sliceStart, sliceEnd).trim();
      if (excerpt) {
        const rects = collectRectsForPlainTextRange(layout, sliceStart, sliceEnd);
        const from = sliceStart + rawText.slice(sliceStart, sliceEnd).search(/\S/);
        const marked = markRange(excerpt, Math.max(0, origStart - from), Math.min(excerpt.length, origEnd - from));
        return { text: excerpt, marked, source: 'text-match', rects };
      }
    }
  }

  const bbox = getThreadBoundingBox(area.rects, area.box);
  if (bbox && layout.items.length > 0) {
    const spatial = extractSpatialRegionText(
      layout.items,
      bbox,
      verticalMargin,
      horizontalMargin,
      budgetChars
    );
    if (spatial.text) {
      return { text: spatial.text, source: 'spatial', rects: spatial.rects };
    }
  }

  return { text: '', source: 'none', rects: [] };
}

/**
 * Layer 2: Extracts immediate surrounding paragraph/table/bullet context around either a Text Highlight
 * or a Box / Region crop (plus any same-page appended extraAreas), respecting the user's configured
 * extent and max-character cap and snapping cleanly to sentence or paragraph boundaries.
 */
function extractImmediateSurroundingContext(
  thread: HighlightThread,
  layout: PageLayoutData,
  contextRadius: ContextRadiusOption = 'standard',
  currentPageBudgetChars: number
): {
  text: string;
  marked?: string;
  source: 'text-match' | 'spatial' | 'box-region' | 'none';
  rects: NormalizedRect[];
} {
  if (contextRadius === 'highlight_only' || currentPageBudgetChars <= 0) {
    return { text: '', source: 'none', rects: [] };
  }

  const samePageExtras = (thread.extraAreas ?? []).filter((a) => a.page === layout.pageNumber);
  const primaryText = (thread.baseSelectedText ?? thread.selectedText ?? '').trim();

  if (samePageExtras.length === 0) {
    return extractImmediateContextForArea(
      {
        kind: thread.type,
        text: primaryText,
        rects: thread.rects,
        box: thread.box,
      },
      layout,
      contextRadius,
      currentPageBudgetChars
    );
  }

  // Primary area + appended same-page areas: share budget cleanly and deduplicate overlapping excerpts
  const areaInputs: AreaContextInput[] = [
    {
      kind: thread.type,
      text: primaryText,
      rects: thread.rects,
      box: thread.box,
    },
    ...samePageExtras.map((a) => ({
      kind: a.kind,
      text: (a.text ?? '').trim(),
      rects: a.rects,
      box: a.box ?? (a.kind === 'box' ? (a.rects[0] ?? null) : null),
    })),
  ];

  const perAreaBudget = Math.max(
    240,
    Math.floor(currentPageBudgetChars / Math.max(1, Math.min(areaInputs.length, 3)))
  );
  const blocks: { text: string; at: NormalizedRect }[] = [];
  const allRects: NormalizedRect[] = [];
  let primarySource: 'text-match' | 'spatial' | 'box-region' | 'none' = 'none';
  let remaining = currentPageBudgetChars;

  for (let i = 0; i < areaInputs.length && remaining > 80; i++) {
    const budget = i === 0 ? Math.min(remaining, Math.max(perAreaBudget, Math.round(currentPageBudgetChars * 0.6))) : Math.min(remaining, perAreaBudget);
    const res = extractImmediateContextForArea(areaInputs[i], layout, contextRadius, budget);
    if (res.text) {
      if (primarySource === 'none') primarySource = res.source;
      const normRes = normalizeNeedle(res.text);
      const alreadyCovered = blocks.some(({ text: existing }) => {
        const normExisting = normalizeNeedle(existing);
        return normExisting.includes(normRes) || (normRes.length > 40 && normExisting.includes(normRes.slice(0, 40)) && normExisting.includes(normRes.slice(-40)));
      });
      if (!alreadyCovered) {
        blocks.push({ text: res.text, at: res.rects[0] ?? { x: 0, y: 1, width: 0, height: 0 } });
        remaining = Math.max(0, remaining - res.text.length);
      }
      allRects.push(...res.rects);
    }
  }

  // As on the page, whatever was marked first
  const text = blocks.sort((a, b) => a.at.y - b.at.y).map((b) => b.text).join('\n\n[…]\n\n').trim();
  // Every area or none: one mark alone would say that the others were not highlighted
  let marked: string | undefined = text;
  for (const area of areaInputs) {
    const next: string = markOnce(marked, area.text);
    if (next === marked) {
      marked = undefined;
      break;
    }
    marked = next;
  }
  return {
    text,
    marked,
    source: primarySource,
    rects: mergeSameLineRects(allRects),
  };
}

/** The text of the page for a page chat, and the line it stands beside. Of a very full page, the part around it. */
function pageAroundSpot(
  layout: PageLayoutData,
  spot: NonNullable<HighlightThread['spot']>
): { text: string; source: 'spatial' | 'none'; rects: NormalizedRect[]; beside?: string } {
  const page = layout.plainText;
  if (!page.trim()) return { text: '', source: 'none', rects: [] };
  let nearest: NormalizedTextItem | null = null;
  let distance = Infinity;
  for (const item of spot.whole ? [] : layout.items) {
    if (!item.str.trim()) continue;
    const dx = Math.max(0, item.x - spot.x, spot.x - item.x - item.width);
    // A line is far wider than it is high, so the one at the same height is the one that is meant
    const dy = 3 * Math.max(0, item.y - spot.y, spot.y - item.y - item.height);
    if (dx * dx + dy * dy >= distance) continue;
    distance = dx * dx + dy * dy;
    nearest = item;
  }
  const middle = nearest?.plainStart ?? 0;
  const from = Math.max(0, Math.min(page.length - PAGE_CHAT_CHARS, middle - PAGE_CHAT_CHARS / 2));
  const start = from === 0 ? 0 : snapStartToCleanBoundary(page, from, from, from + 300);
  const { text, end } = trimHeadAtBoundaryWithRange(page.slice(start), PAGE_CHAT_CHARS);
  const beside = nearest
    ? page.slice(page.lastIndexOf('\n', nearest.plainStart) + 1).split('\n', 1)[0].replace(/\s+/g, ' ').trim().slice(0, 240)
    : '';
  return {
    text, source: 'spatial', rects: collectRectsForPlainTextRange(layout, start, start + end), ...(beside ? { beside } : {}),
  };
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

function addPageGeometry(
  map: Map<number, NormalizedRect[]>,
  page: number,
  rects: readonly NormalizedRect[]
): void {
  if (rects.length === 0) return;
  const existing = map.get(page);
  if (existing) {
    existing.push(...rects);
  } else {
    map.set(page, [...rects]);
  }
}

/** Lesson text centred on the highlight, with a line saying what the labels in it mean. */
function lessonContext({ lessonTitle, exact, context }: LessonAnchor, maxChars: number): string {
  if (maxChars <= 0) return '';
  const spare = Math.max(0, maxChars - exact.length);
  const start = Math.max(0, context.indexOf(exact) - Math.floor(spare / 2));
  const excerpt = context.slice(start, start + maxChars).trim();
  return `[Study notes on "${lessonTitle}". 📘 = main textbook, 📗 = second textbook]\n${excerpt}`;
}

/**
 * Builds the study context respecting the user's configured PDF Context Window extent & max-char cap:
 * - `highlight_only`: 0 surrounding context (highlight + topic only).
 * - `tight`: immediate paragraph/table neighborhood on the current page (~600–800 chars default).
 * - `standard` (`Balanced — Current Page`): strictly capped to the current page (~1,500–2,000 chars default)
 *   so unrelated topics on adjacent pages never bleed in.
 * - `wide` (`Wide — Multi-Page`): ±1 adjacent page lead-in/continuation (~4,000–6,000 chars default).
 *
 * Single source of truth: returns BOTH the exact surrounding context text AND the matched PDF
 * text-item geometry (`contextGeometry`) merged cleanly per line for live on-page visualization.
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
  ocrPages?: ReadonlyMap<number, StoredOcrPage>;
}): Promise<ResolvedStudyContext> {
  const {
    pdfDoc,
    pdfName,
    outline,
    pinnedTopic,
    thread,
    cache,
    includeFullPageImage = true,
    contextMaxChars,
    ocrPages,
  } = params;
  // Without any highlighted words, the page is the least that a page chat needs
  const contextRadius =
    thread.spot && params.contextRadius === 'highlight_only' ? 'tight' : (params.contextRadius ?? 'standard');

  const stopMeta = getContextExtentMeta(contextRadius);
  const effectiveMaxChars = clampContextMaxChars(contextRadius, contextMaxChars);
  const includeAdjacentPages = stopMeta.multiPage && effectiveMaxChars > 0;

  const pageNumber = Math.max(1, Math.min(pdfDoc.numPages, thread.pageNumber));

  // Highlights made in PassMedicine Compare use the lesson text around them, not the PDF page.
  if (thread.lessonAnchor) {
    const { lessonTitle } = thread.lessonAnchor;
    const text =
      contextRadius === 'highlight_only' ? '' : lessonContext(thread.lessonAnchor, effectiveMaxChars);
    const pageRangeLabel = formatPageRangeLabel(pageNumber, pageNumber);
    return {
      pdfName,
      pageNumber,
      topic: pinnedTopic?.trim() || lessonTitle,
      topicSource: pinnedTopic?.trim() ? 'pinned' : 'heading',
      surroundingContext: text,
      markedContext: markOnce(text, thread.lessonAnchor.exact),
      surroundingSource: text ? 'text-match' : 'none',
      previousPageExcerpt: '',
      currentPageText: '',
      nextPageExcerpt: '',
      pageRangeStart: pageNumber,
      pageRangeEnd: pageNumber,
      pageRangeLabel,
      usedFullPageFallback: false,
      fullPageFallbackDataUrl: null,
      summaryBadge: `📗 Compare · ${pageRangeLabel}`,
      contextRadius,
      contextMaxChars: effectiveMaxChars,
      contextChars: text.length,
      estimatedTokens: estimateTokensFromChars(text.length),
      contextGeometry: [],
    };
  }

  const prevPageNum = includeAdjacentPages && pageNumber > 1 ? pageNumber - 1 : null;
  const nextPageNum = includeAdjacentPages && pageNumber < pdfDoc.numPages ? pageNumber + 1 : null;

  // Collect any distinct continuation pages from appended `extraAreas` (capped to 3 extra pages)
  const extraPageNumbers = Array.from(
    new Set(
      (thread.extraAreas ?? [])
        .map((a) => Math.max(1, Math.min(pdfDoc.numPages, a.page)))
        .filter((p) => p !== pageNumber)
    )
  )
    .sort((a, b) => a - b)
    .slice(0, 3);

  const [rawCurrLayout, rawPrevLayout, rawNextLayout, pageHeading, extraPageLayouts] =
    await Promise.all([
      getPageLayout(pdfDoc, pageNumber, cache),
      prevPageNum ? getPageLayout(pdfDoc, prevPageNum, cache).catch(() => null) : Promise.resolve(null),
      nextPageNum ? getPageLayout(pdfDoc, nextPageNum, cache).catch(() => null) : Promise.resolve(null),
      pinnedTopic?.trim()
        ? Promise.resolve({ topic: pinnedTopic.trim(), source: 'pinned' as TopicSource })
        : detectLessonHeading(pdfDoc, pageNumber, outline, pdfName, cache),
      extraPageNumbers.length > 0
        ? Promise.all(
            extraPageNumbers.map((p) =>
              getPageLayout(pdfDoc, p, cache).catch(() => null)
            )
          )
        : Promise.resolve([]),
    ]);

  const currLayout = withOcrLayout(rawCurrLayout, ocrPages?.get(pageNumber));
  const prevLayout = rawPrevLayout && withOcrLayout(rawPrevLayout, ocrPages?.get(rawPrevLayout.pageNumber));
  const nextLayout = rawNextLayout && withOcrLayout(rawNextLayout, ocrPages?.get(rawNextLayout.pageNumber));

  const tops = [thread.spot?.y, thread.box?.y, ...thread.rects.map((r) => r.y)].filter((y) => y !== undefined);
  const detectedHeading = topicAt(pageHeading, outline, currLayout, tops.length > 0 ? Math.min(...tops) : undefined);

  const geometryByPage = new Map<number, NormalizedRect[]>();
  const spotPage = thread.spot ? pageAroundSpot(currLayout, thread.spot) : null;

  let surrounding: {
    text: string;
    marked?: string;
    source: 'text-match' | 'spatial' | 'box-region' | 'none';
    rects: NormalizedRect[];
  } = {
    text: '',
    source: 'none',
    rects: [],
  };
  let previousPageExcerpt = '';
  let currentPageText = '';
  let nextPageExcerpt = '';

  if (contextRadius !== 'highlight_only' && effectiveMaxChars > 0) {
    // Reserve modest share if appended areas span additional pages
    const hasExtraPages = extraPageNumbers.length > 0;
    const extraPagesReserve = hasExtraPages ? Math.min(900, Math.round(effectiveMaxChars * 0.3)) : 0;
    const primaryTotalBudget = Math.max(200, effectiveMaxChars - extraPagesReserve) + (spotPage?.text.length ?? 0);

    if (includeAdjacentPages) {
      const prevPlain = prevLayout?.plainText ?? '';
      const nextPlain = nextLayout?.plainText ?? '';

      const hasPrev = Boolean(prevPlain.trim());
      const hasNext = Boolean(nextPlain.trim());

      // Budget total characters cleanly across current page and ±1 adjacent pages
      const prevRatio = hasPrev ? (hasNext ? 0.25 : 0.35) : 0;
      const nextRatio = hasNext ? (hasPrev ? 0.2 : 0.3) : 0;
      const currRatio = 1 - prevRatio - nextRatio;

      const currBudget = Math.round(primaryTotalBudget * currRatio);
      surrounding = spotPage ?? extractImmediateSurroundingContext(thread, currLayout, contextRadius, currBudget);
      addPageGeometry(geometryByPage, pageNumber, surrounding.rects);

      if (!surrounding.text && currLayout.plainText.trim()) {
        const trimmed = trimHeadAtBoundaryWithRange(currLayout.plainText, currBudget);
        currentPageText = trimmed.text;
        addPageGeometry(
          geometryByPage,
          pageNumber,
          collectRectsForPlainTextRange(currLayout, trimmed.start, trimmed.end)
        );
      }

      const usedCurr = surrounding.text.length + currentPageText.length;
      const remainingPool = Math.max(0, primaryTotalBudget - usedCurr);

      if (hasPrev && remainingPool > 120 && prevPageNum) {
        const prevBudget = hasNext
          ? Math.round(remainingPool * (prevRatio / (prevRatio + nextRatio)))
          : remainingPool;
        const prevRes = trimTailAtBoundaryWithRange(prevPlain, prevBudget);
        previousPageExcerpt = prevRes.text;
        if (prevLayout) {
          addPageGeometry(
            geometryByPage,
            prevPageNum,
            collectRectsForPlainTextRange(prevLayout, prevRes.start, prevRes.end)
          );
        }
      }

      const remainingAfterPrev = Math.max(0, remainingPool - previousPageExcerpt.length);
      if (hasNext && remainingAfterPrev > 120 && nextPageNum) {
        const nextRes = trimHeadAtBoundaryWithRange(nextPlain, remainingAfterPrev);
        nextPageExcerpt = nextRes.text;
        if (nextLayout) {
          addPageGeometry(
            geometryByPage,
            nextPageNum,
            collectRectsForPlainTextRange(nextLayout, nextRes.start, nextRes.end)
          );
        }
      }
    } else {
      // Strictly current page only (`tight` and `Balanced — Current Page`)
      surrounding = spotPage ?? extractImmediateSurroundingContext(
        thread,
        currLayout,
        contextRadius,
        primaryTotalBudget
      );
      addPageGeometry(geometryByPage, pageNumber, surrounding.rects);

      // Fallback to cleanly trimmed current-page text only if highlight wasn't located spatially/textually
      if (!surrounding.text && currLayout.plainText.trim()) {
        const trimmed = trimHeadAtBoundaryWithRange(currLayout.plainText, primaryTotalBudget);
        currentPageText = trimmed.text;
        addPageGeometry(
          geometryByPage,
          pageNumber,
          collectRectsForPlainTextRange(currLayout, trimmed.start, trimmed.end)
        );
      }
    }

    // Also include bounded surrounding context around appended `extraAreas` on continuation pages
    if (extraPageNumbers.length > 0 && extraPagesReserve > 80) {
      const perExtraPageBudget = Math.max(180, Math.floor(extraPagesReserve / extraPageNumbers.length));
      const extraContextSegments: string[] = [];

      for (let i = 0; i < extraPageNumbers.length; i++) {
        const extraPage = extraPageNumbers[i];
        const rawExtraLayout = extraPageLayouts[i];
        if (!rawExtraLayout) continue;
        const extraLayout = withOcrLayout(rawExtraLayout, ocrPages?.get(extraPage));

        const areasOnExtraPage: HighlightExtraArea[] = (thread.extraAreas ?? []).filter(
          (a) => a.page === extraPage
        );
        const firstArea = areasOnExtraPage[0];
        if (!firstArea) continue;
        const combinedExtraRects = areasOnExtraPage.flatMap((a) =>
          a.kind === 'box' && a.box ? [a.box] : a.rects
        );
        const combinedExtraText = areasOnExtraPage
          .map((a) => (a.text ?? '').trim())
          .filter(Boolean)
          .join(' ');
        const res = extractImmediateContextForArea(
          {
            kind: combinedExtraText ? 'text' : firstArea.kind,
            text: combinedExtraText,
            rects: combinedExtraRects,
            box: firstArea.kind === 'box' ? (firstArea.box ?? firstArea.rects[0] ?? null) : null,
          },
          extraLayout,
          contextRadius,
          perExtraPageBudget
        );
        if (res.text) {
          extraContextSegments.push(`[Appended area context — Page ${extraPage}]:\n${res.text}`);
          addPageGeometry(geometryByPage, extraPage, res.rects);
        }
      }

      if (extraContextSegments.length > 0) {
        surrounding = {
          ...surrounding,
          text: [surrounding.text, ...extraContextSegments].filter(Boolean).join('\n\n'),
          marked: undefined,
        };
      }
    }
  }

  const spannedPages = [pageNumber, ...extraPageNumbers];
  const minSpanned = Math.min(...spannedPages);
  const maxSpanned = Math.max(...spannedPages);
  const pageRangeStart =
    previousPageExcerpt && prevPageNum ? Math.min(prevPageNum, minSpanned) : minSpanned;
  const pageRangeEnd =
    nextPageExcerpt && nextPageNum ? Math.max(nextPageNum, maxSpanned) : maxSpanned;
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
  } else if (currLayout !== rawCurrLayout) {
    summaryBadge = `OCR · ${stopMeta.shortLabel} · ${pageRangeLabel}`;
  } else {
    summaryBadge = `${stopMeta.shortLabel} · ${pageRangeLabel}`;
  }

  const contextGeometry: AiContextPageGeometry[] = Array.from(geometryByPage.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([page, rects]) => ({
      page,
      rects: mergeSameLineRects(rects),
    }))
    .filter((entry) => entry.rects.length > 0);

  return {
    pdfName,
    pageNumber,
    topic: detectedHeading.topic,
    topicSource: detectedHeading.source,
    ...(spotPage?.beside ? { besideSpot: spotPage.beside } : {}),
    surroundingContext: surrounding.text,
    ...(surrounding.marked ? { markedContext: surrounding.marked } : {}),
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
    contextGeometry,
  };
}

export function toThreadContextSnapshot(ctx: ResolvedStudyContext): ThreadContextSnapshot {
  return {
    topic: ctx.topic,
    topicSource: ctx.topicSource,
    // Include fallback and adjacent page text sent in the broader lesson block.
    surroundingContext: [
      ctx.surroundingContext,
      ctx.currentPageText,
      ctx.previousPageExcerpt && `[Page ${ctx.pageNumber - 1}]\n${ctx.previousPageExcerpt}`,
      ctx.nextPageExcerpt && `[Page ${ctx.pageNumber + 1}]\n${ctx.nextPageExcerpt}`,
    ].filter(Boolean).join('\n\n'),
    pageRangeLabel: ctx.pageRangeLabel,
    usedFullPageFallback: ctx.usedFullPageFallback,
    summaryBadge: ctx.summaryBadge,
    contextRadius: ctx.contextRadius,
    contextMaxChars: ctx.contextMaxChars,
    contextChars: ctx.contextChars,
    estimatedTokens: ctx.estimatedTokens,
    contextGeometry: ctx.contextGeometry,
  };
}

/**
 * Storage-protected context snapshot persisted on `HighlightThread` rows in IndexedDB & Supabase:
 * retains ONLY topic/page/budget metadata and omits multi-page raw `surroundingContext` text & geometry.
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
