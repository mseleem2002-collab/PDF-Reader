import { useInsertionEffect } from 'react';

/**
 * What is on the screen, as attributes of <html>, for the few rules in index.css that need to know. Do not use
 * `body:has(…)` for this: the browser then looks at the whole screen again after every change, which made scrolling
 * with the threads list open thirty times heavier.
 */
type Sign = 'dock' | 'note-dock' | 'note-search' | 'floating-images' | 'threads-list' | 'note-full' | 'book-full' | 'open-frame' | 'open-glow';

const count = new Map<Sign, number>();

function show(sign: Sign, by: 1 | -1) {
  const next = (count.get(sign) ?? 0) + by;
  count.set(sign, next);
  document.documentElement.toggleAttribute(`data-shows-${sign}`, next > 0);
}

/** Before layout effects, so whatever they measure is already right */
export function useScreenSign(sign: Sign, isShown: boolean): void {
  useInsertionEffect(() => {
    if (!isShown) return;
    show(sign, 1);
    return () => show(sign, -1);
  }, [sign, isShown]);
}
