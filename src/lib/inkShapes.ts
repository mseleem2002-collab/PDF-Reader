import type { InkStroke } from './ink';

/**
 * Turns hand-drawn figures into real shapes with plain geometry, on the device and without AI.
 * A shape is saved as ordinary stroke points. Each corner is stored twice, which makes `strokePath` draw it sharp.
 */
export type ShapeKind = 'line' | 'arrow' | 'circle' | 'oval' | 'triangle' | 'square' | 'rectangle' | 'diamond' | 'quadrilateral';

export interface Shape {
  kind: ShapeKind;
  points: number[];
}

type P = readonly [x: number, y: number];

/** Smaller marks are handwriting. In units of 1/10,000 of the page width. */
const MIN_SIZE = 220;
const SAMPLES = 96;
const deg = (d: number) => (d * Math.PI) / 180;

const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mid = (a: P, b: P): P => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const cross = (o: P, a: P, b: P) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;
const at = (origin: P, angle: number, length: number): P => [
  origin[0] + Math.cos(angle) * length,
  origin[1] + Math.sin(angle) * length,
];

const pointsOf = (flat: readonly number[]): P[] =>
  Array.from({ length: flat.length / 3 }, (_, i) => [flat[i * 3], flat[i * 3 + 1]]);

const lengthOf = (pts: readonly P[]) => pts.reduce((sum, p, i) => (i ? sum + dist(pts[i - 1], p) : 0), 0);

/** Evenly spaced points, so slow corners and pauses do not count for more */
function resample(pts: readonly P[], total: number): P[] {
  const step = total / (SAMPLES - 1);
  const out: P[] = [pts[0]];
  let carried = 0;
  for (let i = 1; i < pts.length; i++) {
    const length = dist(pts[i - 1], pts[i]);
    let along = step - carried;
    while (along <= length && out.length < SAMPLES - 1) {
      const t = along / length;
      out.push([pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t]);
      along += step;
    }
    carried = (carried + length) % step;
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Moves an angle onto the nearest multiple of `every` when it is already close */
function snapAngle(angle: number, tolerance: number, every = Math.PI / 2): number {
  const nearest = Math.round(angle / every) * every;
  return Math.abs(angle - nearest) <= tolerance ? nearest : angle;
}

function build(kind: ShapeKind, corners: readonly P[]): Shape {
  const last = corners.length - 1;
  return {
    kind,
    points: corners.flatMap((c, i) => {
      const point = [Math.round(c[0]), Math.round(c[1]), 50];
      return i === 0 || i === last ? point : [...point, ...point];
    }),
  };
}

const closed = (kind: ShapeKind, corners: readonly P[]) => build(kind, [...corners, corners[0]]);

/** The furthest any point strays from the straight line a to b */
const bend = (pts: readonly P[], a: P, b: P) => Math.max(...pts.map((p) => Math.abs(cross(a, b, p)))) / (dist(a, b) || 1);

const isStraight = (pts: readonly P[]) => {
  const chord = dist(pts[0], pts[pts.length - 1]);
  return chord > 0 && lengthOf(pts) <= chord * 1.2 && bend(pts, pts[0], pts[pts.length - 1]) <= chord * 0.07;
};

function straighten(from: P, to: P): readonly [P, P] {
  const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const snapped = snapAngle(angle, deg(4));
  if (snapped === angle) return [from, to];
  const middle = mid(from, to);
  const half = dist(from, to) / 2;
  return [at(middle, snapped + Math.PI, half), at(middle, snapped, half)];
}

function makeArrow(tail: P, tip: P, headLength: number): Shape {
  const [from, to] = straighten(tail, tip);
  const back = Math.atan2(from[1] - to[1], from[0] - to[0]);
  const head = Math.min(headLength, dist(from, to) * 0.5);
  return build('arrow', [from, to, at(to, back + deg(28), head), to, at(to, back - deg(28), head)]);
}

/** A shaft with a head, drawn without lifting the pen */
function arrowInOneStroke(pts: readonly P[]): Shape | null {
  // Where the pen first turns back. It often passes the tip again while drawing the head.
  const furthest = Math.max(...pts.map((p) => dist(pts[0], p)));
  let tip = 0;
  for (let i = 1; i < pts.length; i++) {
    const away = dist(pts[0], pts[i]) - dist(pts[0], pts[tip]);
    if (away > 0) tip = i;
    else if (away < -furthest * 0.04) break;
  }
  const shaft = dist(pts[0], pts[tip]);
  const head = pts.slice(tip + 1);
  if (head.length < 4 || shaft < MIN_SIZE || !isStraight(pts.slice(0, tip + 1))) return null;
  const reach = Math.max(...head.map((p) => dist(p, pts[tip])));
  if (reach > shaft * 0.6) return null;
  const sides = head.map((p) => cross(pts[0], pts[tip], p) / shaft);
  const least = Math.max(shaft * 0.03, MIN_SIZE * 0.15);
  return Math.max(...sides) >= least && Math.min(...sides) <= -least ? makeArrow(pts[0], pts[tip], reach) : null;
}

function hullOf(pts: readonly P[]): P[] {
  const sorted = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (list: readonly P[]) => {
    const out: P[] = [];
    for (const p of list) {
      while (out.length > 1 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    return out.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** Area, centre and spread of a closed outline */
function moments(pts: readonly P[]) {
  const o = pts[0];
  let area = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const [x0, y0, x1, y1] = [p[0] - o[0], p[1] - o[1], q[0] - o[0], q[1] - o[1]];
    const c = x0 * y1 - x1 * y0;
    area += c / 2;
    sx += ((x0 + x1) * c) / 6;
    sy += ((y0 + y1) * c) / 6;
    sxx += ((x0 * x0 + x0 * x1 + x1 * x1) * c) / 12;
    syy += ((y0 * y0 + y0 * y1 + y1 * y1) * c) / 12;
    sxy += ((x0 * y1 + 2 * x0 * y0 + 2 * x1 * y1 + x1 * y0) * c) / 24;
  });
  const cx = sx / area;
  const cy = sy / area;
  return {
    area: Math.abs(area),
    centre: [o[0] + cx, o[1] + cy] as P,
    xx: sxx / area - cx * cx,
    yy: syy / area - cy * cy,
    xy: sxy / area - cx * cy,
  };
}

/** The largest triangle and four-sided figure with corners on the outline */
function largestInside(hull: readonly P[]) {
  let triangle: P[] = [];
  let quad: P[] = [];
  let triangleArea = 0;
  let quadArea = 0;
  for (let i = 0; i < hull.length; i++) {
    for (let j = i + 1; j < hull.length; j++) {
      let one = 0, two = 0, k1 = i, k2 = i;
      for (let k = 0; k < hull.length; k++) {
        const c = cross(hull[i], hull[j], hull[k]) / 2;
        if (c > one) [one, k1] = [c, k];
        if (-c > two) [two, k2] = [-c, k];
      }
      if (Math.max(one, two) > triangleArea) {
        triangleArea = Math.max(one, two);
        triangle = [hull[i], hull[j], hull[one > two ? k1 : k2]];
      }
      if (one + two > quadArea) {
        quadArea = one + two;
        quad = [hull[i], hull[k2], hull[j], hull[k1]];
      }
    }
  }
  return { triangle, triangleArea, quad, quadArea };
}

const turn = (p: P, centre: P, angle: number): P => {
  const [c, s] = [Math.cos(angle), Math.sin(angle)];
  const [x, y] = [p[0] - centre[0], p[1] - centre[1]];
  return [centre[0] + x * c - y * s, centre[1] + x * s + y * c];
};

function fourSided(corners: readonly P[], outline: readonly P[]): Shape {
  const [a, b, c, d] = corners;
  const tilt = ([p, q]: readonly [P, P]) => Math.atan2(q[1] - p[1], q[0] - p[0]);
  const isFlat = (angle: number) => Math.abs(Math.sin(angle)) < Math.sin(deg(12));
  const isUpright = (angle: number) => Math.abs(Math.cos(angle)) < Math.sin(deg(12));

  // Diagonals that are level and upright and cross in the middle: a flowchart's decision box
  const [ac, bd] = [tilt([a, c]), tilt([b, d])];
  const crossing = dist(mid(a, c), mid(b, d)) < 0.12 * Math.max(dist(a, c), dist(b, d));
  if (crossing && ((isFlat(ac) && isUpright(bd)) || (isUpright(ac) && isFlat(bd)))) {
    const [x, y] = mid(mid(a, c), mid(b, d));
    const [w, h] = isFlat(ac) ? [dist(a, c) / 2, dist(b, d) / 2] : [dist(b, d) / 2, dist(a, c) / 2];
    return closed('diamond', [[x, y - h], [x + w, y], [x, y + h], [x - w, y]]);
  }

  const angleAt = (p: P, q: P, r: P) =>
    Math.acos(((p[0] - q[0]) * (r[0] - q[0]) + (p[1] - q[1]) * (r[1] - q[1])) / (dist(p, q) * dist(q, r) || 1));
  const square = [angleAt(d, a, b), angleAt(a, b, c), angleAt(b, c, d), angleAt(c, d, a)].every(
    (angle) => Math.abs(angle - Math.PI / 2) < deg(17)
  );
  if (!square) return closed('quadrilateral', corners);

  // The long sides give the better reading of the tilt
  const long = dist(a, b) + dist(c, d) > dist(b, c) + dist(d, a) ? [tilt([a, b]), tilt([d, c])] : [tilt([b, c]), tilt([a, d])];
  const angle = snapAngle(Math.atan2(Math.sin(long[0]) + Math.sin(long[1]), Math.cos(long[0]) + Math.cos(long[1])), deg(9));
  const centre = mid(mid(a, c), mid(b, d));
  const level = outline.map((p) => turn(p, centre, -angle));
  const [xs, ys] = [level.map((p) => p[0]), level.map((p) => p[1])];
  let [left, right, top, bottom] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // Each side goes through the middle of its own wobble, not its furthest bump
  const side: Record<'l' | 'r' | 't' | 'b', number[]> = { l: [left], r: [right], t: [top], b: [bottom] };
  for (const [x, y] of level) {
    const gaps = [['l', x - left], ['r', right - x], ['t', y - top], ['b', bottom - y]] as const;
    const [nearest] = gaps.reduce((m, g) => (g[1] < m[1] ? g : m));
    side[nearest].push(nearest === 'l' || nearest === 'r' ? x : y);
  }
  [left, right, top, bottom] = [mean(side.l), mean(side.r), mean(side.t), mean(side.b)];
  const [w, h] = [right - left, bottom - top];
  const isSquare = Math.min(w, h) / Math.max(w, h) > 0.87;
  if (isSquare) {
    const half = (w + h) / 4;
    const [x, y] = [(left + right) / 2, (top + bottom) / 2];
    [left, right, top, bottom] = [x - half, x + half, y - half, y + half];
  }
  const box: P[] = [[left, top], [right, top], [right, bottom], [left, bottom]];
  return closed(isSquare ? 'square' : 'rectangle', box.map((p) => turn(p, centre, angle)));
}

function levelOneSide(corners: readonly P[]): P[] {
  const out = [...corners];
  for (let i = 0; i < 3; i++) {
    const [p, q] = [out[i], out[(i + 1) % 3]];
    if (Math.abs(q[1] - p[1]) > Math.abs(q[0] - p[0]) * Math.tan(deg(8))) continue;
    const y = (p[1] + q[1]) / 2;
    out[i] = [p[0], y];
    out[(i + 1) % 3] = [q[0], y];
    break;
  }
  return out;
}

function closedShape(pts: readonly P[]): Shape | null {
  const m = moments(pts);
  const hull = hullOf(pts);
  const hullArea = moments(hull).area;
  // Dents and crossings mean a letter or a scribble
  if (hullArea === 0 || m.area < hullArea * 0.84) return null;

  const { triangle, triangleArea, quad, quadArea } = largestInside(hull);
  if (hullArea < triangleArea * 1.32) return closed('triangle', levelOneSide(triangle));
  if (hullArea < quadArea * 1.27) return fourSided(quad, pts);

  const spread = Math.hypot((m.xx - m.yy) / 2, m.xy);
  const middle = (m.xx + m.yy) / 2;
  let a = 2 * Math.sqrt(middle + spread);
  let b = 2 * Math.sqrt(Math.max(0, middle - spread));
  let angle = Math.atan2(2 * m.xy, m.xx - m.yy) / 2;
  if (b < a * 0.08) return null;
  const off = mean(
    pts.map((p) => {
      const [x, y] = turn(p, m.centre, -angle);
      return Math.abs(Math.hypot(x - m.centre[0], (y - m.centre[1]) * (a / b)) / a - 1);
    })
  );
  if (off > 0.13) return null;
  const isCircle = b / a > 0.84;
  if (isCircle) a = b = (a + b) / 2;
  angle = snapAngle(angle, deg(12));
  const steps = 48;
  return {
    kind: isCircle ? 'circle' : 'oval',
    points: Array.from({ length: steps + 1 }, (_, i) => {
      const t = (i / steps) * 2 * Math.PI;
      const p = turn([m.centre[0] + a * Math.cos(t), m.centre[1] + b * Math.sin(t)], m.centre, angle);
      return [Math.round(p[0]), Math.round(p[1]), 50];
    }).flat(),
  };
}

function recognizePoints(raw: readonly P[]): Shape | null {
  const total = lengthOf(raw);
  if (raw.length < 2 || total < MIN_SIZE) return null;
  const pts = resample(raw, total);
  const [first, last] = [pts[0], pts[pts.length - 1]];
  const size = Math.max(...pts.map((p) => dist(first, p)));
  if (size < MIN_SIZE) return null;

  const arrow = arrowInOneStroke(pts);
  if (arrow) return arrow;
  if (isStraight(pts)) return build('line', straighten(first, last));
  return dist(first, last) <= total * 0.17 ? closedShape(pts) : null;
}

export const recognizeShape = (points: readonly number[]): Shape | null => recognizePoints(pointsOf(points));

/** A shaft and its head drawn separately */
function arrowInStrokes(strokes: readonly P[][]): Shape | null {
  const [shaft, ...rest] = [...strokes].sort((a, b) => lengthOf(b) - lengthOf(a));
  const length = dist(shaft[0], shaft[shaft.length - 1]);
  if (rest.length > 2 || length < MIN_SIZE || !isStraight(shaft)) return null;
  for (const [tail, tip] of [[shaft[0], shaft[shaft.length - 1]], [shaft[shaft.length - 1], shaft[0]]]) {
    const head = rest.flat();
    const reach = Math.max(...head.map((p) => dist(p, tip)));
    const sides = head.map((p) => cross(tail, tip, p) / length);
    const least = reach * 0.15;
    if (
      reach <= length * 0.6 &&
      rest.every((s) => Math.min(...s.map((p) => dist(p, tip))) <= Math.max(length * 0.15, reach * 0.4)) &&
      Math.max(...sides) >= least &&
      Math.min(...sides) <= -least
    ) {
      return makeArrow(tail, tip, reach);
    }
  }
  return null;
}

/** Strokes put end to end, as when a box is drawn one side at a time. null if they do not meet. */
function joinEnds(strokes: readonly P[][]): P[] | null {
  const total = strokes.reduce((sum, s) => sum + lengthOf(s), 0);
  const left = [...strokes];
  let chain = left.shift()!;
  while (left.length > 0) {
    let best = { gap: Infinity, index: 0, flip: false };
    left.forEach((s, index) => {
      for (const flip of [false, true]) {
        const gap = dist(chain[chain.length - 1], flip ? s[s.length - 1] : s[0]);
        if (gap < best.gap) best = { gap, index, flip };
      }
    });
    if (best.gap > total * 0.12) return null;
    const [next] = left.splice(best.index, 1);
    chain = [...chain, ...(best.flip ? [...next].reverse() : next)];
  }
  return chain;
}

/** Shapes that can be placed without drawing them */
export const READY_SHAPES = [
  ['box', 'Box'],
  ['rounded', 'Rounded box'],
  ['oval', 'Oval or circle'],
  ['diamond', 'Diamond (decision)'],
  ['triangle', 'Triangle'],
  ['parallelogram', 'Parallelogram'],
  ['pentagon', 'Pentagon'],
  ['hexagon', 'Hexagon'],
  ['star', 'Star'],
  ['cross', 'Cross'],
  ['block-arrow', 'Block arrow'],
  ['callout', 'Speech bubble'],
  ['line', 'Line'],
  ['arrow', 'Arrow'],
  ['double-arrow', 'Two-way arrow'],
  ['brace', 'Curly bracket'],
] as const;

export type ReadyShape = (typeof READY_SHAPES)[number][0];

const arc = (cx: number, cy: number, rx: number, ry: number, from: number, to: number, steps: number): P[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const t = deg(from + ((to - from) * i) / steps);
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)];
  });

/** Corners as shares of the width and height */
const POLYGONS: Partial<Record<ReadyShape, readonly P[]>> = {
  parallelogram: [[0.22, 0], [1, 0], [0.78, 1], [0, 1]],
  pentagon: [[0.5, 0], [1, 0.38], [0.81, 1], [0.19, 1], [0, 0.38]],
  cross: [
    [0.33, 0], [0.67, 0], [0.67, 0.33], [1, 0.33], [1, 0.67], [0.67, 0.67],
    [0.67, 1], [0.33, 1], [0.33, 0.67], [0, 0.67], [0, 0.33], [0.33, 0.33],
  ],
  'block-arrow': [[0, 0.25], [0.62, 0.25], [0.62, 0], [1, 0.5], [0.62, 1], [0.62, 0.75], [0, 0.75]],
  callout: [[0, 0], [1, 0], [1, 0.76], [0.42, 0.76], [0.16, 1], [0.2, 0.76], [0, 0.76]],
};

const smooth = (pts: readonly P[]) => pts.flatMap((p) => [Math.round(p[0]), Math.round(p[1]), 50]);

/**
 * The points of a ready-made shape, dragged from one corner to the other. Lines and arrows run from start to end.
 * `exact` leaves out the help with drawing squares and circles.
 */
export function readyShape(kind: ReadyShape, x0: number, y0: number, x1: number, y1: number, exact = false): number[] {
  if (kind === 'line' || kind === 'arrow' || kind === 'double-arrow') {
    const [from, to] = straighten([x0, y0], [x1, y1]);
    if (kind === 'line') return build('line', [from, to]).points;
    const length = dist(from, to);
    const head = Math.min(length * 0.4, Math.max(140, Math.min(360, length * 0.2)));
    if (kind === 'arrow') return makeArrow(from, to, head).points;
    const angle = Math.atan2(to[1] - from[1], to[0] - from[0]);
    const barb = (tip: P, back: number, side: number) => at(tip, back + deg(28) * side, head);
    return build('arrow', [
      barb(from, angle, 1), from, barb(from, angle, -1), from, to,
      barb(to, angle + Math.PI, 1), to, barb(to, angle + Math.PI, -1),
    ]).points;
  }

  let [w, h] = [Math.abs(x1 - x0), Math.abs(y1 - y0)];
  // Nearly equal sides were meant to be equal: a square, a circle
  if (!exact && kind !== 'brace' && Math.abs(w - h) < Math.max(w, h) * 0.08) w = h = (w + h) / 2;
  const left = x1 < x0 ? x0 - w : x0;
  const top = y1 < y0 ? y0 - h : y0;
  const [right, bottom, cx, cy] = [left + w, top + h, left + w / 2, top + h / 2];

  if (kind === 'oval') return smooth(arc(cx, cy, w / 2, h / 2, 0, 360, 48));
  if (kind === 'rounded') {
    const r = Math.min(w, h) * 0.22;
    const corners = [
      ...arc(right - r, top + r, r, r, -90, 0, 8),
      ...arc(right - r, bottom - r, r, r, 0, 90, 8),
      ...arc(left + r, bottom - r, r, r, 90, 180, 8),
      ...arc(left + r, top + r, r, r, 180, 270, 8),
    ];
    return smooth([...corners, corners[0]]);
  }
  if (kind === 'brace') {
    // Opens towards where the drag ended
    const tip = x1 < x0 ? right : left;
    const open = x1 < x0 ? left : right;
    const [rx, ry] = [(open - cx), Math.min(w / 2, h / 4)];
    const upper: P[] = [...arc(open, top + ry, -rx, -ry, 90, 0, 8), ...arc(tip, cy - ry, rx, ry, 0, 90, 8)];
    const lower = upper.map(([x, y]): P => [x, top + bottom - y]).reverse();
    return smooth([...upper, ...lower]);
  }
  const corners: P[] =
    kind === 'diamond'
      ? [[cx, top], [right, cy], [cx, bottom], [left, cy]]
      : kind === 'triangle'
        ? [[cx, top], [right, bottom], [left, bottom]]
        : kind === 'hexagon'
          ? [[left + w / 4, top], [right - w / 4, top], [right, cy], [right - w / 4, bottom], [left + w / 4, bottom], [left, cy]]
          : kind === 'star'
            ? Array.from({ length: 10 }, (_, i): P => {
                const share = i % 2 ? 0.42 : 1;
                return [cx + (w / 2) * share * Math.sin(deg(i * 36)), cy - (h / 2) * share * Math.cos(deg(i * 36))];
              })
            : (POLYGONS[kind]?.map(([x, y]): P => [left + w * x, top + h * y]) ??
              [[left, top], [right, top], [right, bottom], [left, bottom]]);
  return closed('rectangle', corners).points;
}

/** The two ends of a real line or arrow, so each can be dragged. They are told apart by their number of points. */
export function endsOf(points: readonly number[]): { kind: 'line' | 'arrow' | 'double-arrow'; from: P; to: P } | null {
  const p = pointsOf(points);
  const same = (i: number, j: number) => p[i][0] === p[j][0] && p[i][1] === p[j][1];
  if (p.length === 2) return { kind: 'line', from: p[0], to: p[1] };
  if (p.length === 8 && same(1, 2) && same(1, 5) && same(3, 4) && same(5, 6)) return { kind: 'arrow', from: p[0], to: p[1] };
  if (p.length === 14 && same(1, 2) && same(1, 5) && same(3, 4) && same(7, 8) && same(7, 11)) {
    return { kind: 'double-arrow', from: p[1], to: p[7] };
  }
  return null;
}

export interface ShapeEdit {
  /** The strokes the shape replaces. The first one becomes the shape. */
  from: InkStroke[];
  shape: Shape;
}

/** For the "Make shape" tool: one figure drawn in several strokes, or else every stroke by itself. */
export function shapesFrom(strokes: readonly InkStroke[]): ShapeEdit[] {
  if (strokes.length > 1 && strokes.length <= 8) {
    const parts = strokes.map((s) => pointsOf(s.points));
    const chain = joinEnds(parts);
    const joined = arrowInStrokes(parts) ?? (chain && recognizePoints(chain));
    if (joined && joined.kind !== 'line') return [{ from: [...strokes], shape: joined }];
  }
  return strokes.flatMap((s) => {
    const shape = recognizeShape(s.points);
    return shape ? [{ from: [s], shape }] : [];
  });
}
