import { useCallback, useEffect, useRef, type RefObject } from 'react';
import type { ImageGrid } from '../types';
import { boxAround, INK_UNITS } from '../lib/ink';
import { inkBlock, type BookNote } from '../lib/bookNotes';
import { noteNow, putBlocks } from '../lib/bookNoteStore';
import { blurActiveInput } from '../lib/device';
import { gridKey, type UpdateImages } from '../lib/imageSearch';
import { BOARD_PAGE, usePageInk } from '../lib/inkStore';
import { addToGroup, newGroup, noteLibrary, noteParts, removed, withoutPictures, type NewGroupPlace, type PictureBlock } from '../lib/noteImages';

export type NoteNotify = (message: string, options?: { actionLabel?: string; onAction?: () => void; durationMs?: number; position?: 'top' | 'bottom' }) => void;

const BLOCK_TAGS = new Set(['DIV', 'H3', 'H4', 'UL', 'OL', 'BLOCKQUOTE', 'HR']);

/** The writing up to the end of the paragraph with the cursor, and the rest */
function splitAt(field: HTMLElement, range: Range): { before: string; after: string } | null {
  let top: Node = range.startContainer;
  if (top === field) return null;
  while (top.parentNode && top.parentNode !== field) top = top.parentNode;
  // Words on the first line often have no element of their own
  while (!BLOCK_TAGS.has(top.nodeName) && top.nodeName !== 'BR' && top.nextSibling && !BLOCK_TAGS.has(top.nextSibling.nodeName)) top = top.nextSibling;
  const html = (rest: boolean) => {
    const part = document.createRange();
    part.selectNodeContents(field);
    if (rest) part.setStartAfter(top);
    else part.setEndAfter(top);
    const box = document.createElement('div');
    box.append(part.cloneContents());
    // Nothing but empty lines is nothing
    return box.textContent?.trim() || box.querySelector('hr') ? box.innerHTML : '';
  };
  return { before: html(false), after: html(true) };
}

/** Puts pictures into a note, where the reader was writing, and takes them out again. */
export function useNoteImages(note: BookNote, panel: RefObject<HTMLElement | null>, onNotify: NoteNotify) {
  const { id } = note;
  const ink = usePageInk(BOARD_PAGE);
  const inkNow = useRef(ink);
  useEffect(() => {
    inkNow.current = ink;
  });
  /** Where the next search goes: at the cursor, or below the pictures added last */
  const spot = useRef<Range | string | null>(null);
  /** The group that pictures of the search now open are added to */
  const target = useRef<{ group: string; key?: string } | null>(null);

  useEffect(() => {
    const read = () => {
      const selection = window.getSelection();
      const at = selection?.rangeCount ? selection.getRangeAt(0) : null;
      const el = at && (at.startContainer instanceof Element ? at.startContainer : at.startContainer.parentElement);
      if (at && el?.closest('[data-note-block]') && panel.current?.contains(el)) spot.current = at.cloneRange();
    };
    document.addEventListener('selectionchange', read);
    return () => document.removeEventListener('selectionchange', read);
  }, [panel]);

  const placeNow = useCallback((now: BookNote): NewGroupPlace => {
    const fields = panel.current?.querySelectorAll<HTMLElement>('[data-note-block]');
    const width = inkBlock(now)?.width;
    if (width) {
      // The words must not move away from the drawing over them, so pictures go below everything
      const last = fields?.[fields.length - 1];
      if (!last || inkNow.current.length === 0) return { after: null };
      const { offsetTop, offsetHeight } = last;
      const bottom = offsetTop + (offsetHeight > 96 ? offsetHeight : 28);
      return { after: null, gap: Math.max(0, Math.round((boxAround(inkNow.current).bottom * width) / INK_UNITS - bottom)) };
    }
    const at = spot.current;
    if (typeof at === 'string') return { after: at };
    const el = at && (at.startContainer instanceof Element ? at.startContainer : at.startContainer.parentElement);
    const field = el?.isConnected ? el.closest<HTMLElement>('[data-note-block]') : null;
    if (!at || !field) return { after: null };
    return { after: field.dataset.noteBlock!, split: splitAt(field, at) ?? undefined };
  }, [panel]);

  const onUpdate = useCallback<UpdateImages>(async (_id, _side, edit, from) => {
    const now = noteNow(id);
    if (!now || now.deleted) throw new Error('This note is not open any more.');
    const library = noteLibrary(now);
    const next = edit(library);
    const blocks = noteParts(now).flatMap((part) => (part.kind === 'images' ? part.pictures : []));

    for (const image of next.attachments) {
      const mine = blocks.find((b) => b.picture.imageUrl === image.imageUrl);
      if (mine) {
        if (image.copyUrl && image.copyUrl !== mine.picture.copyUrl) putBlocks(id, [{ ...mine, picture: { ...mine.picture, copyUrl: image.copyUrl } }]);
        continue;
      }
      const key = from && gridKey(from);
      const joined = target.current?.key === key ? target.current : null;
      if (joined && noteParts(now).some((p) => p.id === joined.group)) {
        putBlocks(id, addToGroup(now, image, joined.group));
        continue;
      }
      // Safari may leave the cursor in the note, and a field with the cursor in it is not redrawn
      blurActiveInput();
      const place = placeNow(now);
      window.getSelection()?.removeAllRanges();
      const made = newGroup(now, image, from, place);
      target.current = { group: made.group, key };
      spot.current = made.group;
      putBlocks(id, made.blocks);
    }
    const kept = new Set(next.attachments.map((a) => a.imageUrl));
    const gone = blocks.filter((b) => !kept.has(b.picture.imageUrl));
    if (gone.length > 0) putBlocks(id, withoutPictures(now, gone).map(removed));

    if (next.grids !== library.grids) {
      const byKey = new Map(next.grids.map((grid) => [gridKey(grid), grid]));
      putBlocks(id, noteParts(now).flatMap((part) => {
        if (part.kind !== 'images' || !part.search) return [];
        const grid = byKey.get(gridKey(part.search.search));
        return !grid ? [removed(part.search)] : grid === part.search.search ? [] : [{ ...part.search, search: grid }];
      }));
    }
  }, [id, placeNow]);

  /** Call when the search opens: for a new place in the note, or for more pictures beside those of `group` */
  const begin = (group?: string, grid?: ImageGrid) => {
    target.current = group && !inkBlock(note) ? { group, key: grid && gridKey(grid) } : null;
  };
  const remove = (pictures: readonly PictureBlock[]) => {
    const now = noteNow(id);
    if (!now) return;
    const before = withoutPictures(now, pictures);
    putBlocks(id, before.map(removed));
    onNotify(pictures.length === 1 ? 'Picture removed' : 'Pictures removed', {
      actionLabel: 'Undo', durationMs: 6000, position: 'bottom', onAction: () => putBlocks(id, before),
    });
  };
  /** The group added last, to scroll to */
  const lastGroup = () => target.current?.group;
  return { onUpdate, begin, remove, lastGroup };
}
