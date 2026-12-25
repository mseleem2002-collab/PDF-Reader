import { openDB, type DBSchema } from 'idb';
import type { ChatMessage, HighlightThread, SideQuestionThread, StoredImageRecord, StoredPresetConfig, StudyMode, ThreadNote } from '../types';
import type { BookNote, NoteBlock } from './bookNotes';
import { change, deviceDb } from './deviceDb';
import type { InkStroke } from './ink';

/*
 * What the reader deletes is copied here first, in a small database of its own on this device. Restoring is in
 * `binRestore.ts`. The files of books are not kept: they are large, and are deleted to free space.
 */

export type BinKind = 'chat' | 'highlight' | 'side' | 'message' | 'note' | 'board' | 'link' | 'ink' | 'mode' | 'preset' | 'book';

/** Which parts are filled depends on what was deleted. A restored item brings back all of them. */
export interface BinItem {
  id: string;
  kind: BinKind;
  title: string;
  /** The book and page it was in */
  book?: string;
  page?: number;
  deletedAt: number;
  /** A highlight, with the plain highlights made inside its chat */
  threads?: HighlightThread[];
  /** Pictures of marked areas */
  images?: StoredImageRecord[];
  sides?: SideQuestionThread[];
  message?: { threadId: string; sideId?: string; message: ChatMessage };
  /** The note as it is kept on its highlight */
  small?: { threadId: string; note: ThreadNote };
  /** Big notes and whiteboards */
  notes?: BookNote[];
  /** The place a whiteboard had in a note */
  holder?: { id: string; block: NoteBlock };
  strokes?: InkStroke[];
  mode?: StudyMode;
  preset?: StoredPresetConfig;
}

export const BIN_DAYS = [7, 14, 30, 60, 90, 180, 365] as const;
/** Kept until the reader deletes it */
export const KEEP_ALWAYS = -1;
/** Not kept at all */
export const KEEP_NOTHING = 0;
export const DEFAULT_BIN_DAYS = 30;

export const readBinDays = (value: unknown): number =>
  typeof value === 'number' && [KEEP_ALWAYS, KEEP_NOTHING, ...BIN_DAYS].includes(value) ? value : DEFAULT_BIN_DAYS;

const DAY = 86_400_000;
let days = DEFAULT_BIN_DAYS;

export function setBinDays(next: number): void {
  days = next;
}

/** Whole days left, or null when it is kept for good */
export const daysLeft = (item: BinItem, keep: number, now = Date.now()): number | null =>
  keep === KEEP_ALWAYS ? null : Math.max(0, Math.ceil((item.deletedAt + keep * DAY - now) / DAY));

interface BinDB extends DBSchema {
  items: { key: string; value: BinItem };
}

const withDb = deviceDb<BinDB>((dropped) =>
  openDB<BinDB>('marginmd-bin', 1, {
    upgrade(db) {
      db.createObjectStore('items', { keyPath: 'id' });
    },
    terminated: dropped,
  })
);

/** One after the other, so ink that is erased quickly never overwrites the ink just before it */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(run: () => Promise<T>): Promise<T> {
  const next = queue.then(run, run);
  queue = next.catch(() => {});
  return next;
}

/** Says whether it is in the bin. Never stops a deletion: a full device must still be able to delete. */
export function putInBin(item: Omit<BinItem, 'deletedAt'>): Promise<boolean> {
  if (days === KEEP_NOTHING) return Promise.resolve(false);
  return inTurn(() => withDb((db) => change(db, 'items', (store) => store.put({ ...item, deletedAt: Date.now() }))))
    .then(() => true, () => false);
}

/** Ink erased from one page within this time comes back together */
const INK_PAUSE = 10 * 60_000;
let lastInk: { id: string; of: string; page: number; at: number } | null = null;

export function putInkInBin(strokes: readonly InkStroke[], page: number): void {
  const now = Date.now();
  const kept = strokes.filter((s) => !s.deleted && s.points.length > 0);
  if (days === KEEP_NOTHING || kept.length === 0) return;
  const of = kept[0].pdf;
  const goesOn = lastInk && lastInk.of === of && lastInk.page === page && now - lastInk.at < INK_PAUSE;
  const id = goesOn && lastInk ? lastInk.id : `ink:${crypto.randomUUID()}`;
  lastInk = { id, of, page, at: now };
  void inTurn(() => withDb((db) => change(db, 'items', async (store) => {
    const before = (await store.get(id))?.strokes ?? [];
    const ids = new Set(kept.map((s) => s.id));
    await store.put({
      id, kind: 'ink', title: 'Drawing', deletedAt: now,
      ...(page > 0 ? { page } : {}),
      strokes: [...before.filter((s) => !ids.has(s.id)), ...kept],
    });
  }))).catch(() => {});
}

export const binItems = (): Promise<BinItem[]> => inTurn(() => withDb((db) => db.getAll('items')));

export const removeFromBin = (ids: readonly string[]): Promise<void> =>
  inTurn(() => withDb((db) => change(db, 'items', async (store) => {
    for (const id of ids) await store.delete(id);
  })));

/** Done once, when the app starts, so choosing a shorter time by mistake does no harm at once */
export async function emptyOldFromBin(): Promise<void> {
  if (days === KEEP_ALWAYS) return;
  const old = Date.now() - days * DAY;
  const gone = (await binItems()).filter((item) => item.deletedAt < old).map((item) => item.id);
  if (gone.length > 0) await removeFromBin(gone);
}
