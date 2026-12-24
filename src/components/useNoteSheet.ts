import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BookNote, PicturePlace } from '../lib/bookNotes';
import { noteNow, putBlocks, writeSheet } from '../lib/bookNoteStore';
import { anchorFor, layOut, sheetOf, type Anchor, type PictureBlock, type SheetElements, type SheetItem } from '../lib/noteImages';

const same = (a: readonly SheetItem[], b: readonly SheetItem[]) =>
  a.length === b.length && a.every((item, i) => item.block === b[i].block && JSON.stringify(item.at) === JSON.stringify(b[i].at));

/** Keeps the pictures of the open note in place while its words change, and the words around the pictures. */
export function useNoteSheet(note: BookNote, overlap: boolean, onConvert: (items: readonly SheetItem[]) => void) {
  const { id } = note;
  const page = useRef<HTMLDivElement | null>(null);
  const bands = useRef<HTMLDivElement | null>(null);
  const words = useRef<HTMLDivElement | null>(null);
  const [items, setItems] = useState<readonly SheetItem[]>([]);
  const anchors = useRef(new Map<string, Anchor>());
  /** The saved height each anchor was made for. Another one means that it was moved, here or on another device. */
  const seen = useRef(new Map<string, number>());
  /** Places worked out for pictures from the first version, until something in the note changes and they are saved */
  const found = useRef(new Map<string, PicturePlace>());
  /** The picture under the finger */
  const live = useRef<SheetItem | null>(null);
  /** Where everything is now, and what to do just before a note from the first version is saved in the new form */
  const shown = useRef<readonly SheetItem[]>([]);
  const convert = useRef(onConvert);
  useEffect(() => {
    convert.current = onConvert;
  });

  const elements = (): SheetElements | null =>
    page.current && bands.current && words.current ? { page: page.current, bands: bands.current, words: words.current } : null;

  const relayout = useCallback((save: boolean) => {
    const els = elements();
    const now = noteNow(id);
    if (!els || !now) return;
    const sheet = sheetOf(now);
    const width = els.page.clientWidth;
    const start = sheet.pictures.flatMap((block): SheetItem[] => {
      if (live.current?.block.id === block.id) return [{ block, at: live.current.at }];
      const at = block.at ?? found.current.get(block.id);
      return at ? [{ block, at }] : [];
    });
    const rows = sheet.rows
      .map((group) => ({ ...group, pictures: group.pictures.filter((b) => !found.current.has(b.id)) }))
      .filter((group) => group.pictures.length > 0);
    const keep = (fresh: readonly SheetItem[]) => {
      for (const { block, at } of fresh) {
        anchors.current.set(block.id, anchorFor(els, at));
        seen.current.set(block.id, at.y);
      }
    };
    const loose = start.filter(({ block, at }) => {
      const anchor = anchors.current.get(block.id);
      return !anchor || anchor.node?.isConnected === false || seen.current.get(block.id) !== at.y;
    });
    if (live.current) anchors.current.delete(live.current.block.id);
    if (loose.length > 0) {
      layOut(els, start, overlap);
      keep(loose.filter(({ block }) => block.id !== live.current?.block.id));
    }
    const placed = layOut(els, start, overlap, rows, anchors.current);
    const fresh = placed.slice(start.length);
    for (const { block, at } of fresh) found.current.set(block.id, at);
    keep(fresh);
    if (save && !live.current) {
      const moved = placed.filter(({ block, at }) => block.at?.y !== at.y);
      for (const { block, at } of moved) seen.current.set(block.id, at.y);
      // From now on that is its own place
      keep(placed.filter((item) => item.pushed));
      putBlocks(id, moved.map(({ block: { size: _size, gap: _gap, ...block }, at }) => ({ ...block, at, sheet: block.sheet ?? sheet.width ?? width })), true);
    }
    shown.current = placed;
    setItems((before) => (same(before, placed) ? before : placed));
  }, [id, overlap]);

  useLayoutEffect(() => relayout(false), [note, relayout]);

  useEffect(() => {
    const again = () => {
      anchors.current.clear();
      found.current.clear();
      relayout(false);
    };
    let width = page.current!.clientWidth;
    const observer = new ResizeObserver(() => {
      const next = page.current?.clientWidth ?? width;
      if (next === width) return;
      width = next;
      again();
    });
    observer.observe(page.current!);
    // Lines break in other places once the real letters are there
    let isOpen = true;
    if (document.fonts.status !== 'loaded') void document.fonts.ready.then(() => isOpen && again());
    return () => {
      isOpen = false;
      observer.disconnect();
    };
  }, [relayout]);

  /** Saves a note from the first version in the new form, before anything in it moves */
  const commit = useCallback(() => {
    const now = noteNow(id);
    if (!now || !words.current) return;
    const { rows } = sheetOf(now);
    if (rows.length === 0) return;
    convert.current(shown.current);
    writeSheet(id, words.current.innerHTML);
    relayout(true);
  }, [id, relayout]);

  const onInput = useCallback(() => {
    const now = noteNow(id);
    if (!words.current || !now) return;
    if (sheetOf(now).rows.length > 0) convert.current(shown.current);
    writeSheet(id, words.current.innerHTML);
    relayout(true);
  }, [id, relayout]);

  /** Shows a picture somewhere else, with the words flowing around it, without saving */
  const hold = useCallback((block: PictureBlock, at: PicturePlace) => {
    live.current = { block, at };
    relayout(false);
  }, [relayout]);
  const drop = useCallback(() => {
    const held = live.current;
    live.current = null;
    if (!held) return;
    const { room: _room, ...at } = held.at;
    const now = noteNow(id)?.blocks.find((b) => b.id === held.block.id && !b.deleted);
    if (now) putBlocks(id, [{ ...now, at }]);
    relayout(true);
  }, [id, relayout]);

  return { page, bands, words, items, commit, onInput, hold, drop };
}

export type NoteSheet = ReturnType<typeof useNoteSheet>;
