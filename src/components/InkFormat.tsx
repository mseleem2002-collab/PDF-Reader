import React, { useEffect, useRef, useState } from 'react';
import { ArrowDownToLine, ArrowUpToLine, Copy, FlipHorizontal2, FlipVertical2, Pencil, Proportions, RotateCcw, RotateCw } from 'lucide-react';
import { strokePath, type InkStroke } from '../lib/ink';
import type { InkFormat } from '../lib/inkFormat';
import { canBecome, flipInk, frameOf, reshape, rotateInk } from '../lib/inkFrame';
import { READY_SHAPES, readyShape, type ReadyShape } from '../lib/inkShapes';
import { changeStrokes, layerSelectedInk, typeIn } from '../lib/inkStore';
import { FILLS, LINES, SIZES, type InkTools } from '../lib/inkTools';

export const group = 'flex shrink-0 items-center rounded-lg bg-[var(--bg-subtle)]';
export const button =
  'inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium whitespace-nowrap';
export const quiet = 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35';
export const chosen = 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs ring-1 ring-[var(--accent)]/50';
export const RAINBOW = 'conic-gradient(#ef4444, #facc15, #22c55e, #38bdf8, #6366f1, #d946ef, #ef4444)';

/** A row under the drawing bar. It pushes the page down and never covers it. */
export const BarRow: React.FC<{ id: string; label?: string; children: React.ReactNode }> = ({ id, label, children }) => (
  <div
    id={id}
    role={label ? 'group' : undefined}
    aria-label={label}
    className="bar-row scrollbar-none flex items-center gap-2 overflow-x-auto bg-[var(--bg-surface)] px-2 py-1"
  >
    <span className="ml-auto" />
    {children}
    <span className="mr-auto" />
  </div>
);

export type Swatches = ReadonlyArray<readonly [name: string, hex: string]>;

export const Colors: React.FC<{
  colors: Swatches;
  current: string | null;
  label: string;
  onPick: (color: string) => void;
  children?: React.ReactNode;
}> = ({ colors, current, label, onPick, children }) => (
  <div role="group" aria-label={label} className={group}>
    {colors.map(([name, color]) => (
      <button key={color} type="button" aria-label={name} title={name} aria-pressed={current === color}
        onClick={() => onPick(color)} className="inline-flex h-9 w-9 shrink-0 items-center justify-center">
        <span
          className={`h-5 w-5 rounded-full ring-1 ring-black/25 dark:ring-white/40 ${
            current === color ? 'outline-2 outline-offset-2 outline-[var(--accent)]' : ''
          }`}
          style={{ backgroundColor: color }}
        />
      </button>
    ))}
    {children}
  </div>
);

/** The device's own colour picker. It reports once, when the reader has settled on a colour. */
export const AnyColor: React.FC<{ value: string; onPick: (color: string) => void }> = ({ value, onPick }) => {
  const ref = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    // React's onChange fires all the way through a drag, which would fill the undo list
    const settled = () => onPick(el.value.toLowerCase());
    el.addEventListener('change', settled);
    return () => el.removeEventListener('change', settled);
  }, [onPick]);
  useEffect(() => {
    if (ref.current) ref.current.value = value;
  }, [value]);
  return (
    <label className={`${button} relative cursor-pointer bg-[var(--bg-subtle)] text-[var(--text-secondary)]`}>
      <span className="h-5 w-5 rounded-full" style={{ background: RAINBOW }} />
      Any colour
      <input ref={ref} type="color" defaultValue={value} aria-label="Any colour"
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0" />
    </label>
  );
};

/** Slides evenly from thin to thick, whatever the range. Reports once, on letting go, so it is one undo. */
export const SizeSlider: React.FC<{
  label: string;
  value: number;
  range: readonly [min: number, max: number];
  preview: (value: number) => React.ReactNode;
  onPick: (value: number) => void;
  compact?: boolean;
  /** It is written beside the slider already */
  hideLabel?: boolean;
}> = ({ label, value, range: [min, max], preview, onPick, compact, hideLabel }) => {
  const ref = useRef<HTMLInputElement | null>(null);
  const toStep = (v: number) => Math.round((Math.log(Math.min(max, Math.max(min, v)) / min) / Math.log(max / min)) * 100);
  const [step, setStep] = useState(toStep(value));
  const toSize = (n: number) => Math.round(min * (max / min) ** (n / 100) * 10) / 10;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const settled = () => onPick(toSize(Number(el.value)));
    el.addEventListener('change', settled);
    return () => el.removeEventListener('change', settled);
  });
  return (
    <label className="flex min-h-9 max-w-full shrink-0 items-center gap-3 text-xs text-[var(--text-secondary)]">
      {hideLabel ? null : label}
      <input ref={ref} type="range" min={0} max={100} value={step} aria-label={label}
        onChange={(e) => setStep(Number(e.target.value))} className={`h-9 accent-[#0f766e] ${compact ? 'w-32' : 'w-52 min-w-0'}`} />
      <span className={`flex h-9 items-center justify-center overflow-hidden ${compact ? 'w-10' : 'w-24 shrink-0'}`}>
        {preview(toSize(step))}
      </span>
    </label>
  );
};

export const ShapeIcon: React.FC<{ kind: ReadyShape }> = ({ kind }) => (
  <svg viewBox="0 0 2400 2400" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={170}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={strokePath(
      kind === 'line' || kind === 'arrow' || kind === 'double-arrow' ? readyShape(kind, 250, 1200, 2150, 1200)
        : kind === 'brace' ? readyShape(kind, 850, 250, 1550, 2150)
          : readyShape(kind, 250, 450, 2150, 1950)
    )} />
  </svg>
);

export type FormatRow = 'fill' | 'outline' | 'words' | 'become' | 'arrange';

/** A coloured bar under the icon or word shows the present colour, as in Word */
export const FormatButton: React.FC<{
  label: string;
  color: string | null;
  open: boolean;
  onClick: () => void;
  children?: React.ReactNode;
}> = ({ label, color, open, onClick, children }) => (
  <button type="button" aria-label={label} title={label} aria-expanded={open} onClick={onClick}
    className={`${button} bg-[var(--bg-subtle)] ${open ? chosen : quiet}`}>
    <span className="flex flex-col items-center gap-0.5">
      <span className="flex items-center gap-1">{children ?? label}</span>
      <span
        className="h-1.5 w-full min-w-6 rounded-sm ring-1 ring-black/25 dark:ring-white/40"
        style={
          color
            ? { backgroundColor: color }
            : { background: 'linear-gradient(to top right, #fff 44%, #dc2626 44% 56%, #fff 56%)' }
        }
      />
    </span>
  </button>
);

const DASHES = [
  ['Solid', 'solid', undefined],
  ['Dashed', 'dash', '9 6'],
  ['Dotted', 'dot', '1 6'],
] as const;

export const FormatRows: React.FC<{
  row: FormatRow;
  format: InkFormat;
  picked: readonly InkStroke[];
  ink: InkTools;
  onCopy?: () => void;
}> = ({ row, format, picked, ink, onCopy }) => {
  const { prefs, change } = ink;
  const mine: Swatches = prefs.myColors.map((c) => [`My colour ${c}`, c] as const);
  const colors = (label: string, swatches: Swatches, current: string | null, onPick: (color: string) => void) => (
    <>
      <Colors label={label} colors={swatches} current={current} onPick={onPick} />
      {mine.length > 0 && <Colors label="My colours" colors={mine} current={current} onPick={onPick} />}
      <AnyColor
        value={current ?? '#1d4ed8'}
        onPick={(color) => {
          onPick(color);
          ink.addMyColor(color);
        }}
      />
    </>
  );

  if (row === 'fill' && format.hasFill) {
    const { fill } = format;
    return (
      <BarRow id="ink-fill" label="Fill">
        <button type="button" aria-pressed={!fill} onClick={() => format.setFill(undefined)}
          className={`${button} bg-[var(--bg-subtle)] px-2.5 ${fill ? quiet : chosen}`}>
          No fill
        </button>
        {fill && (
          <SizeSlider key={fill.opacity} compact label="Strength" value={fill.opacity * 100} range={[8, 100]}
            preview={(v) => `${Math.round(v)}%`} onPick={(v) => format.setStrength(Math.round(v) / 100)} />
        )}
        {colors('Fill colours', FILLS, fill?.color ?? null, format.setFill)}
      </BarRow>
    );
  }
  if (row === 'outline' && format.hasOutline) {
    const { color, width, dash } = format.outline;
    return (
      <BarRow id="ink-outline" label="Outline">
        <div role="group" aria-label="Outline style" className={group}>
          <button type="button" aria-pressed={dash === 'none'} disabled={!format.canHideOutline && dash !== 'none'}
            title={format.canHideOutline ? 'No outline' : 'Give the shape a fill first, or it would be invisible'}
            onClick={() => format.setOutline({ dash: 'none' })} className={`${button} ${dash === 'none' ? chosen : quiet}`}>
            None
          </button>
          {DASHES.map(([label, id, pattern]) => (
            <button key={id} type="button" aria-label={label} title={label} aria-pressed={(dash ?? 'solid') === id}
              onClick={() => format.setOutline({ dash: id })} className={`${button} ${(dash ?? 'solid') === id ? chosen : quiet}`}>
              <svg viewBox="0 0 30 6" className="h-2 w-8" stroke="currentColor" strokeWidth={3} strokeLinecap="round" aria-hidden>
                <path d="M2 3H28" strokeDasharray={pattern} />
              </svg>
            </button>
          ))}
        </div>
        <SizeSlider key={width} compact label="Thickness" value={width} range={SIZES.shape}
          preview={(v) => <span className="w-full rounded-full" style={{ height: Math.max(1, v * 0.1), backgroundColor: color }} />}
          onPick={(v) => format.setOutline({ width: v })} />
        {colors('Outline colours', LINES, dash === 'none' ? null : color, (c) => format.setOutline({ color: c }))}
      </BarRow>
    );
  }
  if (row === 'words' && format.hasFill) {
    const { color, size } = format.words;
    const [only] = picked;
    return (
      <BarRow id="ink-words" label="Text">
        {picked.length === 1 && (
          <button type="button" onClick={() => typeIn(only)} className={`${button} bg-[var(--bg-subtle)] px-2.5 ${quiet}`}>
            <Pencil className="h-3.5 w-3.5" />
            {only.text ? 'Edit text' : 'Add text'}
          </button>
        )}
        <SizeSlider key={size} compact label="Text size" value={size} range={SIZES.text}
          preview={(v) => <span style={{ fontSize: Math.min(30, v * 0.09) }}>Aa</span>} onPick={(v) => format.setWords({ size: v })} />
        {colors('Text colours', LINES, color, (c) => format.setWords({ color: c }))}
      </BarRow>
    );
  }
  if (row === 'become' && format.hasShapes) {
    const { shapes } = format;
    return (
      <BarRow id="ink-become" label="Change shape">
        <span className="shrink-0 text-xs text-[var(--text-secondary)]">Change to</span>
        <div className="flex shrink-0 items-center">
          {READY_SHAPES.map(([kind, name]) => {
            const isNow = shapes.every((s) => s.shape === kind);
            return (
              <button key={kind} type="button" aria-label={name} title={name} aria-pressed={isNow}
                disabled={!shapes.every((s) => canBecome(s, kind))}
                onClick={() => {
                  if (!isNow) changeStrokes(shapes, (s) => reshape(s, kind));
                }}
                className={`${button} ${isNow ? chosen : quiet}`}>
                <ShapeIcon kind={kind} />
              </button>
            );
          })}
        </div>
      </BarRow>
    );
  }
  if (row === 'arrange' && picked.length > 0) {
    const turnBy = (degrees: number) => {
      const after = new Map(rotateInk(picked, degrees).map((s) => [s.id, s]));
      changeStrokes(picked, (s) => after.get(s.id) ?? s);
    };
    const angle = Math.round(frameOf(picked).angle);
    const actions = [
      ['Bring to front', ArrowUpToLine, () => layerSelectedInk(true)],
      ['Send to back', ArrowDownToLine, () => layerSelectedInk(false)],
      ['Turn left', RotateCcw, () => turnBy(-90)],
      ['Turn right', RotateCw, () => turnBy(90)],
      ['Flip across', FlipHorizontal2, () => changeStrokes(picked, (s) => flipInk(s, true))],
      ['Flip down', FlipVertical2, () => changeStrokes(picked, (s) => flipInk(s, false))],
    ] as const;
    return (
      <BarRow id="ink-arrange" label="Arrange">
        {onCopy && (
          <button type="button" title="Copy, to put it on another page too" onClick={onCopy} className={`${button} bg-[var(--bg-subtle)] ${quiet}`}>
            <Copy className="h-4 w-4" />
            Copy to another page
          </button>
        )}
        {actions.map(([label, Icon, run]) => (
          <button key={label} type="button" onClick={run} className={`${button} bg-[var(--bg-subtle)] ${quiet}`}>
            <Icon className="h-4 w-4" />
            {label}
          </button>
        ))}
        {angle !== 0 && (
          <button type="button" onClick={() => turnBy(-frameOf(picked).angle)} className={`${button} bg-[var(--bg-subtle)] ${quiet}`}>
            Straighten ({angle}°)
          </button>
        )}
        <button type="button" aria-pressed={prefs.keepRatio} title="Pulling a corner keeps the shape's proportions"
          onClick={() => change({ keepRatio: !prefs.keepRatio })}
          className={`${button} ${prefs.keepRatio ? chosen : `bg-[var(--bg-subtle)] ${quiet}`}`}>
          <Proportions className="h-4 w-4" />
          Keep proportions: {prefs.keepRatio ? 'on' : 'off'}
        </button>
      </BarRow>
    );
  }
  return null;
};
