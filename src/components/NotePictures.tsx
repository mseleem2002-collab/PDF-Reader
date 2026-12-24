import React, { useRef, useState } from 'react';
import { ImageOff, Search, Trash2 } from 'lucide-react';
import type { NoteImagePart, PictureBlock } from '../lib/noteImages';
import { shape } from '../lib/imageSearch';
import { PreviewImage } from './ThreadImages';

const GAP = 8;
const SMALLEST = 0.15;

type Sizes = Readonly<Record<string, number>>;

/** A size of 0.5 is half a row, with the space between two pictures already taken off */
function placeOf(block: PictureBlock, size: number | undefined, count: number): React.CSSProperties {
  if (size) return { flex: 'none', width: `calc((100% + ${GAP}px) * ${size} - ${GAP}px)` };
  if (count === 1) return { width: '100%' };
  const ratio = shape(block.picture);
  return { flex: `${ratio} 1 ${ratio * 150}px`, maxWidth: ratio * 290 };
}

/**
 * The pictures of one search inside a note, under the words they were found with. Without `edit` they are only shown.
 * The layout is the same either way, because a drawing over them must stay in place.
 */
export const NotePictures: React.FC<{
  part: NoteImagePart;
  edit?: {
    onSearch: () => void;
    onOpen: (index: number) => void;
    onResize: (sizes: Sizes) => void;
    /** Back to the sizes the app chooses */
    onFit: () => void;
    onRemove: () => void;
  };
}> = ({ part, edit }) => {
  const row = useRef<HTMLDivElement | null>(null);
  const [live, setLive] = useState<Sizes>({});
  const drag = useRef<{ pointer: number; x: number; id: string; from: Sizes; room: number; moved: boolean; latest: Sizes } | null>(null);
  const { search, pictures } = part;
  // Where it is only shown, it may already be inside a button
  const Tap = edit ? 'button' : 'div';
  const tap = (run: () => void) => (edit ? { type: 'button' as const, onClick: run } : {});
  const gap = Math.max(0, ...pictures.map((b) => b.gap ?? 0));

  /** What each picture takes now, so changing one does not change the others */
  const measure = () => {
    const el = row.current!;
    const box = el.getBoundingClientRect();
    const room = box.width + (GAP * box.width) / el.offsetWidth;
    const from: Record<string, number> = {};
    for (const item of el.querySelectorAll<HTMLElement>('[data-note-picture]')) {
      const width = item.getBoundingClientRect().width + (GAP * box.width) / el.offsetWidth;
      from[item.dataset.notePicture!] = Math.floor((width / room) * 1e4) / 1e4;
    }
    return { from, room };
  };
  const resized = (from: Sizes, id: string, by: number): Sizes => ({
    ...from,
    [id]: Math.min(1, Math.max(SMALLEST, Math.floor((from[id] + by) * 1e4) / 1e4)),
  });
  const finish = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d?.pointer !== e.pointerId) return;
    drag.current = null;
    setLive({});
    if (d.moved) edit?.onResize(d.latest);
  };

  return (
    <div data-note-images={part.id} className="select-none" style={{ paddingTop: gap }}>
      {search && (
        <div className="flex h-10 items-center gap-1 text-xs text-[var(--text-secondary)]">
          <Tap {...tap(() => edit?.onSearch())} data-note-search title="Open these search results again"
            className="inline-flex h-9 min-w-0 touch-manipulation items-center gap-1.5 rounded-lg pr-2 text-left font-medium hover:text-[var(--accent)]">
            <Search className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{search.search.query}</span>
          </Tap>
          <span className="flex-1" />
          {edit && pictures.some((b) => b.size) && (
            <button type="button" data-note-fit onClick={edit.onFit} title="Let the app choose the sizes again"
              className="h-9 shrink-0 touch-manipulation rounded-lg px-2 font-medium hover:bg-[var(--bg-subtle)]">
              Fit
            </button>
          )}
          {edit && (
            <button type="button" data-note-images-delete onClick={edit.onRemove} aria-label={`Remove the pictures of “${search.search.query}”`} title="Remove these pictures"
              className="grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg hover:bg-[var(--bg-subtle)] hover:text-red-600 dark:hover:text-red-400">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      )}
      <div ref={row} className="flex flex-wrap items-start" style={{ gap: GAP }}>
        {pictures.map((block, index) => {
          const { picture } = block;
          return (
            <div key={block.id} data-note-picture={block.id} className="relative min-w-0" style={placeOf(block, live[block.id] ?? block.size, pictures.length)}>
              <Tap {...tap(() => edit?.onOpen(index))} aria-label={`Open ${picture.title || 'picture'}`}
                style={{ aspectRatio: shape(picture) }}
                className="flex w-full touch-manipulation items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white [&_img]:pointer-events-none">
                <PreviewImage key={picture.copyUrl ?? picture.imageUrl} image={picture} full />
              </Tap>
              {edit && (
                <button
                  type="button"
                  data-note-resize
                  aria-label={`Resize ${picture.title || 'picture'}. Drag, or use the left and right arrow keys.`}
                  title="Drag to resize"
                  className="absolute right-0 bottom-0 grid size-11 touch-none cursor-nwse-resize place-items-end p-1"
                  onPointerDown={(e) => {
                    if (e.button !== 0 || drag.current) return;
                    e.preventDefault();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const { from, room } = measure();
                    drag.current = { pointer: e.pointerId, x: e.clientX, id: block.id, from, room, moved: false, latest: from };
                  }}
                  onPointerMove={(e) => {
                    const d = drag.current;
                    if (d?.pointer !== e.pointerId || (!d.moved && Math.abs(e.clientX - d.x) < 3)) return;
                    d.moved = true;
                    d.latest = resized(d.from, d.id, (e.clientX - d.x) / d.room);
                    setLive(d.latest);
                  }}
                  onPointerUp={finish}
                  onPointerCancel={finish}
                  onLostPointerCapture={finish}
                  onKeyDown={(e) => {
                    const by = e.key === 'ArrowRight' ? 0.05 : e.key === 'ArrowLeft' ? -0.05 : 0;
                    if (!by) return;
                    e.preventDefault();
                    edit.onResize(resized(measure().from, block.id, by));
                  }}
                >
                  <span className="grid size-6 place-items-center rounded-md bg-black/55 text-white">
                    <svg width="12" height="12" viewBox="0 0 16 16" aria-hidden="true">
                      <path d="M2 14L14 2M8 14L14 8" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                    </svg>
                  </span>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

/** A small picture on a card */
export const PictureTile: React.FC<{ block: PictureBlock }> = ({ block: { picture } }) => (
  <span data-note-tile className="grid h-16 min-w-0 place-items-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white text-gray-500"
    style={{ width: Math.min(96, Math.max(48, 64 * shape(picture))) }}>
    <PreviewImage key={picture.copyUrl ?? picture.imageUrl} image={picture} fallback={<ImageOff className="h-4 w-4" />} />
  </span>
);
