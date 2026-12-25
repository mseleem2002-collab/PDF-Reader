import type { ReadyShape } from './inkShapes';
import { pencilFill } from './pencilGrain';

export type InkPen = 'pen' | 'marker';
/** The tools that leave something on the page. Each keeps its own colour and thickness. */
export type PenTool = InkPen | 'fountain' | 'pencil' | 'tape' | 'text' | 'stamp' | 'shape';
export type InkTool = PenTool | 'eraser' | 'lasso';
/** A colour such as '#fef3c7'. Older ink has 'paper' for white and 'tint' for a light wash of its line's colour. */
export type InkFill = string;

/**
 * One stroke of ink on a PDF page. Lengths are in units of 1/10,000 of the page width, both across and down,
 * so ink keeps its place and shape at every zoom.
 */
export interface InkStroke {
  id: string;
  pdf: string;
  page: number;
  tool: InkPen;
  /** On a whiteboard: the picture it was drawn on, so it goes with it when the picture is moved */
  on?: string;
  /**
   * A fountain pen stroke is a 'pen' stroke whose thickness follows the pressure. It is not a `tool` of its own,
   * because a device with an older version of the app drops strokes whose tool it does not know.
   * Tape is a 'marker' stroke for the same reason: a level line of two points, `width` tall, that hides what is
   * under it until it is tapped.
   * A text box is a 'pen' stroke whose two points are the corners of its box. A stamp is a text box too.
   * A pencil stroke is like a fountain one, but its tilt adds to the pressure, which can then pass 100.
   */
  nib?: 'fountain' | 'pencil' | 'tape' | 'text';
  /** Typed text: a text box's own, or centred inside a closed shape */
  text?: string;
  /** The height of its letters */
  textSize?: number;
  /** In a shape: the size the reader chose. `textSize` is smaller when that does not fit. */
  textWish?: number;
  /** Text boxes only: how long a line may grow before it wraps */
  textWidth?: number;
  /** The box is always `textWidth` wide, even when its words are shorter, because the reader set it */
  textFixed?: boolean;
  /** Words in a shape. Otherwise they have the colour of its outline. A text box's words are `color`. */
  textColor?: string;
  /** Which ready-made shape it is */
  shape?: ReadyShape;
  /** Degrees clockwise. The points of a shape are already turned, but those of a text box are not. */
  angle?: number;
  /** Behind the text, or inside a closed shape */
  fill?: InkFill;
  /** 0 to 1 */
  fillOpacity?: number;
  /** The outline. Without it the line is solid. */
  dash?: 'dash' | 'dot' | 'none';
  color: string;
  width: number;
  /** x, y, pressure (0 to 100), repeated */
  points: number[];
  createdAt: number;
  updatedAt: number;
  /** An erased stroke stays as an empty marker, so other devices erase it too */
  deleted?: boolean;
}

/** The formatting that text boxes and shapes have beyond a colour and a thickness */
export type InkLook = Pick<InkStroke, 'fill' | 'fillOpacity' | 'dash' | 'textColor'>;

/** What the Pencil does on the page. null means drawing is off and the page behaves as usual. */
export interface InkInput {
  tool: InkTool;
  color: string;
  width: number;
  fingerDraws: boolean;
  /** The eraser rubs out only what it touches, instead of whole strokes */
  eraserCuts: boolean;
  /** The eraser's size on screen, in pixels from its centre */
  eraserReach: number;
  /** What the shape tool does: turn a drawing into a shape, or place a ready-made one */
  shape: 'convert' | ReadyShape;
  /** For new text, in boxes and in shapes */
  textSize: number;
  /** For the next text box or shape */
  look: InkLook;
  /** Corners keep the proportions of a shape */
  keepRatio: boolean;
  /** Keeping the pen still at the end of a stroke turns it into a real shape */
  holdForShape: boolean;
  /** Pen, pencil and marker lines run straight from where they begin to where they end */
  straight: boolean;
  /** What a tap with the stamp tool puts on the page */
  stamp: string;
  /** Draw only: highlights cannot be opened or changed. Otherwise a finger tap or a click opens one. */
  locked: boolean;
  /** Called when a stroke begins, so hidden ink is shown again */
  onStart: () => void;
}

export const INK_UNITS = 10_000;

/** Ink drawn on a whiteboard zoomed in far needs parts of a unit */
export const tenth = (v: number) => Math.round(v * 10) / 10;

/** A point turned clockwise about 0, 0 */
export function turn(x: number, y: number, degrees: number): readonly [number, number] {
  if (!degrees) return [x, y];
  const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
  return [x * cos - y * sin, x * sin + y * cos];
}

/** The corners of a text box as it lies on the page */
function textCorners([left, top, , right, bottom]: readonly number[], angle = 0): (readonly [number, number])[] {
  const [cx, cy] = [(left + right) / 2, (top + bottom) / 2];
  return [[left, top], [right, top], [right, bottom], [left, bottom]].map(([x, y]) => {
    const [dx, dy] = turn(x - cx, y - cy, angle);
    return [cx + dx, cy + dy];
  });
}

/** What shows inside a shape or behind text. null when that is the page itself. */
export function fillOf({ fill, fillOpacity, color }: Pick<InkStroke, 'fill' | 'fillOpacity' | 'color'>) {
  if (!fill) return null;
  if (fill === 'paper') return { color: '#ffffff', opacity: fillOpacity ?? 1 };
  if (fill === 'tint') return { color, opacity: fillOpacity ?? 0.16 };
  return { color: fill, opacity: fillOpacity ?? 1 };
}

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

/** How thick a fountain stroke is at this pressure, as a share of its width. Handwriting is mostly 10 to 50. */
const nibShare = (pressure: number) => 0.25 + 0.75 * (pressure / 50) ** 0.8;

/** Half the thickness at one point, averaged with its neighbours, so the edge does not ripple */
export function nibRadius(points: readonly number[], width: number, i: number): number {
  let sum = 0;
  let weight = 0;
  for (let k = Math.max(0, i - 2); k <= Math.min(points.length / 3 - 1, i + 2); k++) {
    const w = 3 - Math.abs(k - i);
    sum += points[k * 3 + 2] * w;
    weight += w;
  }
  return (nibShare(sum / weight) * width) / 2;
}

/** What `invert(1) hue-rotate(180deg)` makes of a colour */
export function invertedColor(hex: string): string {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return hex;
  const [r, g, b] = [1, 3, 5].map((i) => 255 - parseInt(hex.slice(i, i + 2), 16));
  const mix = (x: number, y: number, z: number) => Math.round(Math.min(255, Math.max(0, x * r + y * g + z * b)));
  return `rgb(${mix(-0.574, 1.43, 0.144)}, ${mix(0.426, 0.43, 0.144)}, ${mix(0.426, 1.43, -0.856)})`;
}

interface NibPoint {
  x: number;
  y: number;
  /** Half the thickness here */
  r: number;
}

/** The same curve as `strokePath`, as points close enough together to look round, with the thickness at each */
function nibPoints(points: readonly number[], width: number, isEven: boolean): NibPoint[] {
  const n = points.length / 3;
  const half = Array.from({ length: n }, (_, i) => (isEven ? width / 2 : nibRadius(points, width, i)));
  const out: NibPoint[] = [];
  const push = (x: number, y: number, r: number) => {
    const last = out[out.length - 1];
    if (!last || Math.hypot(x - last.x, y - last.y) >= 2) out.push({ x, y, r });
  };
  const at = (i: number): NibPoint => ({ x: points[i * 3], y: points[i * 3 + 1], r: half[i] });
  let from = at(0);
  push(from.x, from.y, from.r);
  for (let i = 1; i < n; i++) {
    const c = at(i);
    const next = i + 1 < n ? at(i + 1) : c;
    const to = i + 1 < n ? { x: (c.x + next.x) / 2, y: (c.y + next.y) / 2, r: (c.r + next.r) / 2 } : c;
    const turn = Math.abs(
      Math.atan2(
        (c.x - from.x) * (to.y - c.y) - (c.y - from.y) * (to.x - c.x),
        (c.x - from.x) * (to.x - c.x) + (c.y - from.y) * (to.y - c.y)
      )
    );
    const steps = Math.max(1, Math.ceil(turn / 0.16));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const [a, b, d] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      push(a * from.x + b * c.x + d * to.x, a * from.y + b * c.y + d * to.y, a * from.r + b * c.r + d * to.r);
    }
    from = to;
  }
  return out;
}

/**
 * The outline of a stroke, to be filled: `isEven` for the pen and marker, otherwise as thick as the pressure. It is made of runs that turn gently, each closed with round ends.
 * A run stops wherever its inner edge would fold over, so every part winds the same way and loops leave no holes.
 */
export function nibPath(points: readonly number[], width: number, isEven = false): string {
  if (points.length < 3) return '';
  const pts = nibPoints(points, width, isEven);
  const xy = (x: number, y: number) => `${x.toFixed(1)} ${y.toFixed(1)}`;
  const disc = ({ x, y, r }: NibPoint) => {
    // Exactly twice the rounded radius, or the two halves bulge
    const size = r.toFixed(2);
    const across = (Number(size) * 2).toFixed(2);
    return `M${xy(x - r, y)}a${size} ${size} 0 1 1 ${across} 0a${size} ${size} 0 1 1 -${across} 0Z`;
  };
  const direction = (a: NibPoint, b: NibPoint) => {
    const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return [(b.x - a.x) / length, (b.y - a.y) / length] as const;
  };

  let d = disc(pts[0]);
  let left: string[] = [];
  let right: string[] = [];
  let edge: readonly [lx: number, ly: number, rx: number, ry: number] = [0, 0, 0, 0];
  const addEdge = (p: NibPoint, [dx, dy]: readonly [number, number]) => {
    edge = [p.x + dy * p.r, p.y - dx * p.r, p.x - dy * p.r, p.y + dx * p.r];
    left.push(xy(edge[0], edge[1]));
    right.push(xy(edge[2], edge[3]));
  };
  const close = (p: NibPoint) => {
    if (left.length > 1) d += `M${left.join('L')}L${right.reverse().join('L')}Z`;
    d += disc(p);
    left = [];
    right = [];
  };

  for (let i = 0; i + 1 < pts.length; i++) {
    const [p, q] = [pts[i], pts[i + 1]];
    const along = direction(p, q);
    if (left.length === 0) addEdge(p, along);
    const after = i + 2 < pts.length ? direction(q, pts[i + 2]) : along;
    const [mx, my] = [along[0] + after[0], along[1] + after[1]];
    const size = Math.hypot(mx, my);
    const joint = size > 0 ? ([mx / size, my / size] as const) : along;
    const folds = ([dx, dy]: readonly [number, number]) => {
      const l = (q.x + dy * q.r - edge[0]) * along[0] + (q.y - dx * q.r - edge[1]) * along[1];
      const r = (q.x - dy * q.r - edge[2]) * along[0] + (q.y + dx * q.r - edge[3]) * along[1];
      return Math.min(l, r) <= 0;
    };
    if (size > 1.7 && !folds(joint)) {
      addEdge(q, joint);
      if (i + 2 === pts.length) close(q);
      continue;
    }
    // Too sharp to bend round. End this run squarely, and let the disc fill the corner.
    if (folds(along)) {
      close(p);
      addEdge(p, along);
    }
    addEdge(q, along);
    close(q);
  }
  return d;
}

/** Lines whose thickness follows the pressure */
export const isPressed = (nib: InkStroke['nib']) => nib === 'fountain' || nib === 'pencil';

/** The end of a straight line. Almost level, upright or halfway between them becomes exactly so. */
export function straightEnd(x0: number, y0: number, x1: number, y1: number): readonly [number, number] {
  const [length, angle] = [Math.hypot(x1 - x0, y1 - y0), Math.atan2(y1 - y0, x1 - x0)];
  const nearest = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  if (Math.abs(angle - nearest) > 0.07) return [x1, y1];
  return [tenth(x0 + Math.cos(nearest) * length), tenth(y0 + Math.sin(nearest) * length)];
}

/** The path of any stroke, with the attributes that paint it */
export function strokeLook(
  stroke: Pick<InkStroke, 'nib' | 'color' | 'width' | 'angle'> & InkLook & { points: readonly number[] }
) {
  const { points, width, dash } = stroke;
  const wash = fillOf(stroke);
  const inside = wash && { fill: wash.color, fillOpacity: wash.opacity };
  if (stroke.nib === 'text') {
    // Only its background. The words are drawn above the ink, as real text.
    const d = inside ? `M${textCorners(points, stroke.angle).map(([x, y]) => `${x} ${y}`).join('L')}Z` : '';
    return { d, ...inside, stroke: 'none', strokeWidth: 0 };
  }
  // Safari leaves half-round holes in a thick `stroke` where the points of a curve are close together, so a plain
  // line is filled as an outline of its own. Dashes and filled shapes still need a real stroke.
  return isPressed(stroke.nib) || (!dash && !(inside && isClosed(points)))
    ? { d: nibPath(points, width, !isPressed(stroke.nib)), fill: stroke.nib === 'pencil' ? pencilFill(stroke.color) : stroke.color, stroke: 'none', strokeWidth: 0 }
    : {
        d: strokePath(points),
        fill: 'none',
        ...(isClosed(points) ? inside : null),
        stroke: dash === 'none' ? 'none' : stroke.color,
        strokeWidth: width,
        ...(dash === 'dash' ? { strokeDasharray: `${width * 4} ${width * 3}` } : {}),
        ...(dash === 'dot' ? { strokeDasharray: `0.1 ${width * 2.4}` } : {}),
      };
}

const looks = new WeakMap<InkStroke, ReturnType<typeof strokeLook>>();

/** The same for a saved stroke, worked out once. A changed stroke is always a new object. */
export function savedLook(stroke: InkStroke): ReturnType<typeof strokeLook> {
  let look = looks.get(stroke);
  if (!look) looks.set(stroke, (look = strokeLook(stroke)));
  return look;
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
    const p = stroke.nib === 'text' ? textCorners(stroke.points, stroke.angle).flatMap(([x, y]) => [x, y, 0]) : stroke.points;
    for (let i = 0; i < p.length; i += 3) {
      b[0] = Math.min(b[0], p[i]);
      b[1] = Math.min(b[1], p[i + 1]);
      b[2] = Math.max(b[2], p[i]);
      b[3] = Math.max(b[3], p[i + 1]);
    }
    boundsCache.set(stroke, b);
  }
  return b;
}

/** Whether the eraser, a circle at x, y, touches any part of the stroke. */
export function touchesStroke(stroke: InkStroke, x: number, y: number, radius: number): boolean {
  if (stroke.nib === 'text') {
    const [left, top, , right, bottom] = stroke.points;
    const [dx, dy] = turn(x - (left + right) / 2, y - (top + bottom) / 2, -(stroke.angle ?? 0));
    return Math.abs(dx) <= (right - left) / 2 + radius && Math.abs(dy) <= (bottom - top) / 2 + radius;
  }
  if (stroke.nib === 'tape') {
    const { left, top, right, bottom } = boxAround([stroke]);
    return x >= left - radius && x <= right + radius && y >= top - radius && y <= bottom + radius;
  }
  const reach = radius + stroke.width / 2;
  const [left, top, right, bottom] = boundsOf(stroke);
  if (x < left - reach || x > right + reach || y < top - reach || y > bottom + reach) return false;
  const p = stroke.points;
  if (p.length === 3) return Math.hypot(x - p[0], y - p[1]) <= reach;
  // With no outline, all there is to touch is the inside
  if (stroke.dash === 'none' && holdsPoint(stroke, x, y)) return true;
  for (let i = 0; i + 3 < p.length; i += 3) {
    const dx = p[i + 3] - p[i];
    const dy = p[i + 4] - p[i + 1];
    const along = Math.max(0, Math.min(1, ((x - p[i]) * dx + (y - p[i + 1]) * dy) / (dx * dx + dy * dy || 1)));
    if (Math.hypot(x - p[i] - along * dx, y - p[i + 1] - along * dy) <= reach) return true;
  }
  return false;
}

export interface InkBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The box around some strokes, thickness included */
export function boxAround(strokes: readonly InkStroke[]): InkBox {
  const box = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };
  for (const s of strokes) {
    const [left, top, right, bottom] = boundsOf(s);
    // Tape has square ends, so it is no longer than its line
    const end = s.nib === 'tape' ? 0 : s.width / 2;
    box.left = Math.min(box.left, left - end);
    box.top = Math.min(box.top, top - s.width / 2);
    box.right = Math.max(box.right, right + end);
    box.bottom = Math.max(box.bottom, bottom + s.width / 2);
  }
  return box;
}

export interface InkShift {
  dx: number;
  dy: number;
}

export function shiftStroke(stroke: InkStroke, { dx, dy }: InkShift): InkStroke {
  return { ...stroke, points: stroke.points.map((v, i) => (i % 3 === 2 ? v : tenth(v + Math.round(i % 3 === 0 ? dx : dy)))) };
}

/** Whether a point is inside a loop (x, y, pressure repeated). The loop may cross itself. */
function isInside(loop: readonly number[], x: number, y: number): boolean {
  let winding = 0;
  for (let i = 0; i < loop.length; i += 3) {
    const j = (i + 3) % loop.length;
    const [x0, y0, x1, y1] = [loop[i], loop[i + 1], loop[j], loop[j + 1]];
    if (y0 <= y === y1 <= y) continue;
    if (x0 + ((y - y0) / (y1 - y0)) * (x1 - x0) > x) winding += y1 > y0 ? 1 : -1;
  }
  return winding !== 0;
}

/** Real shapes end exactly where they began. Handwriting almost never does. */
function isClosed(points: readonly number[]): boolean {
  const n = points.length;
  return n >= 12 && Math.hypot(points[n - 3] - points[0], points[n - 2] - points[1]) <= 3;
}

/** Whether text can be typed inside it */
export const isClosedShape = (stroke: InkStroke) => !stroke.nib && stroke.tool === 'pen' && isClosed(stroke.points);

/** Whether a press here is meant for this text box, or for the inside of this shape */
export const holdsPoint = (stroke: InkStroke, x: number, y: number) =>
  stroke.nib === 'text' ? touchesStroke(stroke, x, y, 0) : isClosedShape(stroke) && isInside(stroke.points, x, y);

/** Whether there is something to take hold of here. An empty shape is held by its outline, as in Word. */
export const isSolidAt = (stroke: InkStroke, x: number, y: number, reach: number) =>
  touchesStroke(stroke, x, y, reach) || (Boolean(stroke.fill || stroke.text) && holdsPoint(stroke, x, y));

/** Where text goes inside a closed shape: around its centre of mass, and narrower in shapes that taper */
export function roomInShape({ points: placed, angle = 0 }: Pick<InkStroke, 'points' | 'angle'>) {
  // Measured level, then the middle is turned back
  const points = angle ? placed.flatMap((v, i) => (i % 3 ? [] : [...turn(v, placed[i + 1], -angle), 0])) : placed;
  let area = 0, sx = 0, sy = 0;
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  const [ox, oy] = points;
  for (let i = 0; i < points.length; i += 3) {
    const j = (i + 3) % points.length;
    const [x0, y0, x1, y1] = [points[i] - ox, points[i + 1] - oy, points[j] - ox, points[j + 1] - oy];
    const c = x0 * y1 - x1 * y0;
    area += c / 2;
    sx += ((x0 + x1) * c) / 6;
    sy += ((y0 + y1) * c) / 6;
    [left, top] = [Math.min(left, points[i]), Math.min(top, points[i + 1])];
    [right, bottom] = [Math.max(right, points[i]), Math.max(bottom, points[i + 1])];
  }
  const [w, h] = [right - left, bottom - top];
  // 1 for a box, 0.79 for an oval, 0.5 for a diamond or triangle
  const fullness = Math.abs(area) / (w * h || 1);
  const share = Math.min(0.92, 0.55 + Math.max(0, fullness - 0.5) * 0.74);
  const [x, y] = turn(area ? ox + sx / area : left + w / 2, area ? oy + sy / area : top + h / 2, angle);
  return {
    x,
    y,
    width: w * share,
    height: h * share,
  };
}

/** Whether more than half of the stroke's length is inside the loop */
export function isLassoed(stroke: InkStroke, loop: readonly number[]): boolean {
  const p = stroke.points;
  let inside = 0;
  let total = 0;
  for (let i = 0; i + 3 < p.length; i += 3) {
    const [dx, dy] = [p[i + 3] - p[i], p[i + 4] - p[i + 1]];
    const length = Math.hypot(dx, dy);
    const steps = Math.ceil(length / 60);
    for (let k = 0; k < steps; k++) {
      const t = (k + 0.5) / steps;
      if (isInside(loop, p[i] + dx * t, p[i + 1] + dy * t)) inside += length / steps;
    }
    total += length;
  }
  return total === 0 ? p.length > 0 && isInside(loop, p[0], p[1]) : inside > total / 2;
}

/** The height of tape pulled where there is no text */
const PLAIN_TAPE = 230;

/**
 * Tape between two corners, fitted to the words so no part of a letter shows. A drag along a line of text covers that
 * line, up to whole words. A taller drag covers the box between the corners, grown to hold the lines inside it.
 */
export function tapeBetween(x0: number, y0: number, x1: number, y1: number, words: readonly InkBox[]) {
  let [left, right] = [Math.min(x0, x1), Math.max(x0, x1)];
  const across = words.filter((w) => w.right > left && w.left < right);
  const middle = (w: InkBox) => (w.top + w.bottom) / 2;
  const off = (w: InkBox) => Math.abs(middle(w) - y0);
  const nearest = across.reduce<InkBox | null>((best, w) => (!best || off(w) < off(best) ? w : best), null);
  const height = nearest ? nearest.bottom - nearest.top : PLAIN_TAPE;
  const isBox = Math.abs(y1 - y0) > height * 0.9;

  let [top, bottom] = [Math.min(y0, y1), Math.max(y0, y1)];
  let covered: InkBox[];
  if (isBox) {
    covered = across.filter((w) => middle(w) > top && middle(w) < bottom);
  } else if (nearest && off(nearest) < height) {
    covered = across.filter((w) => Math.abs(middle(w) - middle(nearest)) < height / 2);
    [top, bottom] = [middle(nearest), middle(nearest)];
    for (const w of covered) {
      const half = (w.left + w.right) / 2;
      const [startsIn, endsIn] = [w.left < left && w.right > left, w.left < right && w.right > right];
      // An end inside a word moves to that word's nearer edge
      if (startsIn && endsIn) [left, right] = [w.left, w.right];
      else if (startsIn) left = left < half ? w.left : w.right;
      else if (endsIn) right = right > half ? w.right : w.left;
    }
  } else {
    covered = [];
    [top, bottom] = [y0 - PLAIN_TAPE / 2, y0 + PLAIN_TAPE / 2];
  }
  for (const w of covered) {
    const spare = (w.bottom - w.top) * 0.08;
    top = Math.min(top, w.top - spare);
    bottom = Math.max(bottom, w.bottom + spare);
  }
  const y = Math.round((top + bottom) / 2);
  return { width: Math.round(bottom - top), points: [Math.round(left), y, 50, Math.round(right), y, 50] };
}

/** How close the middle of a stroke is to the line a to b that the eraser moved along */
function gapTo(x: number, y: number, [ax, ay, bx, by]: readonly [number, number, number, number]): number {
  const [dx, dy] = [bx - ax, by - ay];
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}

/**
 * What is left of a line after the eraser moves over it, as separate lines. Returns the same array if it was missed.
 * `reach` is the eraser's radius plus half the line's thickness, so the round end of each piece stops at its edge.
 */
export function cutLine(points: number[], eraser: readonly [number, number, number, number], reach: number): number[][] {
  return leaveOut(points, (x, y) => gapTo(x, y, eraser) <= reach, Math.min(12, reach));
}

/** What is left of a line outside these boxes. Returns the same array if it touches none of them. */
export function lineOutside(points: number[], boxes: readonly InkBox[]): number[][] {
  return leaveOut(points, (x, y) => boxes.some((b) => x > b.left && x < b.right && y > b.top && y < b.bottom), 12);
}

function leaveOut(points: number[], isGone: (x: number, y: number) => boolean, step: number): number[][] {
  const pieces: number[][] = [];
  let piece: number[] = [];
  let last: number[] | null = null;
  let missed = true;
  const visit = (point: number[], isCorner: boolean) => {
    if (isGone(point[0], point[1])) {
      missed = false;
      // The line runs right up to the eraser
      if (piece.length > 0 && last) piece.push(...last);
      if (piece.length > 0) pieces.push(piece);
      piece = [];
      last = null;
      return;
    }
    if (isCorner || piece.length === 0) {
      piece.push(...point);
      last = null;
    } else {
      last = point;
    }
  };
  visit(points.slice(0, 3), true);
  for (let i = 3; i < points.length; i += 3) {
    const [from, to] = [points.slice(i - 3, i), points.slice(i, i + 3)];
    // Finer than the eye can see at normal zoom, and never so coarse that the eraser slips through
    const steps = Math.max(1, Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / step));
    for (let k = 1; k <= steps; k++) {
      visit(k === steps ? to : from.map((v, j) => tenth(v + ((to[j] - v) * k) / steps)), k === steps);
    }
  }
  if (missed) return [points];
  if (piece.length > 0) pieces.push(piece);
  // A lone point left at the edge would show as a speck
  return pieces.filter((p) => p.length > 3);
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
