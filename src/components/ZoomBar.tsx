import React, { useEffect, useRef, useState } from 'react';
import { Maximize2, Minus, Plus, RectangleVertical } from 'lucide-react';
import { PAGE_VIEWS, setPageView, usePageView, type PageView } from '../lib/pageView';
import { MAX_SCALE, MIN_SCALE, ZOOM_FACTOR } from './usePageZoom';

const STEPS = [0.75, 1, 1.5, 2, 3, 4] as const;
const BUTTON = 'inline-flex min-h-7 min-w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]';
const TILE = 'flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-1.5 py-1';
const ON = 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]';
const OFF = 'border-[var(--border-subtle)] hover:border-[var(--accent)]';

/** A small drawing of how the pages lie */
const ViewIcon: React.FC<{ scrolls: boolean; across: 1 | 2 }> = ({ scrolls, across }) => {
  const columns = across === 1 ? [10] : [4, 15];
  return (
    <svg viewBox="0 0 28 24" className="h-6 w-7" fill="none" stroke="currentColor" strokeWidth={1.5} aria-hidden>
      {columns.map((x) => (
        <g key={x}>
          {scrolls ? (
            <path d={`M${x} 0v8.5h9V0M${x} 24V12.5h9V24`} strokeLinejoin="round" />
          ) : <rect x={x} y={5} width={9} height={14} rx={1} />}
        </g>
      ))}
    </svg>
  );
};

/** How the pages lie: scrolling or page by page, one or two across */
export const PageViewPicker: React.FC<{ onChoose?: (view: Pick<PageView, 'flow' | 'across'>) => void }> = ({ onChoose }) => {
  const view = usePageView();
  return (
    <div className="space-y-1.5">
      <div role="group" aria-label="Page layout" className="grid grid-cols-2 gap-1">
        {PAGE_VIEWS.map(({ id, label, help, flow, across }) => {
          const isOn = view.flow === flow && view.across === across;
          return (
            <button key={id} type="button" data-page-view={id} title={help} aria-pressed={isOn}
              onClick={() => { onChoose?.({ flow, across }); setPageView({ flow, across }); }}
              className={`${TILE} min-h-14 flex-col text-center leading-tight ${isOn ? ON : OFF}`}>
              <ViewIcon scrolls={flow === 'scroll'} across={across} />
              {label}
            </button>
          );
        })}
      </div>
      {view.across === 2 && (
        <label className="flex min-h-9 cursor-pointer items-center justify-between gap-2 px-2">
          First page alone, as in a printed book
          <input type="checkbox" checked={view.cover} onChange={(e) => setPageView({ cover: e.target.checked })} className="h-4 w-4 accent-[#0f766e]" />
        </label>
      )}
    </div>
  );
};

/** Smaller, larger, and a tap on the number for exact sizes */
export const ZoomBar: React.FC<{
  scale: number;
  fit: 'width' | 'page' | null;
  onZoom: (scale: number) => void;
  onFit: (fit: 'width' | 'page') => void;
}> = ({ scale, fit, onZoom, onFit }) => {
  const view = usePageView();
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
      <button type="button" id="zoom-fit-width-btn" aria-label="Fit width" title="Fit the page to the width" aria-pressed={fit === 'width'}
        onClick={() => onFit('width')} className={`${BUTTON} ${fit === 'width' ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs' : ''}`}>
        <Maximize2 className="h-3.5 w-3.5" />
      </button>

      {isOpen && (
        <div className="bar-pop absolute top-full left-0 z-50 mt-1.5 max-h-[calc(100dvh-90px)] w-60 overflow-y-auto overscroll-contain space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-xs text-[var(--text-primary)] shadow-xl">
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
          <div className="grid grid-cols-2 gap-1">
            {([['width', 'Fit width', Maximize2], ['page', 'Whole page', RectangleVertical]] as const).map(([id, label, Icon]) => (
              <button key={id} type="button" aria-pressed={fit === id} onClick={() => onFit(id)}
                className={`${TILE} ${fit === id ? ON : OFF}`}>
                <Icon className="h-4 w-4" />
                {label}
              </button>
            ))}
          </div>
          <p className="border-t border-[var(--border-subtle)] px-2 pt-2 text-[11px] font-semibold text-[var(--text-secondary)]">Page layout</p>
          <PageViewPicker onChoose={(next) => {
            // A new way of turning pages starts with whole pages, and scrolling with the full width
            if (next.flow !== view.flow) onFit(next.flow === 'turn' ? 'page' : 'width');
          }} />
        </div>
      )}
    </div>
  );
};

/** The page layouts behind a button of their own, for those who change them often */
export const PageViewButton: React.FC<{ onFit: (fit: 'width' | 'page') => void }> = ({ onFit }) => {
  const [isOpen, setIsOpen] = useState(false);
  const view = usePageView();
  return (
    <div className="relative shrink-0">
      <button type="button" id="page-view-btn" aria-label="Page layout" title="Page layout" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}
        className="inline-flex items-center gap-1.5 rounded-lg px-1 py-0.5 text-xs font-medium whitespace-nowrap text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]">
        <ViewIcon scrolls={view.flow === 'scroll'} across={view.across} />
        <span className="bar-label hidden">Page layout</span>
      </button>
      {isOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setIsOpen(false)} />
          <div className="bar-pop absolute top-full left-0 z-50 w-60 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-xs shadow-xl">
            <PageViewPicker onChoose={(next) => {
              if (next.flow !== view.flow) onFit(next.flow === 'turn' ? 'page' : 'width');
            }} />
          </div>
        </>
      )}
    </div>
  );
};
