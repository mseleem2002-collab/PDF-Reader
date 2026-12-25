import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minus, Plus, RectangleVertical } from 'lucide-react';
import { MAX_SCALE, MIN_SCALE, ZOOM_FACTOR } from './usePageZoom';

const STEPS = [0.75, 1, 1.5, 2, 3, 4] as const;
const BUTTON = 'inline-flex min-h-7 min-w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]';
const ROW = 'flex min-h-9 w-full items-center gap-2 rounded-lg px-2 text-left hover:bg-[var(--bg-subtle)]';

/** Smaller, larger, and a tap on the number for exact sizes */
export const ZoomBar: React.FC<{
  scale: number;
  isFitWidth: boolean;
  onZoom: (scale: number) => void;
  onFitWidth: () => void;
  onFitPage: () => void;
}> = ({ scale, isFitWidth, onZoom, onFitWidth, onFitPage }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const root = useRef<HTMLDivElement | null>(null);
  const percent = Math.round(scale * 100);

  useEffect(() => {
    if (!isOpen) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !root.current?.contains(e.target as Node)) setIsOpen(false);
    };
    document.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close);
    };
  }, [isOpen]);

  const applyTyped = () => {
    const next = parseFloat(typed ?? '');
    setTyped(null);
    if (Number.isFinite(next) && Math.round(next) !== percent) onZoom(next / 100);
  };

  // Even steps for the eye: from 100 to 200% is as far along the slider as from 200 to 400%
  const reach = Math.log(MAX_SCALE / MIN_SCALE);
  return (
    <div ref={root} id="zoom-bar" role="group" aria-label="Zoom"
      className="zoom-bar relative flex shrink-0 items-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5">
      <button type="button" id="zoom-out-btn" aria-label="Zoom out" title="Zoom out" disabled={scale <= MIN_SCALE}
        onClick={() => onZoom(scale / ZOOM_FACTOR)} className={`${BUTTON} disabled:opacity-35`}>
        <Minus className="h-3.5 w-3.5" />
      </button>
      <button type="button" id="zoom-percent-btn" aria-label={`Zoom ${percent}%`} title="Choose a size" aria-expanded={isOpen}
        onClick={() => setIsOpen(!isOpen)}
        className={`${BUTTON} min-w-[42px] font-mono-code text-[11px] text-[var(--text-primary)] ${isOpen ? 'bg-[var(--bg-surface)]' : ''}`}>
        {percent}%
      </button>
      <button type="button" id="zoom-in-btn" aria-label="Zoom in" title="Zoom in" disabled={scale >= MAX_SCALE}
        onClick={() => onZoom(scale * ZOOM_FACTOR)} className={`${BUTTON} disabled:opacity-35`}>
        <Plus className="h-3.5 w-3.5" />
      </button>
      <button type="button" id="zoom-fit-width-btn" aria-label="Fit width" title="Fit the page to the width" aria-pressed={isFitWidth}
        onClick={onFitWidth} className={`${BUTTON} ${isFitWidth ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs' : ''}`}>
        <Maximize2 className="h-3.5 w-3.5" />
      </button>

      {isOpen && (
        <div className="bar-pop absolute top-full left-0 z-50 mt-1.5 w-60 space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-xs text-[var(--text-primary)] shadow-xl">
          <label className="flex min-h-9 items-center gap-2 px-2">
            <span className="flex-1">Size</span>
            <input type="text" inputMode="numeric" aria-label="Zoom in percent" value={typed ?? String(percent)}
              onFocus={(e) => e.currentTarget.select()} onChange={(e) => setTyped(e.target.value)} onBlur={applyTyped}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
              className="h-9 w-16 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-center text-base sm:text-xs" />
            %
          </label>
          <input type="range" min={0} max={100} aria-label="Zoom" value={Math.round((Math.log(scale / MIN_SCALE) / reach) * 100)}
            onChange={(e) => onZoom(MIN_SCALE * Math.exp((Number(e.target.value) / 100) * reach))}
            className="h-9 w-full accent-[#0f766e]" />
          <div className="grid grid-cols-3 gap-1">
            {STEPS.map((step) => (
              <button key={step} type="button" onClick={() => onZoom(step)}
                className={`min-h-9 rounded-lg border ${percent === step * 100 ? 'border-[var(--accent)] text-[var(--accent)]' : 'border-[var(--border-subtle)]'} hover:border-[var(--accent)]`}>
                {step * 100}%
              </button>
            ))}
          </div>
          <button type="button" className={ROW} onClick={() => { onFitWidth(); setIsOpen(false); }}>
            <Maximize2 className="h-4 w-4 text-[var(--accent)]" />
            Fit width
          </button>
          <button type="button" className={ROW} onClick={() => { onFitPage(); setIsOpen(false); }}>
            <RectangleVertical className="h-4 w-4 text-[var(--accent)]" />
            Whole page
          </button>
        </div>
      )}
    </div>
  );
};
