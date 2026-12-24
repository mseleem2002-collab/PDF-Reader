import type { BoardInfo, BoardPaper, BookNote, NoteBlock } from './bookNotes';
import { boxAround, INK_UNITS, type InkBox, type InkStroke } from './ink';

/**
 * A whiteboard is a `BookNote` with `board` set. Its strokes are the ink of that note, on page 0. The top left corner
 * never moves: a board only gets longer or wider, so changing its shape never cuts, stretches or rewrites a stroke.
 */
export const BOARD_SHAPES: ReadonlyArray<{ id: string; label: string; ratio: number }> = [
  { id: 'screen', label: 'iPad 4:3', ratio: 4 / 3 },
  { id: 'wide', label: 'Wide 16:9', ratio: 16 / 9 },
  { id: 'square', label: 'Square', ratio: 1 },
  { id: 'a4', label: 'A4 upright', ratio: 1 / Math.SQRT2 },
  { id: 'a4-wide', label: 'A4 sideways', ratio: Math.SQRT2 },
];

export const BOARD_PAPERS: ReadonlyArray<{ id: BoardPaper; label: string }> = [
  { id: 'plain', label: 'Plain' },
  { id: 'dots', label: 'Dots' },
  { id: 'lines', label: 'Lines' },
  { id: 'squares', label: 'Squares' },
];

/** Between the lines, dots or squares, in ink units */
const PAPER_STEP = 400;
/** Free space kept between the ink and the edge */
const EDGE = 200;

type Size = Pick<BoardInfo, 'w' | 'h'>;

/** Never smaller than what is drawn, which may have come from another device */
export function boardSize(board: Size, strokes: readonly InkStroke[]): Size {
  if (strokes.length === 0) return { w: board.w, h: board.h };
  const { right, bottom } = boxAround(strokes);
  return { w: Math.max(board.w, Math.ceil(right)), h: Math.max(board.h, Math.ceil(bottom)) };
}

/** The smallest board of this shape that holds the whole drawing */
export function reshapeBoard(ratio: number, strokes: readonly InkStroke[]): Size {
  let w = INK_UNITS;
  if (strokes.length > 0) {
    const { right, bottom } = boxAround(strokes);
    if (right > w || bottom > w / ratio) w = Math.max(w, right + EDGE, (bottom + EDGE) * ratio);
  }
  return { w: Math.round(w), h: Math.round(w / ratio) };
}

export const shapeOfBoard = ({ w, h }: Size) => BOARD_SHAPES.find(({ ratio }) => Math.abs(w / h / ratio - 1) < 0.005)?.id;

const MARGIN = 160;
/** A single word or mark is not blown up beyond this */
const LEAST = { w: 2600, h: 1000 };
const EMPTY_BOX: InkBox = { left: 0, top: 0, right: 4000, bottom: 3000 };

/** What a preview shows: the drawing with an even margin, and nothing of the empty board around it */
export function drawnBox(strokes: readonly InkStroke[]): InkBox {
  if (strokes.length === 0) return EMPTY_BOX;
  const box = boxAround(strokes);
  const x = Math.max(MARGIN, (LEAST.w - (box.right - box.left)) / 2);
  const y = Math.max(MARGIN, (LEAST.h - (box.bottom - box.top)) / 2);
  return { left: Math.round(box.left - x), top: Math.round(box.top - y), right: Math.round(box.right + x), bottom: Math.round(box.bottom + y) };
}

/** Width divided by height */
export function boxShape(box: InkBox | undefined): number {
  const { left, top, right, bottom } = box ?? EMPTY_BOX;
  const ratio = (right - left) / (bottom - top);
  return Number.isFinite(ratio) && ratio > 0 ? ratio : 4 / 3;
}

/** `px` is pixels for one ink unit, and `x`, `y` where the board's corner lies */
export function paperStyle(paper: BoardPaper, px: number, x = 0, y = 0): React.CSSProperties {
  if (paper === 'plain') return {};
  const step = PAPER_STEP * px;
  const line = 'color-mix(in srgb, var(--text-muted) 38%, transparent)';
  const across = `linear-gradient(to bottom, ${line} 1px, transparent 1px)`;
  const down = `linear-gradient(to right, ${line} 1px, transparent 1px)`;
  const dot = 'color-mix(in srgb, var(--text-muted) 70%, transparent)';
  const r = Math.max(0.7, Math.min(2.5, step / 18));
  return {
    backgroundImage: paper === 'lines' ? across : paper === 'squares' ? `${across}, ${down}` : `radial-gradient(circle at ${r}px ${r}px, ${dot} ${r}px, transparent ${r + 0.4}px)`,
    backgroundSize: `${step}px ${step}px`,
    backgroundPosition: `${x}px ${y}px`,
  };
}

/** The text boxes and labels on a board, so it can be found by them. Handwriting cannot be read. */
export const typedOn = (strokes: readonly InkStroke[]) => strokes.flatMap((s) => (s.text ? [s.text] : [])).join('\n').slice(0, 4000);

export type BoardBlock = NoteBlock & { board: string };
export const isBoardBlock = (b: NoteBlock): b is BoardBlock =>
  b.kind === 'board' && typeof b.board === 'string' && b.at !== undefined && [b.at.x, b.at.y, b.at.w].every(Number.isFinite) && b.at.w > 0;

export const boardBlocks = (note: BookNote): BoardBlock[] => note.blocks.filter((b): b is BoardBlock => !b.deleted && isBoardBlock(b));

/** Boards that no note shows: those of chats, and any whose note is gone, so that a drawing can always be found */
export function looseBoards(boards: readonly BookNote[], notes: readonly BookNote[]): BookNote[] {
  const shown = new Set(notes.flatMap((n) => boardBlocks(n).map((b) => b.board)));
  return boards.filter((b) => !shown.has(b.id));
}

// --- What a new board starts with ---

const LAST_KEY = 'marginmd.board.last';

interface LastBoard {
  shape?: string;
  paper?: BoardPaper;
}

function lastBoard(): LastBoard {
  try {
    return (JSON.parse(localStorage.getItem(LAST_KEY) ?? '{}') as LastBoard | null) ?? {};
  } catch {
    return {};
  }
}

export function rememberBoard(change: LastBoard): void {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify({ ...lastBoard(), ...change }));
  } catch {
    // The next board starts plain
  }
}

export function newBoardInfo(start: 'last' | 'blank'): Pick<BoardInfo, 'w' | 'h' | 'paper'> {
  const last = lastBoard();
  const { ratio } = BOARD_SHAPES.find(({ id }) => id === last.shape) ?? BOARD_SHAPES[0];
  const paper = BOARD_PAPERS.find(({ id }) => id === last.paper)?.id;
  return { ...reshapeBoard(ratio, []), paper: (start === 'last' && paper) || 'plain' };
}
