import React, { useContext, useLayoutEffect, useRef, useState } from 'react';
import { INK_UNITS, boxAround, type InkStroke } from '../lib/ink';
import { boardBlocks, isBoardBlock, notePaperStyle } from '../lib/boards';
import type { BookNote } from '../lib/bookNotes';
import { BOARD_PAGE, picturePage } from '../lib/inkStore';
import { heightOf, layOut, notePictures, sheetOf, type PictureBlock, type SheetItem } from '../lib/noteImages';
import { PictureOverlap, usePaperInPreview, type NoteLook } from '../lib/noteLook';
import { BoardPreview } from './BoardPreview';
import { InkedPicture, PictureTile } from './NotePictures';
import { StillInk } from './StillInk';

const TILES = 4;
const TILE_WIDTH = 96;
const TILE_HEIGHT = 64;

const inkOf = (block: PictureBlock, strokes: readonly InkStroke[]) => strokes.filter((s) => s.page === picturePage(block.id));

/** The whole sheet of a note, laid out exactly as in its window: words, pictures and what was drawn */
const StillSheet: React.FC<{ note: BookNote; strokes: readonly InkStroke[]; width: number }> = ({ note, strokes, width }) => {
  const sheet = sheetOf(note);
  const overlap = useContext(PictureOverlap);
  const showsPaper = usePaperInPreview();
  const page = useRef<HTMLDivElement | null>(null);
  const bands = useRef<HTMLDivElement | null>(null);
  const words = useRef<HTMLDivElement | null>(null);
  const [items, setItems] = useState<readonly SheetItem[]>([]);
  useLayoutEffect(() => {
    const placed = sheet.pictures.flatMap((block): SheetItem[] => (block.at ? [{ block, at: block.at }] : []));
    setItems(layOut({ page: page.current!, bands: bands.current!, words: words.current! }, placed, overlap, sheet.rows));
  }, [sheet, width, overlap]);
  const over = strokes.filter((s) => s.page === BOARD_PAGE);
  return (
    <div inert className="note-sheet relative isolate bg-[var(--bg-surface)] text-left"
      style={{ width, minHeight: over.length > 0 ? (boxAround(over).bottom * width) / INK_UNITS + 12 : undefined, ...(showsPaper ? notePaperStyle(note.paper) : {}) }}>
      <div ref={page} className="relative flow-root px-4 py-3">
        <div ref={bands} className="contents" />
        {/* Only ever the few tags `cleanNoteHtml` allows: the store cleans every note it saves or receives */}
        <div ref={words} className={`note-rich min-h-24 w-full ${sheet.pictures.length > 0 ? 'note-wraps' : ''}`} dangerouslySetInnerHTML={{ __html: sheet.html }} />
      </div>
      {items.map(({ block, at }) => (
        <div key={block.id} className="absolute overflow-hidden rounded-lg border border-[var(--border-subtle)]"
          style={{ left: at.x * width, top: at.y * width, width: at.w * width, height: heightOf(block, at) * width }}>
          {isBoardBlock(block)
            ? <BoardPreview id={block.board} width={at.w * width} height={heightOf(block, at) * width} />
            : <InkedPicture picture={block.picture} strokes={inkOf(block, strokes)} width={at.w * width} />}
        </div>
      ))}
      <StillInk strokes={over} width={width} />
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
  const width = sheetOf(note).width || 440;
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
const DrawingTile: React.FC<{ note: BookNote; strokes: readonly InkStroke[]; all: readonly InkStroke[] }> = ({ note, strokes, all }) => {
  const width = sheetOf(note).width || 440;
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
        <StillSheet note={note} strokes={all} width={width} />
      </span>
    </span>
  );
};

/** One row of small pictures, with the drawing first and then whiteboards */
export const NoteTiles: React.FC<{ note: BookNote; look: NoteLook }> = ({ note, look: { strokes, isCovered } }) => {
  const pictures = notePictures(note);
  const boards = boardBlocks(note);
  if (!strokes || (strokes.length === 0 && pictures.length === 0 && boards.length === 0)) return null;
  if (isCovered) return <SmallSheet note={note} strokes={strokes} maxHeight={200} />;
  const over = strokes.filter((s) => s.page === BOARD_PAGE);
  const whole = boards.slice(0, 2);
  const room = TILES - (over.length > 0 ? 1 : 0) - whole.length;
  const shown = pictures.slice(0, room);
  const more = pictures.length - shown.length + boards.length - whole.length;
  return (
    <span data-note-tiles className="flex items-center gap-1.5 overflow-hidden">
      {over.length > 0 && <DrawingTile note={note} strokes={over} all={strokes} />}
      {whole.map((block) => (
        <span key={block.id} data-board-tile className="block shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)]">
          <BoardPreview id={block.board} width={TILE_WIDTH} height={TILE_HEIGHT} />
        </span>
      ))}
      {shown.map((block) => <PictureTile key={block.id} block={block} strokes={inkOf(block, strokes)} />)}
      {more > 0 && <span className="shrink-0 text-xs font-medium text-[var(--text-secondary)]">+{more}</span>}
    </span>
  );
};
