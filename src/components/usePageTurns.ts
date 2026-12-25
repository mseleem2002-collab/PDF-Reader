import { useEffect, type RefObject } from 'react';

const SWIPE = 60;
/** How far the wheel must go past the end of a page before it turns, and how long until it can turn again */
const WHEEL = 90;
const PAUSE_MS = 400;

/** Turning pages with the arrow keys, the mouse wheel at the end of a page, and a sideways swipe */
export function usePageTurns(
  container: RefObject<HTMLDivElement | null>,
  isOn: boolean,
  /** Not while a finger highlights or draws */
  fingerTurns: boolean,
  turn: (by: 1 | -1) => void
) {
  useEffect(() => {
    const el = container.current;
    if (!el || !isOn) return;
    let from: { x: number; y: number; left: number } | null = null;
    let pushed = 0;
    let turnedAt = 0;

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable], [role="dialog"], [role="slider"]')) || document.querySelector('[data-app-modal]')) return;
      const by = e.key === 'ArrowRight' || e.key === 'PageDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'PageUp' ? -1 : null;
      if (!by) return;
      e.preventDefault();
      turn(by);
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return;
      const atEnd = e.deltaY > 0 ? el.scrollTop + el.clientHeight >= el.scrollHeight - 2 : el.scrollTop <= 1;
      if (!atEnd || e.timeStamp - turnedAt < PAUSE_MS || Math.sign(e.deltaY) !== Math.sign(pushed || e.deltaY)) {
        pushed = 0;
        return;
      }
      pushed += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
      if (Math.abs(pushed) < WHEEL) return;
      turnedAt = e.timeStamp;
      turn(pushed > 0 ? 1 : -1);
      pushed = 0;
    };
    const onStart = (e: TouchEvent) => {
      const [t] = e.touches;
      const isPencil = (t as Touch & { touchType?: string }).touchType === 'stylus';
      from = e.touches.length === 1 && fingerTurns && !isPencil ? { x: t.clientX, y: t.clientY, left: el.scrollLeft } : null;
    };
    const onEnd = (e: TouchEvent) => {
      const start = from;
      from = null;
      if (!start || e.touches.length > 0 || window.getSelection()?.isCollapsed === false) return;
      const dx = e.changedTouches[0].clientX - start.x;
      const dy = e.changedTouches[0].clientY - start.y;
      // A zoomed page moves sideways first
      if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(dy) * 2 || Math.abs(el.scrollLeft - start.left) > 4) return;
      turn(dx < 0 ? 1 : -1);
    };
    window.addEventListener('keydown', onKey);
    el.addEventListener('wheel', onWheel, { passive: true });
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchend', onEnd);
    return () => {
      window.removeEventListener('keydown', onKey);
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchend', onEnd);
    };
  }, [container, isOn, fingerTurns, turn]);
}
