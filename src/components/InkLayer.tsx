import React, { useEffect, useRef, useState } from 'react';
import { INK_UNITS, LivePath, strokePath, touchesStroke, type InkInput, type InkStroke } from '../lib/ink';
import { addStroke, eraseStrokes, usePageInk } from '../lib/inkStore';

/** Only Safari on touch devices tells a Pencil touch from a finger touch */
const IS_APPLE_TOUCH = typeof Touch !== 'undefined' && 'touchType' in Touch.prototype;

const MARKER_OPACITY = 0.42;
/** Eraser size on screen, in pixels from its centre */
const ERASER_REACH = 9;
/** Points closer than this on screen add nothing the eye can see */
const MIN_STEP = 1.2;

const StrokePath = React.memo<{ stroke: InkStroke; fading: boolean }>(({ stroke, fading }) => (
  <path
    data-ink-stroke={stroke.id}
    d={strokePath(stroke.points)}
    stroke={stroke.color}
    strokeWidth={stroke.width}
    opacity={fading ? 0.25 : undefined}
  />
));
StrokePath.displayName = 'StrokePath';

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
}

export const InkLayer: React.FC<InkLayerProps> = ({ pageNumber, aspect, visible, input, inverted, onTapHighlight }) => {
  const strokes = usePageInk(pageNumber);
  const [erasing, setErasing] = useState<ReadonlySet<string>>(new Set());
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
    strokes.map((s) => s.tool === tool && <StrokePath key={s.id} stroke={s} fading={erasing.has(s.id)} />);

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
      {input && (
        <InkSurface
          pageNumber={pageNumber}
          input={input}
          visible={visible}
          strokes={strokes}
          live={input.tool === 'marker' ? liveMarker : livePen}
          onErasing={setErasing}
          onTapHighlight={onTapHighlight}
        />
      )}
    </>
  );
};

interface Gesture {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  startedAt: number;
  moved: boolean;
  /** The page's place on screen */
  box: DOMRect;
  /** 'tap' is a finger that may be scrolling: it only matters if it lifts without moving */
  kind: 'draw' | 'erase' | 'tap';
  path: LivePath;
  lastX: number;
  lastY: number;
  erased: Map<string, InkStroke>;
}

const InkSurface: React.FC<{
  pageNumber: number;
  input: InkInput;
  visible: boolean;
  strokes: readonly InkStroke[];
  live: React.RefObject<SVGPathElement | null>;
  onErasing: (ids: ReadonlySet<string>) => void;
  onTapHighlight: InkLayerProps['onTapHighlight'];
}> = ({ pageNumber, input, visible, strokes, live, onErasing, onTapHighlight }) => {
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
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

  const clear = () => {
    gestureRef.current = null;
    live.current?.setAttribute('d', '');
    onErasing(new Set());
  };

  const addPoint = (g: Gesture, e: PointerEvent, force = false) => {
    if (!force && Math.hypot(e.clientX - g.lastX, e.clientY - g.lastY) < MIN_STEP) return;
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    const scale = INK_UNITS / g.box.width;
    g.path.add(
      Math.round((e.clientX - g.box.left) * scale),
      Math.round((e.clientY - g.box.top) * scale),
      Math.round((e.pressure || 0.5) * 100)
    );
  };

  const eraseAlong = (g: Gesture, e: PointerEvent) => {
    const scale = INK_UNITS / g.box.width;
    // Checked in small steps, so a quick swipe does not jump over a line
    const steps = Math.max(1, Math.ceil(Math.hypot(e.clientX - g.lastX, e.clientY - g.lastY) / ERASER_REACH));
    const before = g.erased.size;
    for (let i = 1; i <= steps; i++) {
      const x = (g.lastX + ((e.clientX - g.lastX) * i) / steps - g.box.left) * scale;
      const y = (g.lastY + ((e.clientY - g.lastY) * i) / steps - g.box.top) * scale;
      for (const s of strokes) if (!g.erased.has(s.id) && touchesStroke(s, x, y, ERASER_REACH * scale)) g.erased.set(s.id, s);
    }
    g.lastX = e.clientX;
    g.lastY = e.clientY;
    if (g.erased.size > before) onErasing(new Set(g.erased.keys()));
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
    const kind = e.pointerType === 'touch' && !fingerDraws ? 'tap' : input.tool === 'eraser' || penEraser ? 'erase' : 'draw';
    const g: Gesture = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      startedAt: e.timeStamp,
      moved: false,
      box: e.currentTarget.getBoundingClientRect(),
      kind,
      path: new LivePath(),
      lastX: e.clientX,
      lastY: e.clientY,
      erased: new Map(),
    };
    gestureRef.current = g;
    if (kind === 'tap') return;
    input.onStart();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Drawing inside the page still works without capture
    }
    if (kind === 'erase') {
      if (visible) eraseAlong(g, e.nativeEvent);
      return;
    }
    live.current?.setAttribute('stroke', input.color);
    live.current?.setAttribute('stroke-width', String(input.width));
    addPoint(g, e.nativeEvent, true);
    // A click may be meant for a highlight, so the mouse's dot waits until it moves or lifts
    if (e.pointerType !== 'mouse') live.current?.setAttribute('d', g.path.d);
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - g.startX, e.clientY - g.startY) > (g.pointerType === 'touch' ? 8 : 3)) g.moved = true;
    if (g.kind === 'tap') return;
    // The Pencil reports more positions than the screen draws. Using them all keeps quick curves round.
    const all = e.nativeEvent.getCoalescedEvents?.() ?? [];
    for (const point of all.length > 0 ? all : [e.nativeEvent]) {
      if (g.kind === 'draw') addPoint(g, point);
      else if (visible) eraseAlong(g, point);
    }
    if (g.kind === 'draw') live.current?.setAttribute('d', g.path.d);
  };

  const finish = (g: Gesture) => {
    if (g.kind === 'erase') eraseStrokes([...g.erased.values()]);
    else if (g.kind === 'draw' && input.tool !== 'eraser') {
      addStroke({ page: pageNumber, tool: input.tool, color: input.color, width: input.width, points: g.path.points });
    }
    clear();
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    const tapped = !g.moved && e.timeStamp - g.startedAt < 500;
    const canOpen = g.kind === 'tap' || (g.kind === 'draw' && g.pointerType === 'mouse');
    if (tapped && canOpen && !input.locked && onTapHighlight(e.clientX, e.clientY)) {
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
    if (g.pointerType === 'touch' || !g.moved) clear();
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
        input.tool === 'eraser' ? 'cursor-cell' : 'cursor-crosshair'
      }`}
      style={{ touchAction: idleTouchAction, WebkitTouchCallout: 'none', WebkitUserSelect: 'none' }}
    />
  );
};
