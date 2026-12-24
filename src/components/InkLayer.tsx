import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  boxAround,
  holdsPoint,
  isClosedShape,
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
import { InkText, InkTextEditor } from './InkText';
import { endsOf, readyShape, recognizeShape, shapesFrom, type Shape } from '../lib/inkShapes';
import { stretchStroke } from '../lib/inkText';
import type { WordGeometry } from '../lib/pdfWordGeometry';
import {
  addStroke,
  changeStrokes,
  clearInkSelection,
  cutStrokes,
  eraseStrokes,
  replaceWithShapes,
  selectInk,
  stopTyping,
  toggleTape,
  typeIn,
  typeInNewBox,
  useInkSelection,
  useInkTyping,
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
/** What a tap places, in ink units */
const READY_SIZE = [1500, 950] as const;
const LINE_LENGTH = 3600;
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
  /** On screen, in pixels */
  pageWidth: number;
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

export const InkLayer: React.FC<InkLayerProps> = ({ pageNumber, aspect, pageWidth, visible, input, inverted, onTapHighlight, onNotify, getWords }) => {
  const strokes = usePageInk(pageNumber);
  const [erasing, setErasing] = useState<ReadonlySet<string>>(new Set());
  const selection = useInkSelection();
  /** The one selected shape as it is being stretched. Saved once, when it is let go. */
  const [draft, setDraft] = useState<InkStroke | null>(null);
  const shown = useMemo(() => (draft ? strokes.map((s) => (s.id === draft.id ? draft : s)) : strokes), [strokes, draft]);
  const selected = useMemo(
    () => (selection?.page === pageNumber ? shown.filter((s) => selection.ids.has(s.id)) : []),
    [selection, shown, pageNumber]
  );
  const lifted = useLiftedTape();
  const typing = useInkTyping();
  const isTyping = typing?.stroke.page === pageNumber;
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
    shown.map((s) => s.tool === tool && s.nib !== 'tape' && (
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
        <div className="absolute inset-0" style={{ filter: inverted ? 'invert(1) hue-rotate(180deg)' : undefined }}>
          {shown.map((s) => s.text && !(isTyping && typing.stroke.id === s.id) && (
            <InkText
              key={s.id}
              stroke={shift && selected.includes(s) ? shiftStroke(s, shift) : s}
              pageWidth={pageWidth}
              fading={erasing.has(s.id)}
            />
          ))}
        </div>
      </div>
      {/* Above the highlighter's own surface, so a tap reaches the tape in every mode, and below the chat badges */}
      <div
        className="pointer-events-none absolute inset-0 z-[27]"
        style={{ visibility: visible ? undefined : 'hidden' }}
      >
        {shown.map((s) => s.nib === 'tape' && (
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
      {isTyping && (
        <InkTextEditor key={typing.stroke.id} typing={typing} strokes={strokes} input={input} pageWidth={pageWidth} />
      )}
      {input && (
        <InkSurface
          pageNumber={pageNumber}
          input={input}
          visible={visible}
          strokes={strokes}
          selected={selected}
          aspect={aspect}
          pageWidth={pageWidth}
          shift={shift}
          onShift={setShift}
          onDraft={setDraft}
          live={input.tool === 'marker' ? liveMarker : livePen}
          onErasing={setErasing}
          onCuts={setCuts}
          onTapHighlight={onTapHighlight}
          onNotify={onNotify}
          getWords={getWords}
          isTyping={typing !== null}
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
   * 'cut' is the partial eraser. 'tape' is a strip being pulled, 'insert' a ready-made shape and 'text' a text box.
   * 'touch' collects the strokes it passes over, for the eraser and "Make shape".
   * 'tap' is a finger that may be scrolling: it only matters if it lifts without moving */
  kind: 'draw' | 'touch' | 'tap' | 'lasso' | 'move' | 'resize' | 'cut' | 'tape' | 'insert' | 'text';
  path: LivePath;
  lastX: number;
  lastY: number;
  touched: Map<string, InkStroke>;
  erases: boolean;
  cuts: Map<string, number[][]>;
  handle: HandleId;
  /** The selected stroke as it was before a handle pulled it */
  original: InkStroke | null;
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
  pageWidth: number;
  shift: InkShift | null;
  onShift: (shift: InkShift | null) => void;
  onDraft: (stroke: InkStroke | null) => void;
  live: React.RefObject<SVGPathElement | null>;
  onErasing: (ids: ReadonlySet<string>) => void;
  onCuts: (cuts: Cuts) => void;
  onTapHighlight: InkLayerProps['onTapHighlight'];
  onNotify: InkLayerProps['onNotify'];
  getWords: InkLayerProps['getWords'];
  isTyping: boolean;
}> = ({ pageNumber, input, visible, strokes, selected, aspect, pageWidth, shift, onShift, onDraft, live, onErasing, onCuts, onTapHighlight, onNotify, getWords, isTyping }) => {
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

  const selects = input.tool === 'lasso' || input.tool === 'text' || (input.tool === 'shape' && input.shape !== 'convert');
  const box: InkBox | null = selects && !isTyping && visible && selected.length > 0 ? boxAround(selected) : null;

  const paintLive = (points: readonly number[]) => {
    const el = live.current;
    if (!el) return;
    const look = strokeLook(
      input.tool === 'lasso'
        ? { color: LASSO_COLOR, width: 14, points }
        : input.tool === 'text'
        ? { color: LASSO_COLOR, width: 14, points }
        : { color: input.color, width: input.width, points, nib: input.tool === 'fountain' ? 'fountain' : undefined }
    );
    el.setAttribute('d', look.d);
    el.setAttribute('fill', look.fill ?? 'none');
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

  const pointFor = (g: Gesture, clientX: number, clientY: number) => {
    const scale = INK_UNITS / g.box.width;
    return [(clientX - g.box.left) * scale, (clientY - g.box.top) * scale] as const;
  };

  const shapeFor = (g: Gesture, e: PointerEvent) => {
    const kind = input.shape === 'convert' ? 'box' : input.shape;
    return readyShape(kind, ...pointFor(g, g.startX, g.startY), ...pointFor(g, e.clientX, e.clientY));
  };

  /** Types in the shape or text box under this point, and says whether there was one */
  const typeAt = (x: number, y: number): boolean => {
    const hit = strokes.findLast((s) => holdsPoint(s, x, y));
    if (hit) typeIn(hit);
    return Boolean(hit);
  };

  const typeAtOrNew = (x: number, y: number) => {
    if (typeAt(x, y)) return;
    clearInkSelection();
    // Near the right edge the box starts further left, so there is room to type
    const left = Math.max(0, Math.min(x, INK_UNITS - 1500));
    const textWidth = Math.min(LINE_LENGTH, INK_UNITS - left - input.textSize);
    typeInNewBox(pageNumber, left, Math.max(0, y - input.textSize), { color: input.color, textSize: input.textSize, textWidth });
  };

  const placeShape = (points: number[]) => {
    const { color, width, fill } = input;
    const placed = addStroke({ page: pageNumber, tool: 'pen', color, width, points, fill });
    if (placed) selectInk(pageNumber, [placed]);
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
    onDraft(null);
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
        // Tape and text have no shape to make
        if (g.touched.has(s.id) || (!g.erases && (s.nib === 'tape' || s.text))) continue;
        if (touchesStroke(s, x, y, reach * scale)) g.touched.set(s.id, s);
      }
    }
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    if (g.touched.size > before) onErasing(new Set(g.touched.keys()));
  };

  /** The partial eraser. Tape and anything with text in it only come off whole. */
  const cutAlong = (g: Gesture, e: PointerEvent) => {
    const scale = INK_UNITS / g.box.width;
    const x = (clientX: number) => (clientX - g.box.left) * scale;
    const y = (clientY: number) => (clientY - g.box.top) * scale;
    const eraser = [x(g.lastX), y(g.lastY), x(e.clientX), y(e.clientY)] as const;
    const radius = input.eraserReach * scale;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    for (const s of strokes) {
      if (s.nib === 'tape' || s.text) continue;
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

  /** What a press on the selection does. The handles win where they overlap it. */
  const grabAt = (page: DOMRect, clientX: number, clientY: number): 'move' | HandleId | null => {
    if (!box) return null;
    const px = page.width / INK_UNITS;
    const [x, y] = [clientX - page.left, clientY - page.top];
    const away = (h: Handle) => Math.hypot(x - h.x, y - h.y);
    const nearest = handlesFor(selected, box, px, page.width, page.height).reduce((a, b) => (away(b) < away(a) ? b : a));
    if (away(nearest) <= HANDLE / 2) return nearest.id;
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

  /** The selected stroke with one of its handles pulled to this point. null for the corner, which resizes any selection. */
  const pulled = (g: Gesture, e: PointerEvent): InkStroke | null => {
    const { handle, original } = g;
    if (!original || handle === 'corner') return null;
    const [px, py] = pointFor(g, e.clientX, e.clientY);
    const [fromX, fromY] = pointFor(g, g.startX, g.startY);
    const pageBottom = INK_UNITS * aspect;
    if (handle === 'from' || handle === 'to') {
      const ends = endsOf(original.points);
      if (!ends) return null;
      const x = Math.min(INK_UNITS, Math.max(0, ends[handle][0] + px - fromX));
      const y = Math.min(pageBottom, Math.max(0, ends[handle][1] + py - fromY));
      const [from, to] = handle === 'from' ? [[x, y], ends.to] : [ends.from, [x, y]];
      if (Math.hypot(to[0] - from[0], to[1] - from[1]) < 100) return null;
      return { ...original, points: readyShape(ends.kind, from[0], from[1], to[0], to[1]) };
    }
    const { right, bottom } = boxAround([original]);
    return stretchStroke(
      original,
      handle === 'right' ? { right: Math.min(INK_UNITS, right + px - fromX) } : { bottom: Math.min(pageBottom, bottom + py - fromY) }
    );
  };

  const strokeAt = (g: Gesture, e: React.PointerEvent) => {
    const scale = INK_UNITS / g.box.width;
    const [x, y] = pointFor(g, e.clientX, e.clientY);
    // The one drawn last is on top
    return (
      strokes.findLast((s) => touchesStroke(s, x, y, TOUCH_REACH * 1.5 * scale)) ?? strokes.findLast((s) => holdsPoint(s, x, y))
    );
  };

  const selectTapped = (g: Gesture, e: React.PointerEvent) => {
    const hit = strokeAt(g, e);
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
    // The first press outside only finishes the text
    if (isTyping) {
      stopTyping();
      return;
    }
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
      (grabbed && (grabbed === 'move' ? 'move' : 'resize')) ??
      (e.pointerType === 'touch' && !fingerDraws
        ? 'tap'
        : erases && input.eraserCuts
          ? 'cut'
          : erases || (input.tool === 'shape' && input.shape === 'convert')
          ? 'touch'
          : input.tool === 'shape'
          ? 'insert'
          : input.tool === 'text'
          ? 'text'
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
      handle: grabbed && grabbed !== 'move' ? grabbed : 'corner',
      original: selected.length === 1 ? selected[0] : null,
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
    if (kind === 'move' || kind === 'resize' || kind === 'tape' || kind === 'insert' || kind === 'text') return;
    if (kind === 'lasso') clearInkSelection();
    addPoint(g, e.nativeEvent, true);
    // A click may be meant for a highlight, so the mouse's dot waits until it moves or lifts
    paintLive(e.pointerType === 'mouse' || kind === 'lasso' ? [] : g.path.points);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > (g.pointerType === 'touch' ? 8 : g.kind === 'move' ? 5 : 3)) g.moved = true;
    if (g.kind === 'tap') return;
    if (g.kind === 'move' || g.kind === 'resize') {
      const stroke = g.moved && g.kind === 'resize' ? pulled(g, e.nativeEvent) : null;
      if (stroke) onDraft(stroke);
      else if (g.moved && (g.kind === 'move' || g.handle === 'corner')) onShift(shiftFor(g, e.nativeEvent));
      return;
    }
    if (g.kind === 'tape') {
      if (g.moved) paintTape(g, e.nativeEvent);
      return;
    }
    if (g.kind === 'insert') {
      if (g.moved) paintLive(shapeFor(g, e.nativeEvent));
      return;
    }
    if (g.kind === 'text') {
      const box = [...pointFor(g, g.startX, g.startY), ...pointFor(g, e.clientX, g.startY)];
      if (g.moved) paintLive([box[0], box[1], 50, box[2], box[3], 50]);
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
    if (g.kind === 'text' || (tapped && g.kind === 'tap' && input.tool === 'text')) {
      const [x, y] = pointFor(g, g.startX, g.startY);
      const [endX] = pointFor(g, e.clientX, e.clientY);
      input.onStart();
      // Dragging sets how wide the text may grow
      if (g.moved && Math.abs(endX - x) > 300) {
        typeInNewBox(pageNumber, Math.max(0, Math.min(x, endX)), Math.max(0, y - input.textSize / 2), {
          color: input.color,
          textSize: input.textSize,
          textWidth: Math.abs(endX - x),
        });
      } else typeAtOrNew(x, y);
      clear();
      return;
    }
    if (g.kind === 'insert') {
      const [x, y] = pointFor(g, e.clientX, e.clientY);
      const [w, h] = READY_SIZE;
      const isDrag = Math.hypot(e.clientX - g.startX, e.clientY - g.startY) >= MIN_TAPE;
      const hit = isDrag ? undefined : strokeAt(g, e);
      const bottom = INK_UNITS * aspect;
      if (isDrag) placeShape(shapeFor(g, e.nativeEvent));
      else if (hit) selectInk(pageNumber, [hit]);
      // The first tap outside only lets go of the selection
      else if (box) clearInkSelection();
      else {
        const left = Math.max(0, Math.min(x - w / 2, INK_UNITS - w));
        const top = Math.max(0, Math.min(y - h / 2, bottom - h));
        const kind = input.shape === 'convert' ? 'box' : input.shape;
        const isFlat = kind === 'line' || kind === 'arrow' || kind === 'double-arrow';
        placeShape(isFlat ? readyShape(kind, left, y, left + w, y) : readyShape(kind, left, top, left + w, top + h));
      }
      clear();
      return;
    }
    const canOpen = g.kind === 'tap' || (g.kind === 'draw' && g.pointerType === 'mouse');
    if (tapped && canOpen && !input.locked && onTapHighlight(e.clientX, e.clientY)) {
      clear();
      return;
    }
    if (g.kind === 'move' || g.kind === 'resize') {
      if (g.moved && g.kind === 'resize' && g.handle !== 'corner') {
        const stroke = pulled(g, e.nativeEvent);
        if (stroke && g.original) changeStrokes([g.original], () => stroke);
      } else if (g.moved) {
        const last = shiftFor(g, e.nativeEvent);
        if (last) changeStrokes(selected, (s) => shiftStroke(s, last));
      } else if (g.kind === 'move' && g.original && (g.original.nib === 'text' || isClosedShape(g.original))) {
        // A tap on what is already selected types in it
        typeIn(g.original);
      }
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
      // The mouse press that follows a finger's tap would take the focus from a text box that just opened
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => e.preventDefault()}
      className={`swipe-capture-overlay absolute inset-0 z-[25] select-none ${
        input.tool === 'eraser' ? 'cursor-cell' : input.tool === 'text' ? 'cursor-text' : 'cursor-crosshair'
      }`}
      style={{ touchAction: idleTouchAction, WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
    >
      {box && <SelectionFrame box={box} selected={selected} aspect={aspect} pageWidth={pageWidth} shift={shift} />}
      <div
        ref={ringRef}
        className="pointer-events-none absolute top-0 left-0 hidden rounded-full border border-neutral-700 bg-white/40 ring-1 ring-white"
        style={{ width: input.eraserReach * 2, height: input.eraserReach * 2 }}
      />
    </div>
  );
};

type HandleId = 'corner' | 'right' | 'bottom' | 'from' | 'to';
interface Handle {
  id: HandleId;
  x: number;
  y: number;
}

/**
 * What the selection can be pulled by, in pixels on the page. The corner keeps the proportions. One shape can also be
 * stretched by its sides, and a line or arrow by its ends.
 */
function handlesFor(selected: readonly InkStroke[], box: InkBox, px: number, pageWidth: number, pageHeight: number): Handle[] {
  const within = (v: number, size: number) => Math.min(Math.max(v, HANDLE / 2), size - HANDLE / 2);
  const right = within(box.right * px + FRAME_GAP + 6, pageWidth);
  const bottom = within(box.bottom * px + FRAME_GAP + 6, pageHeight);
  const corner: Handle = { id: 'corner', x: right, y: bottom };
  const [stroke] = selected;
  if (selected.length !== 1) return [corner];
  const ends = !stroke.nib && stroke.tool === 'pen' ? endsOf(stroke.points) : null;
  if (ends) {
    return [
      { id: 'from', x: ends.from[0] * px, y: ends.from[1] * px },
      { id: 'to', x: ends.to[0] * px, y: ends.to[1] * px },
    ];
  }
  const side: Handle = { id: 'right', x: right, y: within(((box.top + box.bottom) / 2) * px, pageHeight) };
  const foot: Handle = { id: 'bottom', x: within(((box.left + box.right) / 2) * px, pageWidth), y: bottom };
  if (stroke.nib === 'text') return [corner, side];
  return stroke.nib === 'tape' || isClosedShape(stroke) ? [corner, side, foot] : [corner];
}

/** Shows what is selected. The surface under it handles the presses; this only stops fingers scrolling from here. */
const SelectionFrame: React.FC<{
  box: InkBox;
  selected: readonly InkStroke[];
  aspect: number;
  pageWidth: number;
  shift: InkShift | null;
}> = ({ box, selected, aspect, pageWidth, shift }) => {
  const px = pageWidth / INK_UNITS;
  const { dx, dy, scale } = shift ?? { dx: 0, dy: 0, scale: 1 };
  const now: InkBox = {
    left: box.left + dx,
    top: box.top + dy,
    right: box.left + dx + (box.right - box.left) * scale,
    bottom: box.top + dy + (box.bottom - box.top) * scale,
  };
  const moved = shift && selected.length === 1 ? selected.map((s) => shiftStroke(s, shift)) : selected;
  return (
    <>
      <div
        data-ink-selection
        className="absolute cursor-move rounded-md border-2 border-dashed border-[#0f766e] bg-[#0f766e]/5"
        style={{
          left: now.left * px - FRAME_GAP,
          top: now.top * px - FRAME_GAP,
          width: (now.right - now.left) * px + FRAME_GAP * 2,
          height: (now.bottom - now.top) * px + FRAME_GAP * 2,
          touchAction: 'none',
        }}
      />
      {handlesFor(moved, now, px, pageWidth, pageWidth * aspect).map(({ id, x, y }) => (
        <div
          key={id}
          data-ink-handle={id}
          className={`absolute flex items-center justify-center ${
            id === 'right' ? 'cursor-ew-resize' : id === 'bottom' ? 'cursor-ns-resize' : id === 'corner' ? 'cursor-nwse-resize' : 'cursor-grab'
          }`}
          style={{ left: x - HANDLE / 2, top: y - HANDLE / 2, width: HANDLE, height: HANDLE, touchAction: 'none' }}
        >
          <span
            className={`border-2 border-white bg-[#0f766e] shadow ${
              id === 'right' ? 'h-6 w-2.5 rounded-full' : id === 'bottom' ? 'h-2.5 w-6 rounded-full' : 'h-4 w-4 rounded-full'
            }`}
          />
        </div>
      ))}
    </>
  );
};
