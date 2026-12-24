import type { BoardInfo, BoardPaper, BookNote, NoteBlock } from './bookNotes';
import { boxAround, INK_UNITS, type InkBox, type InkStroke } from './ink';

/**
 * A whiteboard is a `BookNote` with `board` set. Its strokes are the ink of that note, on page 0. Only its edges move,
 * also below zero on the left and above, so changing its shape or adding space never cuts, stretches or rewrites a stroke.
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

export const BOARD_COLORS: ReadonlyArray<readonly [name: string, hex: string]> = [
  ['White', '#ffffff'], ['Cream', '#fdf6e3'], ['Yellow', '#fef3b0'], ['Pink', '#fde2e7'], ['Blue', '#dbeafe'],
  ['Green', '#dcfce7'], ['Grey', '#e5e7eb'], ['Dark green', '#14432f'], ['Black', '#111111'],
];

/** The board's own colour, and whether it is dark, when ink is shown light as in dark mode. null follows the app. */
export function boardLook(board: Pick<BoardInfo, 'color'> | undefined): { color: string; isDark: boolean } | null {
  const color = board?.color;
  if (typeof color !== 'string' || !/^#[0-9a-f]{6}$/i.test(color)) return null;
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(color.slice(i, i + 2), 16) / 255) ** 2.2);
  // Below this, white is easier to read on it than black
  return { color, isDark: 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.18 };
}

/** Between the lines, dots or squares, in ink units */
const PAPER_STEP = 400;
/** Free space kept between the ink and the edge */
const EDGE = 200;

type Size = Pick<BoardInfo, 'w' | 'h'>;
export type BoardArea = Required<Pick<BoardInfo, 'x' | 'y' | 'w' | 'h'>>;
export type BoardSide = 'left' | 'right' | 'above' | 'below';
/** A board can grow, but not without end */
const LARGEST = 60_000;

/** Around the ink and the pictures, which `pictures` gives as boxes. null for an empty board. */
function contentBox(strokes: readonly InkStroke[], pictures: readonly InkBox[]): InkBox | null {
  const all = strokes.length > 0 ? [boxAround(strokes), ...pictures] : pictures;
  if (all.length === 0) return null;
  return {
    left: Math.min(...all.map((b) => b.left)), top: Math.min(...all.map((b) => b.top)),
    right: Math.max(...all.map((b) => b.right)), bottom: Math.max(...all.map((b) => b.bottom)),
  };
}

/** Never smaller than what lies on it, which may have come from another device */
export function boardSize(board: Size & Pick<BoardInfo, 'x' | 'y'>, strokes: readonly InkStroke[], pictures: readonly InkBox[] = []): BoardArea {
  const [x, y] = [board.x ?? 0, board.y ?? 0];
  const ink = contentBox(strokes, pictures);
  if (!ink) return { x, y, w: board.w, h: board.h };
  const [left, top] = [Math.min(x, Math.floor(ink.left)), Math.min(y, Math.floor(ink.top))];
  return { x: left, y: top, w: Math.max(x + board.w, Math.ceil(ink.right)) - left, h: Math.max(y + board.h, Math.ceil(ink.bottom)) - top };
}

/** The smallest board of this shape that holds the whole drawing */
export function reshapeBoard(ratio: number, strokes: readonly InkStroke[], pictures: readonly InkBox[] = []): BoardArea {
  let [x, y, w] = [0, 0, INK_UNITS];
  const content = contentBox(strokes, pictures);
  if (content) {
    const { left, top, right, bottom } = content;
    if (left < 0) x = Math.round(left - EDGE);
    if (top < 0) y = Math.round(top - EDGE);
    if (right - x > w || bottom - y > w / ratio) w = Math.max(w, right + EDGE - x, (bottom + EDGE - y) * ratio);
  }
  return { x, y, w: Math.round(w), h: Math.round(w / ratio) };
}

/** The board with more room on one side. null when it is as large as it may be. */
export function addSpace(area: BoardArea, side: BoardSide): BoardArea | null {
  const isWider = side === 'left' || side === 'right';
  const now = isWider ? area.w : area.h;
  const more = Math.min(LARGEST, Math.round(now * 1.4)) - now;
  if (more <= 0) return null;
  return isWider
    ? { ...area, w: now + more, x: side === 'left' ? area.x - more : area.x }
    : { ...area, h: now + more, y: side === 'above' ? area.y - more : area.y };
}

export const shapeOfBoard = ({ w, h }: Size) => BOARD_SHAPES.find(({ ratio }) => Math.abs(w / h / ratio - 1) < 0.005)?.id;

const MARGIN = 160;
/** A single word or mark is not blown up beyond this */
const LEAST = { w: 2600, h: 1000 };
const EMPTY_BOX: InkBox = { left: 0, top: 0, right: 4000, bottom: 3000 };

/** What a preview shows: the drawing with an even margin, and nothing of the empty board around it */
export function drawnBox(strokes: readonly InkStroke[], pictures: readonly InkBox[] = []): InkBox {
  const box = contentBox(strokes, pictures);
  if (!box) return EMPTY_BOX;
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

/** For a whiteboard. `px` is pixels for one ink unit, and `x`, `y` where the ink's 0, 0 lies. */
export function paperStyle(paper: BoardPaper, look: ReturnType<typeof boardLook>, px: number, x = 0, y = 0): React.CSSProperties {
  let step = PAPER_STEP * px;
  // Zoomed in far, there are smaller squares between the lines
  while (step > 320) step /= 4;
  return backdrop(paper, look, step, x, y);
}

/** As high as a line of a note's words, and where the first rule lies: just under the first line. See `.note-rich`. */
const NOTE_LINE = 25.6;
const FIRST_RULE = 34;

/** For the sheet of a note. `scale` is how much its words are scaled. */
export const notePaperStyle = (paper: BoardPaper | undefined, scale = 1): React.CSSProperties | undefined =>
  paper && paper !== 'plain' ? backdrop(paper, null, NOTE_LINE * scale, 0, FIRST_RULE * scale) : undefined;

function backdrop(paper: BoardPaper, look: ReturnType<typeof boardLook>, step: number, x: number, y: number): React.CSSProperties {
  const backgroundColor = look?.color;
  if (paper === 'plain') return { backgroundColor };
  const mark = look ? (look.isDark ? '#cbd5e1' : '#64748b') : 'var(--text-muted)';
  const line = `color-mix(in srgb, ${mark} 55%, transparent)`;
  const across = `linear-gradient(to bottom, ${line} 1px, transparent 1px)`;
  const down = `linear-gradient(to right, ${line} 1px, transparent 1px)`;
  const dot = `color-mix(in srgb, ${mark} 90%, transparent)`;
  const r = Math.max(0.7, Math.min(2.5, step / 18));
  return {
    backgroundColor,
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
  notePaper?: BoardPaper;
  /** Empty when the board followed the app */
  color?: string;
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

export function newBoardInfo(start: 'last' | 'blank'): Pick<BoardInfo, 'w' | 'h' | 'paper' | 'color'> {
  const last = lastBoard();
  const { ratio } = BOARD_SHAPES.find(({ id }) => id === last.shape) ?? BOARD_SHAPES[0];
  const paper = BOARD_PAPERS.find(({ id }) => id === last.paper)?.id;
  const look = boardLook(last);
  return { ...reshapeBoard(ratio, []), paper: (start === 'last' && paper) || 'plain', ...(look ? { color: look.color } : {}) };
}

export function newNotePaper(start: 'last' | 'blank'): BoardPaper | undefined {
  const last = lastBoard().notePaper;
  return start === 'last' && last !== 'plain' && BOARD_PAPERS.some(({ id }) => id === last) ? last : undefined;
}
