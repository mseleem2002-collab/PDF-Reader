import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, Highlighter, Link2, Loader2, MessageCircle, MessageSquare, NotebookPen, PenLine, RotateCcw, SlidersHorizontal, Sparkles, SquarePen, Trash2, type LucideIcon } from 'lucide-react';
import { listBin } from '../lib/binRestore';
import { BIN_DAYS, daysLeft, KEEP_ALWAYS, KEEP_NOTHING, readBinDays, removeFromBin, type BinItem, type BinKind } from '../lib/recycleBin';

const KINDS: Record<BinKind, readonly [name: string, icon: LucideIcon]> = {
  chat: ['Highlight and chat', MessageSquare],
  highlight: ['Highlight', Highlighter],
  side: ['Side question', MessageCircle],
  message: ['Message', MessageSquare],
  note: ['Note', NotebookPen],
  board: ['Whiteboard', SquarePen],
  link: ['Link', Link2],
  ink: ['Drawing', PenLine],
  mode: ['Mode', SlidersHorizontal],
  preset: ['Preset', Sparkles],
  book: ['Highlights, notes and drawings of a book', BookOpen],
};

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function details(item: BinItem): string {
  const parts = [KINDS[item.kind][0]];
  if (item.kind === 'chat' && item.threads?.[0].messages.length) parts.push(count(item.threads[0].messages.length, 'message'));
  if (item.kind === 'ink') parts.push(count(item.strokes?.length ?? 0, 'line'));
  if (item.kind === 'book') parts.push(count(item.threads?.length ?? 0, 'highlight'), count(item.notes?.filter((n) => !n.link).length ?? 0, 'note'));
  if (item.page) parts.push(`page ${item.page}`);
  if (item.book) parts.push(item.book);
  return parts.join(' · ');
}

const until = (item: BinItem, days: number): string => {
  const left = daysLeft(item, days);
  return left === null ? 'Kept until you delete it' : left === 0 ? 'Goes when the app next opens' : `${count(left, 'day')} left`;
};

const titleOf = (item: BinItem) => {
  if (item.kind !== 'ink') return item.title.replace(/\s+/g, ' ').trim().slice(0, 200) || KINDS[item.kind][0];
  const words = (item.strokes ?? []).map((s) => s.text).filter(Boolean).join(' ').slice(0, 200);
  return words || (item.page ? `Drawing on page ${item.page}` : 'Drawing on a note or whiteboard');
};

const button = 'inline-flex min-h-10 shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold disabled:opacity-50';

export const RecycleBin: React.FC<{
  days: number;
  onChangeDays: (days: number) => void;
  onRestore: (item: BinItem) => Promise<void>;
}> = ({ days, onChangeDays, onRestore }) => {
  const [items, setItems] = useState<BinItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** An item's id, or `all`, that will be deleted for good after one more tap */
  const [asking, setAsking] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);

  const read = useCallback(
    () => listBin().then(setItems, () => {
      setItems([]);
      setSaid('The recycle bin could not be read. Close Settings and try again.');
    }),
    []
  );
  useEffect(() => void read(), [read]);

  const run = async (id: string, work: () => Promise<void>, done: string) => {
    setBusy(id);
    setAsking(null);
    try {
      await work();
      setSaid(done);
    } catch (err) {
      setSaid(err instanceof Error ? err.message : 'That did not work. Please try again.');
    }
    await read();
    setBusy(null);
  };

  return (
    <div className="space-y-3 text-xs">
      <label className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3">
        <span className="font-semibold text-[var(--text-primary)]">Keep deleted things for</span>
        <select data-bin-days value={days} onChange={(e) => onChangeDays(readBinDays(Number(e.target.value)))}
          className="min-h-10 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 font-medium text-[var(--text-primary)]">
          {BIN_DAYS.map((d) => <option key={d} value={d}>{d === 365 ? '1 year' : `${d} days`}</option>)}
          <option value={KEEP_ALWAYS}>Until I delete them</option>
          <option value={KEEP_NOTHING}>Do not keep them</option>
        </select>
      </label>
      <p className="leading-relaxed text-[var(--text-muted)]">
        The bin is on this device only, but what you restore also returns to your other devices. The PDF file of a removed
        book is not kept, because it is large: open the file again and its highlights are there.
      </p>
      {said && <p role="status" className="rounded-lg bg-[var(--accent-soft)] px-3 py-2 font-medium text-[var(--text-primary)]">{said}</p>}

      {!items ? <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-[var(--text-muted)]" />
      : items.length === 0 ? <p className="rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-8 text-center text-[var(--text-secondary)]">The recycle bin is empty.</p>
      : <>
        <div className="flex min-h-10 items-center justify-between gap-2">
          <span className="font-semibold text-[var(--text-primary)]">{count(items.length, 'item')}</span>
          {asking === 'all' ? (
            <span className="flex gap-1">
              <button type="button" className={button} onClick={() => setAsking(null)}>Cancel</button>
              <button type="button" data-bin-empty-yes className={`${button} bg-red-600 text-white`} disabled={busy !== null}
                onClick={() => void run('all', () => removeFromBin(items.map((i) => i.id)), 'The recycle bin is empty now.')}>Delete all for good</button>
            </span>
          ) : <button type="button" data-bin-empty className={`${button} text-red-600 dark:text-red-400`} disabled={busy !== null} onClick={() => setAsking('all')}>Empty the bin</button>}
        </div>
        <ul className="space-y-2">
          {items.map((item) => {
            const Icon = KINDS[item.kind][1];
            return (
              <li key={item.id} data-bin-item={item.kind} className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
                <Icon className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                <div className="min-w-40 flex-1">
                  <p className="line-clamp-2 font-medium break-words text-[var(--text-primary)]">{titleOf(item)}</p>
                  <p className="mt-0.5 text-[11px] break-words text-[var(--text-muted)]">{details(item)}</p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Deleted {new Date(item.deletedAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {until(item, days)}
                  </p>
                </div>
                {asking === item.id ? (
                  <span className="flex gap-1">
                    <button type="button" className={button} onClick={() => setAsking(null)}>Cancel</button>
                    <button type="button" className={`${button} bg-red-600 text-white`} onClick={() => void run(item.id, () => removeFromBin([item.id]), 'Deleted for good.')}>Delete for good</button>
                  </span>
                ) : (
                  <span className="flex gap-1">
                    <button type="button" data-bin-restore disabled={busy !== null} onClick={() => void run(item.id, () => onRestore(item), 'Restored to its place.')}
                      className={`${button} bg-[var(--accent-soft)] text-[var(--accent)]`}>
                      {busy === item.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />}
                      Restore
                    </button>
                    <button type="button" aria-label="Delete for good" title="Delete for good" disabled={busy !== null} onClick={() => setAsking(item.id)}
                      className={`${button} w-10 px-0 text-[var(--text-secondary)] hover:text-red-600`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      </>}
    </div>
  );
};
