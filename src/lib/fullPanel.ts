import { useLayoutEffect, useSyncExternalStore } from 'react';

/** What can fill the screen instead of standing beside the book. `note` is also a whiteboard. */
export type FullPanel = 'chat' | 'threads' | 'images' | 'note' | 'passmed' | 'search';

let full: FullPanel | null = null;
const listeners = new Set<() => void>();

/** The covered book keeps its size, so it is not drawn again and stays at the same place */
function holdBook(hold: boolean) {
  const book = document.getElementById('book-room');
  if (!book) return;
  const { width, height } = book.getBoundingClientRect();
  Object.assign(book.style, hold ? { flex: 'none', width: `${width}px`, height: `${height}px` } : { flex: '', width: '', height: '' });
}

export function setFullPanel(next: FullPanel | null): void {
  if (next === full) return;
  if (!full || !next) holdBook(Boolean(next));
  full = next;
  listeners.forEach((listener) => listener());
}

export const fullPanel = () => full;

export const useFullPanel = () =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, fullPanel);

/** A panel opened from one that fills the screen fills it too, and gives it back when it closes. */
export function useTakesOverFull(panel: FullPanel, isOpen: boolean): void {
  useLayoutEffect(() => {
    if (!isOpen) return;
    const under = full === panel ? null : full;
    if (under) setFullPanel(panel);
    return () => {
      if (full === panel) setFullPanel(under);
    };
  }, [panel, isOpen]);
}
