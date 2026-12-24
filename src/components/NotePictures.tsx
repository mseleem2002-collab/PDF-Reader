import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BringToFront, ImageOff, Maximize2, PenLine, Search, Trash2, Undo2, WrapText, X } from 'lucide-react';
import { INK_UNITS, type InkInput, type InkStroke } from '../lib/ink';
import type { NotePicture, PicturePlace } from '../lib/bookNotes';
import { blurActiveInput } from '../lib/device';
import { isBoardBlock } from '../lib/boards';
import { shape } from '../lib/imageSearch';
import { picturePage, useLiftedTape, usePageInk } from '../lib/inkStore';
import { heightOf, PAD_X, PAD_Y, shapeOf, type PictureBlock, type SheetBlock, type SheetItem } from '../lib/noteImages';
import { BoardPreview } from './BoardPreview';
import { InkLayer } from './InkLayer';
import { TEXT_SCALE } from '../lib/inkText';
import { StillInk } from './StillInk';
import { PreviewImage } from './ThreadImages';
import type { NoteSheet } from './useNoteSheet';

const SMALLEST = 0.12;
/** How near an edge or the middle a picture sticks to it, in pixels */
const STICK = 8;
const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
type Corner = (typeof CORNERS)[number];

const noHighlight = () => false;
const noWords = () => [];

const covers = (at: SheetItem['at'], h: number, strokes: readonly InkStroke[]) => {
  const [left, top, right, bottom] = [at.x, at.y, at.x + at.w, at.y + h].map((v) => v * INK_UNITS);
  return strokes.some((s) => {
    for (let i = 0; i < s.points.length; i += 3) {
      const [x, y] = [s.points[i], s.points[i + 1]];
      if (x > left && x < right && y > top && y < bottom) return true;
    }
    return false;
  });
};

export const Picture: React.FC<{ picture: NotePicture }> = ({ picture }) => (
  <PreviewImage key={picture.copyUrl ?? picture.imageUrl} image={picture} full />
);

interface PicturesProps {
  sheet: NoteSheet;
  /** How wide the sheet is on screen */
  width: number;
  /** The words' own width, which may be scaled to `width` */
  natural: number;
  /** The drawing on the note itself */
  ink: readonly InkStroke[];
  /** Drawing goes into the pictures. Null when nothing is drawn, or when it goes across them. */
  input: InkInput | null;
  /** Nothing may be moved while drawing */
  isLocked: boolean;
  inverted: boolean;
  /** Ink of the note lies over the pictures */
  across: boolean;
  selected: string | null;
  onSelect: (id: string | null) => void;
  /** Called before a picture moves */
  onGrab: (item: SheetItem) => void;
  onOpen: (block: SheetBlock) => void;
  onRemove: (block: SheetBlock) => void;
  onNotify: (message: string) => void;
}

/** The pictures lying on the sheet of an open note. Tap one to select it, then drag it anywhere or pull its corners. */
export const NotePictures: React.FC<PicturesProps> = ({ sheet, ...props }) => (
  <>
    {sheet.items.map((item) => <SheetPicture key={item.block.id} item={item} sheet={sheet} {...props} />)}
  </>
);

const SheetPicture: React.FC<PicturesProps & { item: SheetItem }> = ({
  item, sheet, width, natural, ink, input, isLocked, inverted, across, selected, onSelect, onGrab, onOpen, onRemove, onNotify,
}) => {
  const { block, at } = item;
  const root = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ pointer: number; how: 'move' | Corner; x: number; y: number; from: PicturePlace; moved: boolean; clientX: number; clientY: number } | null>(null);
  const frame = useRef(0);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  const h = heightOf(block, at);
  const isOverdrawn = useMemo(() => covers(at, h, ink), [at, h, ink]);
  const isSelected = selected === block.id && !isLocked;
  const own = usePageInk(picturePage(block.id));
  const box: React.CSSProperties = { left: at.x * width, top: at.y * width, width: at.w * width, height: h * width };
  // Sizes are measured from the picture, so a pen stays as thick on it as on the note
  const pictureInput = useMemo(
    () => input && { ...input, width: input.width / at.w, textSize: (input.textSize * TEXT_SCALE) / at.w },
    [input, at.w]
  );
  // Old ink of the note can still be rubbed out where it lies over a picture
  const isForNote = isOverdrawn && own.length === 0 && (input?.tool === 'eraser' || input?.tool === 'lasso');

  const place = (from: PicturePlace, how: 'move' | Corner, dx: number, dy: number): PicturePlace => {
    const pad = PAD_X / natural;
    const least = PAD_Y / 2 / natural;
    const ratio = shapeOf(block);
    if (how === 'move') {
      let x = Math.min(1 - pad - from.w, Math.max(pad, from.x + dx));
      for (const edge of [pad, 1 - pad - from.w, (1 - from.w) / 2]) if (Math.abs(x - edge) * width < STICK) x = edge;
      const floor = (root.current?.parentElement?.offsetHeight ?? Infinity) / width;
      return { ...from, x, y: Math.min(floor, Math.max(least, from.y + dy)) };
    }
    const toRight = how.endsWith('e');
    const down = how.startsWith('s');
    // The corner across stays where it is
    const byX = toRight ? dx : -dx;
    const byY = (down ? dy : -dy) * ratio;
    const room = Math.min(toRight ? 1 - pad - from.x : from.x + from.w - pad, down ? Infinity : (from.y + from.w / ratio - least) * ratio);
    const w = Math.min(room, Math.max(SMALLEST, from.w + (Math.abs(byX) > Math.abs(byY) ? byX : byY)));
    return { ...from, w, x: toRight ? from.x : from.x + from.w - w, y: down ? from.y : from.y + (from.w - w) / ratio };
  };

  /** The pointer's place on the sheet, which may have scrolled in the meantime */
  const pointOn = (clientX: number, clientY: number) => {
    const paper = root.current!.parentElement!.getBoundingClientRect();
    return [(clientX - paper.left) / width, (clientY - paper.top) / width] as const;
  };
  const follow = () => {
    const d = drag.current;
    if (!d?.moved) return;
    const [x, y] = pointOn(d.clientX, d.clientY);
    sheet.hold(block, place(d.from, d.how, x - d.x, y - d.y));
  };
  /** Scrolls while a picture is held near the top or the bottom */
  const scroll = () => {
    cancelAnimationFrame(frame.current);
    const d = drag.current;
    const scroller = root.current?.closest<HTMLElement>('[data-note-scroll]');
    if (!d?.moved || !scroller) return;
    const view = scroller.getBoundingClientRect();
    const by = d.clientY < view.top + 36 ? -9 : d.clientY > view.bottom - 36 ? 9 : 0;
    if (!by) return;
    const before = scroller.scrollTop;
    scroller.scrollTop += by;
    if (scroller.scrollTop !== before) follow();
    frame.current = requestAnimationFrame(scroll);
  };
  const grab = (e: React.PointerEvent, how: 'move' | Corner) => {
    if (drag.current || e.button !== 0) return;
    // A finger or pen that starts on a picture may only want to scroll, until the picture is selected
    if (how === 'move' && !isSelected && e.pointerType !== 'mouse') return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const [x, y] = pointOn(e.clientX, e.clientY);
    drag.current = { pointer: e.pointerId, how, x, y, from: at, moved: false, clientX: e.clientX, clientY: e.clientY };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d?.pointer !== e.pointerId) return;
    if (!d.moved) {
      if (Math.hypot(e.clientX - d.clientX, e.clientY - d.clientY) < 4) return;
      d.moved = true;
      onSelect(block.id);
      onGrab(item);
    }
    d.clientX = e.clientX;
    d.clientY = e.clientY;
    follow();
    scroll();
  };
  const finish = (e: React.PointerEvent) => {
    const d = drag.current;
    if (d?.pointer !== e.pointerId) return;
    cancelAnimationFrame(frame.current);
    drag.current = null;
    if (d.moved) sheet.drop();
  };
  const isBoard = isBoardBlock(block);
  const nudge = (dx: number, dy: number) => {
    onGrab(item);
    sheet.hold(block, place(at, 'move', dx, dy));
    sheet.drop();
  };
  const handlers = { onPointerMove: move, onPointerUp: finish, onPointerCancel: finish, onLostPointerCapture: finish };

  return (
    <>
      <div
        ref={root}
        data-note-picture={block.id}
        role="button"
        tabIndex={isLocked ? -1 : 0}
        aria-pressed={isSelected}
        aria-label={`${isBoardBlock(block) ? 'Whiteboard' : block.picture.title || 'Picture'}. Tap to select, then drag to move.`}
        onPointerDown={(e) => grab(e, 'move')}
        {...handlers}
        onClick={(e) => {
          e.stopPropagation();
          if (isLocked) return;
          blurActiveInput();
          onSelect(block.id);
        }}
        onDoubleClick={() => onOpen(block)}
        onKeyDown={(e) => {
          const step = 8 / width;
          const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
          if (by) nudge(by[0], by[1]);
          else if (e.key === 'Enter') onSelect(block.id);
          else if (isSelected && (e.key === 'Delete' || e.key === 'Backspace')) onRemove(block);
          else if (isSelected && e.key === 'Escape') onSelect(null);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
        className={`absolute overflow-hidden rounded-lg border border-[var(--border-subtle)] ${isBoard ? 'bg-[var(--bg-surface)]' : 'bg-white'} outline-none select-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] [&_img]:pointer-events-none ${isSelected ? 'cursor-move touch-none' : 'cursor-pointer'}`}
        style={{ ...box, zIndex: across || isOverdrawn ? 10 : 17, WebkitTouchCallout: 'none' }}
      >
        {isBoardBlock(block) ? <BoardPreview id={block.board} width={at.w * width} height={h * width} /> : <Picture picture={block.picture} />}
      </div>
      {isBoard && !isLocked && (
        <button type="button" data-board-open aria-label="Open whiteboard" title="Open this whiteboard"
          onClick={(e) => {
            e.stopPropagation();
            onOpen(block);
          }}
          className="absolute grid size-10 touch-manipulation place-items-center"
          style={{ left: (at.x + at.w) * width - 42, top: at.y * width + 2, zIndex: 28 }}>
          <span className="grid size-7 place-items-center rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--accent)] shadow-sm">
            <Maximize2 className="h-3.5 w-3.5" />
          </span>
        </button>
      )}
      {!isBoard && <div data-picture-ink={block.id} className={`absolute overflow-hidden rounded-lg ${pictureInput && !isForNote ? '' : 'pointer-events-none'}`} style={{ ...box, zIndex: 26 }}>
        <InkLayer
          pageNumber={picturePage(block.id)}
          aspect={h / at.w}
          pageWidth={at.w * width}
          visible
          input={isForNote ? null : pictureInput}
          inverted={inverted}
          onTapHighlight={noHighlight}
          onNotify={onNotify}
          getWords={noWords}
        />
      </div>}
      {isSelected && (
        <div data-picture-frame className="pointer-events-none absolute rounded-lg ring-2 ring-[var(--accent)]" style={{ ...box, zIndex: 29 }}>
          {CORNERS.map((corner) => (
            <div
              key={corner}
              data-picture-corner={corner}
              onPointerDown={(e) => grab(e, corner)}
              {...handlers}
              onClick={(e) => e.stopPropagation()}
              className={`pointer-events-auto absolute grid size-9 touch-none place-items-center ${corner === 'nw' || corner === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize'}`}
              style={{ [corner[0] === 'n' ? 'top' : 'bottom']: -18, [corner[1] === 'w' ? 'left' : 'right']: -18 }}
            >
              <span className="size-3.5 rounded-full border-2 border-white bg-[var(--accent)] shadow" />
            </div>
          ))}
        </div>
      )}
    </>
  );
};

/** Takes the place of the formatting bar while a picture is selected */
export const PictureBar: React.FC<{
  item: SheetItem;
  /** The words it was found with */
  found?: string;
  onDraw: () => void;
  /** Large, or as a whiteboard */
  onOpen: () => void;
  /** Left out on a whiteboard, which has no words to flow */
  onBeside?: () => void;
  /** Puts it over the other pictures */
  onFront?: () => void;
  onSearch: () => void;
  onRemove: () => void;
  /** Left out when no picture was changed */
  onUndo?: () => void;
  onClose: () => void;
}> = ({ item, found, onDraw, onOpen, onBeside, onFront, onSearch, onRemove, onUndo, onClose }) => {
  const button = 'inline-flex h-10 min-w-9 touch-manipulation items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]';
  const isBeside = !item.at.alone;
  const isBoard = isBoardBlock(item.block);
  const name = isBoard ? 'whiteboard' : 'picture';
  return (
    <div role="toolbar" aria-label={isBoard ? 'Whiteboard' : 'Picture'} data-picture-bar className="flex shrink-0 flex-wrap items-center border-b border-[var(--border-subtle)] px-1.5 py-0.5">
      {!isBoard && <button type="button" data-picture-draw onClick={onDraw} title="Draw or write on this picture" className={button}><PenLine className="h-4 w-4" />Draw on it</button>}
      <button type="button" data-picture-open onClick={onOpen} title={isBoard ? 'Open the whole board to draw on it' : 'Look at it large'} className={button}><Maximize2 className="h-4 w-4" />{isBoard ? 'Open board' : 'Enlarge'}</button>
      {onFront && <button type="button" data-picture-front onClick={onFront} title="Put it over the other pictures" className={button}><BringToFront className="h-4 w-4" />To front</button>}
      {onBeside && <button type="button" data-picture-beside aria-pressed={isBeside} onClick={onBeside} title={isBeside ? 'Words flow beside it. Tap to keep them above and below only.' : 'Let words flow beside it'}
        className={`${button} ${isBeside ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : ''}`}><WrapText className="h-4 w-4" />Text beside</button>}
      {found && <button type="button" data-picture-search onClick={onSearch} title={`Open the results of “${found}” again`} className={button}><Search className="h-4 w-4" />More like it</button>}
      <button type="button" data-picture-remove onClick={onRemove} aria-label={`Remove ${name}`} title={`Remove ${name}`} className={button}><Trash2 className="h-4 w-4" /></button>
      <span className="flex-1" />
      <button type="button" data-picture-undo disabled={!onUndo} onClick={onUndo} aria-label="Undo move" title="Undo the last change" className={`${button} disabled:opacity-35`}><Undo2 className="h-4 w-4" /></button>
      <button type="button" onClick={onClose} aria-label={`Finish with this ${name}`} title="Done" className={button}><X className="h-4 w-4" /></button>
    </div>
  );
};

/** A picture with its ink, `width` pixels wide */
export const InkedPicture: React.FC<{ picture: NotePicture; strokes: readonly InkStroke[]; width: number; lifted?: ReadonlySet<string> }> = ({ picture, strokes, width, lifted }) => {
  const aspect = 1 / shape(picture);
  return (
    <div className="relative isolate overflow-hidden bg-white" style={{ width, height: width * aspect }}>
      <Picture picture={picture} />
      <StillInk strokes={strokes} width={width} aspect={aspect} lifted={lifted} />
    </div>
  );
};

/** A picture of the open note in the large viewer, with what was drawn on it */
export const LargePicture: React.FC<{ block: PictureBlock }> = ({ block }) => {
  const strokes = usePageInk(picturePage(block.id));
  const lifted = useLiftedTape();
  const root = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = root.current!;
    const measure = () => setWidth(Math.min(el.clientWidth, el.clientHeight * shape(block.picture)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [block.picture]);
  return (
    <div ref={root} className="grid size-full place-items-center">
      {width > 0 && <InkedPicture picture={block.picture} strokes={strokes} width={width} lifted={lifted} />}
    </div>
  );
};

/** A small picture on a card */
export const PictureTile: React.FC<{ block: PictureBlock; strokes: readonly InkStroke[] }> = ({ block: { picture }, strokes }) => {
  const width = Math.min(96, Math.max(48, 64 * shape(picture)));
  const inner = 300;
  const scale = Math.min(width / inner, (64 * shape(picture)) / inner);
  return (
    <span data-note-tile className="grid h-16 min-w-0 place-items-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white text-gray-500" style={{ width }}>
      {strokes.length === 0 ? (
        <PreviewImage key={picture.copyUrl ?? picture.imageUrl} image={picture} fallback={<ImageOff className="h-4 w-4" />} />
      ) : (
        <span className="block" style={{ width: inner * scale, height: (inner / shape(picture)) * scale }}>
          <span className="block origin-top-left" style={{ width: inner, transform: `scale(${scale})` }}>
            <InkedPicture picture={picture} strokes={strokes} width={inner} />
          </span>
        </span>
      )}
    </span>
  );
};
