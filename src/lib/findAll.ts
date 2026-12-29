import { liveBlocks, noteBody, type BookNote, type NoteMark, type NotePicture } from './bookNotes';
import { boardBlocks } from './boards';
import { noteLibrary, notePictures, noteSearchWords, searchOf } from './noteImages';
import { liveNotes } from './notes';
import { PAGE_CHAT, threadTitle } from './pageChats';
import { stripMarkdownForSearch } from './pdfSearch';
import { getEffectiveSideQuestionExcerpt } from './pdfTextOrganizer';
import { bestPlace, findTerms, fold, snippetAt, type SearchWords, type Snippet, type WordMatch } from './searchWords';
import { cleanPdfExcerptPreview } from './textCleanup';
import type { ChatMessage, HighlightThread, ImageLibrary, OutlineEntry, SideQuestionThread } from '../types';

/** What a result is. `book` is the text of the book, which `runProgressivePdfSearch` goes through. */
export type FindKind = 'book' | 'heading' | 'highlight' | 'question' | 'answer' | 'answer-picture' | 'side' | 'note' | 'board' | 'picture' | 'ink' | 'passmed';

export const FIND_KINDS: ReadonlyArray<readonly [id: FindKind, label: string]> = [
  ['book', 'Book text'],
  ['passmed', 'PassMedicine'],
  ['heading', 'Headings'],
  ['highlight', 'Highlights'],
  ['question', 'My questions'],
  ['answer', 'AI answers'],
  ['answer-picture', 'AI answers with pictures'],
  ['side', 'Side chats'],
  ['note', 'Notes'],
  ['board', 'Whiteboards'],
  ['picture', 'Pictures'],
  ['ink', 'Drawings'],
];

/** What it holds, or has beside it */
export type FindHas = 'picture' | 'board' | 'note' | 'link' | 'table' | 'diagram' | 'sources';

export const FIND_HAS: ReadonlyArray<readonly [id: FindHas, label: string]> = [
  ['table', 'A table'],
  ['diagram', 'A diagram'],
  ['picture', 'Pictures'],
  ['board', 'A whiteboard'],
  ['note', 'My note'],
  ['link', 'Links'],
  ['sources', 'Web sources'],
];

export interface FindFilters {
  match: WordMatch;
  whole: boolean;
  /** Empty for everything. Several give all of them together, as in every list below except `has`. */
  kinds: readonly FindKind[];
  /** All of these at once */
  has: readonly FindHas[];
  /** `ai`, or the colour of plain highlights */
  colors: readonly string[];
  marks: readonly NoteMark[];
  models: readonly string[];
  modes: readonly string[];
  from: number | null;
  to: number | null;
  /** Changed in the last so many days. 0 for any time. */
  days: number;
  newestFirst: boolean;
}

export const NO_FILTERS: FindFilters = {
  match: 'phrase', whole: false, kinds: [], has: [], colors: [], marks: [], models: [], modes: [], from: null, to: null, days: 0, newestFirst: false,
};

/** How many kinds of filter are on, without `kinds`, which are always in sight */
export const filtersOn = (f: FindFilters): number =>
  [f.match !== 'phrase', f.whole, f.has.length > 0, f.colors.length > 0, f.marks.length > 0, f.models.length > 0, f.modes.length > 0, f.from !== null || f.to !== null, f.days > 0, f.newestFirst].filter(Boolean).length;

/** Something is chosen that can be listed without any words to search for */
export const canBrowse = (f: FindFilters): boolean =>
  f.kinds.some((kind) => kind !== 'book') || f.has.length > 0 || f.colors.length > 0 || f.marks.length > 0 || f.models.length > 0 || f.modes.length > 0 || f.from !== null || f.to !== null || f.days > 0;

/** The book's own text has no colour, date or model, so with such a filter it is left out. */
export const wantsBook = (f: FindFilters): boolean =>
  (f.kinds.length === 0 || f.kinds.includes('book')) &&
  f.has.length === 0 && f.colors.length === 0 && f.marks.length === 0 && f.models.length === 0 && f.modes.length === 0 && f.days === 0;

export interface FindItem {
  id: string;
  kind: Exclude<FindKind, 'book' | 'side' | 'answer-picture'>;
  /** In a side chat, opened from words inside an answer */
  inSide?: boolean;
  /** An AI answer that holds a picture itself, made or found by the AI. `src` is missing for one drawn as SVG. */
  shows?: { src?: string };
  page: number;
  /** What is searched, and shown as the result */
  text: string;
  /** The passage a message or note is about */
  about?: string;
  /** When it last changed. Without it, it has no date. */
  at?: number;
  /** `ai`, or the colour of a plain highlight */
  color?: string;
  mark?: NoteMark;
  model?: string;
  mode?: string;
  has: ReadonlySet<FindHas>;
  thread?: HighlightThread;
  sideId?: string;
  /** A message, or a note on a highlight */
  messageId?: string;
  /** A large note or a whiteboard */
  note?: BookNote;
  /** What keeps the picture */
  holderId?: string;
  picture?: NotePicture;
  /** Set on what only PassMedicine has. `page` is then the number printed in the book. */
  lesson?: { lessonId: number; part: string };
}

/** What was typed or drawn, read from the device when the search opens */
export interface InkWords {
  /** By page of the book */
  pages: ReadonlyMap<number, { text: string; at: number }>;
  /** By whiteboard. Words under tape are left out. */
  boards: ReadonlyMap<string, string>;
}

export const NO_INK: InkWords = { pages: new Map(), boards: new Map() };

export interface FindBook {
  threads: readonly HighlightThread[];
  sides: readonly SideQuestionThread[];
  /** Every large note, also those on a highlight */
  notes: readonly BookNote[];
  boards: readonly BookNote[];
  outline: readonly OutlineEntry[];
  bookmarks: readonly number[];
  /** Keys of everything that is linked, from `endKey` */
  linked: Iterable<string>;
  ink: InkWords;
}

const plainWords = new WeakMap<ChatMessage, string>();

function messageWords(msg: ChatMessage): string {
  let text = plainWords.get(msg);
  if (text === undefined) {
    // Of a drawn figure only its words count, not its code
    const words = (msg.text || '').replace(/```svg\b[\s\S]*?(?:```|$)/gi, (figure) => figure.replace(/<style[\s\S]*?<\/style>|<[^>]*>/gi, ' '));
    plainWords.set(msg, (text = stripMarkdownForSearch(words)));
  }
  return text;
}

const ownPictures = new WeakMap<ChatMessage, { shows?: { src?: string } }>();

/** The first picture inside an answer. Pictures the reader added to the chat from a search are not in it. */
function pictureIn(msg: ChatMessage): FindItem['shows'] {
  let known = ownPictures.get(msg);
  if (!known) {
    const src = /!\[[^\]]*\]\(\s*<?(data:image\/[^\s)>]+|https:\/\/[^\s)>]+)/i.exec(msg.text)?.[1];
    known = src ? { shows: { src } } : /```svg\b/i.test(msg.text) ? { shows: {} } : {};
    ownPictures.set(msg, known);
  }
  return known.shows;
}

export function modelOf(msg: ChatMessage): string {
  if (msg.sourceLabel?.trim()) return msg.sourceLabel.trim();
  const base = (msg.modelUsed || msg.model || '').trim();
  return msg.providerLabel && base && !base.startsWith(msg.providerLabel) ? `${msg.providerLabel} / ${base}` : base;
}

const join = (...parts: ReadonlyArray<string | undefined>) => parts.map((p) => p?.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');

function noteWords(note: BookNote): string {
  return join(note.title, noteBody(note), noteSearchWords(note), note.place === 'topic' ? note.topic : '');
}

/** Everything the reader made in this book, and its headings, ready to be searched */
export function buildFindItems({ threads, sides, notes, boards, outline, bookmarks, linked, ink }: FindBook): FindItem[] {
  const items: FindItem[] = [];
  const threadsById = new Map(threads.map((t) => [t.id, t]));
  const large = new Map(notes.map((n) => [n.id, n]));
  const onHighlights = new Set<string>();
  const boardThreads = new Set(boards.map((b) => b.board?.threadId));
  const linkedIds = new Set<string>();
  for (const key of linked) linkedIds.add(key.replace(/^image:([^:]*):.*$/s, '$1').replace(/^\w+:/, '').replace(/#.*$/, ''));

  const addPictures = (library: ImageLibrary | undefined, holderId: string, rest: Pick<FindItem, 'page' | 'thread' | 'inSide' | 'color'>, queryOf?: (p: NotePicture) => string | undefined) => {
    for (const picture of library?.attachments ?? []) {
      const query = queryOf ? queryOf(picture) : library!.grids.find((g) => g.images.some((i) => i.imageUrl === picture.imageUrl))?.query;
      items.push({
        ...rest, id: `picture-${holderId}-${picture.imageUrl}`, kind: 'picture', text: join(picture.title || 'Picture', query, picture.domain), holderId, picture,
        has: new Set<FindHas>(['picture', ...(linkedIds.has(holderId) ? ['link' as const] : [])]),
      });
    }
  };

  const addMessages = (thread: HighlightThread, messages: readonly ChatMessage[], base: ReadonlySet<FindHas>, about: string, color: string, sideId?: string) => {
    for (const msg of messages) {
      const text = messageWords(msg);
      const isMine = msg.role === 'user';
      const shows = isMine ? undefined : pictureIn(msg);
      if (!text && !isMine && !shows) continue;
      const has = new Set(base);
      if (/\|\s*:?-{2,}/.test(msg.text)) has.add('table');
      if (/```(?:mermaid|svg)\b/i.test(msg.text)) has.add('diagram');
      if (msg.groundingSources?.length) has.add('sources');
      items.push({
        id: `message-${sideId ?? thread.id}-${msg.id}`, kind: isMine ? 'question' : 'answer', inSide: Boolean(sideId), page: thread.pageNumber,
        text: text || (isMine ? 'Question' : 'Picture'), shows, about, at: msg.timestamp, color, has, thread, sideId, messageId: msg.id,
        ...(isMine ? {} : { model: modelOf(msg) || undefined, mode: msg.modeName?.trim() || undefined }),
      });
    }
  };

  for (const thread of threads) {
    const has = new Set<FindHas>();
    const mine = liveNotes(thread);
    if (thread.imageLibrary?.attachments.length) has.add('picture');
    if (boardThreads.has(thread.id)) has.add('board');
    if (mine.length > 0) has.add('note');
    if (linkedIds.has(thread.id)) has.add('link');
    const color = thread.plain?.color ?? 'ai';
    const title = threadTitle(thread);
    const isPageChat = Boolean(thread.spot) && !thread.selectedText.trim();
    items.push({
      id: `highlight-${thread.id}`, kind: 'highlight', page: thread.pageNumber, color, has, thread, at: Math.max(thread.createdAt, thread.updatedAt),
      text: join(isPageChat ? PAGE_CHAT : title), about: cleanPdfExcerptPreview(thread.contextSnapshot?.topic),
    });
    addMessages(thread, thread.messages, has, isPageChat ? PAGE_CHAT : title, color);
    addPictures(thread.imageLibrary, thread.id, { page: thread.pageNumber, thread, color });
    for (const note of mine) {
      const whole = large.get(note.id);
      onHighlights.add(note.id);
      items.push({
        id: `note-${note.id}`, kind: 'note', page: thread.pageNumber, text: (whole && noteWords(whole)) || join(note.text), about: title, at: Math.max(note.updatedAt, whole?.updatedAt ?? 0),
        color, mark: whole?.mark, has: noteHas(whole, linkedIds.has(note.id)), thread, messageId: note.id, note: whole,
      });
    }
  }

  for (const side of sides) {
    const thread = threadsById.get(side.parentThreadId);
    if (!thread) continue;
    const quote = cleanPdfExcerptPreview(getEffectiveSideQuestionExcerpt(side));
    const has = new Set<FindHas>();
    if (side.imageLibrary?.attachments.length) has.add('picture');
    if (linkedIds.has(side.id)) has.add('link');
    items.push({ id: `highlight-${side.id}`, kind: 'highlight', inSide: true, page: side.pageNumber, text: quote || 'Side question', at: side.updatedAt, color: 'ai', has, thread, sideId: side.id });
    addMessages(thread, side.messages, has, quote, 'ai', side.id);
    addPictures(side.imageLibrary, side.id, { page: side.pageNumber, thread, inSide: true, color: 'ai' });
  }

  for (const note of notes) {
    if (!onHighlights.has(note.id)) {
      items.push({
        id: `note-${note.id}`, kind: 'note', page: note.page, text: noteWords(note) || 'Note', at: note.updatedAt, mark: note.mark, has: noteHas(note, linkedIds.has(note.id)), note,
        about: note.place === 'topic' ? undefined : note.topic,
      });
    }
    const pictures = notePictures(note);
    addPictures(noteLibrary(note), note.id, { page: note.page }, (p) => {
      const block = pictures.find((b) => b.picture.imageUrl === p.imageUrl);
      return block && searchOf(note, block)?.query;
    });
  }

  for (const board of boards) {
    const has = new Set<FindHas>(['board']);
    if (notePictures(board).length > 0) has.add('picture');
    if (linkedIds.has(board.id)) has.add('link');
    const thread = threadsById.get(board.board?.threadId ?? '');
    items.push({
      id: `board-${board.id}`, kind: 'board', page: board.page, at: board.updatedAt, has, note: board, about: thread && threadTitle(thread),
      text: join(board.title, ink.boards.get(board.id), noteSearchWords(board)) || 'Whiteboard',
    });
    addPictures(noteLibrary(board), board.id, { page: board.page });
  }

  for (const [page, { text, at }] of ink.pages) {
    items.push({ id: `ink-${page}`, kind: 'ink', page, text: join(text) || 'Drawing on this page', at, has: new Set() });
  }

  outline.forEach((entry, i) => {
    if (entry.title.trim()) items.push({ id: `heading-${i}`, kind: 'heading', page: entry.pageNumber, text: join(entry.title), has: new Set() });
  });
  for (const page of bookmarks) items.push({ id: `bookmark-${page}`, kind: 'heading', page, text: `Bookmark on page ${page}`, has: new Set() });

  return items;
}

function noteHas(note: BookNote | undefined, isLinked: boolean): Set<FindHas> {
  const has = new Set<FindHas>(['note']);
  if (isLinked) has.add('link');
  if (!note) return has;
  if (notePictures(note).length > 0) has.add('picture');
  if (boardBlocks(note).length > 0) has.add('board');
  if (liveBlocks(note).some((b) => b.html?.includes('<table'))) has.add('table');
  return has;
}

export interface FindHit extends FindItem {
  snippet: Snippet;
  /** Where the found words begin in the text */
  foundAt: number;
}

const DAY = 86_400_000;

function passes(item: FindItem, f: FindFilters, since: number): boolean {
  if (f.from !== null && item.page < f.from) return false;
  if (f.to !== null && item.page > f.to) return false;
  if (f.days > 0 && (item.at ?? 0) < since) return false;
  if (f.has.some((what) => !item.has.has(what))) return false;
  const among = <T,>(wanted: readonly T[], value: T | undefined) => wanted.length === 0 || (value !== undefined && wanted.includes(value));
  return among(f.colors, item.color) && among(f.marks, item.mark) && among(f.models, item.model) && among(f.modes, item.mode);
}

const isKind = (item: FindItem, kinds: readonly FindKind[]) => kinds.length === 0 || kinds.includes(item.kind) || (Boolean(item.inSide) && kinds.includes('side')) || (Boolean(item.shows) && kinds.includes('answer-picture'));

const foldedTexts = new WeakMap<FindItem, string>();

/** What was found, and how much of each kind there would be with the other filters as they are */
export function findItems(items: readonly FindItem[], words: SearchWords | null, filters: FindFilters): { hits: FindHit[]; counts: ReadonlyMap<FindKind, number> } {
  const counts = new Map<FindKind, number>();
  const hits: FindHit[] = [];
  const since = Date.now() - filters.days * DAY;
  if (!words && !canBrowse(filters)) return { hits, counts };
  for (const item of items) {
    if (!passes(item, filters, since)) continue;
    let start = 0;
    let snippet: Snippet = { text: item.text.length > 180 ? `${item.text.slice(0, 180)}…` : item.text, marks: [] };
    if (words) {
      let folded = foldedTexts.get(item);
      if (folded === undefined) foldedTexts.set(item, (folded = fold(item.text)));
      const found = findTerms(folded, words);
      const best = bestPlace(folded, found, words);
      if (best === -1) continue;
      start = found[best][0];
      snippet = snippetAt(item.text, folded, start, words);
    }
    counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
    if (item.inSide) counts.set('side', (counts.get('side') ?? 0) + 1);
    if (item.shows) counts.set('answer-picture', (counts.get('answer-picture') ?? 0) + 1);
    if (isKind(item, filters.kinds)) hits.push({ ...item, snippet, foundAt: start });
  }
  hits.sort(filters.newestFirst ? (a, b) => (b.at ?? 0) - (a.at ?? 0) : (a, b) => a.page - b.page);
  return { hits, counts };
}

/** What there is to choose from in this book */
export interface FindChoices {
  colors: string[];
  marks: NoteMark[];
  models: string[];
  modes: string[];
  has: ReadonlySet<FindHas>;
}

export function findChoices(items: readonly FindItem[]): FindChoices {
  const pick = <T,>(read: (item: FindItem) => T | undefined) => [...new Set(items.flatMap((item) => read(item) ?? []))] as T[];
  return {
    colors: pick((i) => i.color),
    marks: pick((i) => i.mark),
    models: pick((i) => i.model).sort(),
    modes: pick((i) => i.mode).sort(),
    has: new Set(items.flatMap((i) => [...i.has])),
  };
}

/** The part, chapter and section of the contents that this page lies in, from the widest to the narrowest */
export function sectionsAt(outline: readonly OutlineEntry[], page: number, lastPage: number): { title: string; from: number; to: number }[] {
  const sections: { title: string; from: number; to: number }[] = [];
  let level = Infinity;
  for (let i = outline.length - 1; i >= 0; i--) {
    const entry = outline[i];
    if (entry.pageNumber > page || entry.level >= level) continue;
    level = entry.level;
    const next = outline.slice(i + 1).find((e) => e.level <= entry.level && e.pageNumber >= entry.pageNumber);
    const to = next ? Math.max(entry.pageNumber, next.pageNumber - 1) : lastPage;
    // Nothing of it reaches this page
    if (to >= page) sections.unshift({ title: entry.title, from: entry.pageNumber, to });
  }
  return sections;
}
