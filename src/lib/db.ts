import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { InkStroke } from './ink';
import { exportBookNotes, importBookNotes } from './bookNoteStore';
import type { BookNote } from './bookNotes';
import { exportInk, importInk } from './inkStore';
import { mergeNotes, sameNotes } from './notes';
import type {
  ChatMessage,
  ChatMessageVersion,
  HighlightThread,
  ImportSummary,
  LocalUsageRecord,
  SavedPdfSummary,
  SideQuestionThread,
  StoredImageRecord,
  StoredOcrPage,
  StoredPdfRecord,
  StoredPresetConfig,
  StudyMode,
} from '../types';

const DB_NAME = 'pdf-study-reader-db';
const DB_VERSION = 5;
const LAST_OPENED_PDF_KEY = 'marginmd_last_opened_pdf_fingerprint_v1';
const STORAGE_SYNC_CHANNEL_NAME = 'marginmd-storage-sync';
const TAB_INSTANCE_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export type StorageSyncDomain =
  | 'threads'
  | 'pdfs'
  | 'modes'
  | 'presets'
  | 'side_questions'
  | 'ocr_pages'
  | 'images';

export interface StorageSyncEvent {
  domain: StorageSyncDomain;
  action: 'upsert' | 'delete' | 'bulk';
  key?: string;
  pdfFingerprint?: string;
  senderId: string;
  timestamp: number;
}

interface StudyReaderDB extends DBSchema {
  threads: {
    key: string;
    value: HighlightThread;
    indexes: {
      'by-pdf': string;
      'by-pdf-page': [string, number];
      'by-updated': number;
    };
  };
  pdfs: {
    key: string;
    value: StoredPdfRecord;
    indexes: {
      'by-last-opened': number;
    };
  };
  modes: {
    key: string;
    value: StudyMode;
    indexes: {
      'by-updated': number;
    };
  };
  presets: {
    key: string;
    value: StoredPresetConfig;
    indexes: {
      'by-order': number;
      'by-updated': number;
    };
  };
  side_questions: {
    key: string;
    value: SideQuestionThread;
    indexes: {
      'by-parent-thread': string;
      'by-parent-message': string;
      'by-pdf': string;
      'by-updated': number;
    };
  };
  ocr_pages: {
    key: string;
    value: StoredOcrPage;
    indexes: {
      'by-pdf': string;
    };
  };
  api_usage: {
    key: string;
    value: LocalUsageRecord;
    indexes: {
      'by-provider': string;
    };
  };
  images: {
    key: string;
    value: StoredImageRecord;
    indexes: {
      'by-pdf': string;
      'by-thread': string;
    };
  };
}

let dbPromise: Promise<IDBPDatabase<StudyReaderDB>> | null = null;
let activeDbInstance: IDBPDatabase<StudyReaderDB> | null = null;
let storagePersistRequested = false;
let syncChannel: BroadcastChannel | null = null;

function getSyncChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  if (!syncChannel) {
    try {
      syncChannel = new BroadcastChannel(STORAGE_SYNC_CHANNEL_NAME);
    } catch {
      return null;
    }
  }
  return syncChannel;
}

const sideQuestionListeners = new Set<() => void>();

/** Runs after any side question is saved, merged or deleted, in this tab or another. */
export function subscribeSideQuestions(listener: () => void): () => void {
  sideQuestionListeners.add(listener);
  const stop = subscribeStorageSync((evt) => {
    if (evt.domain === 'side_questions') listener();
  });
  return () => {
    sideQuestionListeners.delete(listener);
    stop();
  };
}

function broadcastStorageChange(
  domain: StorageSyncDomain,
  action: 'upsert' | 'delete' | 'bulk',
  extra?: { key?: string; pdfFingerprint?: string }
): void {
  if (domain === 'side_questions') sideQuestionListeners.forEach((listener) => listener());
  const ch = getSyncChannel();
  if (!ch) return;
  const evt: StorageSyncEvent = {
    domain,
    action,
    key: extra?.key,
    pdfFingerprint: extra?.pdfFingerprint,
    senderId: TAB_INSTANCE_ID,
    timestamp: Date.now(),
  };
  try {
    ch.postMessage(evt);
  } catch {
    // Ignore detached channel errors
  }
}

/**
 * Subscribes to same-origin `BroadcastChannel("marginmd-storage-sync")` events
 * from other open MarginMD tabs so deletes/updates stay synchronized.
 */
export function subscribeStorageSync(listener: (event: StorageSyncEvent) => void): () => void {
  const ch = getSyncChannel();
  if (!ch) return () => {};
  const handler = (msg: MessageEvent) => {
    const data = msg.data as StorageSyncEvent | undefined;
    if (!data || typeof data !== 'object' || data.senderId === TAB_INSTANCE_ID) return;
    listener(data);
  };
  ch.addEventListener('message', handler);
  return () => {
    ch.removeEventListener('message', handler);
  };
}

function resetDbHandle(closeExisting = true): void {
  const prev = activeDbInstance;
  activeDbInstance = null;
  dbPromise = null;
  if (closeExisting && prev) {
    try {
      prev.close();
    } catch {
      // Ignore already-closed handle errors
    }
  }
}

function getErrorInfo(err: unknown): { name: string; message: string } {
  if (err && typeof err === 'object') {
    const e = err as { name?: unknown; message?: unknown };
    return {
      name: typeof e.name === 'string' ? e.name : 'Error',
      message: typeof e.message === 'string' ? e.message : String(err),
    };
  }
  return { name: 'Error', message: String(err) };
}

function isRetryableIdbError(err: unknown): boolean {
  const { name, message } = getErrorInfo(err);
  if (
    name === 'UnknownError' ||
    name === 'InvalidStateError' ||
    name === 'TransactionInactiveError' ||
    // What `idb` reports when Safari ends a transaction without giving a reason
    name === 'AbortError'
  ) {
    return true;
  }
  const lower = message.toLowerCase();
  return (
    lower.includes('failed to delete record from object store') ||
    lower.includes('database connection is closing') ||
    lower.includes('connection was closed') ||
    lower.includes('transaction is not active') ||
    lower.includes('version change')
  );
}

function getDb(): Promise<IDBPDatabase<StudyReaderDB>> {
  if (!dbPromise) {
    const opened = openDB<StudyReaderDB>(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('threads')) {
          const store = db.createObjectStore('threads', { keyPath: 'id' });
          store.createIndex('by-pdf', 'pdfFingerprint');
          store.createIndex('by-pdf-page', ['pdfFingerprint', 'pageNumber']);
          store.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('pdfs')) {
          const pdfStore = db.createObjectStore('pdfs', { keyPath: 'pdfFingerprint' });
          pdfStore.createIndex('by-last-opened', 'lastOpenedAt');
        }
        if (!db.objectStoreNames.contains('modes')) {
          const modeStore = db.createObjectStore('modes', { keyPath: 'id' });
          modeStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('presets')) {
          const presetStore = db.createObjectStore('presets', { keyPath: 'id' });
          presetStore.createIndex('by-order', 'order');
          presetStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('side_questions')) {
          const sqStore = db.createObjectStore('side_questions', { keyPath: 'id' });
          sqStore.createIndex('by-parent-thread', 'parentThreadId');
          sqStore.createIndex('by-parent-message', 'parentMessageId');
          sqStore.createIndex('by-pdf', 'pdfFingerprint');
          sqStore.createIndex('by-updated', 'updatedAt');
        }
        if (!db.objectStoreNames.contains('ocr_pages')) {
          const ocrStore = db.createObjectStore('ocr_pages', { keyPath: 'id' });
          ocrStore.createIndex('by-pdf', 'pdfFingerprint');
        }
        if (!db.objectStoreNames.contains('api_usage')) {
          const usageStore = db.createObjectStore('api_usage', { keyPath: 'key' });
          usageStore.createIndex('by-provider', 'providerId');
        }
        if (!db.objectStoreNames.contains('images')) {
          const imgStore = db.createObjectStore('images', { keyPath: 'id' });
          imgStore.createIndex('by-pdf', 'pdfFingerprint');
          imgStore.createIndex('by-thread', 'threadId');
        }
      },
      blocking() {
        // Newer tab requested a version upgrade: close immediately so it isn't blocked
        resetDbHandle(true);
      },
      terminated() {
        // iPad Safari / WebKit abnormally closed the IDB connection in background
        resetDbHandle(false);
      },
    })
      .then((db) => {
        activeDbInstance = db;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {
            // Ignore
          }
          if (activeDbInstance === db) {
            activeDbInstance = null;
          }
          dbPromise = null;
        };
        db.onclose = () => {
          if (activeDbInstance === db) {
            activeDbInstance = null;
          }
          dbPromise = null;
        };
        return db;
      })
      .catch((err) => {
        resetDbHandle(false);
        throw err;
      });

    dbPromise = opened;
  }
  return dbPromise;
}

/** Waits before each new try, in milliseconds */
const RETRY_AFTER = [50, 400, 1500];

/**
 * Executes an IndexedDB operation, and tries again on a fresh connection when stale WebKit/Safari
 * connections or multi-tab version changes get in the way.
 */
async function withDbRetry<T>(
  opName: string,
  storeName: string,
  fn: (db: IDBPDatabase<StudyReaderDB>) => Promise<T>
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const used = getDb();
    try {
      return await fn(await used);
    } catch (err) {
      const { name, message } = getErrorInfo(err);
      if (!isRetryableIdbError(err) || attempt === RETRY_AFTER.length) {
        console.error(`[MarginMD IDB] ${opName} failed on "${storeName}" (${name}): ${message}`);
        throw err;
      }
      console.warn(`[MarginMD IDB] ${opName} on "${storeName}" hit ${name}: ${message}. Trying again…`);
      // Another operation may have opened a new connection by now
      if (dbPromise === used) resetDbHandle(true);
      await new Promise((resolve) => window.setTimeout(resolve, RETRY_AFTER[attempt]));
    }
  }
}

/** When a write fails its own error is thrown. Without this, `idb` also reports a bare "AbortError" as not handled. */
function writing<T extends { done: Promise<void> }>(tx: T): T {
  tx.done.catch(() => {});
  return tx;
}

function assertValidKey(key: string, storeName: string, opName: string): string {
  const clean = typeof key === 'string' ? key.trim() : '';
  if (!clean) {
    const err = new Error(`Invalid empty key for ${opName} on store "${storeName}".`);
    console.error(`[MarginMD IDB] ${opName} on "${storeName}": ${err.message}`);
    throw err;
  }
  return key;
}

/**
 * Silently asks the browser for persistent storage on first PDF save
 * so cached medical textbooks are less likely to be evicted under storage pressure.
 */
function requestPersistentStorageSilently(): void {
  if (storagePersistRequested) return;
  storagePersistRequested = true;
  try {
    void navigator.storage?.persist?.().catch(() => {
      // Ignore browser rejections or unsupported environments silently
    });
  } catch {
    // Ignore silently
  }
}

function isQuotaExceededError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; code?: number; message?: string };
  if (
    e.name === 'QuotaExceededError' ||
    e.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    e.code === 22 ||
    e.code === 1014
  ) {
    return true;
  }
  return typeof e.message === 'string' && e.message.toLowerCase().includes('quota');
}

export function getLastOpenedPdfFingerprint(): string | null {
  try {
    const val = localStorage.getItem(LAST_OPENED_PDF_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setLastOpenedPdfFingerprint(fingerprint: string | null): void {
  try {
    if (fingerprint) {
      localStorage.setItem(LAST_OPENED_PDF_KEY, fingerprint);
    } else {
      localStorage.removeItem(LAST_OPENED_PDF_KEY);
    }
  } catch {
    // Ignore localStorage quota/privacy mode errors
  }
}

/**
 * Everything about a saved PDF but its bytes. It is kept outside the PDF's record, because changing one field there
 * makes the browser write the whole book again, and reading one loads it. The record's own fields are only the first
 * values, or those of an older version of the app.
 */
type PdfFacts = Omit<StoredPdfRecord, 'blob'>;
const factsKey = (pdfFingerprint: string) => `marginmd.pdf.${pdfFingerprint}`;

function readFacts(pdfFingerprint: string): Partial<PdfFacts> {
  try {
    const facts: unknown = JSON.parse(localStorage.getItem(factsKey(pdfFingerprint)) ?? '{}');
    return facts && typeof facts === 'object' ? facts : {};
  } catch {
    return {};
  }
}

function writeFacts(pdfFingerprint: string, facts: Partial<PdfFacts>): void {
  try {
    localStorage.setItem(factsKey(pdfFingerprint), JSON.stringify({ ...readFacts(pdfFingerprint), ...facts }));
  } catch {
    // Only the reading position is lost
  }
}

const isComplete = (facts: Partial<PdfFacts>): facts is PdfFacts =>
  typeof facts.pdfFingerprint === 'string' && typeof facts.name === 'string' &&
  [facts.size, facts.lastPage, facts.lastOpenedAt, facts.createdAt].every(Number.isFinite);

const factsOf = ({ blob: _blob, ...facts }: StoredPdfRecord): PdfFacts => facts;

export type SavePdfResult =
  | { saved: true }
  | { saved: false; quotaExceeded: boolean; message: string };

export async function savePdfRecord(record: StoredPdfRecord): Promise<SavePdfResult> {
  requestPersistentStorageSilently();
  try {
    await withDbRetry('put', 'pdfs', async (db) => {
      // The fingerprint comes from the bytes, so a book that is there needs no second copy
      if ((await db.getKey('pdfs', record.pdfFingerprint)) !== undefined) return;
      const tx = writing(db.transaction('pdfs', 'readwrite'));
      await tx.store.put(record);
      await tx.done;
    });
    writeFacts(record.pdfFingerprint, factsOf(record));
    broadcastStorageChange('pdfs', 'upsert', {
      key: record.pdfFingerprint,
      pdfFingerprint: record.pdfFingerprint,
    });
    return { saved: true };
  } catch (err) {
    const quotaExceeded = isQuotaExceededError(err);
    const message =
      err instanceof Error ? err.message : 'Unable to store PDF in browser IndexedDB.';
    return { saved: false, quotaExceeded, message };
  }
}

export async function getStoredPdf(pdfFingerprint: string): Promise<StoredPdfRecord | undefined> {
  if (!pdfFingerprint) return undefined;
  const record = await withDbRetry('get', 'pdfs', (db) => db.get('pdfs', pdfFingerprint));
  return record && { ...record, ...readFacts(pdfFingerprint) };
}

/** The page, zoom and name of a saved book, without reading the whole book into memory. */
export async function getStoredPdfFacts(pdfFingerprint: string): Promise<PdfFacts | undefined> {
  if (!pdfFingerprint) return undefined;
  if ((await withDbRetry('getKey', 'pdfs', (db) => db.getKey('pdfs', pdfFingerprint))) === undefined) return undefined;
  const facts = readFacts(pdfFingerprint);
  if (isComplete(facts)) return facts;
  const record = await getStoredPdf(pdfFingerprint);
  return record && factsOf(record);
}

export function updatePdfReadingState(
  pdfFingerprint: string,
  updates: {
    lastPage?: number;
    pageAt?: number;
    lastSpot?: { page: number; y: number };
    lastZoom?: number | null;
    lastModeId?: string;
    lastOpenedAt?: number;
  }
): void {
  if (!pdfFingerprint) return;
  writeFacts(pdfFingerprint, Object.fromEntries(Object.entries(updates).filter(([, value]) => value !== undefined)));
}

export async function listSavedPdfs(): Promise<SavedPdfSummary[]> {
  return withDbRetry('listSavedPdfs', 'pdfs+threads', async (db) => {
    const tx = db.transaction('threads', 'readonly');

    const threadCounts = new Map<string, number>();
    let threadCursor = await tx.objectStore('threads').index('by-pdf').openKeyCursor();
    while (threadCursor) {
      const fp = threadCursor.key;
      threadCounts.set(fp, (threadCounts.get(fp) ?? 0) + 1);
      threadCursor = await threadCursor.continue();
    }

    await tx.done;

    const summaries: SavedPdfSummary[] = [];
    for (const fp of await db.getAllKeys('pdfs')) {
      let facts = readFacts(fp);
      if (!isComplete(facts)) {
        const record = await db.get('pdfs', fp);
        if (!record) continue;
        facts = { ...factsOf(record), ...facts };
        writeFacts(fp, facts);
      }
      summaries.push({ ...(facts as PdfFacts), threadCount: threadCounts.get(fp) ?? 0 });
    }
    return summaries.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  });
}

export async function deleteStoredPdf(
  pdfFingerprint: string,
  options?: { deleteThreads?: boolean }
): Promise<void> {
  const validFp = assertValidKey(pdfFingerprint, 'pdfs', 'deleteStoredPdf');
  const stores: Array<'pdfs' | 'threads' | 'side_questions' | 'ocr_pages'> = options?.deleteThreads
    ? ['pdfs', 'threads', 'side_questions', 'ocr_pages']
    : ['pdfs', 'ocr_pages'];

  await withDbRetry('deleteStoredPdf', stores.join('+'), async (db) => {
    const tx = writing(db.transaction(stores, 'readwrite'));
    await tx.objectStore('pdfs').delete(validFp);

    // Clean local OCR cache for deleted PDF
    const ocrIdx = tx.objectStore('ocr_pages').index('by-pdf');
    let ocrCursor = await ocrIdx.openCursor(validFp);
    while (ocrCursor) {
      await ocrCursor.delete();
      ocrCursor = await ocrCursor.continue();
    }

    if (options?.deleteThreads) {
      const idx = tx.objectStore('threads').index('by-pdf');
      let cursor = await idx.openCursor(validFp);
      while (cursor) {
        await cursor.delete();
        cursor = await cursor.continue();
      }
      const sqIdx = tx.objectStore('side_questions').index('by-pdf');
      let sqCursor = await sqIdx.openCursor(validFp);
      while (sqCursor) {
        await sqCursor.delete();
        sqCursor = await sqCursor.continue();
      }
    }

    await tx.done;
  });

  try {
    localStorage.removeItem(factsKey(validFp));
  } catch {
    // Harmless when it stays
  }
  if (getLastOpenedPdfFingerprint() === validFp) {
    setLastOpenedPdfFingerprint(null);
  }
  broadcastStorageChange('pdfs', 'delete', { key: validFp, pdfFingerprint: validFp });
  if (options?.deleteThreads) {
    broadcastStorageChange('threads', 'bulk', { pdfFingerprint: validFp });
    broadcastStorageChange('side_questions', 'bulk', { pdfFingerprint: validFp });
  }
}

export async function getThreadsForPdf(pdfFingerprint: string): Promise<HighlightThread[]> {
  if (!pdfFingerprint) return [];
  const threads = await withDbRetry('getAllFromIndex', 'threads', (db) =>
    db.getAllFromIndex('threads', 'by-pdf', pdfFingerprint)
  );
  return threads.sort((a, b) => a.pageNumber - b.pageNumber || a.createdAt - b.createdAt);
}

export async function getAllThreads(): Promise<HighlightThread[]> {
  const threads = await withDbRetry('getAll', 'threads', (db) => db.getAll('threads'));
  return threads.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getThread(id: string): Promise<HighlightThread | undefined> {
  if (!id) return undefined;
  return withDbRetry('get', 'threads', (db) => db.get('threads', id));
}

export async function saveThread(thread: HighlightThread): Promise<void> {
  assertValidKey(thread.id, 'threads', 'saveThread');
  await withDbRetry('put', 'threads', async (db) => {
    const tx = writing(db.transaction('threads', 'readwrite'));
    await tx.store.put(thread);
    await tx.done;
  });
  broadcastStorageChange('threads', 'upsert', {
    key: thread.id,
    pdfFingerprint: thread.pdfFingerprint,
  });
}

export async function deleteThread(id: string): Promise<void> {
  const validId = assertValidKey(id, 'threads', 'deleteThread');
  await withDbRetry('delete', 'threads+images', async (db) => {
    const tx = writing(db.transaction(['threads', 'images'], 'readwrite'));
    await tx.objectStore('threads').delete(validId);
    const imgIdx = tx.objectStore('images').index('by-thread');
    let cursor = await imgIdx.openCursor(validId);
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  });
  broadcastStorageChange('threads', 'delete', { key: validId });
}

export async function saveAllThreads(threads: HighlightThread[]): Promise<void> {
  if (threads.length === 0) return;
  await withDbRetry('putAll', 'threads', async (db) => {
    const tx = writing(db.transaction('threads', 'readwrite'));
    for (const t of threads) {
      if (t.id) await tx.store.put(t);
    }
    await tx.done;
  });
  broadcastStorageChange('threads', 'bulk');
}

export interface BackupPayload {
  version: 1;
  app: 'pdf-study-reader';
  exportedAt: string;
  threads: HighlightThread[];
  sideQuestions?: SideQuestionThread[];
  ink?: InkStroke[];
  bookNotes?: BookNote[];
  /** How answers were set up at the time, only for reading. Loading a backup leaves the settings alone. */
  answerSettings?: unknown;
}

/**
 * Exports ONLY highlight threads, chats, notes and drawings (never PDF binaries) so backups stay tiny and portable.
 */
export async function exportAllThreadsJson(answerSettings?: unknown): Promise<string> {
  const [threads, sideQuestions, ink, bookNotes] = await Promise.all([
    getAllThreads(), getAllSideQuestions(), exportInk(), exportBookNotes(),
  ]);
  const payload: BackupPayload = {
    version: 1,
    app: 'pdf-study-reader',
    exportedAt: new Date().toISOString(),
    threads,
    ...(sideQuestions.length > 0 ? { sideQuestions } : {}),
    ...(ink.length > 0 ? { ink } : {}),
    ...(bookNotes.length > 0 ? { bookNotes } : {}),
    ...(answerSettings ? { answerSettings } : {}),
  };
  return JSON.stringify(payload, null, 2);
}

function isValidThread(candidate: unknown): candidate is HighlightThread {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Record<string, unknown>;
  return (
    typeof obj.id === 'string' &&
    obj.id.length > 0 &&
    typeof obj.pdfFingerprint === 'string' &&
    obj.pdfFingerprint.length > 0 &&
    typeof obj.pageNumber === 'number' &&
    (obj.type === 'text' || obj.type === 'box') &&
    Array.isArray(obj.messages)
  );
}

function mergeMessage(prev: ChatMessage, incoming: ChatMessage): { message: ChatMessage; changed: boolean } {
  const res = mergeMessageVersions(prev, incoming);
  const fold = (incoming.fold?.at ?? 0) > (prev.fold?.at ?? 0) ? incoming.fold : prev.fold;
  const carry = (incoming.carry?.at ?? 0) > (prev.carry?.at ?? 0) ? incoming.carry : prev.carry;
  return {
    message: res.message.fold === fold && res.message.carry === carry ? res.message : { ...res.message, fold, carry },
    changed: res.changed || fold !== prev.fold || carry !== prev.carry,
  };
}

function mergeMessageVersions(
  prev: ChatMessage,
  incoming: ChatMessage
): { message: ChatMessage; changed: boolean } {
  const prevUpdated = prev.versionUpdatedAt ?? prev.timestamp;
  const incUpdated = incoming.versionUpdatedAt ?? incoming.timestamp;

  // If one side explicitly updated/pruned versions more recently, honor its version list and active index
  const prevHasVersions = Array.isArray(prev.versions) && prev.versions.length > 0;
  const incHasVersions = Array.isArray(incoming.versions) && incoming.versions.length > 0;

  if (!prevHasVersions && !incHasVersions) {
    if (incoming.timestamp > prev.timestamp && incoming.text !== prev.text) {
      return { message: incoming, changed: true };
    }
    return { message: prev, changed: false };
  }

  if (incUpdated > prevUpdated) {
    return { message: incoming, changed: true };
  }
  if (prevUpdated > incUpdated) {
    return { message: prev, changed: false };
  }

  // Same timestamp: union versions cleanly by version id
  const byVerId = new Map<string, ChatMessageVersion>();
  for (const v of prev.versions ?? []) byVerId.set(v.id, v);
  let added = false;
  for (const v of incoming.versions ?? []) {
    if (!byVerId.has(v.id)) {
      byVerId.set(v.id, v);
      added = true;
    }
  }
  if (!added) return { message: prev, changed: false };
  const mergedVersions = Array.from(byVerId.values()).sort((a, b) => a.createdAt - b.createdAt);
  return {
    message: {
      ...prev,
      versions: mergedVersions,
      activeVersionIndex: Math.min(prev.activeVersionIndex ?? 0, mergedVersions.length - 1),
    },
    changed: true,
  };
}

export function mergeThreadMessages(
  existing: ChatMessage[],
  incoming: ChatMessage[],
  deletedIds?: ReadonlySet<string>
): { merged: ChatMessage[]; changed: boolean } {
  const byId = new Map<string, ChatMessage>();
  let changed = false;

  for (const m of existing) {
    if (deletedIds?.has(m.id)) {
      changed = true;
      continue;
    }
    byId.set(m.id, m);
  }
  for (const m of incoming) {
    if (!m || typeof m.id !== 'string' || typeof m.text !== 'string') continue;
    if (deletedIds?.has(m.id)) continue;
    const prev = byId.get(m.id);
    if (!prev) {
      byId.set(m.id, m);
      changed = true;
    } else {
      const res = mergeMessage(prev, m);
      if (res.changed) {
        byId.set(m.id, res.message);
        changed = true;
      }
    }
  }
  const merged = Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp);
  return { merged, changed };
}

/**
 * Merges a single incoming HighlightThread into IndexedDB without losing messages,
 * while respecting per-message deletion tombstones (`deletedMessageIds`) so deleted
 * messages never resurrect on reload or cross-device sync.
 */
export async function mergeIncomingThread(incoming: HighlightThread): Promise<{
  thread: HighlightThread;
  localChanged: boolean;
  remoteMissingData: boolean;
}> {
  const res = await withDbRetry('mergeIncomingThread', 'threads', async (db) => {
    const existing = await db.get('threads', incoming.id);

    if (!existing) {
      const deletedSet = new Set(
        Array.isArray(incoming.deletedMessageIds) ? incoming.deletedMessageIds : []
      );
      const filteredMessages = (Array.isArray(incoming.messages) ? incoming.messages : []).filter(
        (m) => !deletedSet.has(m.id)
      );
      const normalized: HighlightThread = {
        ...incoming,
        rects: Array.isArray(incoming.rects) ? incoming.rects : [],
        box: incoming.box ?? null,
        selectedText: typeof incoming.selectedText === 'string' ? incoming.selectedText : '',
        cropDataUrl: typeof incoming.cropDataUrl === 'string' ? incoming.cropDataUrl : null,
        cropImageId: incoming.cropImageId ?? null,
        cropImageUrl: incoming.cropImageUrl ?? null,
        createdAt: typeof incoming.createdAt === 'number' ? incoming.createdAt : Date.now(),
        updatedAt: typeof incoming.updatedAt === 'number' ? incoming.updatedAt : Date.now(),
        messages: filteredMessages,
        ...(deletedSet.size > 0 ? { deletedMessageIds: Array.from(deletedSet) } : {}),
      };
      const tx = writing(db.transaction('threads', 'readwrite'));
      await tx.store.put(normalized);
      await tx.done;
      return { thread: normalized, localChanged: true, remoteMissingData: false };
    }

    const localDeleted = new Set(
      Array.isArray(existing.deletedMessageIds) ? existing.deletedMessageIds : []
    );
    const incomingDeleted = new Set(
      Array.isArray(incoming.deletedMessageIds) ? incoming.deletedMessageIds : []
    );

    const incomingIsNewer = (incoming.updatedAt || 0) > existing.updatedAt;
    const effectiveDeleted = new Set<string>([...localDeleted, ...incomingDeleted]);
    if (incomingIsNewer) {
      for (const m of incoming.messages ?? []) {
        if (!incomingDeleted.has(m.id)) effectiveDeleted.delete(m.id);
      }
    } else {
      for (const m of existing.messages ?? []) {
        if (!localDeleted.has(m.id)) effectiveDeleted.delete(m.id);
      }
    }

    const { merged: mergedMessages, changed: messagesChanged } = mergeThreadMessages(
      existing.messages,
      Array.isArray(incoming.messages) ? incoming.messages : [],
      effectiveDeleted
    );
    const incomingMsgIds = new Set(
      (incoming.messages ?? []).filter((m) => !effectiveDeleted.has(m.id)).map((m) => m.id)
    );
    const localHasExtraMsgs = mergedMessages.some((m) => !incomingMsgIds.has(m.id));
    const localHasExtraDeletes = Array.from(effectiveDeleted).some((id) => !incomingDeleted.has(id));
    const incomingAddedDeletes = Array.from(effectiveDeleted).some((id) => !localDeleted.has(id));
    const newerUpdatedAt = Math.max(existing.updatedAt, incoming.updatedAt || 0);

    const localHidden = Boolean(existing.isHidden);
    const incomingHidden = Boolean(incoming.isHidden);
    const resolvedHidden = incomingIsNewer ? incomingHidden : localHidden;
    const hiddenChangedLocally = resolvedHidden !== localHidden;
    const hiddenChangedRemotely = resolvedHidden !== incomingHidden;

    const localExtraAreas = Array.isArray(existing.extraAreas) ? existing.extraAreas : [];
    const incomingExtraAreas = Array.isArray(incoming.extraAreas) ? incoming.extraAreas : [];
    const resolvedExtraAreas = incomingIsNewer ? incomingExtraAreas : localExtraAreas;
    const localExtraKey = JSON.stringify(localExtraAreas.map((a) => `${a.id}:${a.cropImageUrl ?? ''}`));
    const incomingExtraKey = JSON.stringify(incomingExtraAreas.map((a) => `${a.id}:${a.cropImageUrl ?? ''}`));
    const resolvedExtraKey = JSON.stringify(resolvedExtraAreas.map((a) => `${a.id}:${a.cropImageUrl ?? ''}`));
    const extraAreasChangedLocally = resolvedExtraKey !== localExtraKey;
    const extraAreasChangedRemotely = resolvedExtraKey !== incomingExtraKey;

    const resolvedSelectedText = incomingIsNewer
      ? incoming.selectedText || existing.selectedText || ''
      : existing.selectedText || incoming.selectedText || '';
    const resolvedRawSelectedText =
      (incomingIsNewer ? incoming.rawSelectedText : existing.rawSelectedText) ??
      existing.rawSelectedText ??
      incoming.rawSelectedText;
    const resolvedUseRawExcerpt = incomingIsNewer
      ? incoming.useRawExcerpt ?? existing.useRawExcerpt
      : existing.useRawExcerpt ?? incoming.useRawExcerpt;
    const resolvedBaseSelectedText =
      (incomingIsNewer ? incoming.baseSelectedText : existing.baseSelectedText) ??
      existing.baseSelectedText ??
      incoming.baseSelectedText;

    const mergedCropUrl = existing.cropImageUrl || incoming.cropImageUrl || null;
    const notes = mergeNotes(existing.notes, incoming.notes);
    const plain = incomingIsNewer ? incoming.plain : existing.plain;
    const mergedThread: HighlightThread = {
      ...existing,
      notes,
      // A highlight with a chat is never plain, or its conversation would be out of reach
      plain: mergedMessages.length === 0 ? plain : undefined,
      imageLibrary: incomingIsNewer
        ? incoming.imageLibrary ?? existing.imageLibrary
        : existing.imageLibrary ?? incoming.imageLibrary,
      // The eraser can change a highlight's shape, so the newest shape wins too
      ...(incomingIsNewer && Array.isArray(incoming.rects)
        ? {
            type: incoming.type ?? existing.type,
            pageNumber: incoming.pageNumber ?? existing.pageNumber,
            rects: incoming.rects,
            box: incoming.box ?? null,
            spot: incoming.spot ?? existing.spot,
          }
        : {}),
      selectedText: resolvedSelectedText,
      ...(resolvedRawSelectedText !== undefined
        ? { rawSelectedText: resolvedRawSelectedText }
        : {}),
      ...(resolvedUseRawExcerpt !== undefined
        ? { useRawExcerpt: resolvedUseRawExcerpt }
        : {}),
      ...(resolvedBaseSelectedText !== undefined
        ? { baseSelectedText: resolvedBaseSelectedText }
        : {}),
      ...(resolvedExtraAreas.length > 0
        ? { extraAreas: resolvedExtraAreas }
        : { extraAreas: undefined }),
      cropDataUrl: existing.cropDataUrl || incoming.cropDataUrl || null,
      cropImageId: existing.cropImageId || incoming.cropImageId || null,
      cropImageUrl: mergedCropUrl,
      contextSnapshot: existing.contextSnapshot ?? incoming.contextSnapshot,
      updatedAt: newerUpdatedAt,
      messages: mergedMessages,
      ...(resolvedHidden ? { isHidden: true } : { isHidden: undefined }),
      ...(effectiveDeleted.size > 0
        ? { deletedMessageIds: Array.from(effectiveDeleted) }
        : { deletedMessageIds: undefined }),
    };

    const localChanged =
      messagesChanged ||
      !sameNotes(notes, existing.notes) ||
      (!existing.imageLibrary && Boolean(incoming.imageLibrary)) ||
      incomingAddedDeletes ||
      hiddenChangedLocally ||
      extraAreasChangedLocally ||
      resolvedSelectedText !== existing.selectedText ||
      newerUpdatedAt > existing.updatedAt ||
      (!existing.cropDataUrl && Boolean(incoming.cropDataUrl)) ||
      (!existing.cropImageUrl && Boolean(incoming.cropImageUrl)) ||
      (!existing.selectedText && Boolean(incoming.selectedText)) ||
      (!existing.contextSnapshot && Boolean(incoming.contextSnapshot));

    if (localChanged) {
      const tx = writing(db.transaction('threads', 'readwrite'));
      await tx.store.put(mergedThread);
      await tx.done;
    }

    const remoteMissingData =
      localHasExtraMsgs ||
      !sameNotes(notes, incoming.notes) ||
      localHasExtraDeletes ||
      hiddenChangedRemotely ||
      extraAreasChangedRemotely ||
      resolvedSelectedText !== (incoming.selectedText || '') ||
      existing.updatedAt > (incoming.updatedAt || 0) ||
      (!incoming.cropImageUrl && Boolean(existing.cropImageUrl)) ||
      (!incoming.cropDataUrl && !incoming.cropImageUrl && Boolean(existing.cropDataUrl));

    return { thread: mergedThread, localChanged, remoteMissingData };
  });

  if (res.localChanged) {
    broadcastStorageChange('threads', 'upsert', {
      key: res.thread.id,
      pdfFingerprint: res.thread.pdfFingerprint,
    });
  }
  return res;
}

/**
 * Imports threads from a JSON backup string, deduplicating by thread.id
 * and merging newer messages without overwriting existing threads.
 */
export async function importAndMergeThreads(rawJson: string): Promise<ImportSummary> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Invalid JSON file. Please select a valid backup export.');
  }

  let incomingList: unknown[] = [];
  let incomingSideQuestions: SideQuestionThread[] = [];
  if (Array.isArray(parsed)) {
    incomingList = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as { threads?: unknown[] }).threads)
  ) {
    incomingList = (parsed as { threads: unknown[] }).threads;
    if (Array.isArray((parsed as { sideQuestions?: unknown[] }).sideQuestions)) {
      incomingSideQuestions = (parsed as { sideQuestions: SideQuestionThread[] }).sideQuestions;
    }
  } else {
    throw new Error('Unrecognized backup format. Expected a JSON file with a "threads" array.');
  }

  const validIncoming = incomingList.filter(isValidThread);
  const importedInk = await importInk((parsed as { ink?: unknown }).ink);
  const importedNotes = await importBookNotes((parsed as { bookNotes?: unknown }).bookNotes);
  if (validIncoming.length === 0 && importedInk === 0 && importedNotes === 0) {
    throw new Error('No valid highlight threads were found in this backup file.');
  }

  const summary = await withDbRetry('importAndMergeThreads', 'threads', async (db) => {
    const tx = writing(db.transaction('threads', 'readwrite'));
    const store = tx.objectStore('threads');

    let added = 0;
    let merged = 0;
    let unchanged = 0;

    for (const incoming of validIncoming) {
      const existing = await store.get(incoming.id);
      if (!existing) {
        await store.put({
          ...incoming,
          rects: Array.isArray(incoming.rects) ? incoming.rects : [],
          box: incoming.box ?? null,
          selectedText: typeof incoming.selectedText === 'string' ? incoming.selectedText : '',
          cropDataUrl: typeof incoming.cropDataUrl === 'string' ? incoming.cropDataUrl : null,
          createdAt: typeof incoming.createdAt === 'number' ? incoming.createdAt : Date.now(),
          updatedAt: typeof incoming.updatedAt === 'number' ? incoming.updatedAt : Date.now(),
        });
        added++;
      } else {
        const { merged: mergedMessages, changed } = mergeThreadMessages(
          existing.messages,
          incoming.messages
        );
        const newerUpdatedAt = Math.max(existing.updatedAt, incoming.updatedAt || 0);
        const notes = mergeNotes(existing.notes, incoming.notes);
        const needsUpdate =
          changed ||
          !sameNotes(notes, existing.notes) ||
          newerUpdatedAt > existing.updatedAt ||
          (!existing.cropDataUrl && Boolean(incoming.cropDataUrl)) ||
          (!existing.selectedText && Boolean(incoming.selectedText));

        if (needsUpdate) {
          await store.put({
            ...existing,
            selectedText: existing.selectedText || incoming.selectedText || '',
            cropDataUrl: existing.cropDataUrl || incoming.cropDataUrl || null,
            updatedAt: newerUpdatedAt,
            messages: mergedMessages,
            notes,
            plain:
              mergedMessages.length > 0
                ? undefined
                : (incoming.updatedAt || 0) > existing.updatedAt
                  ? incoming.plain
                  : existing.plain,
          });
          merged++;
        } else {
          unchanged++;
        }
      }
    }

    await tx.done;
    return { added, merged, unchanged, totalImported: validIncoming.length };
  });

  for (const sq of incomingSideQuestions) {
    if (sq && typeof sq.id === 'string' && typeof sq.parentThreadId === 'string') {
      await mergeIncomingSideQuestion(sq);
    }
  }

  broadcastStorageChange('threads', 'bulk');
  return summary;
}

// --- Study Modes Persistence (IndexedDB `modes` store) ---

export async function getAllStoredModes(): Promise<StudyMode[]> {
  try {
    return await withDbRetry('getAll', 'modes', (db) => db.getAll('modes'));
  } catch {
    return [];
  }
}

export async function saveStudyMode(mode: StudyMode): Promise<void> {
  assertValidKey(mode.id, 'modes', 'saveStudyMode');
  await withDbRetry('put', 'modes', async (db) => {
    const tx = writing(db.transaction('modes', 'readwrite'));
    await tx.store.put(mode);
    await tx.done;
  });
  broadcastStorageChange('modes', 'upsert', { key: mode.id });
}

export async function deleteStoredStudyMode(modeId: string): Promise<void> {
  const validId = assertValidKey(modeId, 'modes', 'deleteStoredStudyMode');
  await withDbRetry('delete', 'modes', async (db) => {
    const tx = writing(db.transaction('modes', 'readwrite'));
    await tx.store.delete(validId);
    await tx.done;
  });
  broadcastStorageChange('modes', 'delete', { key: validId });
}

export async function mergeIncomingStudyMode(incoming: StudyMode): Promise<{
  localChanged: boolean;
  remoteMissingData: boolean;
  mode: StudyMode;
}> {
  const res = await withDbRetry('mergeIncomingStudyMode', 'modes', async (db) => {
    const existing = await db.get('modes', incoming.id);
    if (!existing) {
      const tx = writing(db.transaction('modes', 'readwrite'));
      await tx.store.put(incoming);
      await tx.done;
      return { localChanged: true, remoteMissingData: false, mode: incoming };
    }
    if ((incoming.updatedAt || 0) > (existing.updatedAt || 0)) {
      const tx = writing(db.transaction('modes', 'readwrite'));
      await tx.store.put(incoming);
      await tx.done;
      return { localChanged: true, remoteMissingData: false, mode: incoming };
    }
    if ((existing.updatedAt || 0) > (incoming.updatedAt || 0)) {
      return { localChanged: false, remoteMissingData: true, mode: existing };
    }
    return { localChanged: false, remoteMissingData: false, mode: existing };
  });
  if (res.localChanged) {
    broadcastStorageChange('modes', 'upsert', { key: res.mode.id });
  }
  return res;
}

// --- Custom & Edited Presets Persistence (IndexedDB `presets` store) ---

export async function getAllStoredPresets(): Promise<StoredPresetConfig[]> {
  try {
    const list = await withDbRetry('getAll', 'presets', (db) => db.getAll('presets'));
    return list.sort((a, b) => a.order - b.order);
  } catch {
    return [];
  }
}

export async function saveStoredPreset(preset: StoredPresetConfig): Promise<void> {
  assertValidKey(preset.id, 'presets', 'saveStoredPreset');
  await withDbRetry('put', 'presets', async (db) => {
    const tx = writing(db.transaction('presets', 'readwrite'));
    await tx.store.put(preset);
    await tx.done;
  });
  broadcastStorageChange('presets', 'upsert', { key: preset.id });
}

export async function saveAllStoredPresets(presets: StoredPresetConfig[]): Promise<void> {
  await withDbRetry('putAll', 'presets', async (db) => {
    const tx = writing(db.transaction('presets', 'readwrite'));
    for (const p of presets) {
      if (p.id) await tx.store.put(p);
    }
    await tx.done;
  });
  broadcastStorageChange('presets', 'bulk');
}

export async function deleteStoredPreset(presetId: string): Promise<void> {
  const validId = assertValidKey(presetId, 'presets', 'deleteStoredPreset');
  await withDbRetry('delete', 'presets', async (db) => {
    const tx = writing(db.transaction('presets', 'readwrite'));
    await tx.store.delete(validId);
    await tx.done;
  });
  broadcastStorageChange('presets', 'delete', { key: validId });
}

export async function clearBuiltInPresetOverrides(): Promise<void> {
  await withDbRetry('clearBuiltInPresetOverrides', 'presets', async (db) => {
    const all = await db.getAll('presets');
    const tx = writing(db.transaction('presets', 'readwrite'));
    for (const p of all) {
      if (p.isBuiltIn && p.id) {
        await tx.store.delete(p.id);
      }
    }
    await tx.done;
  });
  broadcastStorageChange('presets', 'bulk');
}

export async function mergeIncomingPreset(incoming: StoredPresetConfig): Promise<{
  localChanged: boolean;
  remoteMissingData: boolean;
  preset: StoredPresetConfig;
}> {
  const res = await withDbRetry('mergeIncomingPreset', 'presets', async (db) => {
    const existing = await db.get('presets', incoming.id);
    if (!existing) {
      const tx = writing(db.transaction('presets', 'readwrite'));
      await tx.store.put(incoming);
      await tx.done;
      return { localChanged: true, remoteMissingData: false, preset: incoming };
    }
    if ((incoming.updatedAt || 0) > (existing.updatedAt || 0)) {
      const tx = writing(db.transaction('presets', 'readwrite'));
      await tx.store.put(incoming);
      await tx.done;
      return { localChanged: true, remoteMissingData: false, preset: incoming };
    }
    if ((existing.updatedAt || 0) > (incoming.updatedAt || 0)) {
      return { localChanged: false, remoteMissingData: true, preset: existing };
    }
    return { localChanged: false, remoteMissingData: false, preset: existing };
  });
  if (res.localChanged) {
    broadcastStorageChange('presets', 'upsert', { key: res.preset.id });
  }
  return res;
}

// --- Side-Questions Persistence (IndexedDB `side_questions` store) ---

export async function getAllSideQuestions(): Promise<SideQuestionThread[]> {
  try {
    const all = await withDbRetry('getAll', 'side_questions', (db) => db.getAll('side_questions'));
    return all.filter((sq) => !sq.deletedAt).sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function getSideQuestionsForThread(
  parentThreadId: string
): Promise<SideQuestionThread[]> {
  if (!parentThreadId) return [];
  try {
    const list = await withDbRetry('getAllFromIndex', 'side_questions', (db) =>
      db.getAllFromIndex('side_questions', 'by-parent-thread', parentThreadId)
    );
    return list.filter((sq) => !sq.deletedAt).sort((a, b) => a.createdAt - b.createdAt);
  } catch {
    return [];
  }
}

export async function getSideQuestionsForPdf(pdfFingerprint: string): Promise<SideQuestionThread[]> {
  if (!pdfFingerprint) return [];
  const list = await withDbRetry('getAllFromIndex', 'side_questions', (db) =>
    db.getAllFromIndex('side_questions', 'by-pdf', pdfFingerprint)
  );
  return list.filter((sq) => !sq.deletedAt).sort((a, b) => a.createdAt - b.createdAt);
}

export async function getSideQuestion(id: string): Promise<SideQuestionThread | undefined> {
  if (!id) return undefined;
  return withDbRetry('get', 'side_questions', (db) => db.get('side_questions', id));
}

export async function saveSideQuestion(sq: SideQuestionThread): Promise<void> {
  assertValidKey(sq.id, 'side_questions', 'saveSideQuestion');
  await withDbRetry('put', 'side_questions', async (db) => {
    const tx = writing(db.transaction('side_questions', 'readwrite'));
    await tx.store.put(sq);
    await tx.done;
  });
  broadcastStorageChange('side_questions', 'upsert', {
    key: sq.id,
    pdfFingerprint: sq.pdfFingerprint,
  });
}

export async function deleteSideQuestion(id: string): Promise<void> {
  const validId = assertValidKey(id, 'side_questions', 'deleteSideQuestion');
  await withDbRetry('delete', 'side_questions', async (db) => {
    const tx = writing(db.transaction('side_questions', 'readwrite'));
    await tx.store.delete(validId);
    await tx.done;
  });
  broadcastStorageChange('side_questions', 'delete', { key: validId });
}

export async function mergeIncomingSideQuestion(incoming: SideQuestionThread): Promise<{
  sq: SideQuestionThread;
  localChanged: boolean;
  remoteMissingData: boolean;
}> {
  const res = await withDbRetry('mergeIncomingSideQuestion', 'side_questions', async (db) => {
    const existing = await db.get('side_questions', incoming.id);
    if (!existing) {
      const tx = writing(db.transaction('side_questions', 'readwrite'));
      await tx.store.put(incoming);
      await tx.done;
      return { sq: incoming, localChanged: true, remoteMissingData: false };
    }
    const localDeleted = new Set(existing.deletedMessageIds ?? []);
    const incomingDeleted = new Set(incoming.deletedMessageIds ?? []);
    const incomingIsNewer = (incoming.updatedAt || 0) > existing.updatedAt;
    const effectiveDeleted = new Set<string>([...localDeleted, ...incomingDeleted]);
    if (incomingIsNewer) {
      for (const m of incoming.messages ?? []) {
        if (!incomingDeleted.has(m.id)) effectiveDeleted.delete(m.id);
      }
    } else {
      for (const m of existing.messages ?? []) {
        if (!localDeleted.has(m.id)) effectiveDeleted.delete(m.id);
      }
    }
    const { merged, changed } = mergeThreadMessages(
      existing.messages,
      incoming.messages ?? [],
      effectiveDeleted
    );
    const newerUpdatedAt = Math.max(existing.updatedAt, incoming.updatedAt || 0);
    const mergedAnchor = incomingIsNewer
      ? (incoming.anchor ?? existing.anchor)
      : (existing.anchor ?? incoming.anchor);
    const anchorAddedLocally = Boolean(!existing.anchor && mergedAnchor);
    const remoteMissingAnchor = Boolean(existing.anchor && !incoming.anchor);
    // Lineage lives in the JSON payload. Older clients may omit it on a later write.
    const parentSideQuestionId = incomingIsNewer
      ? incoming.parentSideQuestionId ?? existing.parentSideQuestionId
      : existing.parentSideQuestionId ?? incoming.parentSideQuestionId;
    const mergedSq: SideQuestionThread = {
      ...existing,
      imageLibrary: incomingIsNewer
        ? incoming.imageLibrary ?? existing.imageLibrary
        : existing.imageLibrary ?? incoming.imageLibrary,
      ...(parentSideQuestionId ? { parentSideQuestionId } : {}),
      ...(mergedAnchor ? { anchor: mergedAnchor } : {}),
      messages: merged,
      updatedAt: newerUpdatedAt,
      deletedMessageIds: effectiveDeleted.size > 0 ? Array.from(effectiveDeleted) : undefined,
    };
    const localChanged = changed || anchorAddedLocally ||
      (!existing.imageLibrary && Boolean(incoming.imageLibrary)) ||
      parentSideQuestionId !== existing.parentSideQuestionId || newerUpdatedAt > existing.updatedAt;
    if (localChanged) {
      const tx = writing(db.transaction('side_questions', 'readwrite'));
      await tx.store.put(mergedSq);
      await tx.done;
    }
    const incomingIds = new Set((incoming.messages ?? []).map((m) => m.id));
    const remoteMissingData =
      remoteMissingAnchor || parentSideQuestionId !== incoming.parentSideQuestionId ||
      merged.some((m) => !incomingIds.has(m.id)) ||
      existing.updatedAt > (incoming.updatedAt || 0);
    return { sq: mergedSq, localChanged, remoteMissingData };
  });
  if (res.localChanged) {
    broadcastStorageChange('side_questions', 'upsert', {
      key: res.sq.id,
      pdfFingerprint: res.sq.pdfFingerprint,
    });
  }
  return res;
}

// --- Local-First OCR Pages Persistence (IndexedDB `ocr_pages` store) ---

export function makeOcrPageKey(pdfFingerprint: string, pageNumber: number): string {
  return `${pdfFingerprint}::${pageNumber}`;
}

export async function getStoredOcrPage(
  pdfFingerprint: string,
  pageNumber: number
): Promise<StoredOcrPage | undefined> {
  if (!pdfFingerprint) return undefined;
  try {
    return await withDbRetry('get', 'ocr_pages', (db) =>
      db.get('ocr_pages', makeOcrPageKey(pdfFingerprint, pageNumber))
    );
  } catch {
    return undefined;
  }
}

export async function getAllOcrPagesForPdf(pdfFingerprint: string): Promise<StoredOcrPage[]> {
  if (!pdfFingerprint) return [];
  try {
    return await withDbRetry('getAllFromIndex', 'ocr_pages', (db) =>
      db.getAllFromIndex('ocr_pages', 'by-pdf', pdfFingerprint)
    );
  } catch {
    return [];
  }
}

export async function saveStoredOcrPage(record: StoredOcrPage): Promise<void> {
  assertValidKey(record.id, 'ocr_pages', 'saveStoredOcrPage');
  await withDbRetry('put', 'ocr_pages', async (db) => {
    const tx = writing(db.transaction('ocr_pages', 'readwrite'));
    await tx.store.put(record);
    await tx.done;
  });
  broadcastStorageChange('ocr_pages', 'upsert', {
    key: record.id,
    pdfFingerprint: record.pdfFingerprint,
  });
}

export async function deleteStoredOcrPage(
  pdfFingerprint: string,
  pageNumber: number
): Promise<void> {
  const key = assertValidKey(
    makeOcrPageKey(pdfFingerprint, pageNumber),
    'ocr_pages',
    'deleteStoredOcrPage'
  );
  await withDbRetry('delete', 'ocr_pages', async (db) => {
    const tx = writing(db.transaction('ocr_pages', 'readwrite'));
    await tx.store.delete(key);
    await tx.done;
  });
  broadcastStorageChange('ocr_pages', 'delete', { key, pdfFingerprint });
}

export async function clearOcrPagesForPdf(pdfFingerprint: string): Promise<void> {
  const validFp = assertValidKey(pdfFingerprint, 'ocr_pages', 'clearOcrPagesForPdf');
  await withDbRetry('clearOcrPagesForPdf', 'ocr_pages', async (db) => {
    const tx = writing(db.transaction('ocr_pages', 'readwrite'));
    const idx = tx.store.index('by-pdf');
    let cursor = await idx.openCursor(validFp);
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
    await tx.done;
  });
  broadcastStorageChange('ocr_pages', 'bulk', { pdfFingerprint: validFp });
}

// --- Local API Usage & Limits Store (IndexedDB `api_usage` store) ---

export async function getAllUsageRecords(): Promise<LocalUsageRecord[]> {
  try {
    return await withDbRetry('getAll', 'api_usage', (db) => db.getAll('api_usage'));
  } catch {
    return [];
  }
}

export async function saveUsageRecord(record: LocalUsageRecord): Promise<void> {
  if (!record.key) return;
  try {
    await withDbRetry('put', 'api_usage', async (db) => {
      const tx = writing(db.transaction('api_usage', 'readwrite'));
      await tx.store.put(record);
      await tx.done;
    });
  } catch {
    // Ignore transient storage errors
  }
}

export async function clearAllUsageRecords(): Promise<void> {
  try {
    await withDbRetry('clear', 'api_usage', async (db) => {
      const tx = writing(db.transaction('api_usage', 'readwrite'));
      await tx.store.clear();
      await tx.done;
    });
  } catch {
    // Ignore
  }
}

// --- Compressed Binary Image Blob Store (IndexedDB `images` store) ---

export async function saveStoredImage(record: StoredImageRecord): Promise<void> {
  assertValidKey(record.id, 'images', 'saveStoredImage');
  await withDbRetry('put', 'images', async (db) => {
    const tx = writing(db.transaction('images', 'readwrite'));
    await tx.store.put(record);
    await tx.done;
  });
  broadcastStorageChange('images', 'upsert', {
    key: record.id,
    pdfFingerprint: record.pdfFingerprint,
  });
}

export async function getStoredImage(id: string): Promise<StoredImageRecord | undefined> {
  if (!id) return undefined;
  try {
    return await withDbRetry('get', 'images', (db) => db.get('images', id));
  } catch {
    return undefined;
  }
}

export async function getImagesOfThread(threadId: string): Promise<StoredImageRecord[]> {
  try {
    return await withDbRetry('getAllFromIndex', 'images', (db) => db.getAllFromIndex('images', 'by-thread', threadId));
  } catch {
    return [];
  }
}

export async function getAllStoredImages(): Promise<StoredImageRecord[]> {
  try {
    return await withDbRetry('getAll', 'images', (db) => db.getAll('images'));
  } catch {
    return [];
  }
}

export async function deleteStoredImage(id: string): Promise<void> {
  if (!id) return;
  try {
    await withDbRetry('delete', 'images', async (db) => {
      const tx = writing(db.transaction('images', 'readwrite'));
      await tx.store.delete(id);
      await tx.done;
    });
    broadcastStorageChange('images', 'delete', { key: id });
  } catch {
    // Ignore
  }
}

export async function clearAllStoredImages(): Promise<void> {
  try {
    await withDbRetry('clear', 'images', async (db) => {
      const tx = writing(db.transaction('images', 'readwrite'));
      await tx.store.clear();
      await tx.done;
    });
    broadcastStorageChange('images', 'bulk');
  } catch {
    // Ignore
  }
}
