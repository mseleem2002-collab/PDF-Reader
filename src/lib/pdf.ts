import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type { PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs';
import engineUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { isOn } from './deviceSwitches';
import type { HighlightThread, NormalizedRect, PdfRenderSharpness } from '../types';

export { pdfjsLib };
export type { PDFDocumentProxy };

/**
 * Computes HiDPI/Retina PDF.js canvas outputScale with an iPad Safari-safe pixel-area cap.
 */
export function computePdfRenderOutputScale(
  viewportWidth: number,
  viewportHeight: number,
  sharpness: PdfRenderSharpness = 'sharp',
  devicePixelRatio = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1
): number {
  const dpr = Math.max(1, Number.isFinite(devicePixelRatio) ? devicePixelRatio : 1);
  let targetScale: number;
  let maxPixels: number;

  if (sharpness === 'balanced') {
    targetScale = Math.min(dpr, 1.5);
    maxPixels = 6_000_000;
  } else if (sharpness === 'ultra') {
    targetScale = Math.min(Math.max(dpr, 2.5), 3);
    maxPixels = 15_000_000;
  } else {
    // 'sharp' (default): Retina crispness safely below iPad Safari's ~16.7 MP canvas limit
    targetScale = Math.min(Math.max(dpr, 2), 2.5);
    maxPixels = 12_000_000;
  }

  const area = Math.max(1, viewportWidth * viewportHeight);
  const capped = Math.min(targetScale, Math.sqrt(maxPixels / area));
  return Math.max(0.5, capped);
}

/** Whether two marks stand on one line of the page */
export const sameLine = (a: { y: number; height: number }, b: { y: number; height: number }) =>
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > Math.min(a.height, b.height) * 0.5;

/**
 * Rebuilds the combined excerpt text for a highlight thread across its primary area and any
 * appended `extraAreas`, adding clean `[p.X]` page markers when spanning multiple pages.
 * It keeps the order in which they were added, unless `inPlace` sorts them by where they lie.
 * `excerptInPageOrder` does it properly, from the words of the page.
 */
export function buildCombinedThreadExcerpt(
  thread: Pick<HighlightThread, 'pageNumber' | 'type' | 'selectedText' | 'baseSelectedText' | 'extraAreas'> &
    Partial<Pick<HighlightThread, 'rects' | 'box'>>,
  inPlace = false
): string {
  const areas = Array.isArray(thread.extraAreas) ? thread.extraAreas : [];
  const baseText = (thread.baseSelectedText ?? thread.selectedText ?? '').trim();
  if (areas.length === 0) return baseText;

  const spansMultiplePages = areas.some((a) => a.page !== thread.pageNumber);
  const parts = [
    {
      page: thread.pageNumber,
      text: baseText || (thread.type === 'box' && spansMultiplePages ? '[Boxed region]' : ''),
      place: getThreadBoundingBox(thread.rects ?? [], thread.box ?? null),
    },
    ...areas.map((a) => ({
      page: a.page,
      text: (a.text ?? '').trim() || (a.kind === 'box' ? '[Appended boxed region]' : ''),
      place: getThreadBoundingBox(a.rects ?? [], a.box ?? null),
    })),
  ].filter((part) => part.text);
  if (inPlace) {
    parts.sort((a, b) => {
      if (a.page !== b.page || !a.place || !b.place) return a.page - b.page;
      return sameLine(a.place, b.place) ? a.place.x - b.place.x : a.place.y - b.place.y;
    });
  }
  let lastPage: number | null = null;
  return parts
    .map(({ page, text }) => {
      const isNewPage = spansMultiplePages && page !== lastPage;
      lastPage = page;
      return isNewPage ? `[p.${page}] ${text}` : text;
    })
    .join('\n\n')
    .trim();
}

const ENGINE_START_MS = 8000;
let engine: Promise<InstanceType<typeof pdfjsLib.PDFWorker> | null> | null = null;

/** Starts the PDF engine on a thread of its own. null when this browser cannot, or did not answer in time. */
function startEngine(): Promise<InstanceType<typeof pdfjsLib.PDFWorker> | null> {
  return new Promise((resolve) => {
    let thread: Worker;
    try {
      thread = new Worker(engineUrl, { type: 'module' });
    } catch {
      resolve(null);
      return;
    }
    const done = (ok: boolean) => {
      window.clearTimeout(timer);
      thread.onmessage = thread.onerror = null;
      if (!ok) thread.terminate();
      // The type of `port` in PDF.js is wrong
      resolve(ok ? new pdfjsLib.PDFWorker({ port: thread as unknown as null }) : null);
    };
    const timer = window.setTimeout(() => done(false), ENGINE_START_MS);
    // Its first message says that it is ready
    thread.onmessage = () => done(true);
    thread.onerror = () => done(false);
  });
}

/**
 * Takes the bytes over: `data` is empty afterwards, because a large book should not be in memory twice.
 *
 * PDF.js reads the book on a thread of its own, so a heavy page never holds up the Pencil, taps or scrolling.
 * Without that thread, or when the reader has switched it off, it runs on the main one as it did before.
 */
export async function loadPdfDocument(data: Uint8Array): Promise<{
  doc: PDFDocumentProxy;
  loadingTask: ReturnType<typeof pdfjsLib.getDocument>;
}> {
  const worker = isOn('backgroundPdf') ? await (engine ??= startEngine()) : null;
  if (!worker) {
    globalThis.pdfjsWorker = await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs');
    pdfjsLib.GlobalWorkerOptions.workerSrc = engineUrl;
  }
  const loadingTask = pdfjsLib.getDocument(worker ? { data, worker } : { data });
  const doc = await loadingTask.promise;
  return { doc, loadingTask };
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Crops a normalized (0..1) region from a rendered PDF canvas, downscales so the
 * longest edge is capped at 1024px, and compresses as WebP (quality ~0.78) with
 * automatic JPEG (~0.78) fallback if WebP encoding is unsupported.
 */
export function cropCanvasRegion(
  sourceCanvas: HTMLCanvasElement,
  box: NormalizedRect,
  maxLongestEdge = 1024,
  quality = 0.78
): string {
  const sx = Math.max(0, Math.round(box.x * sourceCanvas.width));
  const sy = Math.max(0, Math.round(box.y * sourceCanvas.height));
  const sw = Math.max(1, Math.min(sourceCanvas.width - sx, Math.round(box.width * sourceCanvas.width)));
  const sh = Math.max(1, Math.min(sourceCanvas.height - sy, Math.round(box.height * sourceCanvas.height)));

  const longest = Math.max(sw, sh);
  const scale = longest > maxLongestEdge ? maxLongestEdge / longest : 1;
  const dw = Math.max(1, Math.round(sw * scale));
  const dh = Math.max(1, Math.round(sh * scale));

  const offscreen = document.createElement('canvas');
  offscreen.width = dw;
  offscreen.height = dh;

  const ctx = offscreen.getContext('2d');
  if (!ctx) return '';

  // Fill white behind transparent PDF backgrounds before lossy encoding
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, dw, dh);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, sx, sy, sw, sh, 0, 0, dw, dh);

  const webp = offscreen.toDataURL('image/webp', quality);
  if (webp.startsWith('data:image/webp')) {
    return webp;
  }
  return offscreen.toDataURL('image/jpeg', quality);
}

/**
 * Converts a base64 `data:` image URL into a compact binary `Blob` for IndexedDB / Supabase Storage.
 */
export function dataUrlToBlob(dataUrl: string): { blob: Blob; mimeType: string } | null {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) return null;
  const mimeType = match[1] || 'image/webp';
  const base64 = match[2];
  try {
    const binStr = atob(base64);
    const len = binStr.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return { blob: new Blob([bytes], { type: mimeType }), mimeType };
  } catch {
    return null;
  }
}

/**
 * Encodes a binary image `Blob` into a transient `data:` URL for multimodal Direct API inference.
 */
export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Failed converting image blob to data URL.'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Cleans and merges overlapping or same-line client rects into tidy normalized (0..1) rects.
 */
export function normalizeAndMergeClientRects(
  clientRects: DOMRectList | DOMRect[],
  pageRect: DOMRect
): NormalizedRect[] {
  if (pageRect.width <= 0 || pageRect.height <= 0) return [];

  const raw: NormalizedRect[] = [];
  for (let i = 0; i < clientRects.length; i++) {
    const r = clientRects[i];
    if (r.width < 2 || r.height < 2) continue;

    // Intersect with page bounds
    const left = Math.max(r.left, pageRect.left);
    const right = Math.min(r.right, pageRect.right);
    const top = Math.max(r.top, pageRect.top);
    const bottom = Math.min(r.bottom, pageRect.bottom);
    if (right - left < 2 || bottom - top < 2) continue;

    raw.push({
      x: clamp01((left - pageRect.left) / pageRect.width),
      y: clamp01((top - pageRect.top) / pageRect.height),
      width: clamp01((right - left) / pageRect.width),
      height: clamp01((bottom - top) / pageRect.height),
    });
  }

  if (raw.length <= 1) return raw;

  // Sort top-to-bottom, left-to-right
  raw.sort((a, b) => (Math.abs(a.y - b.y) > 0.004 ? a.y - b.y : a.x - b.x));

  const merged: NormalizedRect[] = [];
  for (const rect of raw) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.y - rect.y) < Math.max(prev.height, rect.height) * 0.45 &&
      Math.abs(prev.height - rect.height) < Math.max(prev.height, rect.height) * 0.6 &&
      rect.x <= prev.x + prev.width + 0.012
    ) {
      const x1 = Math.min(prev.x, rect.x);
      const y1 = Math.min(prev.y, rect.y);
      const x2 = Math.max(prev.x + prev.width, rect.x + rect.width);
      const y2 = Math.max(prev.y + prev.height, rect.y + rect.height);
      prev.x = x1;
      prev.y = y1;
      prev.width = x2 - x1;
      prev.height = y2 - y1;
    } else {
      merged.push({ ...rect });
    }
  }

  return merged;
}

export function getThreadBoundingBox(rects: NormalizedRect[], box: NormalizedRect | null): NormalizedRect | null {
  if (box) return box;
  if (!rects.length) return null;
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0.005, maxX - minX),
    height: Math.max(0.005, maxY - minY),
  };
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

export interface PdfPageLinkAnnotation {
  id: string;
  /** Percentage (0..100) coordinates in viewport space so links stay aligned across zoom & Fit mode */
  leftPct: number;
  topPct: number;
  widthPct: number;
  heightPct: number;
  /** Validated http:, https:, or mailto: external URL */
  url?: string;
  /** Raw PDF.js internal destination (named string or explicit destination array) */
  dest?: string | unknown[] | null;
  /** Resolved 1-based target page number when known */
  targetPage?: number | null;
  /** Subtle tooltip label (`Go to p. X` or domain) */
  title: string;
}

const pageLinksCache = new WeakMap<PDFDocumentProxy, Map<number, Promise<PdfPageLinkAnnotation[]>>>();

function sanitizeExternalPdfUrl(raw: unknown): { url: string; title: string } | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const proto = parsed.protocol.toLowerCase();
    if (proto !== 'http:' && proto !== 'https:' && proto !== 'mailto:') {
      return null;
    }
    const title =
      proto === 'mailto:'
        ? parsed.pathname || trimmed
        : parsed.hostname.replace(/^www\./i, '') || trimmed;
    return { url: parsed.toString(), title };
  } catch {
    return null;
  }
}

/**
 * Resolves a PDF.js link destination (named string or explicit array) to a valid 1-based page number.
 */
export async function resolvePdfLinkDestinationPage(
  pdfDoc: PDFDocumentProxy,
  dest: string | unknown[] | null | undefined
): Promise<number | null> {
  if (!dest) return null;
  try {
    const explicit = typeof dest === 'string' ? await pdfDoc.getDestination(dest) : dest;
    if (!Array.isArray(explicit) || explicit.length === 0) return null;
    const ref = explicit[0];
    let pageNumber: number | null = null;
    if (typeof ref === 'number' && Number.isFinite(ref)) {
      pageNumber = Math.floor(ref) + 1;
    } else if (ref && typeof ref === 'object') {
      const idx = await pdfDoc.getPageIndex(ref as Parameters<PDFDocumentProxy['getPageIndex']>[0]);
      if (typeof idx === 'number' && Number.isFinite(idx)) {
        pageNumber = idx + 1;
      }
    }
    if (pageNumber === null) return null;
    return Math.max(1, Math.min(pdfDoc.numPages, pageNumber));
  } catch {
    return null;
  }
}

/**
 * Reads and caches PDF.js Link annotations for a page (display intent), converting each link's
 * rect into percentage coordinates (`leftPct`, `topPct`, `widthPct`, `heightPct`).
 */
export function getCachedPageLinkAnnotations(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): Promise<PdfPageLinkAnnotation[]> {
  let docMap = pageLinksCache.get(pdfDoc);
  if (!docMap) {
    docMap = new Map();
    pageLinksCache.set(pdfDoc, docMap);
  }
  const existing = docMap.get(pageNumber);
  if (existing) return existing;

  const task = (async (): Promise<PdfPageLinkAnnotation[]> => {
    try {
      const page = await pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      if (viewport.width <= 0 || viewport.height <= 0) return [];
      const annotations = (await page.getAnnotations({ intent: 'display' })) as Array<{
        id?: string;
        subtype?: string;
        rect?: number[];
        url?: string;
        unsafeUrl?: string;
        dest?: string | unknown[] | null;
      }>;
      if (!Array.isArray(annotations) || annotations.length === 0) return [];

      const rawLinks = annotations.filter(
        (annot) =>
          annot &&
          annot.subtype === 'Link' &&
          Array.isArray(annot.rect) &&
          annot.rect.length === 4 &&
          Boolean(annot.url || annot.unsafeUrl || annot.dest)
      );
      if (rawLinks.length === 0) return [];

      const results: PdfPageLinkAnnotation[] = [];
      for (let i = 0; i < rawLinks.length; i++) {
        const annot = rawLinks[i];
        const rect = annot.rect!;
        const maybeConvertRect = (
          viewport as unknown as {
            convertToViewportRectangle?: (r: number[]) => number[];
          }
        ).convertToViewportRectangle;
        const converted: number[] =
          typeof maybeConvertRect === 'function'
            ? maybeConvertRect.call(viewport, rect)
            : [
                ...viewport.convertToViewportPoint(rect[0], rect[1]),
                ...viewport.convertToViewportPoint(rect[2], rect[3]),
              ];
        if (!Array.isArray(converted) || converted.length < 4) continue;

        const minX = Math.min(converted[0], converted[2]);
        const maxX = Math.max(converted[0], converted[2]);
        const minY = Math.min(converted[1], converted[3]);
        const maxY = Math.max(converted[1], converted[3]);

        const leftPct = clamp01(minX / viewport.width) * 100;
        const topPct = clamp01(minY / viewport.height) * 100;
        const rightPct = clamp01(maxX / viewport.width) * 100;
        const bottomPct = clamp01(maxY / viewport.height) * 100;
        const widthPct = rightPct - leftPct;
        const heightPct = bottomPct - topPct;
        if (widthPct < 0.1 || heightPct < 0.1) continue;

        const external = sanitizeExternalPdfUrl(annot.url || annot.unsafeUrl);
        if (external) {
          results.push({
            id: annot.id ? `link-${pageNumber}-${annot.id}` : `link-${pageNumber}-${i}`,
            leftPct,
            topPct,
            widthPct,
            heightPct,
            url: external.url,
            title: external.title,
          });
          continue;
        }

        if (annot.dest) {
          const targetPage = await resolvePdfLinkDestinationPage(pdfDoc, annot.dest);
          results.push({
            id: annot.id ? `link-${pageNumber}-${annot.id}` : `link-${pageNumber}-${i}`,
            leftPct,
            topPct,
            widthPct,
            heightPct,
            dest: annot.dest,
            targetPage,
            title: targetPage ? `Go to p. ${targetPage}` : 'Go to section',
          });
        }
      }
      return results;
    } catch {
      return [];
    }
  })();

  docMap.set(pageNumber, task);
  return task;
}
