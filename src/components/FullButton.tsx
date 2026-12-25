import React from 'react';
import { Maximize2, Minimize2, SquareSplitHorizontal } from 'lucide-react';
import { useSwitches } from '../lib/deviceSwitches';
import { setFullPanel, useFullPanel, type FullPanel } from '../lib/fullPanel';

/** Gives the chat and the book the same width */
export const HalfButton: React.FC<{ onHalf: () => void; className?: string }> = ({ onHalf, className = '' }) => {
  const { halfScreen } = useSwitches();
  if (!halfScreen) return null;
  const label = 'Half chat, half book';
  return (
    <button type="button" data-half-button aria-label={label} title={label} onClick={onHalf}
      className={`grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${className}`}>
      <SquareSplitHorizontal className="h-4 w-4" />
    </button>
  );
};

/** Full screen, and back beside the book */
export const FullButton: React.FC<{ panel: FullPanel; className?: string }> = ({ panel, className = '' }) => {
  const isFull = useFullPanel() === panel;
  const { fullScreen } = useSwitches();
  // There is always a way back
  if (!fullScreen && !isFull) return null;
  const label = isFull ? 'Beside the book' : 'Full screen';
  const Icon = isFull ? Minimize2 : Maximize2;
  return (
    <button type="button" data-full-button={panel} aria-pressed={isFull} aria-label={label} title={label}
      onClick={() => setFullPanel(isFull ? null : panel)}
      className={`grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] ${className}`}>
      <Icon className="h-4 w-4" />
    </button>
  );
};
