import type { ImageGrid, ImageLibrary } from '../types';
import { blockText, liveBlocks, type BookNote, type NoteBlock, type NotePicture } from './bookNotes';
import { gridKey } from './imageSearch';

/** What a note shows, from top to bottom. Pictures of one search are one part, wherever their blocks are. */
export type NotePart =
  | { id: string; kind: 'text' | 'unknown'; block: NoteBlock }
  | NoteImagePart;

export interface NoteImagePart {
  id: string;
  kind: 'images';
  search?: NoteBlock & { search: ImageGrid };
  pictures: PictureBlock[];
}

export type PictureBlock = NoteBlock & { picture: NotePicture };

// Notes also come from backups and other versions of the app, so nothing is taken for granted
const isPicture = (b: NoteBlock): b is PictureBlock =>
  b.kind === 'picture' && typeof b.picture?.imageUrl === 'string' && typeof b.picture.title === 'string';
const isSearch = (b: NoteBlock): b is NoteBlock & { search: ImageGrid } =>
  b.kind === 'search' && typeof b.search?.query === 'string' && Array.isArray(b.search.images);

export function noteParts(note: BookNote): NotePart[] {
  const parts: NotePart[] = [];
  const groups = new Map<string, NoteImagePart>();
  for (const block of liveBlocks(note)) {
    if (block.kind === 'ink') continue;
    if (!isPicture(block) && !isSearch(block)) {
      parts.push({ id: block.id, kind: block.kind === 'text' ? 'text' : 'unknown', block });
      continue;
    }
    const id = isPicture(block) ? (block.group ?? block.id) : block.id;
    let part = groups.get(id);
    if (!part) {
      part = { id, kind: 'images', pictures: [] };
      groups.set(id, part);
      parts.push(part);
    }
    if (isPicture(block)) part.pictures.push(block);
    else part.search = block;
  }
  return parts;
}

/** The least height of a piece of writing. Next to pictures it is one line, elsewhere there is room to tap. */
export function textRoom(parts: readonly NotePart[], index: number): string {
  return parts[index - 1]?.kind === 'images' || parts[index + 1]?.kind === 'images' ? 'min-h-7' : 'min-h-24';
}

export const notePictures = (note: BookNote): PictureBlock[] =>
  noteParts(note).flatMap((part) => (part.kind === 'images' ? part.pictures : []));

/** The words of the note's image searches, so the notes list can be searched by them */
export const noteSearchWords = (note: BookNote): string =>
  liveBlocks(note).flatMap((b) => (isSearch(b) ? [b.search.query] : [])).join('\n');

/** The note's pictures and searches in the form the image search window works with */
export function noteLibrary(note: BookNote): ImageLibrary {
  const grids = new Map<string, ImageGrid>();
  for (const b of liveBlocks(note)) if (isSearch(b)) grids.set(gridKey(b.search), b.search);
  return { attachments: notePictures(note).map((b) => b.picture), grids: [...grids.values()] };
}

const lastOrder = (part: NotePart) =>
  part.kind === 'images' ? Math.max(...[...(part.search ? [part.search] : []), ...part.pictures].map((b) => b.order)) : part.block.order;
const firstOrder = (part: NotePart) =>
  part.kind === 'images' ? Math.min(...[...(part.search ? [part.search] : []), ...part.pictures].map((b) => b.order)) : part.block.order;

/** A step so small that a group's pictures stay before whatever follows it */
const STEP = 1e-6;
const textAt = (html: string, order: number): NoteBlock => ({ id: crypto.randomUUID(), kind: 'text', html, order, updatedAt: 0 });

export interface NewGroupPlace {
  /** The part it goes below. The end of the note when that part is not there. */
  after: string | null;
  /** Divides that part's writing in two, around the pictures */
  split?: { before: string; after: string };
  gap?: number;
}

const picture = (image: NotePicture, group: string, order: number, gap?: number): NoteBlock => {
  const { id, title, imageUrl, thumbnailUrl, width, height, source, domain, link, copyUrl } = image;
  return {
    id: crypto.randomUUID(), kind: 'picture', group, order, updatedAt: 0, ...(gap ? { gap } : {}),
    picture: { id, title, imageUrl, thumbnailUrl, width, height, source, domain, link, ...(copyUrl ? { copyUrl } : {}) },
  };
};

/** The blocks to put in the note for a picture that starts a new group. There is always writing above and below one. */
export function newGroup(note: BookNote, image: NotePicture, grid: ImageGrid | undefined, place: NewGroupPlace): { group: string; blocks: NoteBlock[] } {
  const parts = noteParts(note);
  const found = parts.findIndex((p) => p.id === place.after);
  const at = found < 0 ? parts.length - 1 : found;
  const above = parts[at] as NotePart | undefined;
  const below = parts[at + 1] as NotePart | undefined;
  const from = above ? lastOrder(above) : 0;
  const to = below ? firstOrder(below) : from + 4;
  const quarter = (n: number) => from + ((to - from) * n) / 4;

  const group = crypto.randomUUID();
  const blocks: NoteBlock[] = [];
  if (place.split && above?.kind === 'text') blocks.push({ ...above.block, html: place.split.before });
  if (above?.kind !== 'text') blocks.push(textAt('', quarter(1)));
  const order = quarter(2);
  if (grid) blocks.push({ id: group, kind: 'search', search: grid, order, updatedAt: 0 });
  blocks.push(picture(image, group, order + STEP, place.gap));
  if (place.split?.after || below?.kind !== 'text') blocks.push(textAt(place.split?.after ?? '', quarter(3)));
  return { group, blocks };
}

export function addToGroup(note: BookNote, image: NotePicture, group: string): NoteBlock[] {
  const part = noteParts(note).find((p) => p.id === group);
  if (part?.kind !== 'images') return [];
  const gap = Math.max(0, ...part.pictures.map((b) => b.gap ?? 0));
  return [picture(image, group, lastOrder(part) + STEP, gap)];
}

/** Which blocks go when these pictures do: also a search left without any, and an empty line that was only there for it */
export function withoutPictures(note: BookNote, gone: readonly PictureBlock[]): NoteBlock[] {
  const ids = new Set(gone.map((b) => b.id));
  const parts = noteParts(note);
  const out: NoteBlock[] = [...gone];
  const dropped = new Set<string>();
  parts.forEach((part, i) => {
    if (part.kind !== 'images' || !part.pictures.some((b) => ids.has(b.id)) || part.pictures.some((b) => !ids.has(b.id))) return;
    if (part.search) out.push(part.search);
    const above = parts[i - 1];
    const below = parts[i + 1];
    if (above?.kind !== 'text' || below?.kind !== 'text' || dropped.has(above.id)) return;
    const empty = [below, above].find((p) => !blockText(p.block));
    if (!empty) return;
    dropped.add(empty.id);
    out.push(empty.block);
  });
  return out;
}

/** An empty marker, so other devices delete the block too */
export const removed = ({ id, kind, order }: NoteBlock): NoteBlock => ({ id, kind, order, updatedAt: 0, deleted: true });
