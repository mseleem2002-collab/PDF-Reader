import React, { useState } from 'react';
import { RotateCcw, RotateCw, RotateCwSquare } from 'lucide-react';
import { turnBook, turnOf, turnPage, useBookTurns, type Turn } from '../lib/pageTurns';

const step = 'inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--bg-subtle)] px-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--accent-soft)]';

/** Turns the page being read, or all of them, for tables and scans that lie on their side */
export const PageTurnButton: React.FC<{ book: string; page: number }> = ({ book, page }) => {
  const [isOpen, setIsOpen] = useState(false);
  const turns = useBookTurns(book);
  const now = turnOf(turns, page);
  const isAnyTurned = turns.all !== 0 || Object.keys(turns.pages).length > 0;
  return (
    <div className="relative shrink-0">
      <button type="button" id="toolbar-turn-btn" aria-expanded={isOpen} title="Turn the page on its side" onClick={() => setIsOpen((v) => !v)}
        className={`inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-lg p-1.5 text-xs font-medium whitespace-nowrap hover:bg-[var(--bg-subtle)] ${
          now ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'
        }`}>
        <RotateCwSquare className="h-4 w-4" />
        <span className="bar-label hidden">Turn page</span>
      </button>
      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          <div className="bar-pop absolute top-full right-0 z-50 mt-1.5 w-64 space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-xs shadow-xl">
            <p className="font-semibold text-[var(--text-primary)]">Page {page}</p>
            <div className="flex gap-2">
              <button type="button" data-turn="left" onClick={() => turnPage(book, page, -90)} className={step}><RotateCcw className="h-4 w-4" />Left</button>
              <button type="button" data-turn="right" onClick={() => turnPage(book, page, 90)} className={step}><RotateCw className="h-4 w-4" />Right</button>
            </div>
            <div className="flex gap-2">
              {now !== turns.all && (
                <button type="button" data-turn="book" onClick={() => turnBook(book, now as Turn)} className={step}>Turn the whole book like this</button>
              )}
              {isAnyTurned && (
                <button type="button" data-turn="reset" onClick={() => turnBook(book, 0)} className={step}>All pages as printed</button>
              )}
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">Your marks turn with the page. To mark or draw, turn it back first. For this device only.</p>
          </div>
        </>
      )}
    </div>
  );
};
