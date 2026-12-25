import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { BoardArea } from '../lib/boards';
import type { InkBox } from '../lib/ink';
import { blurActiveInput } from '../lib/device';
import { useInkTyping } from '../lib/inkStore';

/** Around the whole board when it is not zoomed, in pixels */
const PAD = 10;
export const MOST_ZOOM = 30;
/** While zooming, the ink is only stretched, up to this much. Then it is drawn anew, which takes a moment. */
const MOST_STRETCH = 4;
/** The mouse wheel and trackpad do not say when a zoom ends */
const WHEEL_MS = 180;
/** A finger that moves less than this is tapping */
const SLACK = 8;
/** A palm often lands just before or after the Pencil */
const PALM_MS = 450;

interface Camera {
  /** Pixels for one ink unit. null fits the whole board, also when the window changes. */
  scale: number | null;
  /** What lies in the middle of the window, in ink units */
  x: number;
  y: number;
  /** While two fingers zoom, the ink keeps this scale and is only stretched */
  drawn?: number;
  /** What is painted during that time */
  near?: InkBox;
}

const START: Camera = { scale: null, x: 0, y: 0 };

type Area = BoardArea;

function place(cam: Camera, width: number, height: number, { x, y, w, h }: Area) {
  const fit = Math.max(1e-5, Math.min((width - 2 * PAD) / w, (height - 2 * PAD) / h));
  const scale = Math.min(fit * MOST_ZOOM, Math.max(fit, cam.scale ?? fit));
  const along = (room: number, length: number, middle: number) =>
    length + 2 * PAD <= room ? (room - length) / 2 : Math.min(PAD, Math.max(room - PAD - length, room / 2 - middle * scale));
  return { fit, scale, left: along(width, w * scale, cam.x - x), top: along(height, h * scale, cam.y - y) };
}

/** What is on screen, in ink units */
const seenAt = (at: ReturnType<typeof place>, { width, height }: { width: number; height: number }, { x, y }: Area): InkBox => ({
  left: x - at.left / at.scale, top: y - at.top / at.scale, right: x + (width - at.left) / at.scale, bottom: y + (height - at.top) / at.scale,
});

/** Half a window more on every side, in steps, so a small move paints nothing new */
function nearTo(seen: InkBox, { width, height }: { width: number; height: number }, scale: number, { x, y, w, h }: Area): InkBox {
  const [stepX, stepY] = [Math.max(1, width / scale / 2), Math.max(1, height / scale / 2)];
  const left = Math.max(x, Math.round((Math.floor(seen.left / stepX) - 1) * stepX));
  const top = Math.max(y, Math.round((Math.floor(seen.top / stepY) - 1) * stepY));
  const right = Math.min(x + w, Math.round((Math.ceil(seen.right / stepX) + 1) * stepX));
  const bottom = Math.min(y + h, Math.round((Math.ceil(seen.bottom / stepY) + 1) * stepY));
  return { left, top, right: Math.max(right, left + 1), bottom: Math.max(bottom, top + 1) };
}

/** Whether all of the board that is on screen has been painted */
const isCovered = (seen: InkBox, near: InkBox, { x, y, w, h }: Area) =>
  Math.max(seen.left, x) >= near.left - 1 && Math.max(seen.top, y) >= near.top - 1 &&
  Math.min(seen.right, x + w) <= near.right + 1 && Math.min(seen.bottom, y + h) <= near.bottom + 1;

/** Moves and zooms a whiteboard: fingers, mouse wheel, trackpad and the buttons. The Pencil only draws. */
export function useBoardView(board: Area, drawing: { fingerDraws: boolean } | null) {
  const stage = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [cam, setCam] = useState(START);
  const at = place(cam, size.width, size.height, board);

  /** Several moves can come before the screen is drawn again, so the newest place is kept here too */
  const latest = useRef({ cam, size, board });
  useLayoutEffect(() => {
    latest.current = { cam, size, board };
  });
  const isTyping = useInkTyping() !== null;
  const mode = useRef({ drawing, isTyping });
  useEffect(() => {
    mode.current = { drawing, isTyping };
  });

  /** Zooms by `by` around a point of the window, which also moves by dx, dy */
  const move = useCallback((by: number, px: number, py: number, dx: number, dy: number, isPinching = false) => {
    const { cam: from, size: { width, height }, board: area } = latest.current;
    const old = place(from, width, height, area);
    const scale = Math.min(old.fit * MOST_ZOOM, Math.max(old.fit, old.scale * by));
    const left = px - ((px - old.left) * scale) / old.scale + dx;
    const top = py - ((py - old.top) * scale) / old.scale + dy;
    const wanted: Camera = { scale: scale <= old.fit * 1.001 ? null : scale, x: area.x + (width / 2 - left) / scale, y: area.y + (height / 2 - top) / scale };
    // Kept inside the board, so pushing against an edge does not have to be undone first
    const now = place(wanted, width, height, area);
    const next: Camera = { ...wanted, x: area.x + (width / 2 - now.left) / now.scale, y: area.y + (height / 2 - now.top) / now.scale };
    if (isPinching) {
      const seen = seenAt(now, latest.current.size, area);
      const drawn = from.drawn ?? old.scale;
      const near = from.near ?? nearTo(seenAt(old, latest.current.size, area), latest.current.size, drawn, area);
      const isFine = now.scale / drawn <= MOST_STRETCH && isCovered(seen, near, area);
      next.drawn = isFine ? drawn : now.scale;
      next.near = isFine ? near : nearTo(seen, latest.current.size, now.scale, area);
    }
    latest.current.cam = next;
    setCam(next);
  }, []);
  const show = useCallback((x: number, y: number) => {
    const next = { ...latest.current.cam, x, y };
    latest.current.cam = next;
    setCam(next);
  }, []);
  const fitAll = useCallback(() => {
    latest.current.cam = START;
    setCam(START);
  }, []);
  const zoomBy = (by: number) => move(by, size.width / 2, size.height / 2, 0, 0);

  useLayoutEffect(() => {
    const el = stage.current!;
    const measure = () => {
      const next = { width: el.clientWidth, height: el.clientHeight };
      const { size: before, cam: from, board: area } = latest.current;
      if (next.width === before.width && next.height === before.height) return;
      // The keyboard makes the window lower. What is being typed must keep its size, and stay in view.
      if (mode.current.isTyping && from.scale === null) setCam({ ...from, scale: place(from, before.width, before.height, area).scale });
      setSize(next);
      if (mode.current.isTyping) window.requestAnimationFrame(() => el.querySelector('[data-ink-typing]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = stage.current!;
    const down = new Map<number, { x: number; y: number }>();
    let moved = false;
    let pens = 0;
    let penAt = -Infinity;
    let isPinching = false;
    let wheelEnd: number | undefined;
    const box = () => el.getBoundingClientRect();
    const middle = ([a, b]: { x: number; y: number }[]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, apart: Math.hypot(a.x - b.x, a.y - b.y) || 1 });

    const onDown = (e: PointerEvent) => {
      if (e.target instanceof HTMLTextAreaElement) return;
      if (!el.contains(document.activeElement)) blurActiveInput();
      const { drawing: input } = mode.current;
      if (e.pointerType === 'pen') {
        pens = 1;
        penAt = e.timeStamp;
        down.clear();
      }
      if (e.pointerType === 'touch' ? pens > 0 || e.timeStamp - penAt < PALM_MS : input !== null || e.button !== 0) return;
      if (down.size === 0) moved = false;
      if (down.size < 2) down.set(e.pointerId, { x: e.clientX, y: e.clientY });
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType === 'pen') penAt = e.timeStamp;
      const from = down.get(e.pointerId);
      if (!from) return;
      const to = { x: e.clientX, y: e.clientY };
      if (down.size === 1) {
        // One finger may be drawing, or moving what the lasso picked up
        if (el.querySelector('[data-ink-busy]') || (e.pointerType === 'touch' && mode.current.drawing?.fingerDraws)) return;
        if (!moved && Math.hypot(to.x - from.x, to.y - from.y) < SLACK) return;
        moved = true;
        down.set(e.pointerId, to);
        move(1, 0, 0, to.x - from.x, to.y - from.y);
        return;
      }
      const before = middle([...down.values()]);
      down.set(e.pointerId, to);
      const after = middle([...down.values()]);
      moved = isPinching = true;
      const { left, top } = box();
      move(after.apart / before.apart, before.x - left, before.y - top, after.x - before.x, after.y - before.y, true);
    };
    const onUp = (e: PointerEvent) => {
      if (e.pointerType === 'pen') {
        pens = 0;
        penAt = e.timeStamp;
      }
      if (!down.delete(e.pointerId) || !isPinching) return;
      isPinching = false;
      move(1, 0, 0, 0, 0);
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const { left, top } = box();
      const unit = e.deltaMode === 1 ? 16 : 1;
      if (e.ctrlKey || e.metaKey) {
        move(Math.exp(-e.deltaY * unit * 0.008), e.clientX - left, e.clientY - top, 0, 0, true);
        window.clearTimeout(wheelEnd);
        wheelEnd = window.setTimeout(() => move(1, 0, 0, 0, 0), WHEEL_MS);
      }
      else if (e.shiftKey && !e.deltaX) move(1, 0, 0, -e.deltaY * unit, 0);
      else move(1, 0, 0, -e.deltaX * unit, -e.deltaY * unit);
    };
    // Safari would scroll or zoom the whole app
    const hold = (e: Event) => {
      if (e.cancelable && !(e.target instanceof HTMLTextAreaElement)) e.preventDefault();
    };
    // The browser scrolls a field that is typed in into view. The board takes that over as a move of its own.
    const onScroll = () => {
      const { scrollLeft, scrollTop } = el;
      if (!scrollLeft && !scrollTop) return;
      el.scrollLeft = el.scrollTop = 0;
      move(1, 0, 0, -scrollLeft, -scrollTop);
    };
    el.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointermove', onMove, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchmove', hold, { passive: false });
    el.addEventListener('gesturestart', hold);
    el.addEventListener('scroll', onScroll);
    return () => {
      window.clearTimeout(wheelEnd);
      el.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointermove', onMove, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchmove', hold);
      el.removeEventListener('gesturestart', hold);
      el.removeEventListener('scroll', onScroll);
    };
  }, [move]);

  const drawn = cam.drawn ?? at.scale;
  const seen = seenAt(at, size, board);
  const painted = cam.near ?? nearTo(seen, size, drawn, board);
  // The same object while nothing changes, so the ink is not gone through again
  const [near, setNear] = useState(painted);
  const isSame = near.left === painted.left && near.top === painted.top && near.right === painted.right && near.bottom === painted.bottom;
  if (!isSame) setNear(painted);

  return {
    stage, near: isSame ? near : painted, drawn, seen, show, fitAll, zoomBy,
    isReady: size.width > 0,
    zoom: at.scale / at.fit,
    /** Pixels for one ink unit */
    scale: at.scale,
    /** Stays the same while two fingers zoom */
    drawnZoom: drawn / at.fit,
    transform: `translate(${Math.round(at.left)}px, ${Math.round(at.top)}px)${drawn === at.scale ? '' : ` scale(${at.scale / drawn})`}`,
  };
}
