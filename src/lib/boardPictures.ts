import type { BookNote, PicturePlace } from './bookNotes';
import { boxAround, INK_UNITS, tenth, type InkBox, type InkStroke } from './ink';
import { heightOf, notePictures, type PictureBlock } from './noteImages';

/**
 * Pictures on a whiteboard are `picture` blocks of the board, under its ink. `at` is in parts of 10,000 ink units, and
 * can be below zero as ink can. Ink drawn on a picture stays on the board's one page, so lines may run from a picture
 * onto the board. Such a stroke only remembers the picture (`on`), and goes with it when the picture is moved.
 */
export interface PlacedPicture {
  block: PictureBlock;
  at: PicturePlace;
  box: InkBox;
}

export const boxOf = (block: PictureBlock, at: PicturePlace): InkBox => ({
  left: at.x * INK_UNITS, top: at.y * INK_UNITS, right: (at.x + at.w) * INK_UNITS, bottom: (at.y + heightOf(block, at)) * INK_UNITS,
});

const lists = new WeakMap<BookNote['blocks'], readonly PlacedPicture[]>();

/** The lowest first */
export function boardPictures(note: BookNote | null | undefined): readonly PlacedPicture[] {
  if (!note) return [];
  let list = lists.get(note.blocks);
  if (!list) {
    list = notePictures(note).flatMap((block) => {
      const { at } = block;
      return at && [at.x, at.y, at.w].every(Number.isFinite) && at.w > 0 ? [{ block, at, box: boxOf(block, at) }] : [];
    });
    lists.set(note.blocks, list);
  }
  return list;
}

/** The picture that most of this stroke lies on */
export function pictureUnder(stroke: InkStroke, pictures: readonly PlacedPicture[]): string | undefined {
  if (pictures.length === 0) return undefined;
  const ink = boxAround([stroke]);
  const area = (ink.right - ink.left) * (ink.bottom - ink.top);
  return pictures.findLast(({ box }) => {
    const w = Math.min(ink.right, box.right) - Math.max(ink.left, box.left);
    const h = Math.min(ink.bottom, box.bottom) - Math.max(ink.top, box.top);
    return w > 0 && h > 0 && w * h >= area / 2;
  })?.block.id;
}

/** Moves and grows ink with its picture */
export function carryInk(stroke: InkStroke, from: PicturePlace, to: PicturePlace): InkStroke {
  const k = to.w / from.w;
  const points = stroke.points.map((v, i) =>
    i % 3 === 0 ? tenth(to.x * INK_UNITS + (v - from.x * INK_UNITS) * k) : i % 3 === 1 ? tenth(to.y * INK_UNITS + (v - from.y * INK_UNITS) * k) : v
  );
  if (Math.abs(k - 1) < 1e-6) return { ...stroke, points };
  const size = (v: number | undefined) => v && tenth(v * k);
  return {
    ...stroke, points, width: Math.max(0.1, tenth(stroke.width * k)),
    ...(stroke.textSize ? { textSize: size(stroke.textSize) } : {}),
    ...(stroke.textWish ? { textWish: size(stroke.textWish) } : {}),
    ...(stroke.textWidth ? { textWidth: size(stroke.textWidth) } : {}),
  };
}

/** For a new picture: near the middle of what is on screen, and if possible clear of the pictures and the ink there */
export function freeSpot(ratio: number, seen: InkBox, pictures: readonly InkBox[], ink: readonly InkBox[]): PicturePlace {
  const [width, height] = [seen.right - seen.left, seen.bottom - seen.top];
  const gap = width * 0.015;
  const steps = [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const find = (part: number, taken: readonly InkBox[]): PicturePlace | undefined => {
    const w = Math.min(width * 0.42, height * 0.6 * ratio) * part;
    const h = w / ratio;
    const [roomX, roomY] = [width - w - 2 * gap, height - h - 2 * gap];
    const spot = steps
      .flatMap((i) => steps.map((j) => ({ x: seen.left + gap + (roomX * i) / 8, y: seen.top + gap + (roomY * j) / 8, far: Math.hypot((i - 4) * roomX, (j - 4) * roomY) })))
      .sort((a, b) => a.far - b.far)
      .find(({ x, y }) => taken.every((t) => x >= t.right + gap || x + w <= t.left - gap || y >= t.bottom + gap || y + h <= t.top - gap));
    return spot && { x: spot.x / INK_UNITS, y: spot.y / INK_UNITS, w: w / INK_UNITS };
  };
  const all = [...pictures, ...ink];
  const free = find(1, all) ?? find(0.7, all) ?? find(1, pictures) ?? find(0.7, pictures);
  if (free) return free;
  // On a full screen, a little to one side of the last one, so that neither is hidden
  const middle = find(0.7, [])!;
  const shift = ((pictures.length % 6) * width * 0.03) / INK_UNITS;
  return { ...middle, x: middle.x + shift, y: middle.y + shift };
}
