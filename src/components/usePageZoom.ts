import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

export const MIN_SCALE = 0.4;
export const MAX_SCALE = 5;
/** One press of + or - */
export const ZOOM_FACTOR = 1.15;
/** A palm often lands just before or after the Pencil */
const PALM_MS = 450;
/** The mouse wheel and trackpad do not say when a zoom ends */
const WHEEL_MS = 160;
/** How long a zoom may take to be laid out */
const SPOT_MS = 2000;
/** How fast a two-finger scroll slows down after letting go, for each millisecond */
const GLIDE = 0.996;

export const clampScale = (scale: number) => Number(Math.max(MIN_SCALE, Math.min(MAX_SCALE, scale)).toFixed(3));

/** The spot of the book that must stay where it is on screen while the size changes */
interface Spot {
  page: HTMLElement;
  /** Parts of that page's width and height */
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  /** When it was noted */
  at: number;
}

function spotAt(content: HTMLElement, clientX: number, clientY: number, toX = clientX, toY = clientY): Spot | null {
  let best: { page: HTMLElement; box: DOMRect; away: number } | null = null;
  for (const page of content.querySelectorAll<HTMLElement>(':not([data-row-away]) > [data-page-number]')) {
    const box = page.getBoundingClientRect();
    const away = Math.hypot(
      Math.max(box.left - clientX, 0, clientX - box.right),
      Math.max(box.top - clientY, 0, clientY - box.bottom)
    );
    if (!best || away < best.away) best = { page, box, away };
  }
  if (!best) return null;
  const { page, box } = best;
  return { page, x: (clientX - box.left) / box.width, y: (clientY - box.top) / box.height, clientX: toX, clientY: toY, at: performance.now() };
}

/**
 * Zooms the book itself with two fingers, a trackpad or Ctrl and the mouse wheel. Without this Safari magnifies the
 * whole app, and the toolbar leaves the screen. While the fingers move, the pages are only stretched. They are drawn
 * sharply once, at the end.
 */
export function usePageZoom(scale: number, onZoom: (scale: number) => void) {
  /** What scrolls, and what is in it */
  const container = useRef<HTMLDivElement | null>(null);
  const content = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ scale, onZoom });
  const kept = useRef<Spot | null>(null);
  useLayoutEffect(() => {
    latest.current = { scale, onZoom };
  });

  /** Call after the pages have their new size. Says whether the place was kept. */
  const keepPlace = useCallback((): boolean => {
    // One left over from a zoom that changed nothing would lead back to an old place
    const spot = kept.current && performance.now() - kept.current.at < SPOT_MS ? kept.current : null;
    const el = container.current;
    kept.current = null;
    if (content.current) content.current.style.transform = '';
    if (!spot || !el || !spot.page.isConnected) return false;
    const box = spot.page.getBoundingClientRect();
    el.scrollLeft += box.left + spot.x * box.width - spot.clientX;
    el.scrollTop += box.top + spot.y * box.height - spot.clientY;
    return true;
  }, []);

  /** Zooms around the middle of the window */
  const zoomTo = useCallback((next: number) => {
    const wanted = clampScale(next);
    if (!container.current || !content.current || wanted === latest.current.scale) return;
    const box = container.current.getBoundingClientRect();
    kept.current = spotAt(content.current, box.left + box.width / 2, box.top + box.height / 2);
    latest.current.onZoom(wanted);
  }, []);

  /**
   * While the edge beside the book is dragged, the pages are only stretched to the size they will have. Giving all
   * pages their new size at every move makes Safari show an empty book.
   */
  const stretchTo = useCallback((next: number) => {
    const el = container.current;
    const inner = content.current;
    if (!el || !inner) return;
    inner.style.transform = '';
    const by = next / latest.current.scale;
    const room = el.getBoundingClientRect();
    const box = inner.getBoundingClientRect();
    const middle = room.left + el.clientWidth / 2;
    inner.style.transformOrigin = '0 0';
    // The line at the top of the window stays where it is
    inner.style.transform = `translate(${middle - box.left - (box.width / 2) * by}px, ${(room.top - box.top) * (1 - by)}px) scale(${by})`;
  }, []);

  /** The drag is over. True if the pages will now get another size, and so keep their stretch until then. */
  const endStretch = useCallback((next: number): boolean => {
    const el = container.current;
    const inner = content.current;
    if (!el || !inner) return false;
    const stretch = inner.style.transform;
    inner.style.transform = '';
    if (Math.abs(next - latest.current.scale) < 1e-6) return false;
    const room = el.getBoundingClientRect();
    const box = inner.getBoundingClientRect();
    kept.current = spotAt(inner, box.left + box.width / 2, room.top, room.left + el.clientWidth / 2, room.top);
    inner.style.transform = stretch;
    return true;
  }, []);

  useEffect(() => {
    const el = container.current;
    const inner = content.current;
    if (!el || !inner) return;

    /** Two fingers, or a run of wheel steps */
    let live: { startX: number; startY: number; left: number; top: number; x: number; y: number; by: number } | null = null;
    let apart = 1;
    let speed = { x: 0, y: 0, at: 0 };
    let glide = 0;
    let wheelEnd: number | undefined;
    let penAt = -Infinity;
    let isPenDown = false;
    /** Fingers that a tool on the page may be following */
    const fingers = new Map<number, EventTarget | null>();

    const start = (x: number, y: number) => {
      const box = inner.getBoundingClientRect();
      live = { startX: x, startY: y, left: box.left, top: box.top, x, y, by: 1 };
      inner.style.transformOrigin = '0 0';
      inner.style.willChange = 'transform';
    };
    const show = (x: number, y: number, by: number) => {
      if (!live) return;
      const { scale: from } = latest.current;
      live.by = Math.max(MIN_SCALE, Math.min(MAX_SCALE, from * by)) / from;
      live.x = x;
      live.y = y;
      const dx = x - live.left - (live.startX - live.left) * live.by;
      const dy = y - live.top - (live.startY - live.top) * live.by;
      inner.style.transform = `translate(${dx}px, ${dy}px) scale(${live.by})`;
    };
    const end = () => {
      if (!live) return;
      const { startX, startY, x, y, by } = live;
      live = null;
      inner.style.willChange = '';
      const next = clampScale(latest.current.scale * by);
      // Measured on the pages as they lie, without the stretch
      inner.style.transform = '';
      kept.current = spotAt(inner, startX, startY, x, y);
      if (Math.abs(by - 1) < 0.015 || next === latest.current.scale) {
        keepPlace();
        return;
      }
      // Until the pages have their new size, the stretched ones stay on screen
      const box = inner.getBoundingClientRect();
      inner.style.transform = `translate(${x - box.left - (startX - box.left) * by}px, ${y - box.top - (startY - box.top) * by}px) scale(${by})`;
      latest.current.onZoom(next);
    };

    const middle = (touches: TouchList) => {
      const [a, b] = [touches[0], touches[1]];
      return {
        x: (a.clientX + b.clientX) / 2,
        y: (a.clientY + b.clientY) / 2,
        apart: Math.max(20, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)),
      };
    };
    const isPencil = (touches: TouchList) =>
      Array.from(touches).some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus');
    const stopGlide = () => {
      if (glide) cancelAnimationFrame(glide);
      glide = 0;
    };

    const onTouchStart = (e: TouchEvent) => {
      stopGlide();
      if (isPenDown || isPencil(e.touches)) {
        end();
        return;
      }
      if (e.targetTouches.length !== e.touches.length && !Array.from(e.touches).every((t) => el.contains(t.target as Node))) return;
      if (e.touches.length !== 2 || e.timeStamp - penAt < PALM_MS) return;
      if (e.cancelable) e.preventDefault();
      const at = middle(e.touches);
      apart = at.apart;
      speed = { x: 0, y: 0, at: e.timeStamp };
      // Whatever the first finger had begun, such as a highlight or a line, is let go
      for (const [pointerId, target] of fingers) {
        target?.dispatchEvent(new PointerEvent('pointercancel', { pointerId, pointerType: 'touch', bubbles: true }));
      }
      fingers.clear();
      start(at.x, at.y);
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!live) return;
      if (e.cancelable) e.preventDefault();
      if (e.touches.length < 2) return;
      const at = middle(e.touches);
      const ms = Math.max(1, e.timeStamp - speed.at);
      speed = {
        x: speed.x * 0.6 + ((at.x - live.x) / ms) * 0.4,
        y: speed.y * 0.6 + ((at.y - live.y) / ms) * 0.4,
        at: e.timeStamp,
      };
      // Fingers that only scroll are never exactly the same distance apart
      const by = at.apart / apart;
      show(at.x, at.y, Math.abs(by - 1) < 0.04 && Math.abs(live.by - 1) < 0.001 ? 1 : by);
    };
    const onTouchEnd = (e: TouchEvent) => {
      if (!live || e.touches.length >= 2) return;
      const isScroll = Math.abs(live.by - 1) < 0.015;
      const { x, y, at } = speed;
      end();
      if (!isScroll || e.timeStamp - at > 60 || Math.hypot(x, y) < 0.15) return;
      let [vx, vy] = [x, y];
      let last = performance.now();
      const step = (now: number) => {
        const ms = Math.min(40, now - last);
        last = now;
        el.scrollLeft -= vx * ms;
        el.scrollTop -= vy * ms;
        vx *= GLIDE ** ms;
        vy *= GLIDE ** ms;
        glide = Math.hypot(vx, vy) > 0.03 ? requestAnimationFrame(step) : 0;
      };
      glide = requestAnimationFrame(step);
    };

    const onWheel = (e: WheelEvent) => {
      stopGlide();
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      if (!live) start(e.clientX, e.clientY);
      const step = Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode === 1 ? 16 : 1)));
      if (live) show(live.startX, live.startY, live.by * Math.exp(-step * 0.008));
      window.clearTimeout(wheelEnd);
      wheelEnd = window.setTimeout(end, WHEEL_MS);
    };

    // Safari's own events for a pinch. On the iPad the fingers do the work and these only stop Safari's zoom.
    let trackpad = false;
    const onGesture = (e: Event) => {
      e.preventDefault();
      const { scale: by = 1, clientX = 0, clientY = 0 } = e as Event & { scale?: number; clientX?: number; clientY?: number };
      if (e.type === 'gesturestart' && !live && fingers.size === 0 && navigator.maxTouchPoints === 0) {
        trackpad = true;
        start(clientX, clientY);
      } else if (trackpad && live) {
        if (e.type === 'gesturechange') show(live.startX, live.startY, by);
        else {
          trackpad = false;
          end();
        }
      }
    };

    const onPointer = (e: PointerEvent) => {
      if (e.pointerType === 'pen') {
        penAt = e.timeStamp;
        if (e.type === 'pointerdown') isPenDown = true;
        else if (e.type !== 'pointermove') isPenDown = false;
      } else if (e.pointerType === 'touch') {
        if (e.type === 'pointerdown') fingers.set(e.pointerId, e.target);
        else if (e.type !== 'pointermove') fingers.delete(e.pointerId);
      }
    };

    el.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('pointermove', onPointer, { capture: true, passive: true });
    window.addEventListener('pointerup', onPointer, true);
    window.addEventListener('pointercancel', onPointer, true);
    el.addEventListener('touchstart', onTouchStart, { passive: false });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    el.addEventListener('wheel', onWheel, { passive: false });
    for (const name of ['gesturestart', 'gesturechange', 'gestureend']) el.addEventListener(name, onGesture, { passive: false });
    return () => {
      stopGlide();
      window.clearTimeout(wheelEnd);
      el.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('pointermove', onPointer, true);
      window.removeEventListener('pointerup', onPointer, true);
      window.removeEventListener('pointercancel', onPointer, true);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      el.removeEventListener('wheel', onWheel);
      for (const name of ['gesturestart', 'gesturechange', 'gestureend']) el.removeEventListener(name, onGesture);
    };
  }, [keepPlace]);

  return { container, content, keepPlace, zoomTo, stretchTo, endStretch };
}
