import { boxAround, INK_UNITS, isClosedShape, turn, type InkStroke } from './ink';
import { endsOf, readyShape, type ReadyShape } from './inkShapes';
import { layoutText, TEXT_PADDING } from './inkText';

/** The box around some ink, in ink units. It is turned by `angle` degrees about its centre, x, y. */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
  angle: number;
}

/** The parts of a frame that can be pulled, named as on a compass */
export type Side = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

/** The smallest a shape can be made, in ink units. Ink that is already smaller can stay so. */
const NARROWEST = 150;

const isFlat = (kind: ReadyShape) => kind === 'line' || kind === 'arrow' || kind === 'double-arrow';

/** Lines and arrows are changed by their ends */
export const lineEnds = (stroke: InkStroke) => (stroke.nib || stroke.tool !== 'pen' ? null : endsOf(stroke.points));

/** Something with an outline that can be formatted or swapped for another shape, as opposed to handwriting */
export const isShape = (stroke: InkStroke) => Boolean(stroke.shape) || isClosedShape(stroke) || lineEnds(stroke) !== null;

/** The tilt of a hand-drawn rectangle, so it is stretched along its own sides */
function ownAngle(stroke: InkStroke): number {
  if (stroke.angle !== undefined) return stroke.angle;
  const p = stroke.points;
  // Four corners, each but the first stored twice, and back to the start
  if (stroke.shape || stroke.nib || p.length !== 24 || !isClosedShape(stroke)) return 0;
  const [ax, ay, bx, by, cx, cy] = [p[3] - p[0], p[4] - p[1], p[9] - p[3], p[10] - p[4], p[15] - p[9], p[16] - p[10]];
  const square = (x0: number, y0: number, x1: number, y1: number) =>
    Math.abs(x0 * x1 + y0 * y1) < 0.02 * Math.hypot(x0, y0) * Math.hypot(x1, y1);
  if (!square(ax, ay, bx, by) || !square(bx, by, cx, cy)) return 0;
  const angle = (Math.atan2(ay, ax) * 180) / Math.PI;
  const tilt = angle - Math.round(angle / 90) * 90;
  // At 45 degrees it is a diamond
  return Math.abs(tilt) > 40 ? 0 : tilt;
}

/** One stroke has its own tilt. A group is framed level. The thickness of the lines is not counted. */
export function frameOf(strokes: readonly InkStroke[]): Frame {
  const [only] = strokes;
  if (strokes.length === 1 && only.nib === 'text') {
    const [left, top, , right, bottom] = only.points;
    return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top, angle: only.angle ?? 0 };
  }
  if (strokes.length > 1 || only.nib === 'tape') {
    const { left, top, right, bottom } = boxAround(strokes);
    return { x: (left + right) / 2, y: (top + bottom) / 2, w: right - left, h: bottom - top, angle: 0 };
  }
  const angle = ownAngle(only);
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 0; i < only.points.length; i += 3) {
    const [x, y] = turn(only.points[i], only.points[i + 1], -angle);
    [left, top] = [Math.min(left, x), Math.min(top, y)];
    [right, bottom] = [Math.max(right, x), Math.max(bottom, y)];
  }
  const [x, y] = turn((left + right) / 2, (top + bottom) / 2, angle);
  return { x, y, w: right - left, h: bottom - top, angle };
}

const mapPoints = (points: readonly number[], to: (x: number, y: number) => readonly [number, number]) => {
  const out = [...points];
  for (let i = 0; i < points.length; i += 3) {
    const [x, y] = to(points[i], points[i + 1]);
    out[i] = Math.round(x);
    out[i + 1] = Math.round(y);
  }
  return out;
};

const atCentre = (stroke: InkStroke, x: number, y: number): InkStroke => {
  const f = frameOf([stroke]);
  return { ...stroke, points: mapPoints(stroke.points, (px, py) => [px + x - f.x, py + y - f.y]) };
};

/** Puts one stroke into a new frame. A negative width or height flips it. */
function intoFrame(stroke: InkStroke, to: Frame): InkStroke {
  const from = frameOf([stroke]);
  if (stroke.nib === 'tape') {
    const half = to.w / 2;
    const y = Math.round(to.y);
    return { ...stroke, width: Math.round(to.h), points: [Math.round(to.x - half), y, 50, Math.round(to.x + half), y, 50] };
  }
  // Its rounded corners stay round
  if (stroke.shape === 'rounded') return layoutText({ ...stroke, angle: to.angle, points: inFrame('rounded', to) });
  const [sx, sy] = [from.w ? to.w / from.w : 1, from.h ? to.h / from.h : 1];
  const points = mapPoints(stroke.points, (x, y) => {
    const [lx, ly] = turn(x - from.x, y - from.y, -from.angle);
    const [px, py] = turn(lx * sx, ly * sy, to.angle);
    return [to.x + px, to.y + py];
  });
  return layoutText({ ...stroke, ...(to.angle ? { angle: to.angle } : {}), points });
}

/** The points of a ready-made shape that exactly fills a frame */
function inFrame(kind: ReadyShape, { x, y, w, h, angle }: Frame): number[] {
  const [halfW, halfH] = [Math.abs(w) / 2, Math.abs(h) / 2];
  const level = readyShape(kind, x - halfW, y - halfH, x + halfW, y + halfH, true);
  return mapPoints(level, (px, py) => {
    const [dx, dy] = turn(px - x, py - y, angle);
    return [x + dx, y + dy];
  });
}

/** A line or arrow between two points. It keeps its kind. */
export function withEnds(stroke: InkStroke, from: readonly [number, number], to: readonly [number, number]): InkStroke {
  const kind = lineEnds(stroke)?.kind ?? 'line';
  return { ...stroke, points: readyShape(kind, from[0], from[1], to[0], to[1]) };
}

/**
 * The ink after one side or corner of its frame moves by dx, dy. The opposite side or corner stays where it is.
 * `keepRatio` only matters for corners. A single shape keeps its line thickness and letter size, as in Word. In a
 * group, and for handwriting, those grow with the rest when the proportions are kept.
 */
export function resizeInk(strokes: readonly InkStroke[], side: Side, dx: number, dy: number, keepRatio: boolean): InkStroke[] {
  const f = frameOf(strokes);
  const [across, down] = [side.includes('e') ? 1 : side.includes('w') ? -1 : 0, side.includes('s') ? 1 : side.includes('n') ? -1 : 0];
  const [lx, ly] = turn(dx, dy, -f.angle);
  const [only] = strokes;
  const isOne = strokes.length === 1;
  const isBox = isOne && isClosedShape(only);
  const isCorner = across !== 0 && down !== 0;
  const together = isCorner && (keepRatio || !isBox);
  const least = (size: number) => Math.min(NARROWEST, size);

  let w = across ? Math.max(least(f.w), f.w + across * lx) : f.w;
  let h = down ? Math.max(least(f.h), f.h + down * ly) : f.h;
  if (together) {
    // Follows the pen along the frame's diagonal
    const wanted = 1 + (across * lx * f.w + down * ly * f.h) / (f.w * f.w + f.h * f.h || 1);
    const scale = Math.max(wanted, Math.min(1, NARROWEST / Math.max(f.w, f.h, 1)));
    [w, h] = [f.w * scale, f.h * scale];
  } else if (isBox && isCorner && Math.abs(w - h) < Math.max(w, h) * 0.03) {
    // Close to equal sides was meant to be a square or a circle
    w = h = (w + h) / 2;
  }
  const scale = together ? w / (f.w || 1) : 1;
  const centreFor = (width: number, height: number) => {
    const [mx, my] = turn((across * (width - f.w)) / 2, (down * (height - f.h)) / 2, f.angle);
    return [f.x + mx, f.y + my] as const;
  };

  if (isOne && only.nib === 'text') {
    const size = only.textSize ?? 200;
    const padding = size * TEXT_PADDING * 2;
    const next = layoutText(
      together
        ? scaleText(only, scale)
        : { ...only, textFixed: true, textWidth: Math.round(Math.max(size, w - padding)) }
    );
    const now = frameOf([next]);
    // Its height follows its words, so a sideways pull keeps the top where it is
    const [mx, my] = turn((across * (now.w - f.w)) / 2, ((down || 1) * (now.h - f.h)) / 2, f.angle);
    return [atCentre(next, f.x + mx, f.y + my)];
  }
  const [cx, cy] = centreFor(w, h);
  if (isOne) {
    const next = intoFrame(only, { x: cx, y: cy, w, h, angle: f.angle });
    return [isBox || !together || only.nib === 'tape' ? next : { ...next, width: tenth(only.width * scale) }];
  }

  const [sx, sy] = [w / (f.w || 1), h / (f.h || 1)];
  const place = (x: number, y: number) => [cx + (x - f.x) * sx, cy + (y - f.y) * sy] as const;
  return strokes.map((stroke) => {
    const own = frameOf([stroke]);
    const [x, y] = place(own.x, own.y);
    if (stroke.nib === 'text') {
      const next = together ? scaleText(stroke, scale) : { ...stroke, textWidth: Math.round((stroke.textWidth ?? own.w) * sx) };
      return atCentre(layoutText(next), x, y);
    }
    const ends = lineEnds(stroke);
    if (ends) return { ...withEnds(stroke, place(...ends.from), place(...ends.to)), width: tenth(stroke.width * scale) };
    const next = intoFrame(stroke, { x, y, w: own.w * sx, h: own.h * sy, angle: own.angle });
    if (stroke.nib === 'tape') return next;
    return layoutText({ ...(together ? scaleText(next, scale, stroke) : next), width: tenth(stroke.width * scale) });
  });
}

const tenth = (v: number) => Math.round(v * 10) / 10;

function scaleText(stroke: InkStroke, scale: number, from = stroke): InkStroke {
  if (!from.textSize) return stroke;
  return {
    ...stroke,
    textSize: tenth(from.textSize * scale),
    ...(from.textWish ? { textWish: tenth(from.textWish * scale) } : {}),
    ...(from.textWidth ? { textWidth: Math.round(from.textWidth * scale) } : {}),
  };
}

/** Turns the ink about the centre of its frame. Tape always stays level. */
export function rotateInk(strokes: readonly InkStroke[], by: number): InkStroke[] {
  const f = frameOf(strokes);
  const about = (x: number, y: number) => {
    const [dx, dy] = turn(x - f.x, y - f.y, by);
    return [f.x + dx, f.y + dy] as const;
  };
  return strokes.map((stroke) => {
    if (stroke.nib === 'text' || stroke.nib === 'tape') {
      const own = frameOf([stroke]);
      const moved = atCentre(stroke, ...about(own.x, own.y));
      return stroke.nib === 'tape' ? moved : { ...moved, angle: upright(own.angle + by) };
    }
    const points = mapPoints(stroke.points, about);
    return lineEnds(stroke) ? { ...stroke, points } : { ...stroke, points, angle: upright(ownAngle(stroke) + by) };
  });
}

/** The same angle, from -180 to 180 */
const upright = (angle: number) => tenth(((((angle + 180) % 360) + 360) % 360) - 180);

/** Lands on every 45 degrees when it is close */
export function snapTurn(angle: number): number {
  const nearest = Math.round(angle / 45) * 45;
  return Math.abs(angle - nearest) < 4 ? nearest : angle;
}

/** Mirrors shapes and handwriting left to right or top to bottom, each in its place. Words are never mirrored. */
export function flipInk(stroke: InkStroke, across: boolean): InkStroke {
  if (stroke.nib === 'text' || stroke.nib === 'tape') return stroke;
  const f = frameOf([stroke]);
  const flipped = intoFrame(stroke, { ...f, w: across ? -f.w : f.w, h: across ? f.h : -f.h });
  return { ...flipped, width: stroke.width };
}

/** Whether a shape can become this kind. Only closed shapes hold text, so one with words in it stays closed. */
export const canBecome = (stroke: InkStroke, kind: ReadyShape) => !stroke.text || !(isFlat(kind) || kind === 'brace');

/** Swaps a shape for another kind in the same place, with the same colours, text and tilt */
export function reshape(stroke: InkStroke, kind: ReadyShape): InkStroke {
  if (!canBecome(stroke, kind)) return stroke;
  const ends = lineEnds(stroke);
  const f = frameOf([stroke]);
  if (isFlat(kind)) {
    const [hx, hy] = turn(f.w / 2, 0, f.angle);
    const [from, to] = ends ? [ends.from, ends.to] : [[f.x - hx, f.y - hy], [f.x + hx, f.y + hy]];
    return { ...stroke, shape: kind, angle: undefined, points: readyShape(kind, from[0], from[1], to[0], to[1]) };
  }
  const frame = { ...f };
  // A line has no height, and a bracket is narrow
  if (ends) [frame.w, frame.h] = [Math.max(f.w, 700), Math.max(f.h, 450)];
  if (kind === 'brace') frame.w = Math.min(frame.w, frame.h * 0.3);
  else if (stroke.shape === 'brace') frame.w = Math.max(frame.w, frame.h);
  frame.w = Math.min(frame.w, INK_UNITS);
  return layoutText({ ...stroke, shape: kind, points: inFrame(kind, frame) });
}
