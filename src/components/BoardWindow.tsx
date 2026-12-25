import { useScreenSign } from '../lib/screenSigns';
import React, { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowLeftToLine, ArrowRightToLine, ArrowUpToLine, Images, LayoutTemplate, MapPin, Maximize2, Minimize2, Minus, PenLine, Plus, Trash2, X, type LucideIcon } from 'lucide-react';
import { BOARD_COLORS, BOARD_PAPERS, BOARD_SHAPES, addSpace, boardLook, boardSize, paperStyle, rememberBoard, reshapeBoard, shapeOfBoard, typedOn, type BoardArea, type BoardSide } from '../lib/boards';
import type { BoardInfo, BoardPaper, BookNote } from '../lib/bookNotes';
import { changeNote, closeBoard, markNoteInk, saveBoardLook, useNoteProblem, useNoteSync } from '../lib/bookNoteStore';
import { INK_UNITS, type InkBox, type InkStroke } from '../lib/ink';
import { BOARD_PAGE, boardInkNow, closeInkBoard, openInkBoard, setBoardEdges, undoInk, redoInk, useInkState, useInkTyping, usePageInk } from '../lib/inkStore';
import { TEXT_SCALE } from '../lib/inkText';
import type { InkTools } from '../lib/inkTools';
import { AnyColor, Colors } from './InkFormat';
import { InkLayer } from './InkLayer';
import { problemText, SYNC_TEXT, useDockWidth } from './noteDock';
import { LinkButton, LinkedRow } from './LinkedThings';
import { PaperButtons } from './PaperButtons';
import { StillInk } from './StillInk';
import { MOST_ZOOM, useBoardView } from './useBoardView';
import { ImageViewerLayout } from '../lib/imageViewerLayout';
import { searchOf, noteLibrary } from '../lib/noteImages';
import { boardPictures, type PlacedPicture } from '../lib/boardPictures';
import type { PreferencesConfig, RelayPresenceStatus } from '../types';
import { BoardPictures, StillPictures } from './BoardPictures';
import { PictureBar } from './NotePictures';
import { ImageTools, type ImageToolsHandle } from './ThreadImages';
import { useBoardPictures } from './useBoardPictures';
import type { NoteNotify } from './useNoteImages';

const SPACES: ReadonlyArray<readonly [side: BoardSide, label: string, icon: LucideIcon]> = [
  ['left', 'Left', ArrowLeftToLine], ['right', 'Right', ArrowRightToLine], ['above', 'Above', ArrowUpToLine], ['below', 'Below', ArrowDownToLine],
];
/** Up to this zoom a line keeps its real size on the board. Beyond it lines get finer, so that small writing stays possible. */
const FINE_FROM = 8;
const ZOOM_STEP = 2;
const MAP = { width: 128, height: 112 };

// Moving the board must not go through all its ink again
const Ink = React.memo(InkLayer);
const MapInk = React.memo(StillInk);
const MapPictures = React.memo(StillPictures);
const noHighlight = () => false;
const noWords = () => [];

const small = (on = false) =>
  `inline-flex min-h-9 touch-manipulation items-center gap-1 rounded-lg border px-2.5 text-xs font-medium ${
    on
      ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
      : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
  }`;

/** The whole board in a corner, with a box around what is on screen. Drag it to go somewhere else. */
const BoardMap: React.FC<{ size: BoardArea; strokes: readonly InkStroke[]; pictures: readonly PlacedPicture[]; seen: InkBox; look: ReturnType<typeof boardLook>; onShow: (x: number, y: number) => void }> = ({
  size, strokes, pictures, seen, look, onShow,
}) => {
  const px = Math.min(MAP.width / size.w, MAP.height / size.h);
  const go = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    onShow(size.x + (e.clientX - box.left) / px, size.y + (e.clientY - box.top) / px);
  };
  const [left, top] = [Math.max(0, seen.left - size.x), Math.max(0, seen.top - size.y)];
  return (
    <div
      data-board-map
      role="img"
      aria-label="Map of the board. Drag to move around."
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        go(e);
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && go(e)}
      className="absolute right-2 bottom-2 isolate cursor-move touch-none overflow-hidden rounded-md bg-[var(--bg-surface)] shadow-md ring-1 ring-[var(--border-strong)] select-none"
      style={{ width: size.w * px, height: size.h * px, backgroundColor: look?.color }}
    >
      <div className="absolute size-0" style={{ left: -size.x * px, top: -size.y * px }}>
        <MapPictures pictures={pictures} px={px} />
        <MapInk strokes={strokes} width={INK_UNITS * px} least={1} inverted={look?.isDark} overPictures={pictures.length > 0} />
      </div>
      <div
        data-board-map-view
        className="absolute rounded-[2px] bg-[var(--accent)]/10 ring-2 ring-[var(--accent)]"
        style={{ left: left * px, top: top * px, width: (Math.min(size.w, seen.right - size.x) - left) * px, height: (Math.min(size.h, seen.bottom - size.y) - top) * px }}
      />
    </div>
  );
};

const BoardOptions: React.FC<{ board: BoardInfo; size: BoardArea; pictures: readonly PlacedPicture[]; paperByDefault: boolean; onChange: (change: Partial<BoardInfo>) => void }> = ({
  board, size, pictures, paperByDefault, onChange,
}) => {
  const shape = shapeOfBoard(size);
  const color = boardLook(board)?.color ?? null;
  const paint = useCallback(
    (next: string | undefined) => {
      rememberBoard({ color: next ?? '' });
      onChange({ color: next });
    },
    [onChange]
  );
  const showsPaper = board.paperInPreview ?? paperByDefault;
  const row = 'flex flex-wrap items-center gap-1.5';
  const name = 'w-20 shrink-0 text-xs text-[var(--text-secondary)]';
  return (
    <div data-board-options className="shrink-0 space-y-1.5 border-b border-[var(--border-subtle)] px-3 py-2">
      <div role="group" aria-label="Shape" className={row}>
        <span className={name}>Shape</span>
        {BOARD_SHAPES.map(({ id, label, ratio }) => (
          <button key={id} type="button" data-board-shape={id} aria-pressed={shape === id} className={small(shape === id)}
            onClick={() => {
              rememberBoard({ shape: id });
              onChange(reshapeBoard(ratio, boardInkNow(), pictures.map((p) => p.box)));
            }}>
            {label}
          </button>
        ))}
      </div>
      <div role="group" aria-label="Add space" className={row}>
        <span className={name}>Add space</span>
        {SPACES.map(([side, label, Icon]) => {
          const larger = addSpace(size, side);
          return (
            <button key={side} type="button" data-board-space={side} disabled={!larger} className={`${small()} disabled:opacity-40`} onClick={() => larger && onChange(larger)}>
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          );
        })}
      </div>
      <div className={row}>
        <span className={name}>Colour</span>
        <button type="button" data-board-color="auto" aria-pressed={color === null} title="Light in light mode, dark in dark mode" className={small(color === null)}
          onClick={() => paint(undefined)}>
          Same as app
        </button>
        <Colors colors={BOARD_COLORS} current={color} label="Board colour" onPick={paint} />
        <AnyColor value={color ?? '#ffffff'} onPick={paint} />
      </div>
      <div role="group" aria-label="Background" className={row}>
        <span className={name}>Background</span>
        {BOARD_PAPERS.map(({ id, label }) => (
          <button key={id} type="button" data-board-paper={id} aria-pressed={board.paper === id} className={small(board.paper === id)}
            onClick={() => {
              rememberBoard({ paper: id });
              onChange({ paper: id });
            }}>
            {label}
          </button>
        ))}
      </div>
      {board.paper !== 'plain' && (
        <div className={row}>
          <span className={name}>In preview</span>
          <button type="button" data-board-paper-shown role="switch" aria-checked={showsPaper} className={small(showsPaper)}
            onClick={() => onChange({ paperInPreview: !showsPaper })}>
            {showsPaper ? 'Background is shown' : 'Background is hidden'}
          </button>
        </div>
      )}
    </div>
  );
};

/** A whiteboard, in the same column as a note, or over the whole screen */
export const BoardWindow: React.FC<{
  note: BookNote;
  side: 'left' | 'right';
  ink: InkTools;
  onStartDrawing: () => void;
  /** The drawing tools, when this window hides the usual ones */
  tools: React.ReactNode;
  isFull: boolean;
  onFull: (full: boolean) => void;
  isDark: boolean;
  paperByDefault: boolean;
  onShowInBook: (note: BookNote) => void;
  onDelete: (note: BookNote) => void;
  onNotify: NoteNotify;
  /** For the image search */
  preferences: PreferencesConfig;
  relayPresence: RelayPresenceStatus;
  suggestedSearch: string;
}> = ({ note, side, ink, onStartDrawing, tools, isFull, onFull, isDark, paperByDefault, onShowInBook, onDelete, onNotify, preferences, relayPresence, suggestedSearch }) => {
  const { id } = note;
  const board = note.board!;
  const sync = useNoteSync();
  const problem = useNoteProblem();
  useScreenSign('dock', true);
  useScreenSign('note-dock', true);
  useScreenSign('note-full', isFull);
  const panel = useRef<HTMLElement | null>(null);
  const dock = useDockWidth(panel, side);
  const [showsOptions, setShowsOptions] = useState(false);
  const strokes = usePageInk(BOARD_PAGE);
  // The small map may be a moment behind the pen
  const mapStrokes = useDeferredValue(strokes);
  const pictures = boardPictures(note);
  // Above the keyboard there is no room for the map and the zoom buttons beside the words
  const isTyping = useInkTyping() !== null;
  const size = useMemo(() => boardSize({ x: board.x, y: board.y, w: board.w, h: board.h }, strokes, pictures.map((p) => p.box)), [board.x, board.y, board.w, board.h, strokes, pictures]);
  const look = useMemo(() => boardLook({ color: board.color }), [board.color]);
  const view = useBoardView(size, ink.input);
  const images = useBoardPictures(id, size, strokes, pictures, view.seen, onNotify);
  const imageTools = useRef<ImageToolsHandle>(null);
  const { canUndo } = useInkState();
  const fine = Math.min(1, FINE_FROM / view.drawnZoom);
  const input = useMemo(
    () => ink.input && { ...ink.input, width: Math.round(ink.input.width * fine * 10) / 10, textSize: ink.input.textSize * TEXT_SCALE * fine },
    [ink.input, fine]
  );

  // A board is for drawing, so the pen is ready. It is put away again if it was not in use before.
  const drawing = useRef({ wasOpen: ink.open, start: onStartDrawing, setOpen: ink.setOpen });
  useEffect(() => {
    const { wasOpen, start, setOpen } = drawing.current;
    if (!wasOpen) start();
    return () => {
      if (!wasOpen) setOpen(false);
    };
  }, []);

  useEffect(() => {
    let timer: number | undefined;
    let isChanged = false;
    openInkBoard(id, (hasInk) => {
      isChanged = true;
      const now = boardInkNow();
      markNoteInk(id, hasInk, INK_UNITS, typedOn(now));
      window.clearTimeout(timer);
      timer = window.setTimeout(() => saveBoardLook(id, boardInkNow()), 800);
    });
    return () => {
      window.clearTimeout(timer);
      if (isChanged) saveBoardLook(id, boardInkNow());
      closeInkBoard();
    };
  }, [id]);
  useEffect(() => setBoardEdges({ left: size.x, top: size.y, right: size.x + size.w }), [size, id]);

  // Fits above the on-screen keyboard
  const measure = useCallback(() => {
    const el = panel.current;
    el?.style.setProperty('--note-top', `${el.getBoundingClientRect().top + (window.visualViewport?.offsetTop ?? 0)}px`);
  }, []);
  useLayoutEffect(() => {
    measure();
    const seen = window.visualViewport;
    seen?.addEventListener('resize', measure);
    return () => seen?.removeEventListener('resize', measure);
  }, [measure, isFull]);

  const { fitAll } = view;
  const change = useCallback(
    (next: Partial<BoardInfo>) => {
      changeNote(id, { board: { ...board, ...next } });
      if (next.w || next.h) fitAll();
    },
    [id, board, fitAll]
  );
  const pickPaper = (paper: BoardPaper) => {
    rememberBoard({ paper });
    change({ paper });
  };
  const isDrawing = ink.input !== null;
  const icon = 'grid size-10 shrink-0 touch-manipulation place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--accent-soft)]';
  const zoomButton = 'grid h-9 min-w-9 touch-manipulation place-items-center text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35';

  const picked = isDrawing ? undefined : pictures.find((p) => p.block.id === images.selected);
  const search = picked && searchOf(note, picked.block);
  // The bar lies below when the picture is at the top
  const isHigh = picked && (picked.box.top - view.seen.top) * view.scale < 64;
  const openSearch = (grid?: Parameters<ImageToolsHandle['search']>[0]) => {
    images.begin();
    imageTools.current?.search(grid);
  };
  const openLarge = ({ block }: PlacedPicture) => imageTools.current?.show([block.picture], 0);

  return (
    <ImageViewerLayout value={preferences.imageSearch.viewerLayout}>
    <section
      ref={panel}
      id="board-window"
      role="dialog"
      aria-label="Whiteboard"
      onKeyDown={(e) => {
        if (isDrawing) return;
        if ((e.ctrlKey || e.metaKey) && /^[zy]$/i.test(e.key) && !(e.target instanceof HTMLInputElement)) {
          e.preventDefault();
          if (e.shiftKey || e.key.toLowerCase() === 'y') redoInk();
          else undoInk();
          return;
        }
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (isFull) onFull(false);
        else closeBoard();
      }}
      className={`image-dock note-dock flex min-h-0 flex-col overflow-hidden bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] ${isFull ? 'board-full' : ''}`}
      style={dock.style}
    >
      <header className="flex shrink-0 items-center gap-0.5 border-b border-[var(--accent)]/35 bg-[var(--accent-soft)] py-1 pr-1 pl-3">
        <input
          aria-label="Title"
          data-board-title
          defaultValue={note.title}
          placeholder="Whiteboard"
          onChange={(e) => changeNote(id, { title: e.target.value }, true)}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className="h-11 min-w-0 flex-1 bg-transparent text-[17px] font-semibold text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />
        <button type="button" data-board-draw aria-pressed={isDrawing} title={isDrawing ? 'Put the pen away, to look and move only' : 'Draw'}
          onClick={() => (isDrawing ? ink.setOpen(false) : onStartDrawing())}
          className={`mr-1 inline-flex h-10 shrink-0 touch-manipulation items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold ${
            isDrawing ? 'border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--accent)]' : 'border-[var(--border-strong)] bg-[var(--bg-surface)]'
          }`}>
          <PenLine className="h-4 w-4" />
          Draw
        </button>
        <button type="button" data-board-images aria-label="Pictures" title="Find a picture to put on the board" onClick={() => openSearch()} className={icon}>
          <Images className="h-[18px] w-[18px]" />
        </button>
        <button type="button" data-board-setup aria-expanded={showsOptions} aria-label="Shape and background" title="Shape, space and background"
          onClick={() => setShowsOptions((v) => !v)} className={`${icon} ${showsOptions ? 'bg-[var(--bg-surface)] text-[var(--accent)]' : ''}`}>
          <LayoutTemplate className="h-[18px] w-[18px]" />
        </button>
        <button type="button" data-board-full aria-pressed={isFull} aria-label={isFull ? 'Beside the book' : 'Full screen'} title={isFull ? 'Beside the book' : 'Full screen'}
          onClick={() => onFull(!isFull)} className={`${icon} board-full-button`}>
          {isFull ? <Minimize2 className="h-[18px] w-[18px]" /> : <Maximize2 className="h-[18px] w-[18px]" />}
        </button>
        <button type="button" data-board-close aria-label="Close whiteboard" title="Close. Your whiteboard is saved." onClick={closeBoard}
          className={`${icon} size-11 text-[var(--text-primary)]`}>
          <X className="h-5 w-5" />
        </button>
      </header>
      {isDrawing && tools}
      <LinkedRow end={{ kind: 'board', id }} className="shrink-0 border-b border-[var(--border-subtle)] px-3 py-1" />
      {showsOptions && <BoardOptions board={board} size={size} pictures={pictures} paperByDefault={paperByDefault} onChange={change} />}
      <div className="relative isolate min-h-0 flex-1 bg-[var(--bg-subtle)]">
        <div ref={view.stage} data-board-stage onPointerDownCapture={images.onStageDown} onClick={images.onStageClick} className={`absolute inset-0 touch-none overflow-hidden select-none ${isDrawing ? '' : 'cursor-grab'}`} style={{ WebkitTouchCallout: 'none' }}>
          {view.isReady && (
            <div
              data-board
              className="absolute top-0 left-0 isolate bg-[var(--bg-surface)] shadow-md ring-1 ring-[var(--border-strong)]"
              style={{ width: size.w * view.drawn, height: size.h * view.drawn, transform: view.transform, willChange: 'transform', transformOrigin: '0 0', ...paperStyle(board.paper, look, view.drawn, -size.x * view.drawn, -size.y * view.drawn) }}
            >
              <BoardPictures pictures={pictures} images={images} size={size} px={view.drawn} near={view.near} isLocked={isDrawing} onOpen={openLarge} />
              <Ink
                moving={images.moving}
                pageNumber={BOARD_PAGE}
                across={size.w}
                corner={size}
                view={view.near}
                aspect={size.h / size.w}
                pageWidth={INK_UNITS * view.drawn}
                visible
                input={input}
                inverted={look?.isDark ?? isDark}
                onTapHighlight={noHighlight}
                onNotify={onNotify}
                getWords={noWords}
              />
            </div>
          )}
        </div>
        {picked && (
          <div className={`absolute inset-x-2 z-10 overflow-hidden rounded-lg bg-[var(--bg-surface)] shadow-md ring-1 ring-[var(--border-strong)] ${isHigh ? 'bottom-14' : 'top-2'}`}>
            <PictureBar
              item={picked}
              found={search?.query}
              onDraw={() => {
                images.select(null);
                onStartDrawing();
              }}
              onOpen={() => openLarge(picked)}
              onFront={pictures.length > 1 ? () => images.toFront(picked) : undefined}
              onSearch={() => openSearch(search)}
              onRemove={() => images.remove(picked)}
              onUndo={canUndo ? undoInk : undefined}
              onClose={() => images.select(null)}
            />
          </div>
        )}
        {!isTyping && (
          // Leaves room for the map on the right
          <div className="pointer-events-none absolute bottom-2 left-2 flex max-w-[calc(100%-9.5rem)] flex-wrap-reverse items-center gap-1.5 *:pointer-events-auto">
            <div role="group" aria-label="Zoom" className="flex items-center rounded-lg bg-[var(--bg-surface)] text-xs font-medium shadow-md ring-1 ring-[var(--border-strong)]">
              <button type="button" data-board-zoom="out" aria-label="Zoom out" disabled={view.zoom <= 1.001} onClick={() => view.zoomBy(1 / ZOOM_STEP)} className={zoomButton}><Minus className="h-4 w-4" /></button>
              <button type="button" data-board-zoom="fit" title="Show the whole board" onClick={view.fitAll} className={`${zoomButton} min-w-12 px-1`}>
                {view.zoom <= 1.001 ? 'Fit' : `${Math.round(view.zoom * 100)}%`}
              </button>
              <button type="button" data-board-zoom="in" aria-label="Zoom in" disabled={view.zoom >= MOST_ZOOM - 0.01} onClick={() => view.zoomBy(ZOOM_STEP)} className={zoomButton}><Plus className="h-4 w-4" /></button>
            </div>
            <PaperButtons value={board.paper} onPick={pickPaper} className="bg-[var(--bg-surface)] shadow-md ring-1 ring-[var(--border-strong)]" />
          </div>
        )}
        {view.zoom > 1.05 && !isTyping && <BoardMap size={size} strokes={mapStrokes} pictures={pictures} seen={view.seen} look={look} onShow={view.show} />}
      </div>
      <footer className="note-foot flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] py-0.5 pr-1 pl-1.5">
        <button type="button" data-board-show title="Show where this belongs in the book"
          onClick={() => {
            onFull(false);
            onShowInBook(note);
          }}
          className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
          <MapPin className="h-3.5 w-3.5" />
          p. {note.page}
        </button>
        <LinkButton end={{ kind: 'board', id }} className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]" />
        <span data-note-sync={sync} className={`min-w-0 flex-1 text-[11px] ${sync === 'not_saved' || sync === 'no_table' ? 'text-amber-800 dark:text-amber-300' : 'text-[var(--text-muted)]'}`}>
          {problem ? problemText(problem) : sync === 'idle' ? 'Saves as you draw' : SYNC_TEXT[sync]}
        </span>
        <button type="button" data-board-delete onClick={() => onDelete(note)}
          className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-red-600 dark:hover:text-red-400">
          <Trash2 className="h-3.5 w-3.5" />
          Delete
        </button>
      </footer>
      {dock.edge}
    </section>
    <ImageTools
      ref={imageTools}
      place="whiteboard"
      id={id}
      excerpt={suggestedSearch}
      library={noteLibrary(note)}
      preferences={preferences}
      presence={relayPresence}
      onUpdate={images.onUpdate}
      onSearchClosed={() => {
        if (!images.added) return;
        // Ready to be moved into place
        ink.setOpen(false);
        images.select(images.added);
      }}
    />
    </ImageViewerLayout>
  );
};
