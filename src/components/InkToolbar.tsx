import React, { useEffect, useRef, useState } from 'react';
import {
  Bandage, Check, Copy, Ellipsis, Eraser, Eye, EyeOff, Hand, Highlighter, Lasso, PenLine, PenTool, Plus, Pointer, Redo2, Shapes, Trash2, Undo2,
} from 'lucide-react';
import {
  changeStrokes, coverAllTape, deleteSelectedInk, duplicateSelectedInk, liftAllTape, selectedInk, useInkSelection, useInkState,
  type InkSync,
} from '../lib/inkStore';
import type { InkTool } from '../lib/ink';
import { COLORS, ERASER_SIZES, MORE_COLORS, WIDTHS, type InkTools } from '../lib/inkTools';

const SYNC_NOTES: Partial<Record<InkSync, readonly [label: string, help: string]>> = {
  signed_out: ['This device only', 'Sign in to Cloud Sync to see your drawings on your other devices'],
  no_table: ['This device only', 'Drawings are saved here. To sync them, run the drawing SQL in Supabase once'],
  offline: ['Waiting to sync', 'Drawings are saved here and will sync when the connection is back'],
  not_saved: ['Not saved', 'This device could not save your drawings. They will be lost when the app closes'],
};

const TOOLS: ReadonlyArray<readonly [id: InkTool, label: string, icon: typeof PenLine]> = [
  ['pen', 'Pen', PenLine],
  ['fountain', 'Fountain', PenTool],
  ['marker', 'Marker', Highlighter],
  ['tape', 'Tape', Bandage],
  ['lasso', 'Lasso', Lasso],
  ['shape', 'Make shape', Shapes],
  ['eraser', 'Erase ink', Eraser],
];

const group = 'flex shrink-0 items-center rounded-lg bg-[var(--bg-subtle)]';
const button =
  'inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium whitespace-nowrap';

type Swatches = ReadonlyArray<readonly [name: string, hex: string]>;

const Colors: React.FC<{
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
const AnyColor: React.FC<{ value: string; onPick: (color: string) => void }> = ({ value, onPick }) => {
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

const RAINBOW = 'conic-gradient(#ef4444, #facc15, #22c55e, #38bdf8, #6366f1, #d946ef, #ef4444)';
const quiet = 'text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-35';
const chosen = 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs ring-1 ring-[var(--accent)]/50';

/** The second toolbar row, shown while drawing is on. It pushes the page down and never covers it. */
export const InkToolbar: React.FC<{
  ink: InkTools;
  touch: boolean;
  showHighlights: boolean;
  onShowHighlights: (show: boolean) => void;
  onPickTool: (tool: InkTool) => void;
  onUndo: () => void;
  onRedo: () => void;
}> = ({ ink, touch, showHighlights, onShowHighlights, onPickTool, onUndo, onRedo }) => {
  const { canUndo, canRedo, sync } = useInkState();
  const { prefs, tool, change } = ink;
  const pen = tool === 'pen' || tool === 'fountain' || tool === 'marker' || tool === 'tape' ? tool : null;
  useInkSelection();
  const picked = tool === 'lasso' ? selectedInk() : [];
  const pickedPens = picked.filter((s) => s.tool === 'pen');
  // Marker colours are too pale for writing, so a mixed selection recolours only its pen strokes
  const toRecolor = pickedPens.length > 0 ? pickedPens : picked;
  const note = SYNC_NOTES[sync];

  /** What the row under the tools shows, if anything */
  const [row, setRow] = useState<'colors' | 'more' | null>(null);
  const moreColors = row === 'colors';
  const palette = pen ?? (picked.length > 0 ? (pickedPens.length > 0 ? 'pen' : 'marker') : null);
  const color = pen
    ? prefs[pen].color
    : toRecolor.length > 0 && toRecolor.every((s) => s.color === toRecolor[0].color)
      ? toRecolor[0].color
      : null;
  const pickColor = (next: string) => {
    if (pen) change({ [pen]: { ...prefs[pen], color: next } });
    else changeStrokes(toRecolor, (s) => ({ ...s, color: next }));
  };
  const mixColor = (next: string) => {
    const myColors = [next, ...prefs.myColors.filter((c) => c !== next)].slice(0, 8);
    change({ myColors, ...(pen ? { [pen]: { ...prefs[pen], color: next } } : {}) });
    if (!pen) changeStrokes(toRecolor, (s) => ({ ...s, color: next }));
  };
  const colorButtons = (label: string) => {
    if (!palette) return null;
    // A colour from the second row stays in view after that row is closed
    // and takes the last one's place, because the bar is full on an iPad
    const isExtra = color && !COLORS[palette].some(([, c]) => c === color);
    const shown = isExtra ? [...COLORS[palette].slice(0, -1), ['Current colour', color] as const] : COLORS[palette];
    return (
      <Colors label={label} colors={shown} current={color} onPick={pickColor}>
        <button type="button" aria-label="More colours" title="More colours" aria-expanded={moreColors}
          onClick={() => setRow(moreColors ? null : 'colors')}
          className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${moreColors ? chosen : ''}`}>
          <span className="flex h-5 w-5 items-center justify-center rounded-full" style={{ background: RAINBOW }}>
            <Plus className="h-3.5 w-3.5 rounded-full bg-white text-black" />
          </span>
        </button>
      </Colors>
    );
  };

  const eye = (label: string, on: boolean, toggle: () => void) => (
    <button type="button" aria-pressed={on} aria-label={`Show ${label}`} title={`${on ? 'Hide' : 'Show'} ${label}`}
      onClick={toggle} className={`${button} ${on ? quiet : 'text-amber-700 dark:text-amber-300'}`}>
      {on ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
      {label === 'drawings' ? 'Ink' : 'Highlights'}
    </button>
  );

  return (
    <>
    <div
      id="ink-toolbar"
      role="toolbar"
      aria-label="Drawing tools"
      className="scrollbar-none flex items-center gap-2 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1"
    >
      <div role="group" aria-label="Highlights while drawing" className={`${group} ml-auto`}>
        {(
          [
            ['draw', 'Draw only', 'Highlights are locked while you draw'],
            ['both', 'Both', 'Draw and highlight together. Tap a highlight with a finger to open it'],
          ] as const
        ).map(([mode, label, help]) => (
          <button key={mode} type="button" title={help} aria-pressed={prefs.mode === mode}
            onClick={() => change({ mode })} className={`${button} px-2.5 ${prefs.mode === mode ? chosen : quiet}`}>
            {label}
          </button>
        ))}
      </div>

      <div role="group" aria-label="Ink tool" className={group}>
        {TOOLS.map(([id, label, Icon]) => (
          <button key={id} type="button" data-ink-tool={id} aria-label={label} title={label} aria-pressed={tool === id}
            onClick={() => onPickTool(id)} className={`${button} ${tool === id ? chosen : quiet}`}>
            <Icon className="h-4 w-4" />
            {tool === id && <span>{label}</span>}
          </button>
        ))}
      </div>

      {pen && (
        <>
          {colorButtons('Ink colour')}
          {pen !== 'tape' && (
            <div role="group" aria-label="Ink thickness" className={group}>
              {WIDTHS[pen].map(([name, width], i) => (
                <button key={name} type="button" aria-label={name} title={name} aria-pressed={prefs[pen].width === width}
                  onClick={() => change({ [pen]: { ...prefs[pen], width } })}
                  className={`${button} ${prefs[pen].width === width ? chosen : quiet}`}>
                  <span className="w-4 rounded-full bg-current" style={{ height: `${[1.5, 3, 6][i]}px` }} />
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {tool === 'tape' && (
        <div role="group" aria-label="All tape in this book" className={group}>
          <button type="button" onClick={coverAllTape} className={`${button} ${quiet}`}>Cover all</button>
          <button type="button" onClick={liftAllTape} className={`${button} ${quiet}`}>Lift all</button>
        </div>
      )}

      {tool === 'eraser' && (
        <>
          <div role="group" aria-label="What the eraser removes" className={group}>
            {(
              [
                [false, 'Whole line', 'Removes every line it touches'],
                [true, 'Part', 'Rubs out only the part it touches'],
              ] as const
            ).map(([cuts, label, help]) => (
              <button key={label} type="button" title={help} aria-pressed={prefs.eraser.cuts === cuts}
                onClick={() => change({ eraser: { ...prefs.eraser, cuts } })}
                className={`${button} px-2.5 ${prefs.eraser.cuts === cuts ? chosen : quiet}`}>
                {label}
              </button>
            ))}
          </div>
          <div role="group" aria-label="Eraser size" className={group}>
            {ERASER_SIZES.map(([name, reach], i) => (
              <button key={name} type="button" aria-label={name} title={name} aria-pressed={prefs.eraser.reach === reach}
                onClick={() => change({ eraser: { ...prefs.eraser, reach } })}
                className={`${button} ${prefs.eraser.reach === reach ? chosen : quiet}`}>
                <span className="rounded-full border-[1.5px] border-current" style={{ width: 7 + i * 5, height: 7 + i * 5 }} />
              </button>
            ))}
          </div>
        </>
      )}

      {picked.length > 0 && (
        <>
          {colorButtons('Colour of the selection')}
          <button type="button" onClick={duplicateSelectedInk} className={`${button} bg-[var(--bg-subtle)] ${quiet}`}>
            <Copy className="h-3.5 w-3.5" />
            Duplicate
          </button>
          <button type="button" onClick={deleteSelectedInk}
            className={`${button} bg-[var(--bg-subtle)] text-red-600 dark:text-red-400`}>
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
        </>
      )}

      {tool === 'lasso' && picked.length === 0 && (
        <span className="shrink-0 text-xs whitespace-nowrap text-[var(--text-secondary)]">
          Draw a loop around your ink, or tap one stroke
        </span>
      )}

      {tool === 'shape' && (
        <span className="shrink-0 text-xs whitespace-nowrap text-[var(--text-secondary)]">
          Tap a figure you drew, or draw through all its lines
        </span>
      )}

      <div className={group}>
        <button type="button" aria-label="Undo drawing" title="Undo (Ctrl/Cmd+Z)" disabled={!canUndo} onClick={onUndo}
          className={`${button} ${quiet}`}>
          <Undo2 className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Redo drawing" title="Redo (Ctrl/Cmd+Shift+Z)" disabled={!canRedo} onClick={onRedo}
          className={`${button} ${quiet}`}>
          <Redo2 className="h-4 w-4" />
        </button>
      </div>

      <div role="group" aria-label="Show on the page" className={group}>
        {eye('drawings', ink.showInk, () => ink.setShowInk(!ink.showInk))}
        {eye('highlights', showHighlights, () => onShowHighlights(!showHighlights))}
      </div>

      <button type="button" aria-label="More options" title="More options" aria-expanded={row === 'more'}
        onClick={() => setRow(row === 'more' ? null : 'more')}
        className={`${button} ${row === 'more' ? chosen : quiet}`}>
        <Ellipsis className="h-4 w-4" />
        More
      </button>

      {note && (
        <span role="status" title={note[1]}
          className={`shrink-0 text-[11px] whitespace-nowrap ${
            sync === 'not_saved' ? 'font-semibold text-red-600 dark:text-red-400' : 'text-[var(--text-muted)]'
          }`}>
          {note[0]}
        </span>
      )}

      <button type="button" id="ink-done-btn" onClick={() => ink.setOpen(false)}
        className={`${button} sticky right-0 mr-auto bg-[#0f766e] px-3 text-white hover:bg-[#0d645d]`}>
        <Check className="h-3.5 w-3.5" />
        Done
      </button>
    </div>
    {moreColors && palette && (
      <div
        id="ink-more-colors"
        className="scrollbar-none flex items-center gap-2 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1"
      >
        <span className="ml-auto" />
        <Colors label="More colours" colors={MORE_COLORS[palette]} current={color} onPick={pickColor} />
        {prefs.myColors.length > 0 && (
          <Colors label="My colours" colors={prefs.myColors.map((c) => [`My colour ${c}`, c] as const)} current={color}
            onPick={pickColor} />
        )}
        <AnyColor value={color ?? '#1d4ed8'} onPick={mixColor} />
        <span className="mr-auto" />
      </div>
    )}
    {row === 'more' && (
      <div
        id="ink-more-options"
        className="scrollbar-none flex items-center gap-2 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1"
      >
        <span className="ml-auto" />
        <button type="button" aria-pressed={prefs.holdForShape}
          title={
            prefs.holdForShape
              ? 'On: draw a figure and keep the pen still at the end to make it a real shape'
              : 'Off: figures stay exactly as you draw them'
          }
          onClick={() => change({ holdForShape: !prefs.holdForShape })}
          className={`${button} bg-[var(--bg-subtle)] ${
            prefs.holdForShape ? 'text-[var(--accent)]' : quiet
          }`}>
          <Shapes className="h-3.5 w-3.5" />
          Hold for shape: {prefs.holdForShape ? 'on' : 'off'}
        </button>
        {touch && (
          <button type="button" aria-pressed={ink.fingerDraws}
            title={ink.fingerDraws ? 'One finger draws, two fingers scroll' : 'A finger scrolls, only the Pencil draws'}
            onClick={() => change({ fingerDraws: !ink.fingerDraws })}
            className={`${button} bg-[var(--bg-subtle)] ${quiet}`}>
            {ink.fingerDraws ? <Pointer className="h-3.5 w-3.5" /> : <Hand className="h-3.5 w-3.5" />}
            {ink.fingerDraws ? 'Finger draws' : 'Finger scrolls'}
          </button>
        )}
        <span className="mr-auto" />
      </div>
    )}
    </>
  );
};
