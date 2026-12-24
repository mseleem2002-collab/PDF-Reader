import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  boxAround,
  cutLine,
  INK_UNITS,
  isLassoed,
  LivePath,
  shiftStroke,
  strokeLook,
  tapeBetween,
  touchesStroke,
  type InkBox,
  type InkInput,
  type InkShift,
  type InkStroke,
} from '../lib/ink';
import { recognizeShape, shapesFrom, type Shape } from '../lib/inkShapes';
import type { WordGeometry } from '../lib/pdfWordGeometry';
import {
  addStroke,
  changeStrokes,
  clearInkSelection,
  cutStrokes,
  eraseStrokes,
  replaceWithShapes,
  selectInk,
  toggleTape,
  useInkSelection,
  useLiftedTape,
  usePageInk,
} from '../lib/inkStore';

/** Only Safari on touch devices tells a Pencil touch from a finger touch */
const IS_APPLE_TOUCH = typeof Touch !== 'undefined' && 'touchType' in Touch.prototype;

const MARKER_OPACITY = 0.42;
/** How near the pen must pass to pick up a stroke, in pixels */
const TOUCH_REACH = 9;
/** A shorter drag with the tape is a tap, in pixels */
const MIN_TAPE = 12;
/** Points closer than this on screen add nothing the eye can see */
const MIN_STEP = 1.2;
/** Keeping the pen this still, for this long, asks for a shape */
const HOLD_PIXELS = 5;
const HOLD_MS = 550;
/** Moving on this far after a figure has snapped goes back to the drawing */
const UNSNAP_PIXELS = 22;
/** Space between the selected ink and its frame, in pixels */
const FRAME_GAP = 10;
/** The resize handle's touch area, in pixels */
const HANDLE = 36;
const LASSO_COLOR = '#0f766e';

const StrokePath = React.memo<{
  stroke: InkStroke;
  /** What the eraser has left of it so far */
  pieces?: number[][];
  fading: boolean;
  shift: InkShift | null;
}>(
  ({ stroke, pieces, fading, shift }) => {
    const look = useMemo(
      () => ({
        ...strokeLook(stroke),
        ...(pieces ? { d: pieces.map((points) => strokeLook({ ...stroke, points }).d).join('') } : {}),
      }),
      [stroke, pieces]
    );
    return (
      <path
        data-ink-stroke={stroke.id}
        {...look}
        opacity={fading ? 0.25 : undefined}
        transform={
          shift
            ? `translate(${shift.left + shift.dx} ${shift.top + shift.dy}) scale(${shift.scale}) translate(${-shift.left} ${-shift.top})`
            : undefined
        }
      />
    );
  }
);
StrokePath.displayName = 'StrokePath';

/** A strip of tape. While reading it is a button; while an ink tool is in use, the drawing surface handles taps. */
const Tape: React.FC<{
  stroke: InkStroke;
  aspect: number;
  lifted: boolean;
  fading: boolean;
  shift: InkShift | null;
  inverted: boolean;
  tappable: boolean;
}> = ({ stroke, aspect, lifted, fading, shift, inverted, tappable }) => {
  const press = useRef<{ id: number; x: number; y: number } | null>(null);
  const { left, top, right, bottom } = boxAround([shift ? shiftStroke(stroke, shift) : stroke]);
  const label = lifted ? 'Cover this again' : 'Lift the tape';
  return (
    <button
      type="button"
      data-ink-stroke={stroke.id}
      data-ink-tape={lifted ? 'lifted' : 'down'}
      aria-label={label}
      title={label}
      tabIndex={tappable ? 0 : -1}
      // Not onClick: the page cancels the Pencil's clicks in some highlight modes
      onPointerDown={(e) => {
        e.stopPropagation();
        press.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const from = press.current;
        press.current = null;
        if (from?.id === e.pointerId && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 10) toggleTape(stroke.id);
      }}
      onPointerCancel={() => {
        press.current = null;
      }}
      onClick={(e) => {
        e.stopPropagation();
        // From the keyboard
        if (e.detail === 0) toggleTape(stroke.id);
      }}
      className={`absolute rounded-[3px] select-none ${tappable ? 'pointer-events-auto cursor-pointer' : ''} ${
        lifted ? 'border border-dashed' : 'shadow-sm ring-1 ring-black/10'
      }`}
      style={{
        left: `${(left / INK_UNITS) * 100}%`,
        top: `${(top / (INK_UNITS * aspect)) * 100}%`,
        width: `${((right - left) / INK_UNITS) * 100}%`,
        height: `${((bottom - top) / (INK_UNITS * aspect)) * 100}%`,
        backgroundColor: lifted ? 'transparent' : stroke.color,
        borderColor: '#0f766e',
        opacity: fading ? 0.35 : undefined,
        filter: inverted ? 'invert(1) hue-rotate(180deg)' : undefined,
        WebkitTouchCallout: 'none',
      }}
    />
  );
};

interface InkLayerProps {
  pageNumber: number;
  /** Page height divided by its width */
  aspect: number;
  visible: boolean;
  input: InkInput | null;
  /** The page is shown inverted, so dark ink must turn light */
  inverted: boolean;
  /** Opens the highlight at this point on screen, and says whether there was one */
  onTapHighlight: (clientX: number, clientY: number) => boolean;
  onNotify?: (message: string) => void;
  /** The words on the page, for fitting tape to them */
  getWords: () => WordGeometry[];
}

export const InkLayer: React.FC<InkLayerProps> = ({ pageNumber, aspect, visible, input, inverted, onTapHighlight, onNotify, getWords }) => {
  const strokes = usePageInk(pageNumber);
  const [erasing, setErasing] = useState<ReadonlySet<string>>(new Set());
  const selection = useInkSelection();
  const selected = useMemo(
    () => (selection?.page === pageNumber ? strokes.filter((s) => selection.ids.has(s.id)) : []),
    [selection, strokes, pageNumber]
  );
  const lifted = useLiftedTape();
  const [cuts, setCuts] = useState<Cuts>(NO_CUTS);
  /** Where the selection is being dragged. The strokes themselves change once, when it is dropped. */
  const [shift, setShift] = useState<InkShift | null>(null);
  const livePen = useRef<SVGPathElement | null>(null);
  const liveMarker = useRef<SVGPathElement | null>(null);

  const svg = {
    viewBox: `0 0 ${INK_UNITS} ${INK_UNITS * aspect}`,
    preserveAspectRatio: 'none',
    fill: 'none',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  } as const;
  const draw = (tool: InkStroke['tool']) =>
    strokes.map((s) => s.tool === tool && s.nib !== 'tape' && (
      <StrokePath key={s.id} stroke={s} pieces={cuts.get(s.id)} fading={erasing.has(s.id)} shift={shift && selected.includes(s) ? shift : null} />
    ));

  return (
    <>
      <div
        data-ink-page={pageNumber}
        className="pointer-events-none absolute inset-0 z-[16]"
        style={{ visibility: visible ? undefined : 'hidden' }}
      >
        {/* Marker strokes are blended together, so the text under them stays readable */}
        <svg
          {...svg}
          className="absolute inset-0 h-full w-full"
          style={{ opacity: MARKER_OPACITY, mixBlendMode: inverted ? 'screen' : 'multiply' }}
        >
          {draw('marker')}
          <path ref={liveMarker} />
        </svg>
        <svg
          {...svg}
          className="absolute inset-0 h-full w-full"
          style={{ filter: inverted ? 'invert(1) hue-rotate(180deg)' : undefined }}
        >
          {draw('pen')}
          <path ref={livePen} />
        </svg>
      </div>
      {/* Above the highlighter's own surface, so a tap reaches the tape in every mode, and below the chat badges */}
      <div
        className="pointer-events-none absolute inset-0 z-[27]"
        style={{ visibility: visible ? undefined : 'hidden' }}
      >
        {strokes.map((s) => s.nib === 'tape' && (
          <Tape
            key={s.id}
            stroke={s}
            aspect={aspect}
            lifted={lifted.has(s.id)}
            fading={erasing.has(s.id)}
            shift={shift && selected.includes(s) ? shift : null}
            inverted={inverted}
            tappable={!input && visible}
          />
        ))}
      </div>
      {input && (
        <InkSurface
          pageNumber={pageNumber}
          input={input}
          visible={visible}
          strokes={strokes}
          selected={selected}
          aspect={aspect}
          shift={shift}
          onShift={setShift}
          live={input.tool === 'marker' ? liveMarker : livePen}
          onErasing={setErasing}
          onCuts={setCuts}
          onTapHighlight={onTapHighlight}
          onNotify={onNotify}
          getWords={getWords}
        />
      )}
    </>
  );
};

/** What is left of each stroke while the partial eraser is down */
type Cuts = ReadonlyMap<string, number[][]>;
const NO_CUTS: Cuts = new Map();

interface Gesture {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  startedAt: number;
  moved: boolean;
  /** The page's place on screen */
  box: DOMRect;
  /** 'move' and 'resize' act on the lasso's selection.
   * 'cut' is the partial eraser. 'tape' is a strip being pulled.
   * 'touch' collects the strokes it passes over, for the eraser and "Make shape".
   * 'tap' is a finger that may be scrolling: it only matters if it lifts without moving */
  kind: 'draw' | 'touch' | 'tap' | 'lasso' | 'move' | 'resize' | 'cut' | 'tape';
  path: LivePath;
  lastX: number;
  lastY: number;
  touched: Map<string, InkStroke>;
  erases: boolean;
  cuts: Map<string, number[][]>;
  /** For fitting tape */
  words: InkBox[];
  /** Where the pen last came to rest, and the shape its drawing became there */
  restX: number;
  restY: number;
  shape: Shape | null;
  /** The pen reports how hard it is pressed. Fingers, mice and some pens do not. */
  feelsPressure: boolean;
  /** Stands in for pressure when there is none: quick lines are thin and slow ones thick */
  guessed: number;
  pointAt: number;
}

const InkSurface: React.FC<{
  pageNumber: number;
  input: InkInput;
  visible: boolean;
  strokes: readonly InkStroke[];
  selected: readonly InkStroke[];
  aspect: number;
  shift: InkShift | null;
  onShift: (shift: InkShift | null) => void;
  live: React.RefObject<SVGPathElement | null>;
  onErasing: (ids: ReadonlySet<string>) => void;
  onCuts: (cuts: Cuts) => void;
  onTapHighlight: InkLayerProps['onTapHighlight'];
  onNotify: InkLayerProps['onNotify'];
  getWords: InkLayerProps['getWords'];
}> = ({ pageNumber, input, visible, strokes, selected, aspect, shift, onShift, live, onErasing, onCuts, onTapHighlight, onNotify, getWords }) => {
  const ringRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const holdTimer = useRef<number | undefined>(undefined);
  const { fingerDraws } = input;
  const idleTouchAction = fingerDraws ? 'pinch-zoom' : 'pan-x pan-y pinch-zoom';

  // Safari scrolls with the Pencil unless the touch itself is cancelled. Fingers keep scrolling and pinching.
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const onTouch = (e: TouchEvent) => {
      const stylus = Array.from(e.changedTouches).some(
        (t) => (t as Touch & { touchType?: string }).touchType === 'stylus'
      );
      const penDown = gestureRef.current?.pointerType === 'pen';
      const oneFinger = fingerDraws && e.type === 'touchmove' && e.touches.length === 1;
      if ((stylus || penDown || oneFinger) && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchstart', onTouch, { passive: false });
    el.addEventListener('touchmove', onTouch, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouch);
      el.removeEventListener('touchmove', onTouch);
    };
  }, [fingerDraws]);

  useEffect(() => () => window.clearTimeout(holdTimer.current), []);

  const box: InkBox | null = input.tool === 'lasso' && visible && selected.length > 0 ? boxAround(selected) : null;

  const paintLive = (points: readonly number[]) => {
    const el = live.current;
    if (!el) return;
    const look = strokeLook(
      input.tool === 'lasso'
        ? { color: LASSO_COLOR, width: 14, points }
        : { color: input.color, width: input.width, points, nib: input.tool === 'fountain' ? 'fountain' : undefined }
    );
    el.setAttribute('d', look.d);
    el.setAttribute('fill', look.fill);
    el.setAttribute('stroke', look.stroke);
    el.setAttribute('stroke-width', String(look.strokeWidth));
    el.setAttribute('stroke-dasharray', input.tool === 'lasso' ? '50 40' : 'none');
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('opacity', '1');
  };

  /** See-through while it is being pulled, so the reader can see what it will cover */
  const paintTape = (g: Gesture, e: PointerEvent) => {
    const el = live.current;
    const tape = tapeFor(g, e);
    if (!el) return;
    el.setAttribute('d', `M${tape.points[0]} ${tape.points[1]}H${tape.points[3]}`);
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', input.color);
    el.setAttribute('stroke-width', String(tape.width));
    el.setAttribute('stroke-dasharray', 'none');
    el.setAttribute('stroke-linecap', 'butt');
    el.setAttribute('opacity', '0.7');
  };

  const tapeFor = (g: Gesture, e: PointerEvent) => {
    const scale = INK_UNITS / g.box.width;
    const x = (clientX: number) => Math.min(INK_UNITS, Math.max(0, (clientX - g.box.left) * scale));
    const y = (clientY: number) => Math.min(INK_UNITS * aspect, Math.max(0, (clientY - g.box.top) * scale));
    return tapeBetween(x(g.startX), y(g.startY), x(e.clientX), y(e.clientY), g.words);
  };

  const showRing = (g: Gesture | null, e?: PointerEvent) => {
    const ring = ringRef.current;
    if (!ring) return;
    ring.style.display = g && e ? 'block' : 'none';
    if (g && e) ring.style.transform = `translate(${e.clientX - g.box.left}px, ${e.clientY - g.box.top}px) translate(-50%, -50%)`;
  };

  /** The usual pen and marker only grow at the end, so their path need not be worked out again on every move */
  const paintNext = (g: Gesture) => {
    if (input.tool === 'fountain') paintLive(g.path.points);
    else live.current?.setAttribute('d', g.path.d);
  };

  /** Starts the wait again each time the pen moves on from where it rested */
  const waitForHold = (g: Gesture, x: number, y: number) => {
    window.clearTimeout(holdTimer.current);
    g.restX = x;
    g.restY = y;
    holdTimer.current = window.setTimeout(() => {
      if (gestureRef.current !== g) return;
      g.shape = recognizeShape(g.path.points);
      if (g.shape) paintLive(g.shape.points);
    }, HOLD_MS);
  };

  const clear = () => {
    window.clearTimeout(holdTimer.current);
    gestureRef.current = null;
    live.current?.setAttribute('d', '');
    onErasing(new Set());
    onCuts(NO_CUTS);
    onShift(null);
    showRing(null);
  };

  const pressureOf = (g: Gesture, e: PointerEvent, moved: number): number => {
    if (input.tool !== 'fountain') return Math.round((e.pressure || 0.5) * 100);
    // 0 and exactly 0.5 are what browsers report when they cannot tell
    if (g.pointerType === 'pen' && e.pressure !== 0 && e.pressure !== 0.5) g.feelsPressure = true;
    if (g.feelsPressure) return Math.round(e.pressure * 100);
    const speed = moved / Math.max(1, e.timeStamp - g.pointAt);
    g.guessed += (Math.max(14, 72 - speed * 34) - g.guessed) * 0.25;
    return Math.round(g.guessed);
  };

  const addPoint = (g: Gesture, e: PointerEvent, force = false) => {
    const moved = Math.hypot(e.clientX - g.lastX, e.clientY - g.lastY);
    if (!force && moved < MIN_STEP) return;
    const pressure = pressureOf(g, e, moved);
    g.pointAt = e.timeStamp;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    const scale = INK_UNITS / g.box.width;
    g.path.add(
      Math.round((e.clientX - g.box.left) * scale),
      Math.round((e.clientY - g.box.top) * scale),
      pressure
    );
  };

  const touchAlong = (g: Gesture, e: PointerEvent) => {
    const scale = INK_UNITS / g.box.width;
    // Checked in small steps, so a quick swipe does not jump over a line
    const reach = g.erases ? input.eraserReach : TOUCH_REACH;
    const steps = Math.max(1, Math.ceil(Math.hypot(e.clientX - g.lastX, e.clientY - g.lastY) / reach));
    const before = g.touched.size;
    for (let i = 1; i <= steps; i++) {
      const x = (g.lastX + ((e.clientX - g.lastX) * i) / steps - g.box.left) * scale;
      const y = (g.lastY + ((e.clientY - g.lastY) * i) / steps - g.box.top) * scale;
      for (const s of strokes) {
        // Tape has no shape to make
        if (g.touched.has(s.id) || (!g.erases && s.nib === 'tape')) continue;
        if (touchesStroke(s, x, y, reach * scale)) g.touched.set(s.id, s);
      }
    }
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    if (g.touched.size > before) onErasing(new Set(g.touched.keys()));
  };

  /** The partial eraser. Tape is lifted off whole, because half a strip hides nothing useful. */
  const cutAlong = (g: Gesture, e: PointerEvent) => {
    const scale = INK_UNITS / g.box.width;
    const x = (clientX: number) => (clientX - g.box.left) * scale;
    const y = (clientY: number) => (clientY - g.box.top) * scale;
    const eraser = [x(g.lastX), y(g.lastY), x(e.clientX), y(e.clientY)] as const;
    const radius = input.eraserReach * scale;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    for (const s of strokes) {
      if (s.nib === 'tape') continue;
      const before = g.cuts.get(s.id) ?? [s.points];
      const box = boxAround([s]);
      if (
        Math.max(eraser[0], eraser[2]) + radius < box.left || Math.min(eraser[0], eraser[2]) - radius > box.right ||
        Math.max(eraser[1], eraser[3]) + radius < box.top || Math.min(eraser[1], eraser[3]) - radius > box.bottom
      ) continue;
      const after = before.flatMap((points) => cutLine(points, eraser, radius + s.width / 2));
      if (after.length !== before.length || after.some((points, i) => points !== before[i])) g.cuts.set(s.id, after);
    }
  };

  /** What a press on the selection does. The handle wins where the two overlap. */
  const grabAt = (page: DOMRect, clientX: number, clientY: number): 'move' | 'resize' | null => {
    if (!box) return null;
    const px = page.width / INK_UNITS;
    const [x, y] = [clientX - page.left, clientY - page.top];
    const handle = handleAt(box, px, page.width, page.height);
    if (Math.abs(x - handle.x) <= HANDLE / 2 && Math.abs(y - handle.y) <= HANDLE / 2) return 'resize';
    const inside =
      x >= box.left * px - FRAME_GAP && x <= box.right * px + FRAME_GAP &&
      y >= box.top * px - FRAME_GAP && y <= box.bottom * px + FRAME_GAP;
    return inside ? 'move' : null;
  };

  /** Keeps the selection on the page while it is dragged */
  const shiftFor = (g: Gesture, e: PointerEvent): InkShift | null => {
    if (!box) return null;
    const scale = INK_UNITS / g.box.width;
    const [dx, dy] = [(e.clientX - g.startX) * scale, (e.clientY - g.startY) * scale];
    const { left, top, right, bottom } = box;
    const pageBottom = INK_UNITS * aspect;
    if (g.kind === 'move') {
      const within = (d: number, low: number, high: number) => Math.min(Math.max(d, Math.min(low, 0)), Math.max(high, 0));
      return { dx: within(dx, -left, INK_UNITS - right), dy: within(dy, -top, pageBottom - bottom), scale: 1, left, top };
    }
    const [w, h] = [right - left, bottom - top];
    // Follows the pen along the frame's diagonal
    const wanted = 1 + (dx * w + dy * h) / (w * w + h * h);
    const most = Math.max(1, Math.min((INK_UNITS - left) / w, (pageBottom - top) / h));
    const least = Math.min(1, 120 / Math.max(w, h));
    return { dx: 0, dy: 0, scale: Math.min(Math.max(wanted, least), most), left, top };
  };

  const selectTapped = (g: Gesture, e: React.PointerEvent) => {
    const scale = INK_UNITS / g.box.width;
    const [x, y] = [(e.clientX - g.box.left) * scale, (e.clientY - g.box.top) * scale];
    // The one drawn last is on top
    const hit = strokes.findLast((s) => touchesStroke(s, x, y, TOUCH_REACH * 1.5 * scale));
    selectInk(pageNumber, hit ? [hit] : []);
  };

  /** Lifts or covers the tape at this point, and says whether there was any */
  const tapTape = (g: Gesture, e: React.PointerEvent): boolean => {
    if (!visible) return false;
    const scale = INK_UNITS / g.box.width;
    const [x, y] = [(e.clientX - g.box.left) * scale, (e.clientY - g.box.top) * scale];
    const tape = strokes.findLast((s) => s.nib === 'tape' && touchesStroke(s, x, y, 0));
    if (tape) toggleTape(tape.id);
    return Boolean(tape);
  };

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const current = gestureRef.current;
    if (current) {
      // The Pencil takes over from a resting finger. A second finger means a pinch or a scroll.
      if (current.pointerType !== 'touch') return;
      clear();
      if (e.pointerType === 'touch') return;
    }
    // Some pens report their own eraser button or tip
    const penEraser = e.pointerType === 'pen' && (e.buttons & 32) !== 0;
    const erases = input.tool === 'eraser' || penEraser;
    const page = e.currentTarget.getBoundingClientRect();
    const grabbed = erases ? null : grabAt(page, e.clientX, e.clientY);
    const kind =
      // A finger may move the selection even when fingers otherwise scroll
      grabbed ??
      (e.pointerType === 'touch' && !fingerDraws
        ? 'tap'
        : erases && input.eraserCuts
          ? 'cut'
          : erases || input.tool === 'shape'
          ? 'touch'
          : input.tool === 'tape'
          ? 'tape'
          : input.tool === 'lasso'
            ? 'lasso'
            : 'draw');
    const g: Gesture = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      startedAt: e.timeStamp,
      moved: false,
      box: page,
      kind,
      path: new LivePath(),
      lastX: e.clientX,
      lastY: e.clientY,
      touched: new Map(),
      erases,
      cuts: new Map(),
      words:
        kind === 'tape'
          ? getWords().map(({ normRect: r }) => ({
              left: r.x * INK_UNITS,
              top: r.y * INK_UNITS * aspect,
              right: (r.x + r.width) * INK_UNITS,
              bottom: (r.y + r.height) * INK_UNITS * aspect,
            }))
          : [],
      restX: e.clientX,
      restY: e.clientY,
      shape: null,
      feelsPressure: false,
      guessed: 30,
      pointAt: e.timeStamp,
    };
    gestureRef.current = g;
    if (kind === 'tap') return;
    input.onStart();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Drawing inside the page still works without capture
    }
    if (erases) showRing(g, e.nativeEvent);
    if (kind === 'touch') {
      if (visible) touchAlong(g, e.nativeEvent);
      return;
    }
    if (kind === 'cut') {
      if (visible) cutAlong(g, e.nativeEvent);
      onCuts(new Map(g.cuts));
      return;
    }
    if (kind === 'move' || kind === 'resize' || kind === 'tape') return;
    if (kind === 'lasso') clearInkSelection();
    addPoint(g, e.nativeEvent, true);
    // A click may be meant for a highlight, so the mouse's dot waits until it moves or lifts
    paintLive(e.pointerType === 'mouse' || kind === 'lasso' ? [] : g.path.points);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > (g.pointerType === 'touch' ? 8 : 3)) g.moved = true;
    if (g.kind === 'tap') return;
    if (g.kind === 'move' || g.kind === 'resize') {
      if (g.moved) onShift(shiftFor(g, e.nativeEvent));
      return;
    }
    if (g.kind === 'tape') {
      if (g.moved) paintTape(g, e.nativeEvent);
      return;
    }
    if (g.erases) showRing(g, e.nativeEvent);
    // The Pencil reports more positions than the screen draws. Using them all keeps quick curves round.
    const all = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const point of all.length > 0 ? all : [e.nativeEvent]) {
      if (g.kind === 'cut') {
        if (visible) cutAlong(g, point);
      } else if (g.kind !== 'touch') addPoint(g, point);
      else if (visible) touchAlong(g, point);
    }
    if (g.kind === 'cut') onCuts(new Map(g.cuts));
    if (g.kind === 'lasso' && g.moved) paintNext(g);
    if (g.kind !== 'draw') return;
    const fromRest = Math.hypot(e.clientX - g.restX, e.clientY - g.restY);
    if (g.shape && fromRest <= UNSNAP_PIXELS) return;
    g.shape = null;
    if (input.holdForShape && fromRest > HOLD_PIXELS) waitForHold(g, e.clientX, e.clientY);
    paintNext(g);
  };

  const finish = (g: Gesture) => {
    const touched = [...g.touched.values()];
    if (g.kind === 'cut') cutStrokes(strokes.flatMap((s) => (g.cuts.has(s.id) ? [[s, g.cuts.get(s.id)!] as const] : [])));
    else if (g.kind === 'touch' && g.erases) eraseStrokes(touched);
    else if (g.kind === 'touch' && touched.length > 0) {
      const edits = shapesFrom(touched);
      replaceWithShapes(edits);
      if (edits.length === 0) onNotify?.('That is not close enough to a shape. Try a line, arrow, circle, box, diamond or triangle.');
    } else if (g.kind === 'lasso' && visible) {
      const caught = strokes.filter((s) => isLassoed(s, g.path.points));
      selectInk(pageNumber, caught);
      if (caught.length === 0) onNotify?.('There is no ink inside that loop. The lasso picks up drawings, not the book or highlights.');
    } else if (g.kind === 'draw') {
      const { color, width } = input;
      const drawn = addStroke({
        page: pageNumber,
        tool: input.tool === 'marker' ? 'marker' : 'pen',
        ...(input.tool === 'fountain' ? { nib: 'fountain' as const } : {}),
        color,
        width,
        points: g.path.points,
      });
      // Two steps, so one undo gives back the drawing and a second removes it
      if (drawn && g.shape) replaceWithShapes([{ from: [drawn], shape: g.shape }]);
    }
    clear();
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const tapped = !g.moved && e.timeStamp - g.startedAt < 500;
    // Tape hides what is under it, so it comes before the highlights
    if (tapped && g.kind === 'tap' && tapTape(g, e)) {
      clear();
      return;
    }
    if (g.kind === 'tape') {
      if (Math.abs(e.clientX - g.startX) >= MIN_TAPE) {
        addStroke({ page: pageNumber, tool: 'marker', nib: 'tape', color: input.color, ...tapeFor(g, e.nativeEvent) });
      } else tapTape(g, e);
      clear();
      return;
    }
    const canOpen = g.kind === 'tap' || (g.kind === 'draw' && g.pointerType === 'mouse');
    if (tapped && canOpen && !input.locked && onTapHighlight(e.clientX, e.clientY)) {
      clear();
      return;
    }
    if (g.kind === 'move' || g.kind === 'resize') {
      const last = g.moved ? shiftFor(g, e.nativeEvent) : null;
      if (last) changeStrokes(selected, (s) => shiftStroke(s, last));
      clear();
      return;
    }
    if (input.tool === 'lasso' && visible && !g.moved && (g.kind === 'lasso' || tapped)) {
      selectTapped(g, e);
      clear();
      return;
    }
    if (g.kind === 'draw' && g.moved) addPoint(g, e.nativeEvent);
    finish(g);
  };

  const handleCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    // A finger was taken over by a scroll or pinch. A pen was interrupted, so keep what was written.
    if (g.pointerType === 'touch' || !g.moved || (g.kind !== 'draw' && g.kind !== 'cut')) clear();
    else finish(g);
  };

  // Pens on Windows and Android scroll unless this is set before they touch the page. On the iPad the listener
  // above does the job, and this would stop fingers scrolling while the Pencil hovers.
  const allowTouch = (e: React.PointerEvent<HTMLDivElement>, allowed: boolean) => {
    if (e.pointerType === 'pen' && !IS_APPLE_TOUCH) e.currentTarget.style.touchAction = allowed ? idleTouchAction : 'none';
  };

  return (
    <div
      ref={surfaceRef}
      data-ink-surface={pageNumber}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={handleCancel}
      onPointerEnter={(e) => allowTouch(e, false)}
      onPointerLeave={(e) => allowTouch(e, true)}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className={`swipe-capture-overlay absolute inset-0 z-[25] select-none ${
        input.tool === 'eraser' ? 'cursor-cell' : input.tool === 'shape' ? 'cursor-pointer' : 'cursor-crosshair'
      }`}
      style={{ touchAction: idleTouchAction, WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
    >
      {box && <SelectionFrame box={box} aspect={aspect} shift={shift} />}
      <div
        ref={ringRef}
        className="pointer-events-none absolute top-0 left-0 hidden rounded-full border border-neutral-700 bg-white/40 ring-1 ring-white"
        style={{ width: input.eraserReach * 2, height: input.eraserReach * 2 }}
      />
    </div>
  );
};

/** Just outside the frame's lower right corner, or as near as the page allows. In pixels on the page. */
const handleAt = (box: InkBox, px: number, pageWidth: number, pageHeight: number) => ({
  x: Math.min(box.right * px + FRAME_GAP + 6, pageWidth - HANDLE / 2),
  y: Math.min(box.bottom * px + FRAME_GAP + 6, pageHeight - HANDLE / 2),
});

/** Shows what is selected. The surface under it handles the presses; this only stops fingers scrolling from here. */
const SelectionFrame: React.FC<{ box: InkBox; aspect: number; shift: InkShift | null }> = ({ box, aspect, shift }) => {
  const { dx, dy, scale } = shift ?? { dx: 0, dy: 0, scale: 1 };
  const [w, h] = [(box.right - box.left) * scale, (box.bottom - box.top) * scale];
  const across = (v: number) => `${(v / INK_UNITS) * 100}%`;
  const down = (v: number) => `${(v / (INK_UNITS * aspect)) * 100}%`;
  const [left, top] = [box.left + dx, box.top + dy];
  return (
    <>
      <div
        data-ink-selection
        className="absolute cursor-move rounded-md border-2 border-dashed border-[#0f766e] bg-[#0f766e]/5"
        style={{
          left: `calc(${across(left)} - ${FRAME_GAP}px)`,
          top: `calc(${down(top)} - ${FRAME_GAP}px)`,
          width: `calc(${across(w)} + ${FRAME_GAP * 2}px)`,
          height: `calc(${down(h)} + ${FRAME_GAP * 2}px)`,
          touchAction: 'none',
        }}
      />
      <div
        data-ink-resize
        className="absolute flex cursor-nwse-resize items-center justify-center"
        style={{
          left: `calc(min(${across(left + w)} + ${FRAME_GAP + 6}px, 100% - ${HANDLE / 2}px) - ${HANDLE / 2}px)`,
          top: `calc(min(${down(top + h)} + ${FRAME_GAP + 6}px, 100% - ${HANDLE / 2}px) - ${HANDLE / 2}px)`,
          width: HANDLE,
          height: HANDLE,
          touchAction: 'none',
        }}
      >
        <span className="h-4 w-4 rounded-full border-2 border-white bg-[#0f766e] shadow" />
      </div>
    </>
  );
};
