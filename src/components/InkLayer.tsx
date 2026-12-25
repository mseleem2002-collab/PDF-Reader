import React, { useEffect, useMemo, useRef, useState } from 'react';
import { RotateCw } from 'lucide-react';
import {
  boxAround,
  holdsPoint,
  isClosedShape,
  lineOutside,
  isPressed,
  isSolidAt,
  cutLine,
  INK_UNITS,
  isLassoed,
  LivePath,
  shiftStroke,
  savedLook,
  straightEnd,
  strokeLook,
  tapeBetween,
  tenth,
  touchesStroke,
  turn,
  type InkBox,
  type InkInput,
  type InkShift,
  type InkStroke,
} from '../lib/ink';
import { LiveInk } from '../lib/liveInk';
import { InkText, InkTextEditor } from './InkText';
import { readyShape, recognizeShape, shapesFrom, type Shape } from '../lib/inkShapes';
import { layoutText } from '../lib/inkText';
import { frameOf, isShape, lineEnds, resizeInk, rotateInk, snapTurn, withEnds, type Frame, type Side } from '../lib/inkFrame';
import type { WordGeometry } from '../lib/pdfWordGeometry';
import {
  BOARD_PAGE,
  addStroke,
  addStrokes,
  changeStrokes,
  clearInkSelection,
  cutStrokes,
  eraseStrokes,
  isPlacingInk,
  placeInk,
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
/** About as strong as the grain of a saved pencil line */
const PENCIL_OPACITY = 0.78;
/** Holding the pencil at a slant shades up to this many times wider */
const SLANT = 2.4;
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
/** Whole ink units, or tenths when a unit is large enough on screen to be seen */
const toUnits = (v: number, scale: number) => (scale < 3 ? tenth(v) : Math.round(v));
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
        ...savedLook(stroke),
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
          shift ? `translate(${shift.dx} ${shift.dy})` : undefined
        }
      />
    );
  }
);
StrokePath.displayName = 'StrokePath';

/** A strip of tape. While reading it is a button; while an ink tool is in use, the drawing surface handles taps. */
const Tape: React.FC<{
  stroke: InkStroke;
  across: number;
  aspect: number;
  lifted: boolean;
  fading: boolean;
  shift: InkShift | null;
  inverted: boolean;
  tappable: boolean;
  /** Pixels for one ink unit, on a whiteboard */
  px?: number;
}> = ({ stroke, across, aspect, px, lifted, fading, shift, inverted, tappable }) => {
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
        ...(px
          ? { left: left * px, top: top * px, width: (right - left) * px, height: (bottom - top) * px }
          : {
              left: `${(left / across) * 100}%`,
              top: `${(top / (across * aspect)) * 100}%`,
              width: `${((right - left) / across) * 100}%`,
              height: `${((bottom - top) / (across * aspect)) * 100}%`,
            }),
        backgroundColor: lifted ? 'transparent' : stroke.color,
        borderColor: '#0f766e',
        opacity: fading ? 0.35 : undefined,
        filter: inverted ? 'invert(1) hue-rotate(180deg)' : undefined,
        WebkitTouchCallout: 'none',
      }}
    />
  );
};

interface Corner {
  x: number;
  y: number;
}
const NO_CORNER: Corner = { x: 0, y: 0 };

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
  /** Where pen and marker lines may not go, in ink units: the pictures of a note */
  avoid?: readonly InkBox[];
  /** How wide the page is, in ink units. Only whiteboards differ. `pageWidth` is then still the width of 10,000 units. */
  across?: number;
  /** The top left corner, in ink units. Only whiteboards with space added on the left or above have one that is not 0, 0. */
  corner?: Corner;
  /** The part near what is on screen, in ink units. Nothing else is painted, so a board can be zoomed far in. */
  view?: InkBox;
  /** Strokes that a picture is taking along at this moment, where they are now */
  moving?: readonly InkStroke[];
}

export const InkLayer: React.FC<InkLayerProps> = ({ pageNumber, aspect, pageWidth, visible, input, inverted, onTapHighlight, onNotify, getWords, avoid, across = INK_UNITS, corner = NO_CORNER, view, moving }) => {
  const strokes = usePageInk(pageNumber);
  const [erasing, setErasing] = useState<ReadonlySet<string>>(new Set());
  const selection = useInkSelection();
  /** The selected ink as it is being resized or turned. Saved once, when it is let go. */
  const [drafts, setDrafts] = useState<readonly InkStroke[]>([]);
  const shown = useMemo(() => {
    const byId = new Map([...(moving ?? []), ...drafts].map((s) => [s.id, s]));
    return byId.size > 0 ? strokes.map((s) => byId.get(s.id) ?? s) : strokes;
  }, [strokes, drafts, moving]);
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
  const live = useRef<SVGPathElement | null>(null);
  const canvases = useRef<HTMLDivElement | null>(null);

  const svg = {
    viewBox: view ? `${view.left} ${view.top} ${view.right - view.left} ${view.bottom - view.top}` : `0 0 ${across} ${across * aspect}`,
    preserveAspectRatio: 'none',
    fill: 'none',
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
  } as const;
  const px = pageWidth / INK_UNITS;
  const place: React.CSSProperties | undefined = view && {
    left: view.left * px, top: view.top * px, width: (view.right - view.left) * px, height: (view.bottom - view.top) * px,
  };
  const svgClass = view ? 'absolute' : 'absolute inset-0 h-full w-full';
  /** What is near enough to be seen */
  const near = useMemo(() => {
    if (!view) return shown;
    return shown.filter((s) => {
      if (selection?.ids.has(s.id)) return true;
      const box = boxAround([s]);
      return box.right >= view.left && box.left <= view.right && box.bottom >= view.top && box.top <= view.bottom;
    });
  }, [shown, view, selection]);
  const draw = (list: readonly InkStroke[]) =>
    list.map((s) => (
      <StrokePath key={s.id} stroke={s} pieces={cuts.get(s.id)} fading={erasing.has(s.id)} shift={shift && selected.includes(s) ? shift : null} />
    ));
  const markers = near.filter((s) => s.tool === 'marker' && s.nib !== 'tape');
  /** Pen ink in the order it was made. Each run ends with a stroke that holds words, so later shapes can cover them. */
  const runs = useMemo(() => {
    const all: InkStroke[][] = [[]];
    for (const s of near) {
      if (s.tool !== 'pen') continue;
      all[all.length - 1].push(s);
      if (s.text) all.push([]);
    }
    return all;
  }, [near]);

  const layers = (
    <>
      <div
        data-ink-page={pageNumber}
        className="pointer-events-none absolute inset-0 z-[16]"
        style={{ visibility: visible ? undefined : 'hidden' }}
      >
        {/* Marker strokes are blended together, so the text under them stays readable */}
        <svg
          {...svg}
          className={svgClass}
          style={{ ...place, opacity: MARKER_OPACITY, mixBlendMode: inverted ? 'screen' : 'multiply' }}
        >
          {draw(markers)}
        </svg>
        {input && (
          <div ref={canvases} data-ink-live className="absolute z-[1] size-0">
            <canvas className="absolute top-0 left-0 hidden max-w-none" />
            <canvas width={1} height={1} className="absolute top-0 left-0 max-w-none will-change-transform" />
          </div>
        )}
        {/* Light ink on a note needs an edge to be seen over a white picture */}
        <div
          className={view ? 'absolute top-0 left-0 size-0' : 'absolute inset-0'}
          style={{ filter: inverted ? `invert(1) hue-rotate(180deg)${pageNumber <= BOARD_PAGE ? ' drop-shadow(0 0 1px #000)' : ''}` : undefined }}
        >
          {runs.map((run, i) => {
            const last = run[run.length - 1];
            return (
              <React.Fragment key={i}>
                <svg {...svg} className={svgClass} style={place}>
                  {draw(run)}
                </svg>
                {last?.text && !(isTyping && typing.stroke.id === last.id) && (
                  <InkText
                    stroke={shift && selected.includes(last) ? shiftStroke(last, shift) : last}
                    pageWidth={pageWidth}
                    fading={erasing.has(last.id)}
                  />
                )}
              </React.Fragment>
            );
          })}
        </div>
        {/* Shapes, tape and the lasso's loop while they are drawn, apart from the saved ink, which would be painted again with every move */}
        {input && (
          <svg {...svg} className={svgClass} style={{ ...place, zIndex: 1, filter: inverted ? 'invert(1) hue-rotate(180deg)' : undefined }}>
            <path ref={live} />
          </svg>
        )}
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
            across={across}
            aspect={aspect}
            px={view && px}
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
          across={across}
          corner={corner}
          view={view}
          aspect={aspect}
          pageWidth={pageWidth}
          shift={shift}
          onShift={setShift}
          onDrafts={setDrafts}
          inverted={inverted}
          live={live}
          canvases={canvases}
          onErasing={setErasing}
          onCuts={setCuts}
          onTapHighlight={onTapHighlight}
          onNotify={onNotify}
          getWords={getWords}
          avoid={avoid}
          isTyping={typing !== null}
        />
      )}
    </>
  );
  // Everything on a board is placed from its 0, 0, wherever its corner is
  return view ? <div className="absolute size-0" style={{ left: -corner.x * px, top: -corner.y * px }}>{layers}</div> : layers;
};

/** 1 while the pen is upright or at a usual writing angle, more as it is laid down to shade */
function slantOf(e: PointerEvent & { altitudeAngle?: number }): number {
  const upright = e.altitudeAngle ?? Math.PI / 2 - Math.min(1.5, Math.hypot(e.tiltX, e.tiltY) * (Math.PI / 180));
  // Writing is mostly 45 to 70 degrees, shading below 35
  return 1 + (SLANT - 1) * Math.min(1, Math.max(0, (0.7 - upright) / 0.35));
}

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
   * 'stamp' and 'paste' put something where the pen lifts.
   * 'cut' is the partial eraser. 'tape' is a strip being pulled, 'insert' a ready-made shape and 'text' a text box.
   * 'touch' collects the strokes it passes over, for the eraser and "Make shape".
   * 'tap' is a finger that may be scrolling: it only matters if it lifts without moving */
  kind: 'draw' | 'touch' | 'tap' | 'lasso' | 'move' | 'resize' | 'cut' | 'tape' | 'insert' | 'text' | 'stamp' | 'paste';
  path: LivePath;
  lastX: number;
  lastY: number;
  touched: Map<string, InkStroke>;
  erases: boolean;
  cuts: Map<string, number[][]>;
  handle: HandleId;
  /** What is being moved, resized or turned, as it was before */
  originals: readonly InkStroke[];
  /** This press also selected it, so letting go without moving must not start typing */
  isNewPick: boolean;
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
  across: number;
  corner: Corner;
  view: InkBox | undefined;
  aspect: number;
  pageWidth: number;
  shift: InkShift | null;
  onShift: (shift: InkShift | null) => void;
  onDrafts: (strokes: readonly InkStroke[]) => void;
  inverted: boolean;
  live: React.RefObject<SVGPathElement | null>;
  /** Where pen and marker lines are drawn until they are saved */
  canvases: React.RefObject<HTMLDivElement | null>;
  onErasing: (ids: ReadonlySet<string>) => void;
  onCuts: (cuts: Cuts) => void;
  onTapHighlight: InkLayerProps['onTapHighlight'];
  onNotify: InkLayerProps['onNotify'];
  getWords: InkLayerProps['getWords'];
  avoid: InkLayerProps['avoid'];
  isTyping: boolean;
}> = ({ pageNumber, input, visible, strokes, selected, across, corner, view, aspect, pageWidth, shift, onShift, onDrafts, inverted, live, canvases, onErasing, onCuts, onTapHighlight, onNotify, getWords, avoid, isTyping }) => {
  const ringRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const liveInk = useRef<LiveInk | null>(null);
  const holdTimer = useRef<number | undefined>(undefined);
  const { fingerDraws } = input;
  /** The edges, in ink units */
  const edges = { left: corner.x, top: corner.y, right: corner.x + across, bottom: corner.y + across * aspect };
  const px = pageWidth / INK_UNITS;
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
  const hasFrame = selects && !isTyping && visible && selected.length > 0;

  const pressedNib = input.tool === 'fountain' || input.tool === 'pencil' ? input.tool : undefined;

  const paintLive = (points: readonly number[]) => {
    const el = live.current;
    if (!el) return;
    // On a layer of its own only while something is drawn, because that takes memory
    el.ownerSVGElement?.style.setProperty('will-change', 'transform');
    const look = strokeLook(
      input.tool === 'lasso'
        ? { color: LASSO_COLOR, width: 14, points, dash: 'dash' }
        : input.tool === 'text'
        ? { color: LASSO_COLOR, width: 14, points }
        : { ...input.look, color: input.color, width: input.width, points, nib: pressedNib }
    );
    el.setAttribute('d', look.d);
    el.setAttribute('fill', look.fill ?? 'none');
    el.setAttribute('fill-opacity', String('fillOpacity' in look ? look.fillOpacity : 1));
    el.setAttribute('stroke', look.stroke);
    el.setAttribute('stroke-width', String(look.strokeWidth));
    el.setAttribute('stroke-dasharray', input.tool === 'lasso' ? '50 40' : 'strokeDasharray' in look ? String(look.strokeDasharray) : 'none');
    el.setAttribute('stroke-linecap', 'round');
    el.setAttribute('opacity', input.tool === 'marker' ? String(MARKER_OPACITY) : '1');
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
    const scale = across / g.box.width;
    const x = (clientX: number) => Math.min(edges.right, Math.max(edges.left, (clientX - g.box.left) * scale));
    const y = (clientY: number) => Math.min(edges.bottom, Math.max(edges.top, (clientY - g.box.top) * scale));
    return tapeBetween(x(g.startX), y(g.startY), x(e.clientX), y(e.clientY), g.words);
  };

  const pointFor = (g: Gesture, clientX: number, clientY: number) => {
    const scale = across / g.box.width;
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
    const left = Math.max(edges.left, Math.min(x, edges.right - 1500));
    const textWidth = Math.min(LINE_LENGTH, edges.right - left - input.textSize);
    typeInNewBox(pageNumber, left, Math.max(edges.top, y - input.textSize), { color: input.color, textSize: input.textSize, textWidth });
  };

  const placeShape = (points: number[]) => {
    const { color, width, look, shape } = input;
    if (shape === 'convert') return;
    const placed = addStroke({ page: pageNumber, tool: 'pen', color, width, points, shape, ...look });
    if (placed) selectInk(pageNumber, [placed]);
  };

  const showRing = (g: Gesture | null, e?: PointerEvent) => {
    const ring = ringRef.current;
    if (!ring) return;
    ring.style.display = g && e ? 'block' : 'none';
    if (g && e) ring.style.transform = `translate(${e.clientX - g.box.left}px, ${e.clientY - g.box.top}px) translate(-50%, -50%)`;
  };

  /** The lasso's line only grows at the end, so its path need not be worked out again on every move */
  const paintLasso = (g: Gesture) => {
    live.current?.setAttribute('d', g.path.d);
  };

  /** Gets the canvas ready over the part of the page that is on screen */
  const startLine = (g: Gesture, seen: DOMRect) => {
    const holder = canvases.current;
    if (!holder) return;
    const around = holder.closest('[data-board-stage], [data-note-scroll]')?.getBoundingClientRect();
    const left = Math.max(seen.left, 0, around?.left ?? 0);
    const top = Math.max(seen.top, 0, around?.top ?? 0);
    const right = Math.min(seen.right, window.innerWidth, around?.right ?? Infinity);
    const bottom = Math.min(seen.bottom, window.innerHeight, around?.bottom ?? Infinity);
    // The page can be a pixel or two wider than `pageWidth`, and saved ink fills all of it. `k` is only not 1 while it is stretched.
    const own = surfaceRef.current?.offsetWidth || g.box.width;
    const k = Math.abs(own - g.box.width) < 1.5 ? 1 : own / g.box.width;
    liveInk.current ??= new LiveInk(holder);
    liveInk.current.begin({
      left: (left - g.box.left) * k, top: (top - g.box.top) * k, width: Math.max(1, right - left) * k, height: Math.max(1, bottom - top) * k,
      px: (g.box.width * k) / across, color: input.color, thickness: input.width, isEven: !pressedNib, isMarker: input.tool === 'marker',
      inverted, opacity: input.tool === 'marker' ? MARKER_OPACITY : input.tool === 'pencil' ? PENCIL_OPACITY : 1,
    });
  };

  /** Where the browser expects the pen a moment from now, so the line keeps up with it. Never saved. */
  const pointsAhead = (g: Gesture, e: PointerEvent): number[] => {
    if (g.pointerType !== 'pen') return [];
    const scale = across / g.box.width;
    const pressure = g.path.points.at(-1) ?? 50;
    return (e.getPredictedEvents?.() ?? [])
      .filter((p) => p.timeStamp - e.timeStamp <= 17 && Math.hypot(p.clientX - e.clientX, p.clientY - e.clientY) < 24)
      .flatMap((p) => [(p.clientX - g.box.left) * scale, (p.clientY - g.box.top) * scale, pressure]);
  };

  /** Starts the wait again each time the pen moves on from where it rested */
  const waitForHold = (g: Gesture, x: number, y: number) => {
    window.clearTimeout(holdTimer.current);
    g.restX = x;
    g.restY = y;
    holdTimer.current = window.setTimeout(() => {
      if (gestureRef.current !== g) return;
      g.shape = recognizeShape(g.path.points);
      if (!g.shape) return;
      liveInk.current?.hide();
      paintLive(g.shape.points);
    }, HOLD_MS);
  };

  const clear = () => {
    window.clearTimeout(holdTimer.current);
    gestureRef.current = null;
    delete surfaceRef.current?.dataset.inkBusy;
    live.current?.setAttribute('d', '');
    live.current?.ownerSVGElement?.style.removeProperty('will-change');
    liveInk.current?.end();
    onErasing(new Set());
    onCuts(NO_CUTS);
    onShift(null);
    onDrafts([]);
    showRing(null);
  };

  const pressureOf = (g: Gesture, e: PointerEvent, moved: number): number => {
    if (!isPressed(pressedNib)) return Math.round((e.pressure || 0.5) * 100);
    // 0 and exactly 0.5 are what browsers report when they cannot tell
    if (g.pointerType === 'pen' && e.pressure !== 0 && e.pressure !== 0.5) g.feelsPressure = true;
    if (g.feelsPressure) return Math.round(Math.min(220, e.pressure * 100 * (pressedNib === 'pencil' ? slantOf(e) : 1)));
    const speed = moved / Math.max(1, e.timeStamp - g.pointAt);
    g.guessed += (Math.max(14, 72 - speed * 34) - g.guessed) * 0.25;
    return Math.round(g.guessed);
  };

  /** A straight line has only two points, and is drawn again with every move */
  const straighten = (g: Gesture, e: PointerEvent) => {
    const from = g.path.points.slice(0, 3);
    const scale = across / g.box.width;
    const [x, y] = straightEnd(from[0], from[1], toUnits((e.clientX - g.box.left) * scale, scale), toUnits((e.clientY - g.box.top) * scale, scale));
    g.path = new LivePath();
    g.path.add(from[0], from[1], 50);
    g.path.add(x, y, 50);
  };

  /** A stamp is a text box, so it can be moved, resized and recoloured like one */
  const placeStamp = (g: Gesture, e: React.PointerEvent) => {
    const [x, y] = pointFor(g, e.clientX, e.clientY);
    const isLabel = input.stamp.length > 2;
    const { color, width: textSize } = input;
    const now = Date.now();
    const { id: _id, pdf: _pdf, createdAt: _createdAt, updatedAt: _updatedAt, ...stamp } = layoutText({
      id: '', pdf: '', createdAt: now, updatedAt: now, page: pageNumber, tool: 'pen', nib: 'text', width: 1,
      color, textSize: isLabel ? Math.round(textSize * 0.62) : textSize, textWidth: LINE_LENGTH, text: input.stamp, points: [0, 0, 50, 0, 0, 50],
      ...(isLabel ? { fill: color, fillOpacity: 0.16 } : {}),
    });
    const [, , , w, h] = stamp.points;
    const left = Math.round(Math.max(edges.left, Math.min(x - w / 2, edges.right - w)));
    const top = Math.round(Math.max(edges.top, Math.min(y - h / 2, edges.bottom - h)));
    addStroke({ ...stamp, points: [left, top, 50, left + w, top + h, 50] });
  };

  const addPoint = (g: Gesture, e: PointerEvent, force = false) => {
    const moved = Math.hypot(e.clientX - g.lastX, e.clientY - g.lastY);
    if (!force && moved < MIN_STEP) return;
    const pressure = pressureOf(g, e, moved);
    g.pointAt = e.timeStamp;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    const scale = across / g.box.width;
    g.path.add(
      toUnits((e.clientX - g.box.left) * scale, scale),
      toUnits((e.clientY - g.box.top) * scale, scale),
      pressure
    );
  };

  const touchAlong = (g: Gesture, e: PointerEvent) => {
    const scale = across / g.box.width;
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

  /** The partial eraser. Tape, and shapes with a fill or text, only come off whole. */
  const cutAlong = (g: Gesture, e: PointerEvent) => {
    const scale = across / g.box.width;
    const x = (clientX: number) => (clientX - g.box.left) * scale;
    const y = (clientY: number) => (clientY - g.box.top) * scale;
    const eraser = [x(g.lastX), y(g.lastY), x(e.clientX), y(e.clientY)] as const;
    const radius = input.eraserReach * scale;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    for (const s of strokes) {
      if (s.nib === 'tape' || s.text || (s.fill && isClosedShape(s))) continue;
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

  /** What a press on the selection does. The handles win where they overlap it, except well inside a small shape. */
  const grabAt = (page: DOMRect, clientX: number, clientY: number): 'move' | HandleId | null => {
    if (!hasFrame) return null;
    const px = page.width / across;
    const [x, y] = [clientX - page.left, clientY - page.top];
    const frame = frameOf(selected);
    const away = (h: Handle) => Math.hypot(x - h.x, y - h.y);
    const nearest = handlesFor(selected, frame, px, edges).reduce((a, b) => (away(b) < away(a) ? b : a));
    const [dx, dy] = turn(x - frame.x * px, y - frame.y * px, -frame.angle);
    const within = (gap: number) => Math.abs(dx) <= (frame.w / 2) * px + gap && Math.abs(dy) <= (frame.h / 2) * px + gap;
    if (away(nearest) <= (within(0) ? 12 : HANDLE / 2)) return nearest.id;
    return within(FRAME_GAP) ? 'move' : null;
  };

  /** Keeps the ink on the page while it is dragged */
  const shiftFor = (g: Gesture, e: PointerEvent): InkShift => {
    const scale = across / g.box.width;
    const { left, top, right, bottom } = boxAround(g.originals);
    const within = (d: number, low: number, high: number) => Math.min(Math.max(d, Math.min(low, 0)), Math.max(high, 0));
    return {
      dx: within((e.clientX - g.startX) * scale, edges.left - left, edges.right - right),
      dy: within((e.clientY - g.startY) * scale, edges.top - top, edges.bottom - bottom),
    };
  };

  /** The selection with one of its handles pulled to this point, which stays on the page */
  const pulled = (g: Gesture, e: PointerEvent): InkStroke[] => {
    const { handle, originals } = g;
    const [atX, atY] = pointFor(g, e.clientX, e.clientY);
    const px = Math.min(edges.right, Math.max(edges.left, atX));
    const py = Math.min(edges.bottom, Math.max(edges.top, atY));
    const [fromX, fromY] = pointFor(g, g.startX, g.startY);
    const [dx, dy] = [px - fromX, py - fromY];
    if (handle === 'rotate') {
      const { x, y, angle } = frameOf(originals);
      const bearing = (bx: number, by: number) => (Math.atan2(by - y, bx - x) * 180) / Math.PI;
      const by = bearing(px, py) - bearing(fromX, fromY);
      return rotateInk(originals, snapTurn(angle + by) - angle);
    }
    if (handle === 'from' || handle === 'to') {
      const ends = lineEnds(originals[0]);
      if (!ends) return [];
      const [x, y] = [ends[handle][0] + dx, ends[handle][1] + dy];
      const [from, to] = handle === 'from' ? [[x, y] as const, ends.to] : [ends.from, [x, y] as const];
      return Math.hypot(to[0] - from[0], to[1] - from[1]) < 100 ? [] : [withEnds(originals[0], from, to)];
    }
    return resizeInk(originals, handle, dx, dy, input.keepRatio || e.shiftKey);
  };

  const strokeNear = (page: DOMRect, clientX: number, clientY: number) => {
    const scale = across / page.width;
    const [x, y] = [(clientX - page.left) * scale, (clientY - page.top) * scale];
    // The one drawn last is on top. The inside of an empty shape only counts when nothing else is there.
    return (
      strokes.findLast((s) => isSolidAt(s, x, y, TOUCH_REACH * 1.5 * scale)) ?? strokes.findLast((s) => holdsPoint(s, x, y))
    );
  };

  /** A shape or text box that can be dragged from here without selecting it first */
  const pickUpAt = (page: DOMRect, clientX: number, clientY: number): InkStroke | null => {
    if (!selects || !visible) return null;
    const hit = strokeNear(page, clientX, clientY);
    if (!hit || !(hit.nib === 'text' || isShape(hit))) return null;
    const scale = across / page.width;
    return isSolidAt(hit, (clientX - page.left) * scale, (clientY - page.top) * scale, TOUCH_REACH * scale) ? hit : null;
  };

  const selectTapped = (g: Gesture, e: React.PointerEvent) => {
    const hit = strokeNear(g.box, e.clientX, e.clientY);
    selectInk(pageNumber, hit ? [hit] : []);
  };

  /** Lifts or covers the tape at this point, and says whether there was any */
  const tapTape = (g: Gesture, e: React.PointerEvent): boolean => {
    if (!visible) return false;
    const scale = across / g.box.width;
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
    const seen = e.currentTarget.getBoundingClientRect();
    // As if it began at 0, 0, which is what all ink is measured from
    const unit = seen.width / across;
    const page = new DOMRect(seen.left - corner.x * unit, seen.top - corner.y * unit, seen.width, seen.height);
    const onFrame = erases ? null : grabAt(page, e.clientX, e.clientY);
    // A finger that scrolls must not pick shapes up on its way
    const pickedUp = onFrame || erases || (e.pointerType === 'touch' && !fingerDraws) ? null : pickUpAt(page, e.clientX, e.clientY);
    if (pickedUp) selectInk(pageNumber, [pickedUp]);
    const grabbed = pickedUp ? 'move' : onFrame;
    const kind: Gesture['kind'] = isPlacingInk() && (e.pointerType !== 'touch' || fingerDraws) ? 'paste' :
      // A finger may move the selection even when fingers otherwise scroll
      (grabbed && (grabbed === 'move' ? 'move' : 'resize')) ??
      (e.pointerType === 'touch' && !fingerDraws
        ? 'tap'
        : erases && input.eraserCuts
          ? 'cut'
          : erases || (input.tool === 'shape' && input.shape === 'convert')
          ? 'touch'
          : input.tool === 'stamp'
          ? 'stamp'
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
      handle: grabbed && grabbed !== 'move' ? grabbed : 'se',
      originals: pickedUp ? [pickedUp] : selected,
      isNewPick: pickedUp !== null,
      words:
        kind === 'tape'
          ? getWords().map(({ normRect: r }) => ({
              left: r.x * across,
              top: r.y * across * aspect,
              right: (r.x + r.width) * across,
              bottom: (r.y + r.height) * across * aspect,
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
    // Tells a whiteboard that this press is not meant to move it
    e.currentTarget.dataset.inkBusy = '';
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
    if (kind === 'move' || kind === 'resize' || kind === 'tape' || kind === 'insert' || kind === 'text' || kind === 'stamp' || kind === 'paste') return;
    if (kind === 'lasso') clearInkSelection();
    addPoint(g, e.nativeEvent, true);
    // A click may be meant for a highlight, so the mouse's dot waits until it moves or lifts
    if (kind === 'lasso') paintLive([]);
    else {
      startLine(g, seen);
      if (e.pointerType !== 'mouse') liveInk.current?.draw(g.path.points);
    }
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > (g.pointerType === 'touch' ? 8 : g.kind === 'move' ? 5 : 3)) g.moved = true;
    if (g.kind === 'tap' || g.kind === 'stamp' || g.kind === 'paste') return;
    if (g.kind === 'move' || g.kind === 'resize') {
      if (!g.moved) return;
      if (g.kind === 'move') onShift(shiftFor(g, e.nativeEvent));
      else onDrafts(pulled(g, e.nativeEvent));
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
      } else if (g.kind === 'draw' && input.straight) straighten(g, point);
      else if (g.kind !== 'touch') addPoint(g, point);
      else if (visible) touchAlong(g, point);
    }
    if (g.kind === 'cut') onCuts(new Map(g.cuts));
    if (g.kind === 'lasso' && g.moved) paintLasso(g);
    if (g.kind !== 'draw') return;
    if (input.straight) {
      liveInk.current?.draw(g.path.points);
      return;
    }
    const fromRest = Math.hypot(e.clientX - g.restX, e.clientY - g.restY);
    if (g.shape && fromRest <= UNSNAP_PIXELS) return;
    if (g.shape) live.current?.setAttribute('d', '');
    g.shape = null;
    if (input.holdForShape && fromRest > HOLD_PIXELS) waitForHold(g, e.clientX, e.clientY);
    liveInk.current?.draw(g.path.points, pointsAhead(g, e.nativeEvent));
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
      const look = {
        page: pageNumber,
        tool: input.tool === 'marker' ? ('marker' as const) : ('pen' as const),
        ...(pressedNib ? { nib: pressedNib } : {}),
        color,
        width,
      };
      const whole = g.shape?.points ?? g.path.points;
      const pieces = avoid?.length ? lineOutside(whole, avoid) : [whole];
      if (pieces.length !== 1 || pieces[0] !== whole) {
        // It ran over a picture, so only the parts beside the picture stay
        addStrokes(pieces.map((points) => ({ ...look, points })));
        clear();
        return;
      }
      const drawn = addStroke({ ...look, points: g.path.points });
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
    if (g.kind === 'paste' || (tapped && g.kind === 'tap' && isPlacingInk())) {
      input.onStart();
      placeInk(pageNumber, ...pointFor(g, e.clientX, e.clientY), edges);
      clear();
      return;
    }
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
    if (g.kind === 'stamp' || (tapped && g.kind === 'tap' && input.tool === 'stamp')) {
      input.onStart();
      placeStamp(g, e);
      clear();
      return;
    }
    if (g.kind === 'text' || (tapped && g.kind === 'tap' && input.tool === 'text')) {
      const [x, y] = pointFor(g, g.startX, g.startY);
      const [endX] = pointFor(g, e.clientX, e.clientY);
      input.onStart();
      // Dragging sets how wide the text may grow
      if (g.moved && Math.abs(endX - x) > 300) {
        typeInNewBox(pageNumber, Math.max(edges.left, Math.min(x, endX)), Math.max(edges.top, y - input.textSize / 2), {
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
      // Zoomed in, a tap places something that fits on screen
      const fit = view ? Math.min(1, (view.right - view.left) / 4 / READY_SIZE[0]) : 1;
      const [w, h] = [READY_SIZE[0] * fit, READY_SIZE[1] * fit];
      const isDrag = Math.hypot(e.clientX - g.startX, e.clientY - g.startY) >= MIN_TAPE;
      const hit = isDrag ? undefined : strokeNear(g.box, e.clientX, e.clientY);
      if (isDrag) placeShape(shapeFor(g, e.nativeEvent));
      else if (hit) selectInk(pageNumber, [hit]);
      // The first tap outside only lets go of the selection
      else if (hasFrame) clearInkSelection();
      else {
        const left = Math.max(edges.left, Math.min(x - w / 2, edges.right - w));
        const top = Math.max(edges.top, Math.min(y - h / 2, edges.bottom - h));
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
      const [only] = g.originals;
      if (g.moved && g.kind === 'resize') {
        const after = new Map(pulled(g, e.nativeEvent).map((s) => [s.id, s]));
        if (after.size > 0) changeStrokes(g.originals, (s) => after.get(s.id) ?? s);
      } else if (g.moved) {
        const by = shiftFor(g, e.nativeEvent);
        changeStrokes(g.originals, (s) => shiftStroke(s, by));
      } else if (
        g.kind === 'move' && g.originals.length === 1 && (only.nib === 'text' || isClosedShape(only)) &&
        // A tap on what is already selected types in it. With the text tool the first tap is enough.
        (!g.isNewPick || input.tool === 'text')
      ) {
        typeIn(only);
      }
      clear();
      return;
    }
    if (input.tool === 'lasso' && visible && !g.moved && (g.kind === 'lasso' || tapped)) {
      selectTapped(g, e);
      clear();
      return;
    }
    if (g.kind === 'draw' && g.moved && input.straight) straighten(g, e.nativeEvent);
    else if (g.kind === 'draw' && g.moved) addPoint(g, e.nativeEvent);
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
      className={`swipe-capture-overlay absolute ${view ? '' : 'inset-0'} z-[25] select-none ${
        input.tool === 'eraser' ? 'cursor-cell' : input.tool === 'text' ? 'cursor-text' : 'cursor-crosshair'
      }`}
      style={{
        touchAction: idleTouchAction, WebkitTouchCallout: 'none', WebkitUserSelect: 'none',
        ...(view ? { left: edges.left * px, top: edges.top * px, width: across * px, height: across * aspect * px } : {}),
      }}
    >
      <div className="absolute size-0" style={{ left: -edges.left * px, top: -edges.top * px }}>
      {hasFrame && <SelectionFrame selected={selected} edges={edges} pageWidth={pageWidth} shift={shift} />}
      <div
        ref={ringRef}
        className="pointer-events-none absolute top-0 left-0 hidden rounded-full border border-neutral-700 bg-white/40 ring-1 ring-white"
        style={{ width: input.eraserReach * 2, height: input.eraserReach * 2 }}
      />
      </div>
    </div>
  );
};

type HandleId = Side | 'rotate' | 'from' | 'to';
interface Handle {
  id: HandleId;
  x: number;
  y: number;
}

const SIDES: ReadonlyArray<readonly [id: Side, across: number, down: number]> = [
  ['nw', -1, -1], ['n', 0, -1], ['ne', 1, -1], ['e', 1, 0], ['se', 1, 1], ['s', 0, 1], ['sw', -1, 1], ['w', -1, 0],
];
/** A side shorter than this on screen has no handle in its middle, so there is room to take hold of the shape */
const SHORT_SIDE = 64;
/** The rotation handle's distance from the frame, in pixels */
const STEM = 30;

/** What the selection can be pulled by, in pixels on the page. A line or arrow has only its two ends. */
function handlesFor(selected: readonly InkStroke[], frame: Frame, px: number, edges: InkBox): Handle[] {
  const [only] = selected;
  const ends = selected.length === 1 ? lineEnds(only) : null;
  if (ends) {
    return [
      { id: 'from', x: ends.from[0] * px, y: ends.from[1] * px },
      { id: 'to', x: ends.to[0] * px, y: ends.to[1] * px },
    ];
  }
  const within = (v: number, from: number, to: number) => Math.min(Math.max(v, from * px + 10), to * px - 10);
  const [halfW, halfH] = [(frame.w / 2) * px + FRAME_GAP, (frame.h / 2) * px + FRAME_GAP];
  const at = (id: HandleId, dx: number, dy: number): Handle => {
    const [x, y] = turn(dx, dy, frame.angle);
    return { id, x: within(frame.x * px + x, edges.left, edges.right), y: within(frame.y * px + y, edges.top, edges.bottom) };
  };
  const isText = selected.length === 1 && only.nib === 'text';
  const handles = SIDES.filter(([, across, down]) => {
    if (across && down) return true;
    // A text box is as tall as its words
    if (isText) return across !== 0;
    return (across ? halfH : halfW) * 2 >= SHORT_SIDE;
  }).map(([id, across, down]) => at(id, across * halfW, down * halfH));
  if (selected.every((s) => s.nib === 'tape')) return handles;
  // Above the shape, or below it at the top of the page
  const [, topY] = turn(0, -halfH - STEM, frame.angle);
  const above = (frame.y - edges.top) * px + topY > 12;
  return [...handles, at('rotate', 0, (above ? -1 : 1) * (halfH + STEM))];
}

/** Shows what is selected. The surface under it handles the presses; this only stops fingers scrolling from here. */
const SelectionFrame: React.FC<{
  selected: readonly InkStroke[];
  edges: InkBox;
  pageWidth: number;
  shift: InkShift | null;
}> = ({ selected, edges, pageWidth, shift }) => {
  const px = pageWidth / INK_UNITS;
  const moved = shift ? selected.map((s) => shiftStroke(s, shift)) : selected;
  const frame = frameOf(moved);
  const handles = handlesFor(moved, frame, px, edges);
  const cursors = ['cursor-ew-resize', 'cursor-nwse-resize', 'cursor-ns-resize', 'cursor-nesw-resize'];
  const cursorFor = (id: HandleId) => {
    const side = SIDES.find(([name]) => name === id);
    if (!side) return 'cursor-grab';
    const direction = Math.round((Math.atan2(side[2], side[1]) * 180) / Math.PI / 45 + frame.angle / 45);
    return cursors[((direction % 4) + 4) % 4];
  };
  return (
    <>
      <div
        data-ink-selection
        className="absolute cursor-move border border-dashed border-[#0f766e]"
        style={{
          left: (frame.x - frame.w / 2) * px - FRAME_GAP,
          top: (frame.y - frame.h / 2) * px - FRAME_GAP,
          width: frame.w * px + FRAME_GAP * 2,
          height: frame.h * px + FRAME_GAP * 2,
          transform: `rotate(${frame.angle}deg)`,
          touchAction: 'none',
        }}
      />
      {handles.map(({ id, x, y }) => (
        <div
          key={id}
          data-ink-handle={id}
          className={`absolute flex items-center justify-center ${cursorFor(id)}`}
          style={{ left: x - HANDLE / 2, top: y - HANDLE / 2, width: HANDLE, height: HANDLE, touchAction: 'none' }}
        >
          {id === 'rotate' ? (
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0f766e] text-white shadow ring-2 ring-white">
              <RotateCw className="h-3.5 w-3.5" />
            </span>
          ) : (
            <span className="h-3.5 w-3.5 rounded-full border-2 border-[#0f766e] bg-white shadow" />
          )}
        </div>
      ))}
    </>
  );
};
