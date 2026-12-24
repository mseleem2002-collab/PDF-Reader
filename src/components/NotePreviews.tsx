import React, { useLayoutEffect, useRef, useState } from 'react';
import { INK_UNITS, boxAround, strokeLook, type InkStroke } from '../lib/ink';
import { inkBlock, type BookNote } from '../lib/bookNotes';
import { noteParts, notePictures, textRoom } from '../lib/noteImages';
import type { NoteLook } from '../lib/noteLook';
import { InkText } from './InkText';
import { NotePictures, PictureTile } from './NotePictures';

const TILES = 4;
const TILE_WIDTH = 96;
const TILE_HEIGHT = 64;

/** Ink that is only looked at. Tape always covers. */
const StillInk: React.FC<{ strokes: readonly InkStroke[]; width: number }> = ({ strokes, width }) => {
  const px = width / INK_UNITS;
  const height = Math.max(1, boxAround(strokes).bottom);
  const svg = {
    viewBox: `0 0 ${INK_UNITS} ${height}`, width, height: height * px, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round',
    className: 'absolute top-0 left-0 overflow-visible', 'aria-hidden': true,
  } as const;
  const runs: InkStroke[][] = [[]];
  for (const s of strokes) {
    if (s.tool !== 'pen') continue;
    runs[runs.length - 1].push(s);
    if (s.text) runs.push([]);
  }
  return (
    <>
      <div className="absolute inset-0 opacity-[0.42] mix-blend-multiply dark:mix-blend-screen">
        <svg {...svg}>
          {strokes.map((s) => s.tool === 'marker' && s.nib !== 'tape' && <path key={s.id} {...strokeLook(s)} />)}
        </svg>
      </div>
      <div className="absolute inset-0 dark:[filter:invert(1)_hue-rotate(180deg)_drop-shadow(0_0_1px_#000)]">
        {runs.map((run, i) => {
          const last = run.at(-1);
          return (
            <React.Fragment key={i}>
              <svg {...svg}>{run.map((s) => <path key={s.id} {...strokeLook(s)} />)}</svg>
              {last?.text && <InkText stroke={last} pageWidth={width} fading={false} />}
            </React.Fragment>
          );
        })}
        {strokes.map((s) => {
          if (s.nib !== 'tape') return null;
          const { left, top, right, bottom } = boxAround([s]);
          return (
            <span key={s.id} data-still-tape className="absolute rounded-[3px]"
              style={{ left: left * px, top: top * px, width: (right - left) * px, height: (bottom - top) * px, backgroundColor: s.color }} />
          );
        })}
      </div>
    </>
  );
};

/** The whole sheet of a note, laid out exactly as in its window: words, pictures and the drawing over them */
const StillSheet: React.FC<{ note: BookNote; strokes: readonly InkStroke[]; width: number }> = ({ note, strokes, width }) => {
  const parts = noteParts(note);
  return (
    <div inert className="note-sheet relative isolate bg-[var(--bg-surface)] text-left"
      style={{ width, minHeight: strokes.length > 0 ? (boxAround(strokes).bottom * width) / INK_UNITS + 12 : undefined }}>
      <div className="space-y-3 px-4 py-3">
        {parts.map((part, i) =>
          part.kind === 'images' ? (
            <NotePictures key={part.id} part={part} />
          ) : part.kind === 'text' ? (
            // Only ever the few tags `cleanNoteHtml` allows: the store cleans every note it saves or receives
            <div key={part.id} className={`note-rich w-full ${textRoom(parts, i)}`} dangerouslySetInnerHTML={{ __html: part.block.html ?? '' }} />
          ) : null
        )}
      </div>
      {strokes.length > 0 && <StillInk strokes={strokes} width={width} />}
    </div>
  );
};

/** The sheet made smaller to fit the width it is given */
export const SmallSheet: React.FC<{ note: BookNote; strokes: readonly InkStroke[]; maxHeight?: number }> = ({ note, strokes, maxHeight }) => {
  const outer = useRef<HTMLDivElement | null>(null);
  const inner = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const measure = () => {
      const next = { width: outer.current!.clientWidth, height: inner.current!.offsetHeight };
      setSize((now) => (now.width === next.width && now.height === next.height ? now : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer.current!);
    observer.observe(inner.current!);
    return () => observer.disconnect();
  }, []);
  const width = inkBlock(note)?.width || 440;
  const scale = size.width / width;
  return (
    <div ref={outer} data-note-sheet className="relative w-full overflow-hidden rounded-lg border border-[var(--border-subtle)]"
      style={{ height: Math.min(maxHeight ?? Infinity, size.height * scale) + 2 }}>
      <div ref={inner} className="absolute top-0 left-0" style={{ width, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
        <StillSheet note={note} strokes={strokes} width={width} />
      </div>
    </div>
  );
};

/** The part of the sheet that was drawn on */
const DrawingTile: React.FC<{ note: BookNote; strokes: readonly InkStroke[] }> = ({ note, strokes }) => {
  const width = inkBlock(note)?.width || 440;
  const px = width / INK_UNITS;
  const box = boxAround(strokes);
  const margin = 14;
  const w = (box.right - box.left) * px + 2 * margin;
  const h = (box.bottom - box.top) * px + 2 * margin;
  // A single small mark is not blown up
  const scale = Math.min(TILE_WIDTH / w, TILE_HEIGHT / h, 0.6);
  const x = TILE_WIDTH / 2 - ((box.left + box.right) / 2) * px * scale;
  const y = TILE_HEIGHT / 2 - ((box.top + box.bottom) / 2) * px * scale;
  return (
    <span data-note-drawing role="img" aria-label="Drawing" className="relative block shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
      style={{ width: TILE_WIDTH, height: TILE_HEIGHT }}>
      <span className="absolute top-0 left-0 block" style={{ width, transform: `translate(${x}px, ${y}px) scale(${scale})`, transformOrigin: '0 0' }}>
        <StillSheet note={note} strokes={strokes} width={width} />
      </span>
    </span>
  );
};

/** One row of small pictures, with the drawing as the first of them */
export const NoteTiles: React.FC<{ note: BookNote; look: NoteLook }> = ({ note, look: { strokes, isCovered } }) => {
  const pictures = notePictures(note);
  if (!strokes || (strokes.length === 0 && pictures.length === 0)) return null;
  if (isCovered) return <SmallSheet note={note} strokes={strokes} maxHeight={200} />;
  const room = TILES - (strokes.length > 0 ? 1 : 0);
  const shown = pictures.slice(0, room);
  const more = pictures.length - shown.length;
  return (
    <span data-note-tiles className="flex items-center gap-1.5 overflow-hidden">
      {strokes.length > 0 && <DrawingTile note={note} strokes={strokes} />}
      {shown.map((block) => <PictureTile key={block.id} block={block} />)}
      {more > 0 && <span className="shrink-0 text-xs font-medium text-[var(--text-secondary)]">+{more}</span>}
    </span>
  );
};
