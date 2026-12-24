import React from 'react';
import { Grid3x3, Grip, Rows3, Square, type LucideIcon } from 'lucide-react';
import { BOARD_PAPERS } from '../lib/boards';
import type { BoardPaper } from '../lib/bookNotes';

const ICONS: Record<BoardPaper, LucideIcon> = { plain: Square, dots: Grip, lines: Rows3, squares: Grid3x3 };

/** Plain, dots, lines or squares, one tap each. On whiteboards and notes, where the background is seen. */
export const PaperButtons: React.FC<{ value: BoardPaper; onPick: (paper: BoardPaper) => void; className?: string }> = ({ value, onPick, className = '' }) => (
  <div role="group" aria-label="Background" className={`flex shrink-0 items-center rounded-lg ${className}`}>
    {BOARD_PAPERS.map(({ id, label }) => {
      const Icon = ICONS[id];
      return (
        <button key={id} type="button" data-quick-paper={id} aria-label={label} title={label} aria-pressed={value === id}
          // The words keep the cursor
          onPointerDown={(e) => e.preventDefault()}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onPick(id)}
          className={`grid h-9 min-w-9 touch-manipulation place-items-center rounded-lg ${
            value === id ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}>
          <Icon className="h-4 w-4" />
        </button>
      );
    })}
  </div>
);
