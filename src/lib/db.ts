import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { ChatMessage, HighlightThread, ImportSummary } from '../types';

const DB_NAME = 'pdf-study-reader-db';
const DB_VERSION = 1;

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
}

let dbPromise: Promise<IDBPDatabase<StudyReaderDB>> | null = null;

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
      },
    });
  }
  return dbPromise;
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

function mergeMessages(existing: ChatMessage[], incoming: ChatMessage[]): { merged: ChatMessage[]; changed: boolean } {
  const byId = new Map<string, ChatMessage>();
  for (const m of existing) {
    byId.set(m.id, m);
  }
  let changed = false;
  for (const m of incoming) {
    if (!m || typeof m.id !== 'string' || typeof m.text !== 'string') continue;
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
  } else if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { threads?: unknown[] }).threads)) {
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
      const { merged: mergedMessages, changed } = mergeMessages(existing.messages, incoming.messages);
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
