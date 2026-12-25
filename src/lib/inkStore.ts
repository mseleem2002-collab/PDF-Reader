import { openDB, type DBSchema } from 'idb';
import { useEffect, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { putInkInBin } from './recycleBin';
import { change, deviceDb, keepUntilSaved } from './deviceDb';
import { boxAround, INK_UNITS, isInkStroke, shiftStroke, type InkBox, type InkStroke } from './ink';
import type { ShapeEdit } from './inkShapes';
import { getSupabaseClient } from './supabase';

/**
 * Ink has its own small database, apart from threads and PDFs, so nothing here can disturb them.
 * Every stroke is saved on the device first (`dirty` until the cloud has it) and then synced one by one.
 */
type SavedStroke = InkStroke & { dirty?: 1 };

interface InkDB extends DBSchema {
  strokes: { key: string; value: SavedStroke; indexes: { 'by-pdf': string; 'by-dirty': number } };
  /** How far each account's changes have been fetched */
  cursors: { key: string; value: number };
}

export type InkSync =
  | 'idle'
  | 'synced'
  | 'signed_out'
  /** The owner has not run the ink SQL yet */
  | 'no_table'
  | 'offline'
  /** The device refused to save. The ink is on screen only. */
  | 'not_saved';

export interface InkState {
  canUndo: boolean;
  canRedo: boolean;
  sync: InkSync;
}

/** null means the stroke is not there */
export interface InkChange {
  id: string;
  before: InkStroke | null;
  after: InkStroke | null;
}

/** What one undo takes back */
interface Step {
  changes: readonly InkChange[];
  page: number;
  /** Does the rest of it, such as moving a picture back */
  also?: (side: 'before' | 'after') => void;
}

const NO_STROKES: readonly InkStroke[] = [];
const HISTORY_LIMIT = 200;
const BATCH = 200;
/** Fetches a few changes again, in case two devices saved at the same moment */
const REFETCH = 200;

/** The page number of ink on a note. It is kept under `board:<note id>` where page ink has its PDF. */
export const BOARD_PAGE = 0;
const isBoard = (page: number) => page <= BOARD_PAGE;

/**
 * Ink on a picture of a note is kept with the note, on a page of its own below zero. It is measured from the picture,
 * so it moves and grows with it. The number comes from the picture's id, so every device finds the same one.
 */
export function picturePage(pictureId: string): number {
  let hash = 0;
  for (const letter of pictureId) hash = (Math.imul(hash, 31) + letter.charCodeAt(0)) | 0;
  return -1 - (hash & 0x3fffffff);
}
const boardKey = (noteId: string) => `board:${noteId}`;

let openPdf: string | null = null;
/** The note open beside the page, and who to tell when the reader changes its ink */
let openBoard: string | null = null;
/** The edges of what is open there. Whiteboards can be wider than a page, and begin left of zero. */
const PAGE_EDGES = { left: 0, top: 0, right: INK_UNITS };
let boardEdges = PAGE_EDGES;
let onBoardInk: ((hasInk: boolean) => void) | null = null;
let known = new Map<string, InkStroke>();
let pages = new Map<number, readonly InkStroke[]>();
let undoStack: Step[] = [];
let redoStack: Step[] = [];
/** The picture of the open whiteboard that lies under a stroke */
let pictureOf: ((stroke: InkStroke) => string | undefined) | null = null;
let state: InkState = { canUndo: false, canRedo: false, sync: 'idle' };
const listeners = new Set<() => void>();

let lastSync: InkSync = 'idle';
/** The PDF or note whose saved ink could not be read */
const unread = new Set<string>();

function emit(result: InkSync = lastSync): void {
  lastSync = result;
  const sync = keeper.problem() || unread.size > 0 ? 'not_saved' : result;
  const next = { canUndo: undoStack.length > 0, canRedo: redoStack.length > 0, sync };
  if (next.canUndo !== state.canUndo || next.canRedo !== state.canRedo || next.sync !== state.sync) state = next;
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const usePageInk = (page: number) => useSyncExternalStore(subscribe, () => pages.get(page) ?? NO_STROKES);
export const useInkState = () => useSyncExternalStore(subscribe, () => state);

// --- Device storage ---

const withDb = deviceDb<InkDB>((dropped) =>
  openDB<InkDB>('marginmd-ink', 1, {
    upgrade(db) {
      const strokes = db.createObjectStore('strokes', { keyPath: 'id' });
      strokes.createIndex('by-pdf', 'pdf');
      strokes.createIndex('by-dirty', 'dirty');
      db.createObjectStore('cursors');
    },
    // iPad Safari can drop the connection while the app is in the background
    terminated: dropped,
  })
);

/** Saves each stroke unless the device already has the same or a newer version. Returns the ones it saved. */
function saveNewer(strokes: readonly InkStroke[], dirty: boolean): Promise<InkStroke[]> {
  return withDb((db) => change(db, 'strokes', async (store) => {
    const saved: InkStroke[] = [];
    for (const stroke of strokes) {
      const mine = await store.get(stroke.id);
      if (mine && mine.updatedAt >= stroke.updatedAt) continue;
      await store.put(dirty ? { ...stroke, dirty: 1 } : stroke);
      saved.push(stroke);
    }
    return saved;
  })).then((saved) => {
    for (const board of new Set(saved.map((s) => s.pdf))) if (previews.has(board)) refreshPreview(board);
    return saved;
  });
}

/** Strokes the device has refused so far */
const keeper = keepUntilSaved<InkStroke>({
  key: 'marginmd.ink.unsaved',
  isItem: isInkStroke,
  save: (strokes) => saveNewer(strokes, true),
  onChange: () => {
    emit();
    if (!keeper.problem()) queueSync();
  },
});

const store = (strokes: readonly InkStroke[]): void => {
  // Also after a failure, because the cloud may still take them
  void keeper.save(strokes).then(queueSync);
};

// --- Previews of the drawings on notes ---

/** By board. Separate from `known`, which holds only what is open. */
const previews = new Map<string, readonly InkStroke[]>();

async function loadPreview(board: string): Promise<void> {
  const saved = await withDb((db) => db.getAllFromIndex('strokes', 'by-pdf', board)).catch(() => []);
  previews.set(board, saved.filter((s) => !s.deleted).sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)));
  emit();
}

/** While a board is being drawn on, its small preview waits for a pause. Reading all its ink after every stroke would make the next one lag. */
let previewTimer: number | undefined;
function refreshPreview(board: string): void {
  window.clearTimeout(previewTimer);
  if (board === openBoard) previewTimer = window.setTimeout(() => void loadPreview(board), 4000);
  else void loadPreview(board);
}

/** The saved drawing of a note that need not be open. `undefined` until it has been read; null asks for nothing. */
export function useNoteDrawing(noteId: string | null): readonly InkStroke[] | undefined {
  const board = noteId && boardKey(noteId);
  useEffect(() => {
    if (board && !previews.has(board)) void loadPreview(board);
  }, [board]);
  return useSyncExternalStore(subscribe, () => (board ? previews.get(board) : NO_STROKES));
}

// --- What is on screen ---

/** Puts the newest version of each stroke on its page. Pages that did not change keep the same list. */
function show(strokes: readonly InkStroke[]): void {
  const changed = new Set<number>();
  for (const stroke of strokes) {
    if (stroke.pdf !== openPdf && stroke.pdf !== openBoard) continue;
    const mine = known.get(stroke.id);
    if (mine && mine.updatedAt >= stroke.updatedAt) continue;
    known.set(stroke.id, stroke);
    changed.add(stroke.page);
  }
  if (changed.size === 0) return;
  const lists = new Map<number, InkStroke[]>([...changed].map((page) => [page, []]));
  for (const stroke of known.values()) if (!stroke.deleted) lists.get(stroke.page)?.push(stroke);
  for (const [page, list] of lists) {
    pages.set(page, list.sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)));
  }
}

async function load(pdf: string | null): Promise<void> {
  if (!pdf) return;
  try {
    const saved = await withDb((db) => db.getAllFromIndex('strokes', 'by-pdf', pdf));
    unread.delete(pdf);
    show([...saved, ...keeper.waiting()]);
  } catch {
    unread.add(pdf);
    show(keeper.waiting());
    window.setTimeout(() => {
      if (pdf === openPdf || pdf === openBoard) void load(pdf);
      else unread.delete(pdf);
    }, 10_000);
  }
  emit();
  await keeper.retry();
}

export function openInk(pdf: string | null): void {
  if (pdf === openPdf) return;
  openPdf = pdf;
  openBoard = null;
  onBoardInk = null;
  known = new Map();
  pages = new Map();
  undoStack = [];
  redoStack = [];
  selection = null;
  lifted = new Set();
  typing = null;
  emit();
  void load(openPdf).then(syncInk);
}

/** Shows the ink of one note, as page `BOARD_PAGE`. */
export function openInkBoard(noteId: string, onInk: (hasInk: boolean) => void): void {
  closeInkBoard();
  openBoard = boardKey(noteId);
  boardEdges = PAGE_EDGES;
  onBoardInk = onInk;
  void load(openBoard).then(syncInk);
}

export function setBoardEdges(edges: typeof PAGE_EDGES): void {
  boardEdges = edges;
}

export function setBoardPictures(find: typeof pictureOf): void {
  pictureOf = find;
}

/** The ink of the open note, from its first page */
export const boardInkNow = (): readonly InkStroke[] => pages.get(BOARD_PAGE) ?? NO_STROKES;

export function closeInkBoard(): void {
  if (!openBoard) return;
  const closed = openBoard;
  openBoard = null;
  if (previews.has(closed)) refreshPreview(closed);
  onBoardInk = null;
  for (const stroke of known.values()) if (isBoard(stroke.page)) known.delete(stroke.id);
  for (const page of [...pages.keys()]) if (isBoard(page)) pages.delete(page);
  // An undo must not change a note that is out of sight
  const isElsewhere = (step: Step) => !isBoard(step.page);
  undoStack = undoStack.filter(isElsewhere);
  redoStack = redoStack.filter(isElsewhere);
  if (selection && isBoard(selection.page)) selection = null;
  if (typing && isBoard(typing.stroke.page)) typing = null;
  emit();
}

/** Shows and saves one side of a change, as a new version of each stroke. */
function apply(changes: readonly InkChange[], side: 'before' | 'after'): void {
  const next = changes.flatMap((change) => {
    const target = change[side];
    const base = target ?? change.before ?? change.after;
    if (!base) return [];
    const updatedAt = Math.max(Date.now(), (known.get(change.id)?.updatedAt ?? 0) + 1);
    return [target ? { ...base, updatedAt } : { ...base, points: [], deleted: true, updatedAt }];
  });
  show(next);
  emit();
  if (next.some((stroke) => isBoard(stroke.page))) onBoardInk?.([...pages].some(([page, list]) => isBoard(page) && list.length > 0));
  store(next);
}

function commit(changes: readonly InkChange[], also?: Step['also']): void {
  if (changes.length === 0 && !also) return;
  const page = (changes[0]?.before ?? changes[0]?.after)?.page ?? BOARD_PAGE;
  // A stroke that was drawn or moved may lie on another picture now. One that a picture took along stays with it.
  const next = page !== BOARD_PAGE || also ? changes : changes.map((c) => (c.after && c.after.points !== c.before?.points ? { ...c, after: placed(c.after) } : c));
  undoStack = [...undoStack.slice(1 - HISTORY_LIMIT), { changes: next, page, also }];
  redoStack = [];
  apply(next, 'after');
  also?.('after');
}

function placed(stroke: InkStroke): InkStroke {
  const on = stroke.page === BOARD_PAGE ? pictureOf?.(stroke) : undefined;
  return on === stroke.on ? stroke : { ...stroke, on };
}

/** Changes something else on the open whiteboard, together with the ink that goes with it. One undo for both. */
export function changeWithInk(changes: readonly InkChange[], also: NonNullable<Step['also']>): void {
  commit(changes, also);
}

export function addStroke(stroke: Omit<InkStroke, 'id' | 'pdf' | 'createdAt' | 'updatedAt'>): InkStroke | null {
  return addStrokes([stroke])[0] ?? null;
}

/** One undo takes them all away. */
export function addStrokes(strokes: ReadonlyArray<Omit<InkStroke, 'id' | 'pdf' | 'createdAt' | 'updatedAt'>>): InkStroke[] {
  const now = Date.now();
  const added = strokes.flatMap((stroke, i): InkStroke[] => {
    const pdf = isBoard(stroke.page) ? openBoard : openPdf;
    return pdf ? [placed({ ...stroke, id: crypto.randomUUID(), pdf, createdAt: now + i, updatedAt: now })] : [];
  });
  commit(added.map((stroke) => ({ id: stroke.id, before: null, after: stroke })));
  return added;
}

/**
 * Gives ink that was drawn across a picture to the picture itself. Not a step to undo. The new ids come from the old
 * ones, so two devices doing the same do not make it twice.
 */
export function rehomeInk(strokes: readonly InkStroke[], change: (stroke: InkStroke) => InkStroke): void {
  if (strokes.length === 0) return;
  const now = Date.now();
  const ids = new Set(strokes.map((s) => s.id));
  const next = strokes.flatMap((s): InkStroke[] => {
    const updatedAt = Math.max(now, s.updatedAt + 1);
    return [{ ...s, points: [], deleted: true, updatedAt }, { ...change(s), id: `${s.id}-p`, updatedAt }];
  });
  show(next);
  const isApart = ({ changes }: Step) => !changes.some((c) => ids.has(c.id));
  undoStack = undoStack.filter(isApart);
  redoStack = redoStack.filter(isApart);
  emit();
  store(next);
}

/** One undo brings the hand-drawn strokes back. */
export function replaceWithShapes(edits: readonly ShapeEdit[]): void {
  commit(
    edits.flatMap(({ from, shape }) =>
      from.map((stroke, i) => ({
        id: stroke.id,
        before: stroke,
        after: i === 0 ? { ...stroke, points: shape.points } : null,
      }))
    )
  );
}

/** One undo puts them all back as they were. */
export function changeStrokes(strokes: readonly InkStroke[], change: (stroke: InkStroke) => InkStroke): void {
  commit(
    strokes.map((stroke) => {
      // The caller may hold a version from before the last change
      const now = known.get(stroke.id) ?? stroke;
      return { id: stroke.id, before: now, after: change(now) };
    })
  );
}

/** Leaves only the given pieces of each stroke. One undo makes them whole again. */
export function cutStrokes(cuts: ReadonlyArray<readonly [stroke: InkStroke, pieces: number[][]]>): void {
  const now = Date.now();
  commit(
    cuts.flatMap(([stroke, [first, ...others]]) => [
      { id: stroke.id, before: stroke, after: first ? { ...stroke, points: first, shape: undefined } : null },
      ...others.map((points) => {
        const id = crypto.randomUUID();
        return { id, before: null, after: { ...stroke, id, points, shape: undefined, updatedAt: now } };
      }),
    ])
  );
}

export function eraseStrokes(strokes: readonly InkStroke[]): void {
  if (strokes.length > 0) putInkInBin(strokes, strokes[0].page);
  commit(strokes.map((stroke) => ({ id: stroke.id, before: stroke, after: null })));
}

/** Both return the page that changed, so the reader can be taken to it. */
export function undoInk(): number | null {
  const step = undoStack.at(-1);
  if (!step) return null;
  undoStack = undoStack.slice(0, -1);
  redoStack = [...redoStack, step];
  apply(step.changes, 'before');
  step.also?.('before');
  return step.page;
}

export function redoInk(): number | null {
  const step = redoStack.at(-1);
  if (!step) return null;
  redoStack = redoStack.slice(0, -1);
  undoStack = [...undoStack, step];
  apply(step.changes, 'after');
  step.also?.('after');
  return step.page;
}

/** Every line drawn on these books and notes */
export async function inkOf(pdf: string, noteIds: readonly string[]): Promise<InkStroke[]> {
  const all = await Promise.all([pdf, ...noteIds.map(boardKey)].map((key) => withDb((db) => db.getAllFromIndex('strokes', 'by-pdf', key))));
  return all.flat().filter((s) => !s.deleted).map(({ dirty: _dirty, ...s }) => s);
}

/** The pages that are drawn on, and the words typed there and on whiteboards, for searching. Words under tape stay secret. */
export async function readInkWords(pdf: string, boardIds: readonly string[]) {
  const pages = new Map<number, { text: string; at: number }>();
  const typed = new Map<string, string>();
  const covered = new Set<string>();
  const add = (text: string, more?: string) => (more ? `${text} ${more}`.trim() : text);
  for (const stroke of await inkOf(pdf, boardIds)) {
    const place = stroke.pdf === pdf ? `page:${stroke.page}` : stroke.pdf;
    if (stroke.nib === 'tape') covered.add(place);
    if (stroke.pdf !== pdf) {
      typed.set(place, add(typed.get(place) ?? '', stroke.text));
      continue;
    }
    const page = pages.get(stroke.page) ?? { text: '', at: 0 };
    pages.set(stroke.page, { text: add(page.text, stroke.text), at: Math.max(page.at, stroke.updatedAt) });
  }
  for (const [page, words] of pages) if (covered.has(`page:${page}`)) pages.set(page, { ...words, text: '' });
  return { pages, boards: new Map(boardIds.map((id) => [id, covered.has(boardKey(id)) ? '' : (typed.get(boardKey(id)) ?? '')])) };
}

/** The ones that are still erased */
export async function erasedNow(strokes: readonly InkStroke[]): Promise<InkStroke[]> {
  const saved = await withDb((db) => Promise.all(strokes.map((s) => db.get('strokes', s.id))));
  return strokes.filter((_, i) => !saved[i] || saved[i].deleted);
}

/** From the recycle bin, also for a book or note that is not open */
export async function bringBackInk(strokes: readonly InkStroke[]): Promise<void> {
  const erased = await erasedNow(strokes);
  const now = Date.now();
  const next = erased.map((s) => ({ ...s, updatedAt: Math.max(now, (known.get(s.id)?.updatedAt ?? 0) + 1) }));
  show(next);
  emit();
  if (next.some((s) => s.pdf === openBoard)) onBoardInk?.(true);
  await keeper.save(next);
  queueSync();
  const notes = new Set(next.filter((s) => s.pdf.startsWith(boardKey(''))).map((s) => s.pdf.slice(boardKey('').length)));
  for (const id of notes) {
    if (boardKey(id) !== openBoard) inkIsBack?.(id);
    if (previews.has(boardKey(id))) refreshPreview(boardKey(id));
  }
}

let inkIsBack: ((noteId: string) => void) | null = null;
/** The notes store says how to mark a closed note as drawn on again */
export function onInkBack(tell: (noteId: string) => void): void {
  inkIsBack = tell;
}

export const deleteInkForNote = (noteId: string) => deleteInkForPdf(boardKey(noteId));

/** Used when a PDF is removed together with its threads. */
export async function deleteInkForPdf(pdf: string): Promise<void> {
  const all = await withDb((db) => db.getAllFromIndex('strokes', 'by-pdf', pdf));
  const erased = all
    .filter((s) => !s.deleted)
    .map(({ dirty: _dirty, ...s }) => ({
      ...s,
      points: [],
      deleted: true,
      updatedAt: Math.max(Date.now(), s.updatedAt + 1),
    }));
  await saveNewer(erased, true);
  if (pdf === openPdf) {
    undoStack = [];
    redoStack = [];
    show(erased);
    emit();
  }
  void syncInk();
}

// --- Cover tape ---

/** Tape the reader has lifted. Not saved: everything is covered again next time the book is opened. */
let lifted: ReadonlySet<string> = new Set();

export const useLiftedTape = () => useSyncExternalStore(subscribe, () => lifted);

export function toggleTape(id: string): void {
  const next = new Set(lifted);
  if (!next.delete(id)) next.add(id);
  lifted = next;
  emit();
}

export function coverAllTape(): void {
  lifted = new Set();
  emit();
}

export function liftAllTape(): void {
  lifted = new Set([...pages.values()].flat().flatMap((s) => (s.nib === 'tape' ? [s.id] : [])));
  emit();
}

// --- Typing ---

/** The text box or shape being typed in. `isNew` means it is not on the page yet. */
export interface InkTyping {
  stroke: InkStroke;
  isNew: boolean;
}

let typing: InkTyping | null = null;

export const useInkTyping = () => useSyncExternalStore(subscribe, () => typing);

export function typeIn(stroke: InkStroke): void {
  typing = { stroke, isNew: false };
  emit();
}

export function typeInNewBox(page: number, x: number, y: number, look: Pick<InkStroke, 'color' | 'textSize' | 'textWidth'>): void {
  if (!openPdf) return;
  const now = Date.now();
  const points = [Math.round(x), Math.round(y), 50, Math.round(x), Math.round(y), 50];
  const stroke: InkStroke = {
    ...look, id: crypto.randomUUID(), pdf: openPdf, page, tool: 'pen', nib: 'text', width: 1, points, createdAt: now, updatedAt: now,
  };
  typing = { stroke, isNew: true };
  emit();
}

/** The editor saves as it closes */
export function stopTyping(): void {
  if (!typing) return;
  typing = null;
  emit();
}

/** Saves what is being typed on a note at once, because the note is about to close. */
export function finishBoardTyping(): void {
  if (typing && isBoard(typing.stroke.page)) flushSync(stopTyping);
}

// --- Lasso selection ---

export interface InkSelection {
  page: number;
  ids: ReadonlySet<string>;
}

let selection: InkSelection | null = null;

export const useInkSelection = () => useSyncExternalStore(subscribe, () => selection);

export function selectInk(page: number, strokes: readonly InkStroke[]): void {
  if (strokes.length === 0 && !selection) return;
  selection = strokes.length > 0 ? { page, ids: new Set(strokes.map((s) => s.id)) } : null;
  emit();
}

export const clearInkSelection = () => selectInk(0, []);

/** Strokes erased since, here or on another device, are left out */
export const selectedInk = (): InkStroke[] =>
  selection ? (pages.get(selection.page) ?? NO_STROKES).filter((s) => selection?.ids.has(s.id)) : [];

export function deleteSelectedInk(): void {
  const strokes = selectedInk();
  clearInkSelection();
  eraseStrokes(strokes);
}

/** For the arrow keys. It stops at the edges of the page's width and at its top. */
export function nudgeSelectedInk(dx: number, dy: number): void {
  const strokes = selectedInk();
  if (strokes.length === 0) return;
  const { left, top, right } = boxAround(strokes);
  const edges = isBoard(strokes[0].page) ? boardEdges : PAGE_EDGES;
  const across = dx < 0 ? Math.max(dx, Math.min(0, edges.left - left)) : Math.min(dx, Math.max(0, edges.right - right));
  changeStrokes(strokes, (s) => shiftStroke(s, { dx: across, dy: Math.max(dy, Math.min(0, edges.top - top)) }));
}

// --- Moving ink to another page ---

let clipboard: readonly InkStroke[] = [];
/** The next tap on a page, note or whiteboard puts the clipboard there */
let placing = false;

export const useClipboard = () => useSyncExternalStore(subscribe, () => clipboard);
export const usePlacing = () => useSyncExternalStore(subscribe, () => placing);
export const isPlacingInk = () => placing;

export function copySelectedInk(): void {
  const strokes = selectedInk();
  if (strokes.length > 0) clipboard = strokes;
  emit();
}

export function startPlacing(): void {
  if (clipboard.length === 0) return;
  selection = null;
  placing = true;
  emit();
}

export function stopPlacing(): void {
  if (!placing) return;
  placing = false;
  emit();
}

/** Puts the clipboard with its middle at this point, or as near as the edges allow, and selects it */
export function placeInk(page: number, x: number, y: number, edges: InkBox): void {
  placing = false;
  const { left, top, right, bottom } = boxAround(clipboard);
  const within = (v: number, low: number, high: number) => Math.max(low, Math.min(v, high));
  const dx = within(x - (left + right) / 2, edges.left - left, edges.right - right);
  const dy = within(y - (top + bottom) / 2, edges.top - top, edges.bottom - bottom);
  const added = addStrokes(clipboard.map((stroke) => {
    const { id: _id, pdf: _pdf, createdAt: _createdAt, updatedAt: _updatedAt, on: _on, ...rest } = shiftStroke(stroke, { dx, dy });
    return { ...rest, page };
  }));
  selectInk(page, added);
}

/** In front of the rest of the page's ink, or behind it. Ink is drawn in the order it was made. */
export function layerSelectedInk(toFront: boolean): void {
  const strokes = selectedInk();
  const others = (selection && pages.get(selection.page)?.filter((s) => !selection?.ids.has(s.id))) || [];
  if (strokes.length === 0 || others.length === 0) return;
  const start = toFront ? others[others.length - 1].createdAt + 1 : others[0].createdAt - strokes.length;
  const order = new Map(strokes.map((s, i) => [s.id, start + i]));
  changeStrokes(strokes, (s) => ({ ...s, createdAt: order.get(s.id) ?? s.createdAt }));
}

/** The copy sits a little to one side, on the page, and becomes the selection */
export function duplicateSelectedInk(): void {
  const strokes = selectedInk();
  if (!selection || strokes.length === 0) return;
  const { right, left } = boxAround(strokes);
  const edges = isBoard(selection.page) ? boardEdges : PAGE_EDGES;
  const dx = right + 250 <= edges.right || left - edges.left < 250 ? 250 : -250;
  const now = Date.now();
  const copies = strokes.map((stroke, i) => ({
    ...shiftStroke(stroke, { dx, dy: 250 }),
    id: crypto.randomUUID(),
    createdAt: now + i,
    updatedAt: now,
  }));
  commit(copies.map((copy) => ({ id: copy.id, before: null, after: copy })));
  selectInk(selection.page, copies);
}

// --- Backup file ---

export async function exportInk(): Promise<InkStroke[]> {
  const all = await withDb((db) => db.getAll('strokes'));
  return all.filter((s) => !s.deleted).map(({ dirty: _dirty, ...stroke }) => stroke);
}

/** Returns how many strokes were new or newer. */
export async function importInk(list: unknown): Promise<number> {
  if (!Array.isArray(list)) return 0;
  const saved = await saveNewer(list.filter(isInkStroke), true);
  show(saved);
  emit();
  void syncInk();
  return saved.length;
}

// --- Sync ---

/** Everything about a stroke that has no column of its own */
const SYNCED = [
  'tool', 'nib', 'color', 'width', 'points', 'createdAt', 'text', 'textSize', 'textWish', 'textWidth', 'textFixed',
  'textColor', 'shape', 'angle', 'fill', 'fillOpacity', 'dash', 'on',
] as const;

interface InkRow {
  id: string;
  pdf_fingerprint: string;
  page_number: number;
  payload: Pick<InkStroke, (typeof SYNCED)[number]>;
  deleted: boolean;
  updated_at: number;
  seq: number;
}

const fromRow = (row: InkRow): InkStroke => ({
  ...row.payload,
  id: row.id,
  pdf: row.pdf_fingerprint,
  page: row.page_number,
  updatedAt: row.updated_at,
  ...(row.deleted ? { deleted: true } : {}),
});

async function runSync(): Promise<InkSync> {
  const supabase = getSupabaseClient();
  const userId = (await supabase?.auth.getSession())?.data.session?.user.id;
  if (!supabase || !userId) return 'signed_out';
  const failed = (error: { code?: string }): InkSync =>
    error.code === 'PGRST205' || error.code === '42P01' ? 'no_table' : 'offline';

  const send = (strokes: readonly InkStroke[]) =>
    supabase.from('ink_strokes').upsert(
      strokes.map((s) => ({
        user_id: userId,
        id: s.id,
        pdf_fingerprint: s.pdf,
        page_number: s.page,
        payload: Object.fromEntries(SYNCED.map((key) => [key, s[key]])),
        deleted: Boolean(s.deleted),
        updated_at: s.updatedAt,
      })),
      { onConflict: 'user_id,id' }
    );

  // Straight into the cloud, whose copy never becomes older. They stay waiting for the device too.
  const refused = keeper.waiting();
  if (refused.length > 0) await send(refused);

  for (;;) {
    const batch = await withDb((db) => db.getAllFromIndex('strokes', 'by-dirty', 1, BATCH));
    if (batch.length === 0) break;
    const { error } = await send(batch);
    if (error) return failed(error);
    await withDb((db) => change(db, 'strokes', async (store) => {
      for (const sent of batch) {
        const mine = await store.get(sent.id);
        // Changed again while it was being sent: leave it for the next round
        if (!mine || mine.updatedAt !== sent.updatedAt) continue;
        const { dirty: _dirty, ...clean } = mine;
        await store.put(clean);
      }
    }));
  }

  const cursor = (await withDb((db) => db.get('cursors', userId))) ?? 0;
  let from = Math.max(0, cursor - REFETCH);
  for (;;) {
    const { data, error } = await supabase
      .from('ink_strokes')
      .select('id,pdf_fingerprint,page_number,payload,deleted,updated_at,seq')
      .eq('user_id', userId)
      .gt('seq', from)
      .order('seq')
      .limit(BATCH);
    if (error) return failed(error);
    const rows = data as InkRow[];
    if (rows.length === 0) break;
    show(await saveNewer(rows.map(fromRow).filter(isInkStroke), false));
    emit();
    from = rows[rows.length - 1].seq;
    if (from > cursor) await withDb((db) => db.put('cursors', from, userId));
  }
  return 'synced';
}

let running: Promise<void> | null = null;
let again = false;
let timer: number | undefined;

/** Sends new ink and fetches the other devices' ink. Never throws: ink stays on the device until it is sent. */
export function syncInk(): Promise<void> {
  window.clearTimeout(timer);
  if (running) {
    again = true;
    return running;
  }
  running = runSync()
    .catch((): InkSync => 'offline')
    .then((sync) => {
      running = null;
      emit(sync);
      if (!again) return;
      again = false;
      return syncInk();
    });
  return running;
}

function queueSync(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void syncInk(), 1500);
}

/** Picks up ink from another device or tab when the reader comes back, and sends the rest when they leave. */
document.addEventListener('visibilitychange', () => {
  if (!openPdf) return;
  if (document.visibilityState === 'visible') void Promise.all([load(openPdf), load(openBoard)]).then(syncInk);
  else void syncInk();
});
