import type {
  AppSettings,
  OcrLanguagePack,
  OcrWordBox,
  StoredOcrPage,
} from '../types';
import { runVisionOcrRequest } from './aiPipeline';
import {
  clearOcrPagesForPdf,
  deleteStoredOcrPage,
  getAllOcrPagesForPdf,
  getStoredOcrPage,
  makeOcrPageKey,
  saveStoredOcrPage,
} from './db';
import type { PDFDocumentProxy } from './pdf';

/**
 * Lightweight per-PDF index of OCR'd/forced page numbers stored in localStorage.
 * Zero-impact guardrail: untouched readable PDFs check this O(1) in-memory/localStorage Set
 * and NEVER trigger per-page IndexedDB OCR lookups or load tesseract.js.
 */
const OCR_INDEX_STORAGE_KEY = 'marginmd_ocr_page_index_v1';
export const SCANNED_PAGE_CHAR_THRESHOLD = 20;

interface OcrPdfIndexEntry {
  pages: number[];
  forcedPages: number[];
}

type OcrIndexMap = Record<string, OcrPdfIndexEntry>;

function readOcrIndex(): OcrIndexMap {
  try {
    const raw = localStorage.getItem(OCR_INDEX_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as OcrIndexMap;
  } catch {
    return {};
  }
}

function writeOcrIndex(map: OcrIndexMap): void {
  try {
    localStorage.setItem(OCR_INDEX_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

export function getIndexedOcrPagesForPdf(pdfFingerprint: string): {
  ocrPages: Set<number>;
  forcedPages: Set<number>;
} {
  const entry = readOcrIndex()[pdfFingerprint];
  return {
    ocrPages: new Set(entry?.pages ?? []),
    forcedPages: new Set(entry?.forcedPages ?? []),
  };
}

export function markPageInOcrIndex(
  pdfFingerprint: string,
  pageNumber: number,
  forced: boolean
): void {
  const map = readOcrIndex();
  const entry = map[pdfFingerprint] ?? { pages: [], forcedPages: [] };
  const pageSet = new Set(entry.pages);
  pageSet.add(pageNumber);
  const forcedSet = new Set(entry.forcedPages);
  if (forced) forcedSet.add(pageNumber);
  else forcedSet.delete(pageNumber);
  map[pdfFingerprint] = {
    pages: Array.from(pageSet).sort((a, b) => a - b),
    forcedPages: Array.from(forcedSet).sort((a, b) => a - b),
  };
  writeOcrIndex(map);
}

export function removePageFromOcrIndex(pdfFingerprint: string, pageNumber: number): void {
  const map = readOcrIndex();
  const entry = map[pdfFingerprint];
  if (!entry) return;
  map[pdfFingerprint] = {
    pages: entry.pages.filter((p) => p !== pageNumber),
    forcedPages: entry.forcedPages.filter((p) => p !== pageNumber),
  };
  if (map[pdfFingerprint].pages.length === 0) {
    delete map[pdfFingerprint];
  }
  writeOcrIndex(map);
}

export function clearPdfFromOcrIndex(pdfFingerprint: string): void {
  const map = readOcrIndex();
  if (pdfFingerprint in map) {
    delete map[pdfFingerprint];
    writeOcrIndex(map);
  }
}

export async function loadCachedOcrPageIfIndexed(
  pdfFingerprint: string,
  pageNumber: number
): Promise<StoredOcrPage | null> {
  const { ocrPages } = getIndexedOcrPagesForPdf(pdfFingerprint);
  if (!ocrPages.has(pageNumber)) return null;
  const rec = await getStoredOcrPage(pdfFingerprint, pageNumber);
  return rec ?? null;
}

export async function loadAllCachedOcrForPdf(
  pdfFingerprint: string
): Promise<Map<number, StoredOcrPage>> {
  const { ocrPages } = getIndexedOcrPagesForPdf(pdfFingerprint);
  const map = new Map<number, StoredOcrPage>();
  if (ocrPages.size === 0) return map;
  const rows = await getAllOcrPagesForPdf(pdfFingerprint);
  for (const r of rows) {
    map.set(r.pageNumber, r);
  }
  return map;
}

export async function removeCachedOcrPage(
  pdfFingerprint: string,
  pageNumber: number
): Promise<void> {
  removePageFromOcrIndex(pdfFingerprint, pageNumber);
  await deleteStoredOcrPage(pdfFingerprint, pageNumber);
}

export async function clearAllCachedOcrForPdf(pdfFingerprint: string): Promise<void> {
  clearPdfFromOcrIndex(pdfFingerprint);
  await clearOcrPagesForPdf(pdfFingerprint);
}

/**
 * Renders a PDF page into an offscreen canvas suitable for high-accuracy OCR (scale ~2.0, capped at 1800px wide).
 */
async function renderPageCanvasForOcr(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): Promise<{ canvas: HTMLCanvasElement; width: number; height: number }> {
  const page = await pdfDoc.getPage(pageNumber);
  const baseVp = page.getViewport({ scale: 1 });
  const targetScale = Math.min(2.0, Math.max(1.2, 1600 / Math.max(1, baseVp.width)));
  const viewport = page.getViewport({ scale: targetScale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Unable to acquire 2D canvas context for OCR.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvas, viewport }).promise;
  return { canvas, width: canvas.width, height: canvas.height };
}

/**
 * Runs client-side Tesseract.js OCR strictly behind dynamic `import('tesseract.js')`
 * inside a Web Worker so readable PDFs incur zero bundle or network overhead.
 */
export async function runTesseractOcrOnPage(params: {
  pdfDoc: PDFDocumentProxy;
  pdfFingerprint: string;
  pageNumber: number;
  language: OcrLanguagePack;
  forced: boolean;
  onProgress?: (pct: number) => void;
}): Promise<StoredOcrPage> {
  const { pdfDoc, pdfFingerprint, pageNumber, language, forced, onProgress } = params;
  onProgress?.(5);

  const { canvas, width, height } = await renderPageCanvasForOcr(pdfDoc, pageNumber);
  onProgress?.(18);

  // Strict dynamic import so tesseract.js is completely excluded from the initial app bundle
  const Tesseract = await import('tesseract.js');
  const worker = await Tesseract.createWorker(language, 1, {
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') {
        onProgress?.(Math.min(96, Math.round(25 + m.progress * 70)));
      }
    },
  });

  try {
    const result = await worker.recognize(canvas, {}, { blocks: true });
    const words: OcrWordBox[] = [];

    // Extract normalized (0..1) word bounding boxes across Tesseract v5/v7 block hierarchy
    const data = result.data as unknown as {
      text?: string;
      blocks?: Array<{
        paragraphs?: Array<{
          lines?: Array<{
            words?: Array<{
              text?: string;
              confidence?: number;
              bbox?: { x0: number; y0: number; x1: number; y1: number };
            }>;
          }>;
        }>;
      }>;
      words?: Array<{
        text?: string;
        confidence?: number;
        bbox?: { x0: number; y0: number; x1: number; y1: number };
      }>;
    };

    const pushWord = (w: {
      text?: string;
      confidence?: number;
      bbox?: { x0: number; y0: number; x1: number; y1: number };
    }) => {
      const txt = (w.text ?? '').trim();
      if (!txt || !w.bbox) return;
      const x = Math.max(0, Math.min(1, w.bbox.x0 / width));
      const y = Math.max(0, Math.min(1, w.bbox.y0 / height));
      const bw = Math.max(0.002, Math.min(1 - x, (w.bbox.x1 - w.bbox.x0) / width));
      const bh = Math.max(0.004, Math.min(1 - y, (w.bbox.y1 - w.bbox.y0) / height));
      words.push({
        text: txt,
        x,
        y,
        width: bw,
        height: bh,
        confidence: w.confidence ?? 0,
      });
    };

    if (Array.isArray(data.blocks) && data.blocks.length > 0) {
      for (const block of data.blocks) {
        for (const para of block.paragraphs ?? []) {
          for (const line of para.lines ?? []) {
            for (const w of line.words ?? []) {
              pushWord(w);
            }
          }
        }
      }
    } else if (Array.isArray(data.words)) {
      for (const w of data.words) {
        pushWord(w);
      }
    }

    const record: StoredOcrPage = {
      id: makeOcrPageKey(pdfFingerprint, pageNumber),
      pdfFingerprint,
      pageNumber,
      text: (data.text ?? '').trim(),
      words,
      source: 'tesseract',
      forced,
      language,
      createdAt: Date.now(),
    };

    await saveStoredOcrPage(record);
    markPageInOcrIndex(pdfFingerprint, pageNumber, forced);
    onProgress?.(100);
    return record;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    await worker.terminate();
  }
}

/**
 * Enhances a scanned/garbled page's extracted text via the user's configured Vision-capable AI agent.
 * Preserves existing Tesseract word coordinates (if present) so selectable overlays remain intact.
 */
export async function enhancePageTextWithVision(params: {
  pdfDoc: PDFDocumentProxy;
  pdfFingerprint: string;
  pageNumber: number;
  settings: AppSettings;
  forced: boolean;
  signal?: AbortSignal;
}): Promise<StoredOcrPage> {
  const { pdfDoc, pdfFingerprint, pageNumber, settings, forced, signal } = params;
  const { canvas } = await renderPageCanvasForOcr(pdfDoc, pageNumber);
  const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  canvas.width = 0;
  canvas.height = 0;

  const existing = await getStoredOcrPage(pdfFingerprint, pageNumber);
  const res = await runVisionOcrRequest({
    settings,
    imageDataUrl: dataUrl,
    instruction:
      'Transcribe all readable text, headings, medical symbols, Greek letters, and tables on this PDF page accurately into clean Markdown. Output ONLY the transcribed content.',
    signal,
  });

  const record: StoredOcrPage = {
    id: makeOcrPageKey(pdfFingerprint, pageNumber),
    pdfFingerprint,
    pageNumber,
    text: res.text.trim(),
    words: existing?.words ?? [],
    source: 'vision',
    forced,
    language: settings.preferences.ocr.languagePack,
    createdAt: Date.now(),
  };

  await saveStoredOcrPage(record);
  markPageInOcrIndex(pdfFingerprint, pageNumber, forced);
  return record;
}
