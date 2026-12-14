import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type {
  ChatMessage,
  HighlightThread,
  ImportSummary,
  SavedPdfSummary,
  StoredPdfRecord,
  StudyMode,
} from '../types';

const DB_NAME = 'pdf-study-reader-db';
const DB_VERSION = 3;
const LAST_OPENED_PDF_KEY = 'marginmd_last_opened_pdf_fingerprint_v1';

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
}

let dbPromise: Promise<IDBPDatabase<StudyReaderDB>> | null = null;
let storagePersistRequested = false;

function getDb(): Promise<IDBPDatabase<StudyReaderDB>> {
  if (!dbPromise) {
    dbPromise = openDB<StudyReaderDB>(DB_NAME, DB_VERSION, {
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
      },
    });
  }
  return dbPromise;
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

export type SavePdfResult =
  | { saved: true }
  | { saved: false; quotaExceeded: boolean; message: string };

export async function savePdfRecord(record: StoredPdfRecord): Promise<SavePdfResult> {
  requestPersistentStorageSilently();
  try {
    const db = await getDb();
    await db.put('pdfs', record);
    return { saved: true };
  } catch (err) {
    const quotaExceeded = isQuotaExceededError(err);
    const message =
      err instanceof Error ? err.message : 'Unable to store PDF in browser IndexedDB.';
    return { saved: false, quotaExceeded, message };
  }
}

export async function getStoredPdf(pdfFingerprint: string): Promise<StoredPdfRecord | undefined> {
  const db = await getDb();
  return db.get('pdfs', pdfFingerprint);
}

export async function updatePdfReadingState(
  pdfFingerprint: string,
  updates: {
    lastPage?: number;
    lastZoom?: number | null;
    lastModeId?: string;
    lastOpenedAt?: number;
  }
): Promise<void> {
  try {
    const db = await getDb();
    const tx = db.transaction('pdfs', 'readwrite');
    const store = tx.objectStore('pdfs');
    const existing = await store.get(pdfFingerprint);
    if (!existing) {
      await tx.done;
      return;
    }
    await store.put({
      ...existing,
      lastPage: updates.lastPage !== undefined ? updates.lastPage : existing.lastPage,
      lastZoom: updates.lastZoom !== undefined ? updates.lastZoom : existing.lastZoom,
      lastModeId: updates.lastModeId !== undefined ? updates.lastModeId : existing.lastModeId,
      lastOpenedAt: updates.lastOpenedAt !== undefined ? updates.lastOpenedAt : existing.lastOpenedAt,
    });
    await tx.done;
  } catch {
    // Ignore transient storage errors while updating reading position
  }
}

export async function listSavedPdfs(): Promise<SavedPdfSummary[]> {
  const db = await getDb();
  const tx = db.transaction(['pdfs', 'threads'], 'readonly');

  const threadCounts = new Map<string, number>();
  let threadCursor = await tx.objectStore('threads').index('by-pdf').openKeyCursor();
  while (threadCursor) {
    const fp = threadCursor.key;
    threadCounts.set(fp, (threadCounts.get(fp) ?? 0) + 1);
    threadCursor = await threadCursor.continue();
  }

  const summaries: SavedPdfSummary[] = [];
  let pdfCursor = await tx.objectStore('pdfs').index('by-last-opened').openCursor(null, 'prev');
  while (pdfCursor) {
    const rec = pdfCursor.value;
    summaries.push({
      pdfFingerprint: rec.pdfFingerprint,
      name: rec.name,
      size: rec.size,
      lastPage: rec.lastPage,
      lastZoom: rec.lastZoom,
      lastModeId: rec.lastModeId,
      lastOpenedAt: rec.lastOpenedAt,
      createdAt: rec.createdAt,
      threadCount: threadCounts.get(rec.pdfFingerprint) ?? 0,
    });
    pdfCursor = await pdfCursor.continue();
  }

  await tx.done;
  return summaries;
}

export async function deleteStoredPdf(
  pdfFingerprint: string,
  options?: { deleteThreads?: boolean }
): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(['pdfs', 'threads'], 'readwrite');
  await tx.objectStore('pdfs').delete(pdfFingerprint);

  if (options?.deleteThreads) {
    const idx = tx.objectStore('threads').index('by-pdf');
    let cursor = await idx.openCursor(pdfFingerprint);
    while (cursor) {
      await cursor.delete();
      cursor = await cursor.continue();
    }
  }

  await tx.done;

  if (getLastOpenedPdfFingerprint() === pdfFingerprint) {
    setLastOpenedPdfFingerprint(null);
  }
}

export async function getThreadsForPdf(pdfFingerprint: string): Promise<HighlightThread[]> {
  const db = await getDb();
  const threads = await db.getAllFromIndex('threads', 'by-pdf', pdfFingerprint);
  return threads.sort((a, b) => a.pageNumber - b.pageNumber || a.createdAt - b.createdAt);
}

export async function getAllThreads(): Promise<HighlightThread[]> {
  const db = await getDb();
  const threads = await db.getAll('threads');
  return threads.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getThread(id: string): Promise<HighlightThread | undefined> {
  const db = await getDb();
  return db.get('threads', id);
}

export async function saveThread(thread: HighlightThread): Promise<void> {
  const db = await getDb();
  await db.put('threads', thread);
}

export async function deleteThread(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('threads', id);
}

export interface BackupPayload {
  version: 1;
  app: 'pdf-study-reader';
  exportedAt: string;
  threads: HighlightThread[];
}

/**
 * Exports ONLY highlight threads and chats (never PDF binaries) so backups stay tiny and portable.
 */
export async function exportAllThreadsJson(): Promise<string> {
  const threads = await getAllThreads();
  const payload: BackupPayload = {
    version: 1,
    app: 'pdf-study-reader',
    exportedAt: new Date().toISOString(),
    threads,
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
    } else if (m.timestamp > prev.timestamp && m.text !== prev.text) {
      byId.set(m.id, m);
      changed = true;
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
  const db = await getDb();
  const existing = await db.get('threads', incoming.id);

  if (!existing) {
    const deletedSet = new Set(Array.isArray(incoming.deletedMessageIds) ? incoming.deletedMessageIds : []);
    const filteredMessages = (Array.isArray(incoming.messages) ? incoming.messages : []).filter(
      (m) => !deletedSet.has(m.id)
    );
    const normalized: HighlightThread = {
      ...incoming,
      rects: Array.isArray(incoming.rects) ? incoming.rects : [],
      box: incoming.box ?? null,
      selectedText: typeof incoming.selectedText === 'string' ? incoming.selectedText : '',
      cropDataUrl: typeof incoming.cropDataUrl === 'string' ? incoming.cropDataUrl : null,
      createdAt: typeof incoming.createdAt === 'number' ? incoming.createdAt : Date.now(),
      updatedAt: typeof incoming.updatedAt === 'number' ? incoming.updatedAt : Date.now(),
      messages: filteredMessages,
      ...(deletedSet.size > 0 ? { deletedMessageIds: Array.from(deletedSet) } : {}),
    };
    await db.put('threads', normalized);
    return { thread: normalized, localChanged: true, remoteMissingData: false };
  }

  const localDeleted = new Set(Array.isArray(existing.deletedMessageIds) ? existing.deletedMessageIds : []);
  const incomingDeleted = new Set(
    Array.isArray(incoming.deletedMessageIds) ? incoming.deletedMessageIds : []
  );

  // If the newer side restored a previously deleted message (via Undo), trust the newer side's
  // presence; otherwise union deletions so deletes propagate cleanly across devices.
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

  const mergedThread: HighlightThread = {
    ...existing,
    selectedText: existing.selectedText || incoming.selectedText || '',
    cropDataUrl: existing.cropDataUrl || incoming.cropDataUrl || null,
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
    incomingAddedDeletes ||
    hiddenChangedLocally ||
    newerUpdatedAt > existing.updatedAt ||
    (!existing.cropDataUrl && Boolean(incoming.cropDataUrl)) ||
    (!existing.selectedText && Boolean(incoming.selectedText)) ||
    (!existing.contextSnapshot && Boolean(incoming.contextSnapshot));

  if (localChanged) {
    await db.put('threads', mergedThread);
  }

  const remoteMissingData =
    localHasExtraMsgs ||
    localHasExtraDeletes ||
    hiddenChangedRemotely ||
    existing.updatedAt > (incoming.updatedAt || 0) ||
    (!incoming.cropDataUrl && Boolean(existing.cropDataUrl));

  return { thread: mergedThread, localChanged, remoteMissingData };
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
  if (Array.isArray(parsed)) {
    incomingList = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    Array.isArray((parsed as { threads?: unknown[] }).threads)
  ) {
    incomingList = (parsed as { threads: unknown[] }).threads;
  } else {
    throw new Error('Unrecognized backup format. Expected a JSON file with a "threads" array.');
  }

  const validIncoming = incomingList.filter(isValidThread);
  if (validIncoming.length === 0) {
    throw new Error('No valid highlight threads were found in this backup file.');
  }

  const db = await getDb();
  const tx = db.transaction('threads', 'readwrite');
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
      const needsUpdate =
        changed ||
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
        });
        merged++;
      } else {
        unchanged++;
      }
    }
  }

  await tx.done;
  return { added, merged, unchanged, totalImported: validIncoming.length };
}

// --- Study Modes Persistence (IndexedDB `modes` store) ---

export async function getAllStoredModes(): Promise<StudyMode[]> {
  try {
    const db = await getDb();
    return await db.getAll('modes');
  } catch {
    return [];
  }
}

export async function saveStudyMode(mode: StudyMode): Promise<void> {
  const db = await getDb();
  await db.put('modes', mode);
}

export async function deleteStoredStudyMode(modeId: string): Promise<void> {
  const db = await getDb();
  await db.delete('modes', modeId);
}

export async function mergeIncomingStudyMode(incoming: StudyMode): Promise<{
  localChanged: boolean;
  remoteMissingData: boolean;
  mode: StudyMode;
}> {
  const db = await getDb();
  const existing = await db.get('modes', incoming.id);
  if (!existing) {
    await db.put('modes', incoming);
    return { localChanged: true, remoteMissingData: false, mode: incoming };
  }
  if ((incoming.updatedAt || 0) > (existing.updatedAt || 0)) {
    await db.put('modes', incoming);
    return { localChanged: true, remoteMissingData: false, mode: incoming };
  }
  if ((existing.updatedAt || 0) > (incoming.updatedAt || 0)) {
    return { localChanged: false, remoteMissingData: true, mode: existing };
  }
  return { localChanged: false, remoteMissingData: false, mode: existing };
}
