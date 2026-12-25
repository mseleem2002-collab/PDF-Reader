import type { ImageGrid, SearchImage } from '../types';
import type { InkBox } from './ink';
import { isLinkPair, type LinkPair } from './links';
import { noteHtmlToText } from './noteHtml';

/**
 * A big note: a title and any number of blocks, in any order. It belongs to a spot on a page, a whole page, a topic,
 * or a note on a highlight (`threadId`). A note on a highlight keeps the id of its `ThreadNote`, whose text stays a
 * plain copy of this one, so the thread, the eraser, search and older versions of the app keep working.
 */
export interface BookNote {
  id: string;
  pdf: string;
  page: number;
  title: string;
  place: 'spot' | 'page' | 'topic';
  /** The badge's centre, as fractions of the page, and its own size, where 1 is the usual one */
  spot?: { x: number; y: number; size?: number };
  /** The topic as the reader worded it. Kept for every note, because its card shows it. */
  topic?: string;
  /** The heading it was made under. A renamed topic is still recognized by it. */
  topicFrom?: string;
  mark?: NoteMark;
  threadId?: string;
  /** What lies behind the words of a note. Without it, nothing. */
  paper?: BoardPaper;
  /** Set when this is a whiteboard: then its only block is its ink */
  board?: BoardInfo;
  /** Set when this is no note at all, but a link between two things. Saved like a note, so it syncs and merges like one. */
  link?: LinkPair;
  blocks: NoteBlock[];
  createdAt: number;
  /** When anything other than a block last changed */
  headAt: number;
  updatedAt: number;
  /** A deleted note stays as an empty marker, so other devices delete it too */
  deleted?: boolean;
}

export type BoardPaper = 'plain' | 'dots' | 'lines' | 'squares';

export interface BoardInfo {
  /** In ink units. A new board is 10,000 wide. */
  w: number;
  h: number;
  /** The top left corner, in ink units: below zero once space was added on the left or above. Without them, 0. */
  x?: number;
  y?: number;
  paper: BoardPaper;
  /** The board's own colour, as #rrggbb. Without it, the board follows light and dark mode. */
  color?: string;
  /** Whether previews show the dots, lines or squares. Without it, the reader's setting decides. */
  paperInPreview?: boolean;
  /** The note that holds it, or the highlight whose chat it was made in */
  noteId?: string;
  threadId?: string;
}

export interface NoteBlock {
  id: string;
  /** Kinds from a newer version of the app are kept as they are */
  kind: string;
  /** Text blocks */
  html?: string;
  /** For `INK_BLOCK`: how wide the note was when it was first drawn on. The words keep that width, so ink stays on them. */
  width?: number;
  /** `search` blocks: the words and the links of their results, so they open again without a new search */
  search?: ImageGrid;
  /** `picture` blocks, one for each picture, so two devices can add and resize without losing each other's change */
  picture?: NotePicture;
  /** `board` blocks: the id of the whiteboard, and the part of it that was drawn on, which gives the preview its shape */
  board?: string;
  box?: InkBox;
  /** The words typed on a drawing or a whiteboard, for searching */
  typed?: string;
  /** The `search` block a picture was found with */
  group?: string;
  /** Where a picture lies and how wide it is, as parts of the sheet's width. Its height follows from its shape. */
  at?: PicturePlace;
  /** How wide the sheet was, in pixels, when the picture was placed. The words keep that width, so they flow around it the same way everywhere. */
  sheet?: number;
  /** The first version put pictures in rows between pieces of writing. Read by `sheetOf` only. */
  size?: number;
  gap?: number;
  order: number;
  updatedAt: number;
  deleted?: boolean;
}

export interface PicturePlace {
  x: number;
  y: number;
  w: number;
  /** No words beside it, only above and below */
  alone?: boolean;
  /** Space kept free above it */
  room?: number;
}

/** The copy in the reader's own storage is `copyUrl` */
export type NotePicture = SearchImage & { copyUrl?: string };

/** Says that a note has been drawn on. The strokes themselves are in the ink store. The same id on every device. */
export const INK_BLOCK = 'ink';

/** What a badge can stand for. Used only when the reader has turned badge types on. */
export type NoteMark = 'important' | 'mnemonic' | 'ask' | 'revise';

export const AMBER = '#b45309';
export const NOTE_MARKS: ReadonlyArray<{ id: NoteMark; label: string; color: string }> = [
  { id: 'important', label: 'Important', color: '#dc2626' },
  { id: 'mnemonic', label: 'Mnemonic', color: '#7e22ce' },
  { id: 'ask', label: 'Ask a senior', color: '#1d4ed8' },
  { id: 'revise', label: 'Revise', color: '#15803d' },
];

export const liveBlocks = (note: BookNote): NoteBlock[] =>
  note.blocks.filter((b) => !b.deleted).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));

export const inkBlock = (note: BookNote) => note.blocks.find((b) => b.id === INK_BLOCK && !b.deleted);

const texts = new WeakMap<NoteBlock, string>();

export function blockText(block: NoteBlock): string {
  let text = texts.get(block);
  if (text === undefined) {
    text = noteHtmlToText(block.html ?? '');
    texts.set(block, text);
  }
  return text;
}

export const noteBody = (note: BookNote): string => liveBlocks(note).map(blockText).filter(Boolean).join('\n\n');

/** The plain copy kept on the highlight */
export const noteText = (note: BookNote): string =>
  [note.title.trim(), noteBody(note)].filter(Boolean).join('\n') || (note.board ? 'Whiteboard' : inkBlock(note) ? 'Drawing' : note.blocks.some((b) => b.kind === 'board' && !b.deleted) ? 'Whiteboard' : note.blocks.some((b) => b.kind === 'picture' && !b.deleted) ? 'Pictures' : '');

export const isBlank = (note: BookNote): boolean =>
  !note.link && !note.title.trim() && liveBlocks(note).every((b) => b.kind === 'text' && !blockText(b));

/** Changes when either device has something the other does not */
export const noteVersion = (note: BookNote): string =>
  [note.headAt, ...note.blocks.map((b) => `${b.id}:${b.updatedAt}`).sort()].join();

/** Joins two devices' copies block by block, so neither device's writing is lost. */
export function mergeBookNotes(a: BookNote, b: BookNote): BookNote {
  const head = b.headAt > a.headAt ? b : a;
  const blocks = new Map(a.blocks.map((block) => [block.id, block]));
  for (const block of b.blocks) {
    const mine = blocks.get(block.id);
    if (!mine || block.updatedAt > mine.updatedAt) blocks.set(block.id, block);
  }
  const all = [...blocks.values()];
  // Written in on one device after it was deleted on another: the writing wins
  const deleted = head.deleted && !all.some((block) => !block.deleted && block.updatedAt > head.headAt);
  return {
    ...head,
    blocks: all,
    createdAt: Math.min(a.createdAt, b.createdAt),
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
    deleted: deleted || undefined,
  };
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function isBookNote(value: unknown): value is BookNote {
  const note = value as BookNote | null;
  return Boolean(
    note &&
      typeof note === 'object' &&
      typeof note.id === 'string' &&
      typeof note.pdf === 'string' &&
      typeof note.title === 'string' &&
      isNumber(note.page) &&
      isNumber(note.createdAt) &&
      isNumber(note.headAt) &&
      isNumber(note.updatedAt) &&
      (note.place === 'page' || note.place === 'topic' || (note.place === 'spot' && isNumber(note.spot?.x) && isNumber(note.spot?.y))) &&
      (note.board === undefined || (note.board !== null && isNumber(note.board.w) && isNumber(note.board.h) && note.board.w > 0 && note.board.h > 0)) &&
      (note.link === undefined || isLinkPair(note.link)) &&
      Array.isArray(note.blocks) &&
      note.blocks.every(
        (b) => b && typeof b.id === 'string' && typeof b.kind === 'string' && isNumber(b.order) && isNumber(b.updatedAt) &&
          (b.html === undefined || typeof b.html === 'string')
      )
  );
}

const topicKey = (topic: string | undefined) => (topic ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Whether a note without a badge belongs on this page. */
export function isNoteHere(note: BookNote, page: number, topics: readonly string[]): boolean {
  if (note.place === 'spot') return false;
  if (note.page === page) return true;
  if (note.place !== 'topic') return false;
  const here = topics.map(topicKey).filter(Boolean);
  return here.includes(topicKey(note.topic)) || here.includes(topicKey(note.topicFrom));
}
