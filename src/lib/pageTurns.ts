import { useSyncExternalStore } from 'react';
import { isOn, useSwitches } from './deviceSwitches';
import type { NormalizedRect } from '../types';

/**
 * Pages the reader has turned on their side or upside down, for each book on this device. It only changes how a page is
 * shown: marks and ink keep their places on the page as it is printed. A turned page is for reading, not for marking.
 */
export type Turn = 0 | 90 | 180 | 270;

interface BookTurns {
  /** The whole book */
  all: Turn;
  /** Pages that differ from the rest */
  pages: Record<number, Turn>;
}

const KEY = 'marginmd_page_turns_v1';
const NONE: BookTurns = { all: 0, pages: {} };
const asTurn = (v: unknown): Turn => (v === 90 || v === 180 || v === 270 ? v : 0);

function read(): Record<string, BookTurns> {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, Partial<BookTurns> | null>;
    return Object.fromEntries(Object.entries(raw).map(([book, turns]) => [
      book, { all: asTurn(turns?.all), pages: Object.fromEntries(Object.entries(turns?.pages ?? {}).map(([p, t]) => [p, asTurn(t)])) },
    ]));
  } catch {
    return {};
  }
}

let books = read();
const listeners = new Set<() => void>();

function save(book: string, next: BookTurns): void {
  books = { ...books, [book]: next };
  try {
    localStorage.setItem(KEY, JSON.stringify(books));
  } catch {
    // It still holds until the app is closed
  }
  listeners.forEach((listener) => listener());
}

export function useBookTurns(book: string): BookTurns {
  const { pageTurn } = useSwitches();
  const turns = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => books[book] ?? NONE);
  return pageTurn ? turns : NONE;
}

export const turnOf = (turns: BookTurns, page: number): Turn => turns.pages[page] ?? turns.all;

export function turnPage(book: string, page: number, by: 90 | -90): void {
  const now = books[book] ?? NONE;
  setTurn(book, page, asTurn((turnOf(now, page) + by + 360) % 360));
}

export function setTurn(book: string, page: number, to: Turn): void {
  if (!isOn('pageTurn')) return;
  const { all, pages } = books[book] ?? NONE;
  const { [page]: _before, ...others } = pages;
  save(book, { all, pages: to === all ? others : { ...others, [page]: to } });
}

/** Every page, also those that were turned one by one */
export const turnBook = (book: string, to: Turn): void => save(book, { all: to, pages: {} });

/** Where a part of the printed page lies once the page is turned */
export function turnRect({ x, y, width, height }: NormalizedRect, turn: Turn): NormalizedRect {
  if (turn === 90) return { x: 1 - y - height, y: x, width: height, height: width };
  if (turn === 180) return { x: 1 - x - width, y: 1 - y - height, width, height };
  if (turn === 270) return { x: y, y: 1 - x - width, width: height, height: width };
  return { x, y, width, height };
}
