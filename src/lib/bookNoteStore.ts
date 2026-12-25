import { openDB, type DBSchema } from 'idb';
import { useSyncExternalStore } from 'react';
import type { HighlightThread, ThreadNote } from '../types';
import {
  INK_BLOCK,
  isBlank,
  isBookNote,
  liveBlocks,
  mergeBookNotes,
  noteText,
  noteVersion,
  type BoardInfo,
  type BookNote,
  type NoteBlock,
} from './bookNotes';
import { boardBlocks, drawnBox, typedOn } from './boards';
import { boardPictures } from './boardPictures';
import type { InkStroke } from './ink';
import { endKey, type LinkEnd } from './links';
import { change, deviceDb, keepUntilSaved } from './deviceDb';
import { noteSearchWords } from './noteImages';
import { deleteInkForNote, finishBoardTyping, onInkBack } from './inkStore';
import { cleanNoteHtml, textToNoteHtml } from './noteHtml';
import { getSupabaseClient } from './supabase';

/**
 * Big notes have their own small database, like ink. A note is saved on the device first (`dirty` until the cloud
 * has it), then synced. `seq` is the cloud version this copy was last joined with.
 */
type SavedNote = BookNote & { dirty?: 1; seq?: number };

interface NotesDB extends DBSchema {
  notes: { key: string; value: SavedNote; indexes: { 'by-pdf': string; 'by-dirty': number } };
  /** How far each account's changes have been fetched */
  cursors: { key: string; value: number };
}

export type NoteSync =
  | 'idle'
  | 'synced'
  | 'signed_out'
  /** The owner has not run the notes SQL yet */
  | 'no_table'
  | 'offline'
  /** The device refused to save. The note is on screen only. */
  | 'not_saved';

export interface NotePreviewAt {
  id: string;
  /** The badge on the screen */
  left: number;
  top: number;
  bottom: number;
}

/** The other side of a link, and the link itself */
export interface Linked {
  linkId: string;
  end: LinkEnd;
}

const BATCH = 100;
/** Fetches a few changes again, in case two devices saved at the same moment */
const REFETCH = 100;
const TYPING_MS = 500;

let openPdf: string | null = null;
let known = new Map<string, BookNote>();
/** Made from a highlight's note just to show it. Saved only once the reader changes something. */
let unsaved = new Set<string>();
let list: readonly BookNote[] = [];
let boards: readonly BookNote[] = [];
let links: readonly BookNote[] = [];
/** What each thing is linked to, by `endKey` */
let linked: ReadonlyMap<string, readonly Linked[]> = new Map();
let sync: NoteSync = 'idle';
/** The saved notes could not be read, so some may be missing on screen */
let loadFailed = false;
let openId: string | null = null;
/** What waits for a tap on the page: a new note, a note that gets a badge, or a page chat */
let placing: { noteId?: string; chat?: true } | null = null;
let preview: NotePreviewAt | null = null;
/** While set, the badges of notes and page chats can be moved and resized. Otherwise they stay where they are. `id` is the one chosen. */
let arranging: { id: string | null } | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

function refresh(): void {
  const all = [...known.values()]
    .filter((note) => !note.deleted && !unsaved.has(note.id))
    .sort((a, b) => a.page - b.page || (a.spot?.y ?? 0) - (b.spot?.y ?? 0) || a.createdAt - b.createdAt);
  list = all.filter((note) => !note.board && !note.link);
  boards = all.filter((note) => note.board);
  const nextLinks = all.filter((note) => note.link).sort((a, b) => a.createdAt - b.createdAt);
  if (nextLinks.length !== links.length || nextLinks.some((note, i) => note.id !== links[i].id)) {
    links = nextLinks;
    linked = indexLinks(links);
  }
  emit();
}

function indexLinks(all: readonly BookNote[]): ReadonlyMap<string, readonly Linked[]> {
  const index = new Map<string, Linked[]>();
  const add = (from: LinkEnd, end: LinkEnd, linkId: string) => {
    const mine = index.get(endKey(from)) ?? [];
    // Two devices may have made the same link
    if (!mine.some((other) => endKey(other.end) === endKey(end))) index.set(endKey(from), [...mine, { linkId, end }]);
  };
  for (const { id, link } of all) {
    if (!link) continue;
    add(link.a, link.b, id);
    add(link.b, link.a, id);
  }
  return index;
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** Every note of the open book, by page */
export const useBookNotes = () => useSyncExternalStore(subscribe, () => list);
/** Every whiteboard of the open book, by page */
export const useBoards = () => useSyncExternalStore(subscribe, () => boards);
/** Whether a chat has a whiteboard, so its highlight counts as used */
export const hasBoard = (threadId: string) => boards.some((b) => b.board?.threadId === threadId);
/** Everything that is linked in the open book. The other side may have been deleted since. */
export const useLinked = () => useSyncExternalStore(subscribe, () => linked);
export const hasLinks = (end: LinkEnd) => linked.has(endKey(end));
export const useBookNote = (id: string | null) =>
  useSyncExternalStore(subscribe, () => {
    const note = id ? known.get(id) : undefined;
    return note && !note.deleted && !unsaved.has(note.id) ? note : null;
  });
export const useNoteSync = () => useSyncExternalStore(subscribe, syncNow);
export const useOpenNote = () => useSyncExternalStore(subscribe, () => (openId && known.get(openId)) || null);
export const useIsNoteOpen = () => useSyncExternalStore(subscribe, () => openId !== null);
export const usePlacingNote = () => useSyncExternalStore(subscribe, () => placing);
export const useArrangingBadges = () => useSyncExternalStore(subscribe, () => arranging);
export const useNotePreview = () => useSyncExternalStore(subscribe, () => preview);

// --- Device storage ---

const withDb = deviceDb<NotesDB>((dropped) =>
  openDB<NotesDB>('marginmd-notes', 1, {
    upgrade(db) {
      const notes = db.createObjectStore('notes', { keyPath: 'id' });
      notes.createIndex('by-pdf', 'pdf');
      notes.createIndex('by-dirty', 'dirty');
      db.createObjectStore('cursors');
    },
    // iPad Safari can drop the connection while the app is in the background
    terminated: dropped,
  })
);

function bare({ dirty: _dirty, seq: _seq, ...note }: SavedNote): BookNote {
  return note;
}

/** Joins notes with the device's copies. Returns what the device now has. */
function saveOnDevice(notes: readonly BookNote[]): Promise<BookNote[]> {
  return withDb((db) => change(db, 'notes', async (store) => {
    const saved: BookNote[] = [];
    for (const note of notes) {
      const mine = await store.get(note.id);
      const next = mine ? mergeBookNotes(bare(mine), note) : note;
      if (!mine || noteVersion(mine) !== noteVersion(next)) {
        await store.put({ ...next, dirty: 1, ...(mine?.seq === undefined ? {} : { seq: mine.seq }) });
      }
      saved.push(next);
    }
    return saved;
  }));
}

/** Notes the device has refused so far */
const keeper = keepUntilSaved<BookNote>({
  key: 'marginmd.notes.unsaved',
  isItem: isBookNote,
  save: saveOnDevice,
  onChange: () => {
    emit();
    if (!keeper.problem()) queueSync();
  },
});
const syncNow = (): NoteSync => (keeper.problem() || loadFailed ? 'not_saved' : sync);
export const useNoteProblem = () => useSyncExternalStore(subscribe, keeper.problem);

/** Puts notes on screen, joined with what is being written now. */
function show(notes: readonly BookNote[]): void {
  for (const note of notes) {
    if (note.pdf !== openPdf) continue;
    const mine = known.get(note.id);
    known.set(note.id, mine && !unsaved.has(note.id) ? mergeBookNotes(mine, note) : note);
    unsaved.delete(note.id);
  }
  if (openId && known.get(openId)?.deleted) openId = null;
  refresh();
}

let loadTimer: number | undefined;
async function loadOpenPdf(): Promise<void> {
  const pdf = openPdf;
  if (!pdf) return;
  try {
    const saved = await withDb((db) => db.getAllFromIndex('notes', 'by-pdf', pdf));
    loadFailed = false;
    if (openPdf === pdf) show([...saved.map(bare), ...keeper.waiting()]);
  } catch {
    loadFailed = true;
    if (openPdf === pdf) show(keeper.waiting());
    window.clearTimeout(loadTimer);
    loadTimer = window.setTimeout(() => void loadOpenPdf(), 10_000);
  }
  await keeper.retry();
}

export function openBookNotes(pdf: string | null): void {
  if (pdf === openPdf) return;
  closeNote();
  openPdf = pdf;
  known = new Map();
  unsaved = new Set();
  placing = null;
  arranging = null;
  refresh();
  void loadOpenPdf().then(syncBookNotes);
}

function save(note: BookNote): void {
  // Also after a failure, because the cloud may still take it
  void keeper.save([note]).then(queueSync);
}

// --- Changing notes ---

let typingId: string | null = null;
let typingTimer: number | undefined;

/** Saves what has been typed so far. Lists are refreshed only now, so typing stays light. */
export function finishTyping(): void {
  window.clearTimeout(typingTimer);
  const note = typingId && known.get(typingId);
  typingId = null;
  if (!note) return;
  const clean = { ...note, blocks: note.blocks.map((b) => (b.html ? { ...b, html: cleanNoteHtml(b.html) } : b)) };
  known.set(note.id, clean);
  refresh();
  save(clean);
}

const nextTime = (before: number) => Math.max(Date.now(), before + 1);

/** `typing` waits for a pause before saving */
function write(next: BookNote, typing = false): void {
  known.set(next.id, next);
  unsaved.delete(next.id);
  if (typingId && typingId !== next.id) finishTyping();
  if (typing) {
    typingId = next.id;
    window.clearTimeout(typingTimer);
    typingTimer = window.setTimeout(finishTyping, TYPING_MS);
    return;
  }
  typingId = next.id;
  finishTyping();
}

type NoteHead = Pick<BookNote, 'board' | 'title' | 'place' | 'spot' | 'topic' | 'topicFrom' | 'mark' | 'page' | 'paper'>;

export function changeNote(id: string, change: Partial<NoteHead>, typing = false): void {
  const note = known.get(id);
  if (!note) return;
  const at = nextTime(note.updatedAt);
  write({ ...note, ...change, headAt: at, updatedAt: at }, typing);
}

/** Saves the words of the sheet. Older notes could hold several pieces of writing, which become one here. */
export function writeSheet(id: string, html: string): void {
  const note = known.get(id);
  if (!note) return;
  const at = nextTime(note.updatedAt);
  const [first, ...others] = liveBlocks(note).filter((b) => b.kind === 'text');
  const gone = new Set(others.map((b) => b.id));
  const blocks = note.blocks.map((b): NoteBlock =>
    b.id === first?.id ? { ...b, html, updatedAt: at } : gone.has(b.id) ? { id: b.id, kind: b.kind, order: b.order, updatedAt: at, deleted: true } : b
  );
  write({ ...note, updatedAt: at, blocks: first ? blocks : [...blocks, textBlock(html, 0, at)] }, true);
}

/** The note as it is this moment, for work that ends later */
export const noteNow = (id: string): BookNote | undefined => known.get(id);

/** Adds these blocks, or puts them in place of the ones with the same ids */
export function putBlocks(id: string, blocks: readonly NoteBlock[], typing = false): void {
  const note = known.get(id);
  if (!note || note.deleted || blocks.length === 0) return;
  const at = nextTime(note.updatedAt);
  const ids = new Set(blocks.map((b) => b.id));
  write({ ...note, updatedAt: at, blocks: [...note.blocks.filter((b) => !ids.has(b.id)), ...blocks.map((b) => ({ ...b, updatedAt: at }))] }, typing);
}

/** Marks the note as drawn on, or not any more. Each change counts, so a note deleted elsewhere comes back with its ink. */
export function markNoteInk(id: string, hasInk: boolean, width: number, typed?: string): void {
  const note = known.get(id);
  if (!note) return;
  const at = nextTime(note.updatedAt);
  const mine = note.blocks.find((b) => b.id === INK_BLOCK);
  if (!mine && !hasInk) return;
  const block: NoteBlock = {
    id: INK_BLOCK, kind: 'ink', order: 1e9, updatedAt: at,
    ...(hasInk ? { width: (!mine?.deleted && mine?.width) || width, ...(typed ? { typed } : {}) }
      // The width is needed again if the ink comes back from the recycle bin
      : { ...(mine?.width ? { width: mine.width } : {}), deleted: true }),
  };
  write({ ...note, updatedAt: at, blocks: [...note.blocks.filter((b) => b.id !== INK_BLOCK), block] }, true);
}

const textBlock = (html: string, order: number, at: number): NoteBlock => ({
  id: crypto.randomUUID(), kind: 'text', html, order, updatedAt: at,
});

export function createNote(head: Pick<BookNote, 'page' | 'place' | 'spot' | 'topic' | 'topicFrom' | 'paper'>): void {
  if (!openPdf) return;
  const now = Date.now();
  const note: BookNote = {
    ...head, id: crypto.randomUUID(), pdf: openPdf, title: '', blocks: [textBlock('', 0, now)],
    createdAt: now, headAt: now, updatedAt: now,
  };
  write(note);
  openNote(note.id);
}

export function createBoard(page: number, board: BoardInfo): BookNote | null {
  if (!openPdf) return null;
  const now = Date.now();
  const note: BookNote = {
    id: crypto.randomUUID(), pdf: openPdf, page, place: 'page', title: '', board, blocks: [], createdAt: now, headAt: now, updatedAt: now,
  };
  write(note);
  return note;
}

export function linkTogether(a: LinkEnd, b: LinkEnd, page: number): void {
  if (!openPdf || endKey(a) === endKey(b) || linked.get(endKey(a))?.some(({ end }) => endKey(end) === endKey(b))) return;
  // A note that was only opened to be shown must exist from now on
  for (const { kind, id } of [a, b]) {
    const note = kind === 'note' && unsaved.has(id) ? known.get(id) : undefined;
    if (note) write(note);
  }
  const now = Date.now();
  write({
    id: crypto.randomUUID(), pdf: openPdf, page, place: 'page', title: '', link: { a, b }, blocks: [], createdAt: now, headAt: now, updatedAt: now,
  });
}

/** The links between these two. More than one when two devices linked them at the same time. */
export const linksBetween = (a: LinkEnd, b: LinkEnd): string[] =>
  links.flatMap(({ id, link }) => {
    const ends = link ? [endKey(link.a), endKey(link.b)] : [];
    return ends.includes(endKey(a)) && ends.includes(endKey(b)) ? [id] : [];
  });

/** Gives the note that holds a whiteboard the shape of its drawing, so the preview fits it. */
export function saveBoardLook(id: string, strokes: readonly InkStroke[]): void {
  const board = known.get(id);
  const holder = known.get(board?.board?.noteId ?? '');
  const block = holder && boardBlocks(holder).find((b) => b.board === id);
  if (!board || !holder || !block) return;
  const { typed: _typed, ...rest } = block;
  // Also what its pictures were found with
  const typed = [...new Set([typedOn(strokes), ...noteSearchWords(board).split('\n')])].filter(Boolean).join('\n').slice(0, 4000);
  const next = { ...rest, box: drawnBox(strokes, boardPictures(board).map((p) => p.box)), ...(typed ? { typed } : {}) };
  if (JSON.stringify(next.box) !== JSON.stringify(block.box) || typed !== (block.typed ?? '')) putBlocks(holder.id, [next], true);
}

/** What went with a deleted note or whiteboard, for the undo */
const wentWith = new Map<string, { boards: BookNote[]; block?: NoteBlock }>();

export function deleteBookNote(id: string): BookNote | null {
  if (typingId === id) finishTyping();
  const note = known.get(id);
  if (!note || note.deleted) return null;
  if (unsaved.delete(id)) {
    known.delete(id);
    if (openId === id) openId = null;
    refresh();
    return null;
  }
  const holder = note.board?.noteId ? known.get(note.board.noteId) : undefined;
  const block = holder && boardBlocks(holder).find((b) => b.board === id);
  if (holder && block) putBlocks(holder.id, [{ id: block.id, kind: block.kind, order: block.order, updatedAt: 0, deleted: true }]);
  // Its whiteboards go with it
  wentWith.set(id, { boards: boardBlocks(note).flatMap((b) => deleteBookNote(b.board) ?? []), block });
  const at = nextTime(note.updatedAt);
  if (openId === id) openId = block && holder && !holder.deleted ? holder.id : null;
  if (preview?.id === id) preview = null;
  write({
    ...note, title: '', headAt: at, updatedAt: at, deleted: true,
    blocks: note.blocks.map(({ id: blockId, kind, order }) => ({ id: blockId, kind, order, updatedAt: at, deleted: true })),
  });
  return note;
}

/** Brings back a note that was just deleted */
export function restoreBookNote(note: BookNote): void {
  if (note.pdf !== openPdf) return;
  const at = nextTime(known.get(note.id)?.updatedAt ?? note.updatedAt);
  write({ ...note, headAt: at, updatedAt: at, blocks: note.blocks.map((b) => ({ ...b, updatedAt: at })) });
  const { boards: gone = [], block } = wentWith.get(note.id) ?? {};
  wentWith.delete(note.id);
  gone.forEach(restoreBookNote);
  if (block && note.board?.noteId) putBlocks(note.board.noteId, [block]);
}

// --- The recycle bin ---

/** A note with its whiteboards, and the place it had in another note. Ask before deleting it. */
export function noteBundle(id: string): { notes: BookNote[]; holder?: { id: string; block: NoteBlock } } | null {
  finishTyping();
  const note = known.get(id);
  if (!note || note.deleted || unsaved.has(id) || isBlank(note)) return null;
  const holder = note.board?.noteId ? known.get(note.board.noteId) : undefined;
  const block = holder && boardBlocks(holder).find((b) => b.board === id);
  return {
    notes: [note, ...boardBlocks(note).flatMap((b) => (b.board && noteBundle(b.board)?.notes) || [])],
    ...(holder && block ? { holder: { id: holder.id, block } } : {}),
  };
}

/** Every note and whiteboard of a book, also of one that is not open */
export async function notesOf(pdf: string): Promise<BookNote[]> {
  finishTyping();
  await keeper.retry();
  const all = await withDb((db) => db.getAllFromIndex('notes', 'by-pdf', pdf));
  return all.filter((n) => !n.deleted).map(bare);
}

export async function isNoteDeleted(id: string): Promise<boolean> {
  const saved = await withDb((db) => db.get('notes', id));
  return !saved || Boolean(saved.deleted);
}

/** Changes notes of any book, on the device and on the screen */
async function saveAnywhere(notes: readonly BookNote[]): Promise<void> {
  show(notes);
  await keeper.save(notes);
  queueSync();
}

export async function bringBackNotes(notes: readonly BookNote[], holder?: { id: string; block: NoteBlock }): Promise<void> {
  finishTyping();
  const now = Date.now();
  const saved = await withDb((db) => Promise.all([...notes.map((n) => n.id), holder?.id ?? ''].map((id) => db.get('notes', id))));
  const back = notes.map((note, i): BookNote => {
    const at = Math.max(now, (saved[i]?.updatedAt ?? 0) + 1);
    return { ...note, deleted: undefined, headAt: at, updatedAt: at, blocks: note.blocks.map((b) => (b.deleted ? b : { ...b, updatedAt: at })) };
  });
  const inside = saved[notes.length];
  if (holder && inside && !inside.deleted) {
    const at = Math.max(now, inside.updatedAt + 1);
    back.push({ ...bare(inside), updatedAt: at, blocks: [...inside.blocks.filter((b) => b.id !== holder.block.id), { ...holder.block, updatedAt: at }] });
  }
  await saveAnywhere(back);
}

onInkBack((id) => void withDb((db) => db.get('notes', id)).then((saved) => {
  const mark = saved?.blocks.find((b) => b.id === INK_BLOCK);
  if (!saved || saved.deleted || !mark?.deleted || !mark.width) return;
  const at = nextTime(saved.updatedAt);
  return saveAnywhere([{
    ...bare(saved), updatedAt: at,
    blocks: [...saved.blocks.filter((b) => b.id !== INK_BLOCK), { id: INK_BLOCK, kind: 'ink', order: 1e9, updatedAt: at, width: mark.width }],
  }]);
}).catch(() => {}));

// --- The note window ---

/** Keeps the plain copy on the highlight up to date. Set by the app. */
let mirror: ((note: BookNote) => void) | null = null;

export function setNoteMirror(next: typeof mirror): void {
  mirror = next;
}

/** Finishes with the note in the window: saves it, or removes it when nothing was written. */
function settle(): void {
  finishBoardTyping();
  finishTyping();
  const note = openId ? known.get(openId) : undefined;
  if (!note) return;
  if (unsaved.has(note.id)) {
    unsaved.delete(note.id);
    known.delete(note.id);
    return;
  }
  if (note.threadId) mirror?.(note);
  if (isBlank(note) && !hasLinks({ kind: note.board ? 'board' : 'note', id: note.id })) deleteBookNote(note.id);
}

export function openNote(id: string): void {
  if (openId === id) return;
  settle();
  openId = known.has(id) ? id : null;
  preview = null;
  refresh();
}

export function closeNote(): void {
  if (!openId) return;
  settle();
  openId = null;
  refresh();
}

/** Goes back to the note that holds the whiteboard. One from a chat simply closes, and the chat is there again. */
export function closeBoard(): void {
  const holder = openId ? known.get(openId)?.board?.noteId : undefined;
  if (!openId) return;
  settle();
  openId = holder && known.get(holder) && !known.get(holder)?.deleted ? holder : null;
  refresh();
}

/** List signs and spacing differ between versions of the app, and are not a change by the reader */
const wordsOnly = (text: string) => text.replace(/^(?:[•☐☑]|\d+\.) /gm, '').replace(/\s+/g, ' ').trim();

/** Opens a highlight's note large. The note itself is untouched until the reader changes something. */
export function openThreadNote(thread: HighlightThread, note: ThreadNote, paper?: BookNote['paper']): void {
  if (thread.pdfFingerprint !== openPdf) return;
  const mine = known.get(note.id);
  if (mine && !mine.deleted) {
    // Changed since in the small form, on a device that did not have the large one yet
    if (!unsaved.has(note.id) && note.updatedAt > mine.updatedAt && wordsOnly(note.text) !== wordsOnly(noteText(mine))) {
      const at = nextTime(mine.updatedAt);
      const order = Math.max(0, ...mine.blocks.map((b) => b.order)) + 1;
      write({ ...mine, updatedAt: at, blocks: [...mine.blocks, textBlock(textToNoteHtml(note.text), order, at)] });
    }
    openNote(note.id);
    return;
  }
  // The highlight's own copy is alive, so an older deletion of the large one no longer counts
  const at = mine ? nextTime(mine.updatedAt) : note.updatedAt;
  settle();
  openId = null;
  known.set(note.id, {
    id: note.id, pdf: thread.pdfFingerprint, page: thread.pageNumber, title: '', place: 'page', threadId: thread.id,
    topic: thread.contextSnapshot?.topic, ...(paper ? { paper } : {}), blocks: [textBlock(note.text ? textToNoteHtml(note.text) : '', 0, at)],
    createdAt: note.createdAt, headAt: at, updatedAt: at,
  });
  unsaved.add(note.id);
  openId = note.id;
  preview = null;
  refresh();
}

export function placeNote(next: typeof placing): void {
  placing = next;
  preview = null;
  arranging = null;
  emit();
}

/** Starts and ends the mode in which badges can be moved, or chooses another one in it */
export function arrangeBadges(next: typeof arranging): void {
  if (next?.id === arranging?.id && Boolean(next) === Boolean(arranging)) return;
  if (next) {
    placing = null;
    preview = null;
  }
  arranging = next;
  emit();
}

export function previewNote(next: NotePreviewAt | null): void {
  if (next === preview) return;
  preview = next;
  emit();
}

// --- Backup file, and removing a PDF ---

export async function exportBookNotes(): Promise<BookNote[]> {
  finishTyping();
  const all = await withDb((db) => db.getAll('notes'));
  return all.filter((n) => !n.deleted).map(bare);
}

const cleaned = (note: BookNote): BookNote => ({
  ...note,
  blocks: note.blocks.map((b) => (b.html ? { ...b, html: cleanNoteHtml(b.html) } : b)),
});

/** Returns how many notes were read. */
export async function importBookNotes(incoming: unknown): Promise<number> {
  if (!Array.isArray(incoming)) return 0;
  const saved = await saveOnDevice(incoming.filter(isBookNote).map(cleaned));
  show(saved);
  void syncBookNotes();
  return saved.length;
}

/** Used when a PDF is removed together with its threads. */
export async function deleteNotesForPdf(pdf: string): Promise<void> {
  const all = await withDb((db) => db.getAllFromIndex('notes', 'by-pdf', pdf));
  const gone = all.filter((n) => !n.deleted).map((saved) => {
    const at = nextTime(saved.updatedAt);
    return {
      ...bare(saved), title: '', headAt: at, updatedAt: at, deleted: true,
      blocks: saved.blocks.map(({ id, kind, order }) => ({ id, kind, order, updatedAt: at, deleted: true })),
    };
  });
  await saveOnDevice(gone);
  show(gone);
  await Promise.all(all.map((n) => deleteInkForNote(n.id)));
  void syncBookNotes();
}

// --- Sync ---

interface NoteRow {
  id: string;
  payload: unknown;
  seq: number;
}

/** Joins cloud copies with the device's. What the cloud lacks stays marked to be sent. */
async function receive(rows: readonly NoteRow[]): Promise<void> {
  const joined = await withDb((db) => change(db, 'notes', async (store) => {
    const out: BookNote[] = [];
    for (const row of rows) {
      if (!isBookNote(row.payload)) continue;
      const theirs = cleaned(row.payload);
      const mine = await store.get(theirs.id);
      const next = mine ? mergeBookNotes(bare(mine), theirs) : theirs;
      const isBehind = noteVersion(next) !== noteVersion(theirs);
      await store.put({ ...next, seq: row.seq, ...(isBehind ? { dirty: 1 as const } : {}) });
      out.push(next);
    }
    return out;
  }));
  show(joined);
}

/** The versions of refused notes the cloud already has */
const sent = new Map<string, string>();

/** Puts a note the device refused straight into the cloud. The device's own copy joins it once it can save again. */
async function sendRefused(note: BookNote, userId: string): Promise<void> {
  const table = getSupabaseClient()?.from('book_notes');
  if (!table || sent.get(note.id) === noteVersion(note)) return;
  const { data, error } = await table.select('id,payload,seq').eq('user_id', userId).eq('id', note.id);
  if (error) return;
  const theirs = (data as NoteRow[])[0];
  const payload = theirs && isBookNote(theirs.payload) ? mergeBookNotes(cleaned(theirs.payload), note) : note;
  const row = { pdf_fingerprint: payload.pdf, payload, deleted: Boolean(payload.deleted), updated_at: payload.updatedAt };
  const { data: done } = await (theirs
    ? table.update(row).eq('user_id', userId).eq('id', note.id).eq('seq', theirs.seq).select('seq')
    : table.upsert({ ...row, user_id: userId, id: note.id, kind: kindOf(note) }, { onConflict: 'user_id,id', ignoreDuplicates: true }).select('seq'));
  if (done?.length) sent.set(note.id, noteVersion(note));
}

/** Older versions of the app fetch only the kinds they know, and would show a whiteboard or a link as an empty note */
const kindOf = (note: BookNote) => (note.link ? 'link' : note.board ? 'whiteboard' : 'note');

async function runSync(): Promise<NoteSync> {
  const supabase = getSupabaseClient();
  const userId = (await supabase?.auth.getSession())?.data.session?.user.id;
  if (!supabase || !userId) return 'signed_out';
  const failed = (error: { code?: string }): NoteSync =>
    error.code === 'PGRST205' || error.code === '42P01' ? 'no_table' : 'offline';

  for (const note of keeper.waiting()) await sendRefused(note, userId);

  // Fetch first, so what is sent already holds the other device's writing
  // Each kind has its own cursor, because a device that did not know whiteboards yet has passed some of them by
  for (const [kind, key] of [['whiteboard', `${userId}:boards`], ['link', `${userId}:links`], ['note', userId]]) {
    const cursor = (await withDb((db) => db.get('cursors', key))) ?? 0;
    let from = Math.max(0, cursor - REFETCH);
    for (;;) {
      const { data, error } = await supabase
        .from('book_notes').select('id,payload,seq').eq('user_id', userId).eq('kind', kind).gt('seq', from).order('seq').limit(BATCH);
      if (error) return failed(error);
      const rows = data as NoteRow[];
      if (rows.length === 0) break;
      await receive(rows);
      from = rows[rows.length - 1].seq;
      if (from > cursor) await withDb((db) => db.put('cursors', from, key));
    }
  }

  const waiting = await withDb((db) => db.getAllFromIndex('notes', 'by-dirty', 1));
  for (const { id } of waiting) {
    // Tried again when another device saved the same note in between
    for (let attempt = 0; ; attempt++) {
      const mine = await withDb((db) => db.get('notes', id));
      if (!mine?.dirty) break;
      if (attempt === 4) return 'offline';
      const row = { pdf_fingerprint: mine.pdf, payload: bare(mine), deleted: Boolean(mine.deleted), updated_at: mine.updatedAt };
      const table = supabase.from('book_notes');
      const { data, error } = await (mine.seq === undefined
        ? table
            .upsert({ ...row, user_id: userId, id, kind: kindOf(mine) }, { onConflict: 'user_id,id', ignoreDuplicates: true })
            .select('seq')
        : table.update(row).eq('user_id', userId).eq('id', id).eq('seq', mine.seq).select('seq'));
      if (error) return failed(error);
      const seq = (data as { seq: number }[])[0]?.seq;
      if (seq !== undefined) {
        await withDb((db) => change(db, 'notes', async (store) => {
          const now = await store.get(id);
          if (now) {
            const { dirty: _dirty, ...clean } = now;
            // Changed again while it was being sent: leave it for the next round
            await store.put({ ...(noteVersion(now) === noteVersion(mine) ? clean : now), seq });
          }
        }));
        break;
      }
      const theirs = await supabase.from('book_notes').select('id,payload,seq').eq('user_id', userId).eq('id', id);
      if (theirs.error) return failed(theirs.error);
      if (theirs.data.length > 0) await receive(theirs.data as NoteRow[]);
      else await withDb((db) => db.put('notes', { ...bare(mine), dirty: 1 }));
    }
  }
  return 'synced';
}

let running: Promise<void> | null = null;
let again = false;
let timer: number | undefined;

/** Never throws: notes stay on the device until they are sent. */
export function syncBookNotes(): Promise<void> {
  window.clearTimeout(timer);
  if (running) {
    again = true;
    return running;
  }
  running = runSync()
    .catch((): NoteSync => 'offline')
    .then((result) => {
      running = null;
      sync = result;
      emit();
      if (!again) return;
      again = false;
      return syncBookNotes();
    });
  return running;
}

function queueSync(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => void syncBookNotes(), 1500);
}

/** Picks up notes from another device or tab when the reader comes back, and sends the rest when they leave. */
document.addEventListener('visibilitychange', () => {
  if (!openPdf) return;
  if (document.visibilityState === 'visible') {
    void loadOpenPdf().then(syncBookNotes);
    return;
  }
  finishTyping();
  const note = openId && !unsaved.has(openId) ? known.get(openId) : undefined;
  if (note?.threadId && !isBlank(note)) mirror?.(note);
  void syncBookNotes();
});
