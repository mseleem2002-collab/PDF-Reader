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
import { findBend, flattenLines } from './ocrBend';
import { findTilt, flattenBackground, levelPage, releaseCanvas, untilt } from './ocrImage';
import { alignWordsToText, isJunkWord, readsBetter, textOfLines, unfence, type OcrLine } from './ocrText';
import { pdfjsLib, type PDFDocumentProxy } from './pdf';

/**
 * Lightweight per-PDF index of OCR'd/forced page numbers stored in localStorage.
 * Zero-impact guardrail: untouched readable PDFs check this O(1) in-memory/localStorage Set
 * and NEVER trigger per-page IndexedDB OCR lookups or load tesseract.js.
 */
const OCR_INDEX_STORAGE_KEY = 'marginmd_ocr_page_index_v1';
export const SCANNED_PAGE_CHAR_THRESHOLD = 20;
/** With fewer letters than this, a page may still be a scan with a stamp or a page number on it. */
export const FEW_CHARS_ON_PAGE = 200;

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

/** Pages whose own text was no worse than a new reading, so they are not read again at each visit. */
const KEPT_KEY = 'marginmd_ocr_kept_v1';

function readKept(): Record<string, number[]> {
  try {
    return JSON.parse(localStorage.getItem(KEPT_KEY) || '{}') as Record<string, number[]>;
  } catch {
    return {};
  }
}

export const keepsOwnText = (fingerprint: string, page: number): boolean =>
  Boolean(readKept()[fingerprint]?.includes(page));

export function keepOwnText(fingerprint: string, page: number): void {
  const kept = readKept();
  kept[fingerprint] = [...new Set([...(kept[fingerprint] ?? []), page])];
  try {
    localStorage.setItem(KEPT_KEY, JSON.stringify(kept));
  } catch {
    // Without room the page is only read once more next time.
  }
}

/** The text the file itself holds for a page. */
export async function ownPageText(pdfDoc: PDFDocumentProxy, pageNumber: number): Promise<string> {
  const page = await pdfDoc.getPage(pageNumber);
  return textOfItems((await page.getTextContent()).items);
}

export function textOfItems(items: readonly unknown[]): string {
  let text = '';
  for (const item of items as Array<{ str?: string; hasEOL?: boolean }>) {
    if (typeof item.str === 'string') text += item.str + (item.hasEOL ? '\n' : '');
  }
  return text;
}

/** About 300 dots per inch for a book page, which is what Tesseract was made for. */
const OCR_WIDTH = 2400;
/** Safari refuses very large canvases, and drops the whole page when memory runs out. */
const OCR_LONGEST = 3600;

async function renderPageForOcr(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  targetWidth: number,
  longest: number
): Promise<HTMLCanvasElement> {
  const page = await pdfDoc.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(targetWidth / base.width, longest / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser could not prepare the page for OCR.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, viewport }).promise;
  return canvas;
}

export class OcrCancelled extends Error {
  constructor() {
    super('OCR cancelled.');
    this.name = 'OcrCancelled';
  }
}

type Tesseract = typeof import('tesseract.js');
type TesseractWorker = Awaited<ReturnType<Tesseract['createWorker']>>;

/** Starting Tesseract loads several megabytes, so one is kept for the next page of a range. */
let reader: { language: OcrLanguagePack; worker: Promise<TesseractWorker> } | null = null;
let readerTimer = 0;
let onReading: ((part: number) => void) | null = null;
let stopReading: ((reason: Error) => void) | null = null;
const READER_KEPT_MS = 45_000;

function dropReader(): void {
  window.clearTimeout(readerTimer);
  const old = reader;
  reader = null;
  void old?.worker.then((w) => w.terminate()).catch(() => undefined);
}

async function startReader(language: OcrLanguagePack): Promise<TesseractWorker> {
  // Only loaded when needed, so readable books never download it.
  const loaded = (await import('tesseract.js')) as Tesseract & { default?: Tesseract };
  const tesseract = loaded.default ?? loaded;
  const worker = await tesseract.createWorker(language, 1, {
    logger: (m: { status?: string; progress?: number }) => {
      if (m.status === 'recognizing text' && typeof m.progress === 'number') onReading?.(m.progress);
    },
  });
  await worker.setParameters({
    // Finds columns by itself. The default treats the page as one block and reads across them.
    tessedit_pageseg_mode: tesseract.PSM.AUTO,
    user_defined_dpi: '300',
  });
  return worker;
}

function getReader(language: OcrLanguagePack): Promise<TesseractWorker> {
  window.clearTimeout(readerTimer);
  if (reader && reader.language !== language) dropReader();
  if (!reader) {
    const mine = { language, worker: startReader(language) };
    reader = mine;
    // A failed start must not be handed out again on the next try.
    mine.worker.catch(() => {
      if (reader === mine) reader = null;
    });
  }
  return reader.worker;
}

/** Stops the page being read now, not only the ones after it. */
export function cancelOcr(): void {
  stopReading?.(new OcrCancelled());
}

interface ReadParams {
  pdfDoc: PDFDocumentProxy;
  pdfFingerprint: string;
  pageNumber: number;
  language: OcrLanguagePack;
  forced: boolean;
  onProgress?: (pct: number) => void;
}

type Box = { x0: number; y0: number; x1: number; y1: number };
interface FoundPage {
  blocks?: Array<{
    paragraphs?: Array<{
      lines?: Array<{ words?: Array<{ text?: string; confidence?: number; bbox?: Box }> }>;
    }>;
  }> | null;
}

/**
 * Reads one page on the device with Tesseract. Free, and private: the page never leaves it.
 * With `onlyIfBetter`, gives null and stores nothing when the file's own text is no worse.
 */
export async function runTesseractOcrOnPage(params: {
  onlyIfBetter?: false;
} & ReadParams): Promise<StoredOcrPage>;
export async function runTesseractOcrOnPage(params: {
  onlyIfBetter?: boolean;
} & ReadParams): Promise<StoredOcrPage | null>;
export async function runTesseractOcrOnPage(params: { onlyIfBetter?: boolean } & ReadParams): Promise<StoredOcrPage | null> {
  const { pdfDoc, pdfFingerprint, pageNumber, language, forced, onProgress } = params;
  let canvas: HTMLCanvasElement | null = null;
  const stopped = new Promise<never>((_, reject) => {
    stopReading = reject;
  });
  stopped.catch(() => undefined);
  const orStopped = <T,>(work: Promise<T>) => Promise.race([work, stopped]);

  try {
    onProgress?.(5);
    canvas = await orStopped(renderPageForOcr(pdfDoc, pageNumber, OCR_WIDTH, OCR_LONGEST));
    flattenBackground(canvas);
    const { width, height } = canvas;
    // A photo of an open book is curved. Any other scan is flat, and at most leans as a whole.
    const bend = findBend(canvas);
    const tilt = bend ? 0 : findTilt(canvas);
    canvas = bend ? flattenLines(canvas, bend) : levelPage(canvas, tilt);
    const placeOf = (x: number, y: number) =>
      bend ? { x, y: bend.rowOnPage(x, y) } : untilt(x, y, tilt, width, height);
    onProgress?.(18);

    const worker = await orStopped(getReader(language));
    onReading = (part) => onProgress?.(Math.min(96, Math.round(25 + part * 70)));
    const result = await orStopped(worker.recognize(canvas, {}, { text: false, blocks: true }));
    const lines = linesOf(result.data as unknown as FoundPage, placeOf, width, height, bend !== null);
    if (params.onlyIfBetter && !readsBetter(textOfLines(lines), await ownPageText(pdfDoc, pageNumber))) {
      keepOwnText(pdfFingerprint, pageNumber);
      return null;
    }

    const record: StoredOcrPage = {
      id: makeOcrPageKey(pdfFingerprint, pageNumber),
      pdfFingerprint,
      pageNumber,
      text: textOfLines(lines),
      words: lines.flatMap((l) => l.words),
      source: 'tesseract',
      forced,
      language,
      createdAt: Date.now(),
    };
    await saveStoredOcrPage(record);
    markPageInOcrIndex(pdfFingerprint, pageNumber, forced);
    onProgress?.(100);
    return record;
  } catch (err) {
    dropReader();
    throw err;
  } finally {
    onReading = null;
    stopReading = null;
    if (canvas) releaseCanvas(canvas);
    if (reader) {
      window.clearTimeout(readerTimer);
      readerTimer = window.setTimeout(dropReader, READER_KEPT_MS);
    }
  }
}

function linesOf(
  found: FoundPage,
  placeOf: (x: number, y: number) => { x: number; y: number },
  width: number,
  height: number,
  curved: boolean
): OcrLine[] {
  const lines: OcrLine[] = [];
  for (const block of found.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      const start = lines.length;
      for (const line of paragraph.lines ?? []) {
        const words: OcrWordBox[] = [];
        for (const { text, confidence = 0, bbox } of line.words ?? []) {
          const word = (text ?? '').trim();
          if (!word || !bbox || isJunkWord({ text: word, confidence })) continue;
          const w = bbox.x1 - bbox.x0;
          const h = bbox.y1 - bbox.y0;
          const middle = placeOf(bbox.x0 + w / 2, bbox.y0 + h / 2);
          const x = Math.max(0, Math.min(1, (middle.x - w / 2) / width));
          const y = Math.max(0, Math.min(1, (middle.y - h / 2) / height));
          words.push({
            text: word,
            x,
            y,
            width: Math.max(0.002, Math.min(1 - x, w / width)),
            height: Math.max(0.004, Math.min(1 - y, h / height)),
            confidence,
            ...(curved ? { flatY: bbox.y0 / height } : {}),
          });
        }
        if (words.length) lines.push({ words, endsParagraph: false });
      }
      if (lines.length > start) lines[lines.length - 1].endsParagraph = true;
    }
  }
  return lines;
}

/** A sharp picture of part of a page, for a model that can see. */
export async function pictureOfPart(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  part: { x: number; y: number; width: number; height: number }
): Promise<string> {
  const page = await renderPageForOcr(pdfDoc, pageNumber, 2000, 3000);
  const canvas = document.createElement('canvas');
  const margin = 0.012;
  const x = Math.max(0, part.x - margin) * page.width;
  const y = Math.max(0, part.y - margin) * page.height;
  canvas.width = Math.max(1, Math.round(Math.min(page.width, (part.x + part.width + margin) * page.width) - x));
  canvas.height = Math.max(1, Math.round(Math.min(page.height, (part.y + part.height + margin) * page.height) - y));
  canvas.getContext('2d')?.drawImage(page, -x, -y);
  const url = canvas.toDataURL('image/jpeg', 0.88);
  releaseCanvas(page);
  releaseCanvas(canvas);
  return url;
}

const VISION_INSTRUCTION = `Transcribe this scanned book page exactly as printed.
- Follow the reading order: finish one column, top to bottom, before starting the next. Put a side box or a caption after the paragraph it stands beside.
- Copy every word, number, unit and symbol as it stands (Greek letters, arrows, ≤ ≥ ±, subscripts). Do not correct, shorten, explain or add anything.
- Use Markdown: # for headings, lists for bullets, tables for tables, **bold** where the print is bold. Join words that were split at the end of a line.
- For a figure, give only its caption and the labels printed in it.
- Leave out running headers, footers and page numbers.
- Write [unclear] in place of anything you cannot read. Never guess a drug name, a dose or a number.
Reply with the transcription alone: no introduction, and no code fence around it.`;

/**
 * Has the reader's own Vision model read the page. The words keep the places Tesseract found, so
 * they can still be selected, and take over the model's spelling.
 */
export async function enhancePageTextWithVision(params: {
  pdfDoc: PDFDocumentProxy;
  pdfFingerprint: string;
  pageNumber: number;
  settings: AppSettings;
  forced: boolean;
  /** The page has no words of its own to select, so Tesseract finds them first. */
  findWords: boolean;
  /** Without a model that can see, the words read on the device are corrected instead. */
  canSeePictures: boolean;
  fixText: (text: string) => Promise<string>;
  signal?: AbortSignal;
}): Promise<StoredOcrPage> {
  const { pdfDoc, pdfFingerprint, pageNumber, settings, forced, findWords, canSeePictures, fixText, signal } = params;
  let existing = await getStoredOcrPage(pdfFingerprint, pageNumber);
  if ((findWords || !canSeePictures) && !existing?.words.length) {
    const language = settings.preferences.ocr.languagePack;
    existing = await runTesseractOcrOnPage({ pdfDoc, pdfFingerprint, pageNumber, language, forced }).catch(
      (err) => {
        if (err instanceof OcrCancelled) throw err;
        // The model can still read the page when Tesseract could not be loaded.
        return undefined;
      }
    );
  }
  signal?.throwIfAborted();

  let text: string;
  if (canSeePictures) {
    const canvas = await renderPageForOcr(pdfDoc, pageNumber, 1700, 2400);
    const imageDataUrl = canvas.toDataURL('image/jpeg', 0.9);
    releaseCanvas(canvas);
    const answer = await runVisionOcrRequest({ settings, imageDataUrl, instruction: VISION_INSTRUCTION, signal });
    text = unfence(answer.text);
  } else {
    if (!existing?.text.trim()) throw new Error('No words were found on this page, so there is nothing to correct.');
    text = await fixText(existing.text);
  }
  if (!text) throw new Error('The AI returned no text for this page. Nothing was changed.');
  if (existing && existing.text.length > 300 && text.length < existing.text.length * 0.4) {
    throw new Error('The AI sent back only part of the page. Nothing was changed.');
  }

  const record: StoredOcrPage = {
    id: makeOcrPageKey(pdfFingerprint, pageNumber),
    pdfFingerprint,
    pageNumber,
    text,
    words: alignWordsToText(existing?.words ?? [], text),
    source: 'vision',
    forced,
    language: settings.preferences.ocr.languagePack,
    createdAt: Date.now(),
  };
  await saveStoredOcrPage(record);
  markPageInOcrIndex(pdfFingerprint, pageNumber, forced);
  return record;
}

/**
 * True when one picture fills most of the page. A scan often carries a line of real text as well,
 * such as a stamp from the scanner, and would otherwise pass for a readable page.
 */
export async function isMostlyPicture(pdfDoc: PDFDocumentProxy, pageNumber: number): Promise<boolean> {
  const page = await pdfDoc.getPage(pageNumber);
  const { OPS } = pdfjsLib;
  const { fnArray, argsArray } = await page.getOperatorList();
  const [x0, y0, x1, y1] = page.view;
  const whole = Math.abs((x1 - x0) * (y1 - y0));
  // The area a picture is drawn at is the size of the unit square after all scaling so far.
  let area = 1;
  // Some scanners cut a page into strips.
  let covered = 0;
  const kept: number[] = [];
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    if (fn === OPS.save) kept.push(area);
    else if (fn === OPS.paintFormXObjectBegin) {
      kept.push(area);
      const matrix = argsArray[i]?.[0] as number[] | null;
      if (matrix) area *= Math.abs(matrix[0] * matrix[3] - matrix[1] * matrix[2]);
    }
    else if (fn === OPS.restore || fn === OPS.paintFormXObjectEnd) area = kept.pop() ?? 1;
    else if (fn === OPS.transform) {
      const [a, b, c, d] = argsArray[i] as number[];
      area *= Math.abs(a * d - b * c);
    } else if (fn === OPS.paintImageXObject || fn === OPS.paintInlineImageXObject || fn === OPS.paintImageMaskXObject) {
      covered += area;
      if (covered >= whole * 0.6) return true;
    }
  }
  return false;
}
