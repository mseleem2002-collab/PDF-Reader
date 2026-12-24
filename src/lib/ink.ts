export type InkPen = 'pen' | 'marker';
export type InkTool = InkPen | 'eraser' | 'shape';

/**
 * One stroke of ink on a PDF page. Lengths are in units of 1/10,000 of the page width, both across and down,
 * so ink keeps its place and shape at every zoom.
 */
export interface InkStroke {
  id: string;
  pdf: string;
  page: number;
  tool: InkPen;
  color: string;
  width: number;
  /** x, y, pressure (0 to 100), repeated. Pressure is kept for pens that will use it. */
  points: number[];
  createdAt: number;
  updatedAt: number;
  /** An erased stroke stays as an empty marker, so other devices erase it too */
  deleted?: boolean;
}

/** What the Pencil does on the page. null means drawing is off and the page behaves as usual. */
export interface InkInput {
  tool: InkTool;
  color: string;
  width: number;
  fingerDraws: boolean;
  /** Keeping the pen still at the end of a stroke turns it into a real shape */
  holdForShape: boolean;
  /** Draw only: highlights cannot be opened or changed. Otherwise a finger tap or a click opens one. */
  locked: boolean;
  /** Called when a stroke begins, so hidden ink is shown again */
  onStart: () => void;
}

export const INK_UNITS = 10_000;

const start = (x: number, y: number) => `M${x} ${y}`;
/** A curve through the middle of each pair of points, which rounds off the corners of quick handwriting */
const curve = (x: number, y: number, nextX: number, nextY: number) => `Q${x} ${y} ${(x + nextX) / 2} ${(y + nextY) / 2}`;
/** The tiny extra length makes a single tap draw a round dot */
const end = (x: number, y: number) => `L${x} ${y + 0.01}`;

export function strokePath(points: readonly number[]): string {
  if (points.length < 3) return '';
  let d = start(points[0], points[1]);
  for (let i = 3; i + 3 < points.length; i += 3) d += curve(points[i], points[i + 1], points[i + 3], points[i + 4]);
  return d + end(points[points.length - 3], points[points.length - 2]);
}

/** Builds the same path as `strokePath` while the pen moves, without redoing the whole line each time. */
export class LivePath {
  readonly points: number[] = [];
  private head = '';

  add(x: number, y: number, pressure: number): void {
    const n = this.points.length;
    if (n === 0) this.head = start(x, y);
    else if (n > 3) this.head += curve(this.points[n - 3], this.points[n - 2], x, y);
    this.points.push(x, y, pressure);
  }

  get d(): string {
    const n = this.points.length;
    return n === 0 ? '' : this.head + end(this.points[n - 3], this.points[n - 2]);
  }
}

const boundsCache = new WeakMap<InkStroke, [number, number, number, number]>();

function boundsOf(stroke: InkStroke): [number, number, number, number] {
  let b = boundsCache.get(stroke);
  if (!b) {
    b = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < stroke.points.length; i += 3) {
      b[0] = Math.min(b[0], stroke.points[i]);
      b[1] = Math.min(b[1], stroke.points[i + 1]);
      b[2] = Math.max(b[2], stroke.points[i]);
      b[3] = Math.max(b[3], stroke.points[i + 1]);
    }
    boundsCache.set(stroke, b);
  }
  return b;
}

/** Whether the eraser, a circle at x, y, touches any part of the stroke. */
export function touchesStroke(stroke: InkStroke, x: number, y: number, radius: number): boolean {
  const reach = radius + stroke.width / 2;
  const [left, top, right, bottom] = boundsOf(stroke);
  if (x < left - reach || x > right + reach || y < top - reach || y > bottom + reach) return false;
  const p = stroke.points;
  if (p.length === 3) return Math.hypot(x - p[0], y - p[1]) <= reach;
  for (let i = 0; i + 3 < p.length; i += 3) {
    const dx = p[i + 3] - p[i];
    const dy = p[i + 4] - p[i + 1];
    const along = Math.max(0, Math.min(1, ((x - p[i]) * dx + (y - p[i + 1]) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(x - p[i] - along * dx, y - p[i + 1] - along * dy) <= reach) return true;
  }
  return false;
}

export function isInkStroke(value: unknown): value is InkStroke {
  const s = value as InkStroke | null;
  return (
    typeof s === 'object' && s !== null &&
    typeof s.id === 'string' && s.id !== '' &&
    typeof s.pdf === 'string' && s.pdf !== '' &&
    typeof s.page === 'number' &&
    (s.tool === 'pen' || s.tool === 'marker') &&
    typeof s.color === 'string' &&
    typeof s.width === 'number' &&
    Array.isArray(s.points) && s.points.length % 3 === 0 && s.points.every((n) => Number.isFinite(n)) &&
    typeof s.createdAt === 'number' &&
    typeof s.updatedAt === 'number'
  );
}
