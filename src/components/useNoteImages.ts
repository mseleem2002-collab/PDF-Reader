import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { BookNote } from '../lib/bookNotes';
import { noteNow, putBlocks } from '../lib/bookNoteStore';
import { BOARD_PAGE, usePageInk } from '../lib/inkStore';
import { shape, type UpdateImages } from '../lib/imageSearch';
import { changedSearches, freePlace, newPicture, noteLibrary, notePictures, PAD_Y, removed, sheetOf, withoutPictures, type PictureBlock } from '../lib/noteImages';
import type { NoteSheet } from './useNoteSheet';

export type NoteNotify = (message: string, options?: { actionLabel?: string; onAction?: () => void; durationMs?: number; position?: 'top' | 'bottom' }) => void;

/** Puts pictures into a note, beside the line the reader was writing, and takes them out again. */
export function useNoteImages(note: BookNote, panel: RefObject<HTMLElement | null>, sheet: NoteSheet, onNotify: NoteNotify) {
  const { id } = note;
  const { commit } = sheet;
  const cursor = useRef<Range | null>(null);
  /** Pictures of one search start at the same height */
  const height = useRef<number | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const hasInk = useRef(false);
  const ink = usePageInk(BOARD_PAGE);
  useEffect(() => {
    hasInk.current = ink.length > 0;
  });

  useEffect(() => {
    const read = () => {
      const selection = window.getSelection();
      const at = selection?.rangeCount ? selection.getRangeAt(0) : null;
      const el = at && (at.startContainer instanceof Element ? at.startContainer : at.startContainer.parentElement);
      if (at && el?.closest('[data-note-block]') && panel.current?.contains(el)) cursor.current = at.cloneRange();
    };
    document.addEventListener('selectionchange', read);
    return () => document.removeEventListener('selectionchange', read);
  }, [panel]);

  /** The top of the line with the cursor, or else of what is in view, as a part of the sheet's width */
  const heightNow = useCallback((): number => {
    const paper = panel.current?.querySelector('[data-note-paper]')?.getBoundingClientRect();
    const scroller = panel.current?.querySelector('[data-note-scroll]');
    const page = panel.current?.querySelector('[data-note-page]')?.getBoundingClientRect();
    if (!paper || !scroller || !page) return 0;
    const range = cursor.current;
    let line: DOMRect | undefined;
    if (range?.startContainer.isConnected) {
      line = range.getClientRects()[0];
      if (!line) {
        // An empty line has no letters to measure
        const { startContainer: node, startOffset } = range;
        const el = node instanceof Element ? (node.childNodes[startOffset] ?? node.childNodes[startOffset - 1] ?? node) : node.parentElement;
        if (el instanceof Element) line = el.getBoundingClientRect();
      }
    }
    const view = scroller.getBoundingClientRect();
    const top = line ? line.top : Math.min(Math.max(view.top, page.top) + PAD_Y, page.bottom);
    return Math.max(PAD_Y / paper.width, (top - paper.top) / paper.width);
  }, [panel]);

  const onUpdate = useCallback<UpdateImages>(async (_id, _side, edit, from) => {
    if (!noteNow(id) || noteNow(id)?.deleted) throw new Error('This note is not open any more.');
    commit();
    const now = noteNow(id)!;
    const library = noteLibrary(now);
    const next = edit(library);
    const blocks = notePictures(now);
    for (const image of next.attachments) {
      const mine = blocks.find((b) => b.picture.imageUrl === image.imageUrl);
      if (mine) {
        if (image.copyUrl && image.copyUrl !== mine.picture.copyUrl) putBlocks(id, [{ ...mine, picture: { ...mine.picture, copyUrl: image.copyUrl } }]);
        continue;
      }
      const width = sheetOf(now).width ?? panel.current?.querySelector('[data-note-page]')?.clientWidth;
      if (!width) throw new Error('Open the note to add pictures to it.');
      const isFirst = height.current === null;
      height.current ??= heightNow();
      const made = newPicture(now, image, from, freePlace(now, shape(image), height.current, width), width);
      putBlocks(id, made.blocks);
      setAdded(made.id);
      if (isFirst && hasInk.current && sheetOf(now).html) {
        onNotify('The words made room for the picture. Your drawing on the note did not move.', { position: 'bottom', durationMs: 6000 });
      }
    }
    const kept = new Set(next.attachments.map((a) => a.imageUrl));
    const gone = blocks.filter((b) => !kept.has(b.picture.imageUrl));
    if (gone.length > 0) putBlocks(id, withoutPictures(now, gone).map(removed));
    if (next.grids !== library.grids) putBlocks(id, changedSearches(now, next.grids));
  }, [id, commit, panel, heightNow, onNotify]);

  /** Call when the search opens. Without a height, pictures go where the reader was writing. */
  const begin = (y?: number) => {
    height.current = y ?? null;
    setAdded(null);
  };
  const remove = (block: PictureBlock) => {
    commit();
    const now = noteNow(id);
    const mine = now && notePictures(now).find((b) => b.id === block.id);
    if (!mine) return;
    const before = withoutPictures(now, [mine]);
    putBlocks(id, before.map(removed));
    onNotify('Picture removed', { actionLabel: 'Undo', durationMs: 6000, position: 'bottom', onAction: () => putBlocks(id, before) });
  };
  return { onUpdate, begin, remove, added, heightNow };
}
