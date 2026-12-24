import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BoardArea } from '../lib/boards';
import { boardPictures, boxOf, carryInk, freeSpot, pictureUnder, type PlacedPicture } from '../lib/boardPictures';
import type { NoteBlock, PicturePlace } from '../lib/bookNotes';
import { noteNow, putBlocks, saveBoardLook } from '../lib/bookNoteStore';
import { shape, type UpdateImages } from '../lib/imageSearch';
import { boxAround, INK_UNITS, type InkBox, type InkStroke } from '../lib/ink';
import { boardInkNow, changeWithInk, setBoardPictures, type InkChange } from '../lib/inkStore';
import { changedSearches, newPicture, noteLibrary, removed, withoutPictures } from '../lib/noteImages';
import type { NoteNotify } from './useNoteImages';

type Pointer = Pick<React.PointerEvent, 'pointerId' | 'pointerType' | 'clientX' | 'clientY'>;
interface Drag {
  picture: PlacedPicture;
  id: number;
  type: string;
  x: number;
  y: number;
  to: (dx: number, dy: number) => PicturePlace;
  at?: PicturePlace;
}

export type BoardImages = ReturnType<typeof useBoardPictures>;

/** Puts blocks on the board, and keeps its preview in a note up to date */
function put(id: string, blocks: readonly NoteBlock[]): void {
  const now = noteNow(id);
  if (!now || now.deleted) return;
  putBlocks(id, blocks.map((b) => {
    // The copy of a picture is made a moment after it is added. An undo must not lose it.
    const copyUrl = now.blocks.find((m) => m.id === b.id)?.picture?.copyUrl;
    return copyUrl && b.picture && !b.picture.copyUrl ? { ...b, picture: { ...b.picture, copyUrl } } : b;
  }));
  saveBoardLook(id, boardInkNow());
}

const inkOn = (ids: ReadonlySet<string>) => boardInkNow().filter((s) => s.on !== undefined && ids.has(s.on));

/** Adding, moving, resizing and removing the pictures of the open whiteboard. Each is one step of the ink's undo. */
export function useBoardPictures(id: string, size: BoardArea, strokes: readonly InkStroke[], pictures: readonly PlacedPicture[], seen: InkBox, onNotify: NoteNotify) {
  const [selected, select] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const [held, setHeld] = useState<PlacedPicture | null>(null);
  const drag = useRef<Drag | null>(null);
  /** What was on screen when the search opened. The board is hidden behind it. */
  const spot = useRef<InkBox | null>(null);

  useEffect(() => {
    setBoardPictures((stroke) => pictureUnder(stroke, pictures));
    return () => setBoardPictures(null);
  }, [pictures]);

  const update = useCallback((blocks: readonly NoteBlock[], before: readonly NoteBlock[], ink: readonly InkChange[] = []) => {
    changeWithInk(ink, (side) => put(id, side === 'after' ? blocks : before));
  }, [id]);

  const move = (picture: PlacedPicture, to: PicturePlace) => {
    const { block, at } = picture;
    if (to.x === at.x && to.y === at.y && to.w === at.w) return;
    update([{ ...block, at: to }], [block], inkOn(new Set([block.id])).map((s) => ({ id: s.id, before: s, after: carryInk(s, at, to) })));
  };

  const takeOut = useCallback((ids: ReadonlySet<string>) => {
    const note = noteNow(id);
    if (!note) return null;
    const blocks = withoutPictures(note, boardPictures(note).flatMap((p) => (ids.has(p.block.id) ? [p.block] : [])));
    if (blocks.length === 0) return null;
    const ink = inkOn(ids);
    const gone = blocks.map(removed);
    update(gone, blocks, ink.map((s) => ({ id: s.id, before: s, after: null })));
    return () => update(blocks, gone, ink.map((s) => ({ id: s.id, before: null, after: s })));
  }, [id, update]);

  const remove = ({ block }: PlacedPicture) => {
    const hasInk = inkOn(new Set([block.id])).length > 0;
    const undo = takeOut(new Set([block.id]));
    select(null);
    if (undo) onNotify(hasInk ? 'Picture and the drawing on it removed' : 'Picture removed', { actionLabel: 'Undo', durationMs: 6000, position: 'bottom', onAction: undo });
  };

  const toFront = ({ block }: PlacedPicture) => {
    const order = Math.max(...pictures.map((p) => p.block.order)) + 1;
    update([{ ...block, order }], [block]);
  };

  const onUpdate = useCallback<UpdateImages>(async (_id, _side, edit, from) => {
    const note = noteNow(id);
    if (!note || note.deleted) throw new Error('This whiteboard is not open any more.');
    const library = noteLibrary(note);
    const next = edit(library);
    const placed = boardPictures(note);
    for (const image of next.attachments) {
      const mine = placed.find((p) => p.block.picture.imageUrl === image.imageUrl)?.block;
      if (mine) {
        if (image.copyUrl && image.copyUrl !== mine.picture.copyUrl) putBlocks(id, [{ ...mine, picture: { ...mine.picture, copyUrl: image.copyUrl } }]);
        continue;
      }
      const at = freeSpot(shape(image), spot.current ?? { left: 0, top: 0, right: INK_UNITS, bottom: INK_UNITS * 0.75 },
        placed.map((p) => p.box), boardInkNow().map((s) => boxAround([s])));
      const made = newPicture(note, image, from, at, INK_UNITS);
      update(made.blocks, made.blocks.map(removed));
      setAdded(made.id);
    }
    const kept = new Set(next.attachments.map((a) => a.imageUrl));
    const gone = placed.filter((p) => !kept.has(p.block.picture.imageUrl));
    if (gone.length > 0) takeOut(new Set(gone.map((p) => p.block.id)));
    if (next.grids !== library.grids) putBlocks(id, changedSearches(note, next.grids));
  }, [id, update, takeOut]);

  /** Call when the search opens */
  const begin = () => {
    // Only the part of the window that has board in it
    spot.current = {
      left: Math.max(seen.left, size.x), top: Math.max(seen.top, size.y),
      right: Math.min(seen.right, size.x + size.w), bottom: Math.min(seen.bottom, size.y + size.h),
    };
    setAdded(null);
  };

  const grab = (picture: PlacedPicture, e: Pointer & { currentTarget: EventTarget & Element }, to: Drag['to']) => {
    if (drag.current) return;
    drag.current = { picture, id: e.pointerId, type: e.pointerType, x: e.clientX, y: e.clientY, to };
    // Tells the board not to move with it
    e.currentTarget.setAttribute('data-ink-busy', '');
  };
  const letGo = (target?: Element) => {
    const d = drag.current;
    drag.current = null;
    setHeld(null);
    (target ?? document.querySelector('#board-window [data-ink-busy]'))?.removeAttribute('data-ink-busy');
    return d;
  };
  const onMove = (e: Pointer) => {
    const d = drag.current;
    if (d?.id !== e.pointerId) return;
    const [dx, dy] = [e.clientX - d.x, e.clientY - d.y];
    if (!d.at) {
      if (Math.hypot(dx, dy) < 4) return;
      select(d.picture.block.id);
    }
    d.at = d.to(dx, dy);
    setHeld({ ...d.picture, at: d.at, box: boxOf(d.picture.block, d.at) });
  };
  const onUp = (e: Pointer & { currentTarget: EventTarget & Element }) => {
    if (drag.current?.id !== e.pointerId) return;
    const d = letGo(e.currentTarget);
    if (d?.at) move(d.picture, d.at);
  };
  const onCancel = (e: Pointer & { currentTarget: EventTarget & Element }) => {
    if (drag.current?.id === e.pointerId) letGo(e.currentTarget);
  };
  /** A second finger zooms the board, so the picture goes back */
  const onStageDown = (e: Pointer) => {
    const d = drag.current;
    if (d?.type === 'touch' && e.pointerType === 'touch' && d.id !== e.pointerId) letGo();
  };
  const stagePress = useRef({ x: 0, y: 0 });

  const moving = useMemo(() => {
    if (!held) return undefined;
    const from = pictures.find((p) => p.block.id === held.block.id);
    return from && strokes.filter((s) => s.on === held.block.id).map((s) => carryInk(s, from.at, held.at));
  }, [held, pictures, strokes]);

  return {
    selected, select, added, held, moving, begin, move, remove, toFront, onUpdate, grab, onMove, onUp, onCancel,
    onStageDown: (e: Pointer) => {
      stagePress.current = { x: e.clientX, y: e.clientY };
      onStageDown(e);
    },
    /** A tap beside the picture finishes with it */
    onStageClick: (e: Pick<React.MouseEvent, 'clientX' | 'clientY'>) => {
      if (Math.hypot(e.clientX - stagePress.current.x, e.clientY - stagePress.current.y) < 8) select(null);
    },
  };
}
