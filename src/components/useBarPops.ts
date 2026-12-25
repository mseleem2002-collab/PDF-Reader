import { useLayoutEffect, useRef } from 'react';

const GAP = 6;

/**
 * Puts an open menu beside its button, on the side with room. It is placed against the window,
 * because a bar that can scroll would otherwise cut its menus off.
 */
function placePop(pop: HTMLElement, zone: string): void {
  const button = pop.parentElement?.getBoundingClientRect();
  if (!button) return;
  const { innerWidth: w, innerHeight: h } = window;
  const width = pop.offsetWidth;
  const s = pop.style;
  s.position = 'fixed';
  s.margin = '0';
  s.right = 'auto';
  s.overflowY = 'auto';
  if (zone === 'left' || zone === 'right') {
    const top = Math.max(GAP, Math.min(button.top, h - Math.min(pop.scrollHeight + 2, h - 2 * GAP) - GAP));
    s.left = `${zone === 'left' ? button.right + GAP : Math.max(GAP, button.left - GAP - width)}px`;
    s.top = `${top}px`;
    s.bottom = 'auto';
    s.maxHeight = `${h - top - GAP}px`;
    return;
  }
  const opensUp = zone === 'bottom' || (zone !== 'top' && button.top > h - button.bottom);
  const left = (button.left + button.right) / 2 > w / 2 ? button.right - width : button.left;
  s.left = `${Math.max(GAP, Math.min(left, w - width - GAP))}px`;
  s.top = opensUp ? 'auto' : `${button.bottom + GAP}px`;
  s.bottom = opensUp ? `${h - button.top + GAP}px` : 'auto';
  s.maxHeight = `${(opensUp ? button.top : h - button.bottom) - 2 * GAP}px`;
}

/** Keeps the menus of one bar in view, from the moment they open. */
export function useBarPops<T extends HTMLElement>(zone: string) {
  const ref = useRef<T | null>(null);
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!bar) return;
    const place = () => {
      for (const pop of bar.querySelectorAll<HTMLElement>('.bar-pop')) {
        // One inside another menu simply lies in it
        if (!pop.parentElement?.closest('.bar-pop')) placePop(pop, zone);
      }
    };
    place();
    const watch = new MutationObserver(place);
    watch.observe(bar, { childList: true, subtree: true });
    window.addEventListener('resize', place);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [zone]);
  return ref;
}
