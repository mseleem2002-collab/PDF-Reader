import type { ImageGrid, ImageLibrary } from '../types';
import { blockText, inkBlock, liveBlocks, type BookNote, type NoteBlock, type NotePicture, type PicturePlace } from './bookNotes';
import { boxShape, isBoardBlock, type BoardBlock } from './boards';
import { gridKey, shape } from './imageSearch';

export type PictureBlock = NoteBlock & { picture: NotePicture };
/** What can lie on the sheet among the words */
export type SheetBlock = PictureBlock | BoardBlock;
type SearchBlock = NoteBlock & { search: ImageGrid };

// Notes also come from backups and other versions of the app, so nothing is taken for granted
const isPicture = (b: NoteBlock): b is PictureBlock =>
  b.kind === 'picture' && typeof b.picture?.imageUrl === 'string' && typeof b.picture.title === 'string';
const isSearch = (b: NoteBlock): b is SearchBlock =>
  b.kind === 'search' && typeof b.search?.query === 'string' && Array.isArray(b.search.images);
const isPlaced = ({ at }: NoteBlock) => at !== undefined && [at.x, at.y, at.w].every(Number.isFinite) && at.w > 0;

/** Space around the words, as in the sheet's `px-4 py-3` */
export const PAD_X = 16;
export const PAD_Y = 12;
/** Between a picture and the words beside it */
const GAP = 12;
/** A narrower strip of words beside a picture is hard to read */
const LEAST_WORDS = 96;

/** Pictures from the first version, which stood in rows after a piece of writing */
interface PictureRows {
  /** How many paragraphs come before them */
  after: number;
  /** Pixels between those and the first row, and how many of them stay free of words */
  lead: number;
  room: number;
  pictures: PictureBlock[];
}

export interface Sheet {
  html: string;
  /** Pictures and whiteboards */
  pictures: SheetBlock[];
  rows: PictureRows[];
  /** Made in a newer version of the app */
  unknown: NoteBlock[];
  /** The width the words are laid out in, in pixels. Without it they simply fill the window. */
  width?: number;
}

const sheets = new WeakMap<BookNote, Sheet>();
const INLINE_END = /^(DIV|H3|H4|UL|OL|BLOCKQUOTE|HR|BR)$/;

/** One sheet of words, and the pictures lying on it */
export function sheetOf(note: BookNote): Sheet {
  const known = sheets.get(note);
  if (known) return known;
  const live = liveBlocks(note);
  const pictures = sheetBlocks(note);
  const texts = live.filter((b) => b.kind === 'text');
  const rows = new Map<string, PictureRows>();
  let html = texts[0]?.html ?? '';
  if (texts.length > 1 || pictures.some((b) => !isPlaced(b))) {
    const body = document.implementation.createHTMLDocument('').body;
    let empty = 0;
    for (const block of live) {
      if (block.kind === 'text') {
        const box = body.ownerDocument.createElement('div');
        box.innerHTML = block.html ?? '';
        if (!blockText(block) && !box.querySelector('hr')) {
          empty += 40;
          continue;
        }
        const last = body.lastChild;
        const first = box.firstChild;
        // Two lines without an element of their own would run into one
        if (last && first && !INLINE_END.test(last.nodeName) && !INLINE_END.test(first.nodeName)) body.append(body.ownerDocument.createElement('br'));
        body.append(...box.childNodes);
        empty = 0;
      } else if (isPicture(block) && !isPlaced(block)) {
        const id = block.group ?? block.id;
        const group = rows.get(id);
        if (group) group.pictures.push(block);
        else {
          const room = 12 + (live.some((b) => b.id === id && isSearch(b)) ? 40 : 0) + (block.gap ?? 0);
          rows.set(id, { after: body.childNodes.length, lead: empty + room, room, pictures: [block] });
          empty = 0;
        }
      }
    }
    html = body.innerHTML;
  }
  const sheet: Sheet = {
    html,
    pictures,
    rows: [...rows.values()],
    unknown: live.filter((b) => b.kind !== 'text' && b.kind !== 'ink' && !isPicture(b) && !isSearch(b) && !isBoardBlock(b)),
    width: inkBlock(note)?.width ?? pictures.find((b) => b.sheet)?.sheet,
  };
  sheets.set(note, sheet);
  return sheet;
}

/** Everything that lies on the sheet, by order */
export const sheetBlocks = (note: BookNote): SheetBlock[] => liveBlocks(note).filter((b) => isPicture(b) || isBoardBlock(b));

export const notePictures = (note: BookNote): PictureBlock[] => liveBlocks(note).filter(isPicture);

/** The words of the note's image searches and those typed on drawings, so the notes list can be searched by them */
export const noteSearchWords = (note: BookNote): string =>
  liveBlocks(note).flatMap((b) => (isSearch(b) ? [b.search.query] : b.typed ? [b.typed] : [])).join('\n');

export const searchOf = (note: BookNote, picture: PictureBlock): ImageGrid | undefined =>
  liveBlocks(note).filter(isSearch).find((b) => b.id === picture.group)?.search;

/** The note's pictures and searches in the form the image search window works with */
export function noteLibrary(note: BookNote): ImageLibrary {
  const grids = new Map<string, ImageGrid>();
  for (const b of liveBlocks(note)) if (isSearch(b)) grids.set(gridKey(b.search), b.search);
  return { attachments: notePictures(note).map((b) => b.picture), grids: [...grids.values()] };
}

/** The `search` blocks whose results changed or that are no longer wanted */
export function changedSearches(note: BookNote, grids: readonly ImageGrid[]): NoteBlock[] {
  const byKey = new Map(grids.map((grid) => [gridKey(grid), grid]));
  return liveBlocks(note).filter(isSearch).flatMap((b) => {
    const grid = byKey.get(gridKey(b.search));
    return !grid ? [removed(b)] : grid === b.search ? [] : [{ ...b, search: grid }];
  });
}

// --- Where pictures lie ---

/** Width divided by height */
export const shapeOf = (block: SheetBlock) => ('picture' in block && block.picture ? shape(block.picture) : boxShape(block.box));

export const heightOf = (block: SheetBlock, at: PicturePlace) => at.w / shapeOf(block);

/** The first free place at this height, on the right first, then on the left, and otherwise below what is in the way */
export function freePlace(note: BookNote, ratio: number, y: number, width: number): PicturePlace {
  const pad = PAD_X / width;
  const gap = GAP / width;
  const w = (1 - 2 * pad - gap) / 2;
  const h = w / ratio;
  const taken = sheetBlocks(note).flatMap((b) => (b.at ? [{ ...b.at, h: heightOf(b, b.at) }] : []));
  for (let top = y; ; ) {
    const inTheWay = (x: number) => taken.filter((r) => x < r.x + r.w && x + w > r.x && top < r.y + r.h + gap / 2 && top + h + gap / 2 > r.y);
    for (const x of [1 - pad - w, pad]) if (inTheWay(x).length === 0) return { x, y: top, w };
    top = Math.min(...[...inTheWay(pad), ...inTheWay(1 - pad - w)].map((r) => r.y + r.h)) + gap;
  }
}

/** The blocks to put in the note for a new picture */
export function newPicture(note: BookNote, image: NotePicture, grid: ImageGrid | undefined, at: PicturePlace, sheet: number): { id: string; blocks: NoteBlock[] } {
  const { id: imageId, title, imageUrl, thumbnailUrl, width, height, source, domain, link, copyUrl } = image;
  const order = Math.max(0, ...liveBlocks(note).filter((b) => b.kind !== 'ink').map((b) => b.order)) + 1;
  const known = grid && liveBlocks(note).filter(isSearch).find((b) => gridKey(b.search) === gridKey(grid));
  const search: NoteBlock | undefined = grid && !known ? { id: crypto.randomUUID(), kind: 'search', search: grid, order, updatedAt: 0 } : undefined;
  const group = known?.id ?? search?.id;
  const id = crypto.randomUUID();
  return {
    id,
    blocks: [
      ...(search ? [search] : []),
      {
        id, kind: 'picture', order: order + 1, updatedAt: 0, at, sheet, ...(group ? { group } : {}),
        picture: { id: imageId, title, imageUrl, thumbnailUrl, width, height, source, domain, link, ...(copyUrl ? { copyUrl } : {}) },
      },
    ],
  };
}

/** The block that shows a whiteboard in its note */
export const newBoardBlock = (note: BookNote, board: string, at: PicturePlace, sheet: number): BoardBlock => ({
  id: crypto.randomUUID(), kind: 'board', board, at, sheet, updatedAt: 0,
  order: Math.max(0, ...liveBlocks(note).filter((b) => b.kind !== 'ink').map((b) => b.order)) + 1,
});

/** What goes with these pictures: them, and a search left without any */
export function withoutPictures(note: BookNote, gone: readonly PictureBlock[]): NoteBlock[] {
  const ids = new Set(gone.map((b) => b.id));
  const kept = new Set(notePictures(note).filter((b) => !ids.has(b.id)).map((b) => b.group));
  const groups = new Set(gone.map((b) => b.group));
  return [...gone, ...liveBlocks(note).filter((b) => isSearch(b) && groups.has(b.id) && !kept.has(b.id))];
}

/** An empty marker, so other devices delete the block too */
export const removed = ({ id, kind, order }: NoteBlock): NoteBlock => ({ id, kind, order, updatedAt: 0, deleted: true });

// --- Words around pictures ---

export interface SheetItem {
  block: SheetBlock;
  at: PicturePlace;
  /** Another picture is where it would be, so it lies below that one */
  pushed?: boolean;
}

/** What a picture's place hangs on, so it moves with the words around it */
export interface Anchor {
  node: ChildNode | null;
  /** From the top of that paragraph, in pixels */
  dy: number;
}

export interface SheetElements {
  /** Holds the words and the bands */
  page: HTMLElement;
  /** An empty element before the words */
  bands: HTMLElement;
  words: HTMLElement;
}

const innerWidth = ({ page }: SheetElements) => page.clientWidth - 2 * PAD_X;

/** A paragraph's place on the sheet, in its own pixels */
function lineOf({ page }: SheetElements, node: ChildNode): { top: number; bottom: number } {
  const range = document.createRange();
  range.selectNode(node);
  const box = node instanceof Element ? node.getBoundingClientRect() : range.getBoundingClientRect();
  const sheet = page.getBoundingClientRect();
  const scale = sheet.width / page.offsetWidth || 1;
  return { top: (box.top - sheet.top) / scale, bottom: (box.bottom - sheet.top) / scale };
}

/**
 * Makes the words flow around the pictures. The sheet is cut into bands at the edges of the pictures, and in each band
 * floats leave free only the widest strip without a picture. Unlike floating the pictures themselves, this allows any
 * place, and nothing has to be put among the words, where typing could damage it.
 */
function setBands(els: SheetElements, items: readonly SheetItem[]): void {
  const inner = innerWidth(els);
  const sheet = els.page.clientWidth;
  const boxes = items.map(({ block, at }) => ({
    left: Math.max(0, at.x * sheet - PAD_X - GAP),
    right: Math.min(inner, (at.x + at.w) * sheet - PAD_X + GAP),
    // A line that ends where the picture begins stays above it
    top: Math.max(0, Math.round((at.y - (at.room ?? 0)) * sheet - PAD_Y + 1)),
    bottom: Math.max(0, Math.round((at.y + heightOf(block, at)) * sheet - PAD_Y + (at.alone ? GAP : 8))),
    alone: at.alone,
  }));
  const edges = [...new Set([0, ...boxes.flatMap((b) => [b.top, b.bottom])])].sort((a, b) => a - b);
  const bands: { height: number; left: number; right: number }[] = [];
  for (let i = 0; i + 1 < edges.length; i++) {
    const here = boxes.filter((b) => b.top <= edges[i] && b.bottom >= edges[i + 1]).sort((a, b) => a.left - b.left);
    let [from, to, reach] = [0, 0, 0];
    for (const b of [...here, { left: inner, right: inner }]) {
      if (b.left - reach > to - from) [from, to] = [reach, b.left];
      reach = Math.max(reach, b.right);
    }
    if (here.some((b) => b.alone) || to - from < LEAST_WORDS) from = to = Math.floor(inner / 2);
    const band = { height: edges[i + 1] - edges[i], left: Math.ceil(from), right: Math.ceil(inner - to) };
    const last = bands.at(-1);
    if (last && last.left === band.left && last.right === band.right) last.height += band.height;
    else bands.push(band);
  }
  const key = JSON.stringify([inner, bands]);
  if (els.bands.dataset.bands === key) return;
  els.bands.dataset.bands = key;
  els.bands.replaceChildren(...bands.flatMap((band) => (['left', 'right'] as const).map((side) => {
    const el = document.createElement('div');
    el.style.cssText = `float:${side};clear:${side};width:${Math.min(band[side], inner)}px;height:${band.height}px`;
    return el;
  })));
}

/** The old rows, laid out as they were */
function placeRows(els: SheetElements, rows: PictureRows, top: number): SheetItem[] {
  const sheet = els.page.clientWidth;
  const inner = innerWidth(els);
  const { pictures } = rows;
  const out: SheetItem[] = [];
  let y = top;
  let line: { block: PictureBlock; width: number; grow: number; most: number }[] = [];
  const endLine = () => {
    if (line.length === 0) return;
    const growing = new Set(line.filter((p) => p.grow > 0));
    let free = inner - 8 * (line.length - 1) - line.reduce((sum, p) => sum + p.width, 0);
    while (free > 0.5 && growing.size > 0) {
      const share = free / [...growing].reduce((sum, p) => sum + p.grow, 0);
      for (const p of [...growing]) {
        const by = Math.min(share * p.grow, p.most - p.width);
        p.width += by;
        free -= by;
        if (p.width >= p.most - 0.5) growing.delete(p);
      }
    }
    let x = PAD_X;
    let height = 0;
    for (const { block, width } of line) {
      out.push({ block, at: { x: x / sheet, y: y / sheet, w: width / sheet, ...(out.length === 0 ? { room: rows.room / sheet } : {}), alone: true } });
      x += width + 8;
      height = Math.max(height, width / shape(block.picture));
    }
    y += height + 8;
    line = [];
  };
  for (const block of pictures) {
    const ratio = shape(block.picture);
    const next = block.size
      ? { block, width: (inner + 8) * block.size - 8, grow: 0, most: inner }
      : pictures.length === 1
      ? { block, width: inner, grow: 0, most: inner }
      : { block, width: Math.min(inner, ratio * 150), grow: ratio, most: ratio * 290 };
    if (line.length > 0 && line.reduce((sum, p) => sum + p.width + 8, 0) + next.width > inner + 1) endLine();
    line.push(next);
  }
  endLine();
  return out;
}

/**
 * Moves pictures down until none lies on another. The one whose middle is higher stays, so a picture dropped on the
 * upper half of another pushes it down, and one dropped on the lower half goes below it.
 */
function apart(items: readonly SheetItem[], sheet: number): SheetItem[] {
  const middle = ({ block, at }: SheetItem) => at.y + heightOf(block, at) / 2;
  const placed: SheetItem[] = [];
  // Touching is not overlapping
  const least = 1 / sheet;
  for (const item of [...items].sort((a, b) => middle(a) - middle(b) || (a.block.id < b.block.id ? -1 : 1))) {
    const { x, w } = item.at;
    const h = heightOf(item.block, item.at);
    let { y } = item.at;
    for (;;) {
      const inTheWay = placed.filter(({ block, at }) =>
        x + w - at.x > least && at.x + at.w - x > least && y + h - at.y > least && at.y + heightOf(block, at) - y > least);
      if (inTheWay.length === 0) break;
      y = Math.max(...inTheWay.map(({ block, at }) => at.y + heightOf(block, at))) + GAP / sheet;
    }
    placed.push(y === item.at.y ? item : { ...item, at: { ...item.at, y }, pushed: true });
  }
  const byId = new Map(placed.map((item) => [item.block.id, item]));
  return items.map((item) => byId.get(item.block.id)!);
}

const settled = (a: number, b: number) => Math.abs(a - b) < 0.5;

/**
 * Lays the sheet out and returns where every picture is. Pictures with an anchor follow their paragraph, whose own
 * place depends on the pictures above it, so this goes round until nothing moves.
 */
export function layOut(els: SheetElements, items: readonly SheetItem[], overlap: boolean, rows: readonly PictureRows[] = [], anchors?: ReadonlyMap<string, Anchor>): SheetItem[] {
  const sheet = els.page.clientWidth;
  if (!sheet) return [...items];
  const spread = (list: readonly SheetItem[]) => (overlap ? [...list] : apart(list, sheet));
  let now = spread(items);
  for (let round = 0; round < 6; round++) {
    setBands(els, now);
    const next = spread(items.map((item) => {
      const anchor = anchors?.get(item.block.id);
      if (!anchor || (anchor.node && !anchor.node.isConnected)) return item;
      const y = Math.max(PAD_Y / 2, (anchor.node ? lineOf(els, anchor.node).top : PAD_Y) + anchor.dy);
      return settled(y, item.at.y * sheet) ? item : { ...item, at: { ...item.at, y: y / sheet } };
    }));
    const done = next.every((item, i) => settled(item.at.y * sheet, now[i].at.y * sheet));
    if (done) break;
    now = next;
  }
  let below = 0;
  let place = -1;
  for (const group of rows) {
    setBands(els, now);
    const node = els.words.childNodes[group.after - 1];
    // Two groups with no words between them
    const top = (place === group.after ? below : node ? lineOf(els, node).bottom : PAD_Y) + group.lead;
    const placed = placeRows(els, group, top);
    now = [...now, ...placed];
    below = Math.max(...placed.map(({ block, at }) => (at.y + heightOf(block, at)) * sheet));
    place = group.after;
  }
  setBands(els, now);
  return now;
}

/** The last paragraph that begins above this picture. Call it with the bands in place. */
export function anchorFor(els: SheetElements, at: PicturePlace): Anchor {
  const y = at.y * els.page.clientWidth;
  let anchor: Anchor = { node: null, dy: y - PAD_Y };
  for (const node of els.words.childNodes) {
    if (node.nodeName === 'BR') continue;
    const { top } = lineOf(els, node);
    if (top > y + 1) break;
    anchor = { node, dy: y - top };
  }
  return anchor;
}
