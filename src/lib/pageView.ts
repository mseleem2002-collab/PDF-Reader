import { useSyncExternalStore } from 'react';

/** How the pages of the book lie on the screen. Kept on each device, because a PC has room for two pages and a phone does not. */
export interface PageView {
  /** One long page to scroll, or a page at a time */
  flow: 'scroll' | 'turn';
  across: 1 | 2;
  /** With two pages, the first lies alone, so the others pair up as they do in a printed book */
  cover: boolean;
}

export const PAGE_VIEWS = [
  { id: 'scroll', label: 'Scroll', help: 'One long page', flow: 'scroll', across: 1 },
  { id: 'page', label: 'One page', help: 'Turn one page at a time', flow: 'turn', across: 1 },
  { id: 'scroll-two', label: 'Scroll, two pages', help: 'Two pages side by side, scrolling', flow: 'scroll', across: 2 },
  { id: 'two', label: 'Open book', help: 'Turn two pages at a time', flow: 'turn', across: 2 },
] as const satisfies ReadonlyArray<{ id: string; label: string; help: string } & Pick<PageView, 'flow' | 'across'>>;

const KEY = 'marginmd_page_view_v1';
const START: PageView = { flow: 'scroll', across: 1, cover: true };

function read(): PageView {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<PageView> | null;
    return { flow: raw?.flow === 'turn' ? 'turn' : 'scroll', across: raw?.across === 2 ? 2 : 1, cover: raw?.cover !== false };
  } catch {
    return START;
  }
}

let view = read();
const listeners = new Set<() => void>();

export function setPageView(change: Partial<PageView>): void {
  view = { ...view, ...change };
  try {
    localStorage.setItem(KEY, JSON.stringify(view));
  } catch {
    // It still holds until the app is closed
  }
  listeners.forEach((listener) => listener());
}

export const getPageView = () => view;

export const usePageView = () =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getPageView);

/** Which row of the book a page is in, from 0 */
export const rowOfPage = (page: number, { across, cover }: PageView) =>
  across === 1 ? page - 1 : cover ? Math.floor(page / 2) : Math.floor((page - 1) / 2);

/** The first and last page of a row. They can be the same. */
export function pagesInRow(row: number, { across, cover }: PageView, pages: number): [first: number, last: number] {
  const first = across === 1 ? row + 1 : cover ? row * 2 : row * 2 + 1;
  return [Math.max(1, first), Math.min(pages, first + across - 1)];
}
