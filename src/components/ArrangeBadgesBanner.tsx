import React, { useEffect } from 'react';
import { Check, Minus, Move, Plus } from 'lucide-react';
import { arrangeBadges, useArrangingBadges } from '../lib/bookNoteStore';
import { nextSize, spotSize, type Spot } from '../lib/pageChats';

const round = 'grid size-9 touch-manipulation place-items-center rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-35';

/** Shown while the badges of notes and page chats can be moved and resized */
export const ArrangeBadgesBanner: React.FC<{
  /** Where the chosen badge stands. Undefined when it is gone. */
  spotOf: (id: string) => Spot | undefined;
  onResize: (id: string, size: number) => void;
}> = ({ spotOf, onResize }) => {
  const arranging = useArrangingBadges();
  useEffect(() => {
    if (!arranging) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') arrangeBadges(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [arranging]);
  if (!arranging) return null;
  const { id } = arranging;
  const spot = id ? spotOf(id) : undefined;
  const step = (by: 1 | -1, label: string, icon: React.ReactNode) => {
    const size = spot && nextSize(spot, by);
    return (
      <button type="button" data-badge-size={by > 0 ? 'larger' : 'smaller'} aria-label={label} title={label} disabled={!size} className={round}
        onClick={() => id && size && onResize(id, size)}>
        {icon}
      </button>
    );
  };
  return (
    <div className="pointer-events-none absolute top-3 right-3 left-3 z-[33] flex justify-center">
      <div id="badges-arranging" role="status" className="pointer-events-auto flex flex-wrap items-center justify-center gap-2 rounded-3xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs shadow-lg">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)]">
          <Move className="h-4 w-4 shrink-0" />
          {spot ? 'Drag to move' : 'Drag a badge, or tap one to change its size'}
        </span>
        {spot && (
          <span className="inline-flex items-center gap-1">
            {step(-1, 'Smaller', <Minus className="h-4 w-4" />)}
            <span data-badge-size-now className="w-10 text-center font-medium text-[var(--text-primary)]">{Math.round(spotSize(spot) * 100)}%</span>
            {step(1, 'Larger', <Plus className="h-4 w-4" />)}
          </span>
        )}
        <button type="button" data-badges-done onClick={() => arrangeBadges(null)}
          className="inline-flex min-h-9 touch-manipulation items-center gap-1 rounded-full bg-[#0f766e] px-3.5 font-semibold text-white">
          <Check className="h-4 w-4" />
          Done
        </button>
      </div>
    </div>
  );
};
