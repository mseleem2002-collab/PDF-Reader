import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ALargeSmall, Bandage, Check, ChevronDown, Copy, Ellipsis, Eraser, Eye, EyeOff, Hand, Highlighter, Lasso, PenLine, PenTool, Plus, Pointer, Redo2, Shapes, Trash2, Type, Undo2, WandSparkles,
} from 'lucide-react';
import {
  changeStrokes, coverAllTape, deleteSelectedInk, duplicateSelectedInk, liftAllTape, selectedInk, useInkSelection, useInkState, usePageInk,
  typeIn, useInkTyping, type InkSync,
} from '../lib/inkStore';
import { isClosedShape, strokePath, type InkFill, type InkInput, type InkTool } from '../lib/ink';
import { READY_SHAPES, readyShape } from '../lib/inkShapes';
import { layoutText } from '../lib/inkText';
import { COLORS, MORE_COLORS, SIZES, type InkTools } from '../lib/inkTools';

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
  ['text', 'Text', Type],
  ['shape', 'Shapes', Shapes],
  ['lasso', 'Lasso', Lasso],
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
/** Slides evenly from thin to thick, whatever the range. Reports once, on letting go, so it is one undo. */
const SizeSlider: React.FC<{
  label: string;
  value: number;
  range: readonly [min: number, max: number];
  preview: (value: number) => React.ReactNode;
  onPick: (value: number) => void;
}> = ({ label, value, range: [min, max], preview, onPick }) => {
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
    <label className="flex min-h-9 shrink-0 items-center gap-3 text-xs text-[var(--text-secondary)]">
      {label}
      <input ref={ref} type="range" min={0} max={100} value={step} aria-label={label}
        onChange={(e) => setStep(Number(e.target.value))} className="h-9 w-52 accent-[#0f766e]" />
      <span className="flex h-9 w-24 items-center justify-center overflow-hidden">{preview(toSize(step))}</span>
    </label>
  );
};

const ShapeIcon: React.FC<{ kind: Exclude<InkInput['shape'], 'convert'> }> = ({ kind }) => (
  <svg viewBox="0 0 2400 2400" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth={170}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={strokePath(
      kind === 'line' || kind.endsWith('arrow') ? readyShape(kind, 250, 1200, 2150, 1200)
        : kind === 'brace' ? readyShape(kind, 850, 250, 1550, 2150)
          : readyShape(kind, 250, 450, 2150, 1950)
    )} />
  </svg>
);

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
  const isConverting = tool === 'shape' && prefs.shapeKind === 'convert';
  const pen = tool && tool !== 'eraser' && tool !== 'lasso' && !isConverting ? tool : null;
  useInkSelection();
  const typing = useInkTyping();
  const pickedPage = usePageInk(typing?.stroke.page ?? -1);
  const typedIn = typing && !typing.isNew ? pickedPage.filter((s) => s.id === typing.stroke.id) : [];
  /** What the bar changes: the lasso's selection, or the text or shape being typed in. Otherwise it sets up the next stroke. */
  const picked = typedIn.length > 0 ? typedIn : selectedInk();
  /** Changing the shape or text just made also sets up the next one */
  const setsNext = pen !== null && (picked.length === 0 || tool === 'shape' || tool === 'text');
  const pickedPens = picked.filter((s) => s.tool === 'pen');
  // Marker colours are too pale for writing, so a mixed selection recolours only its pen strokes
  const toRecolor = pickedPens.length > 0 ? pickedPens : picked;
  const note = SYNC_NOTES[sync];

  /** What the row under the tools shows, if anything */
  const [row, setRow] = useState<'colors' | 'more' | 'size' | 'shapes' | null>(null);
  const toggleRow = (next: NonNullable<typeof row>) => setRow(row === next ? null : next);
  const moreColors = row === 'colors';
  const palette = pen ?? (picked.length > 0 ? (pickedPens.length > 0 ? 'pen' : 'marker') : null);
  const color = pen && picked.length === 0
    ? prefs[pen].color
    : toRecolor.length > 0 && toRecolor.every((s) => s.color === toRecolor[0].color)
      ? toRecolor[0].color
      : null;
  const pickColor = (next: string) => {
    if (pen && setsNext) change({ [pen]: { ...prefs[pen], color: next } });
    if (picked.length > 0) changeStrokes(toRecolor, (s) => ({ ...s, color: next }));
  };
  const mixColor = (next: string) => {
    const myColors = [next, ...prefs.myColors.filter((c) => c !== next)].slice(0, 8);
    change({ myColors, ...(pen && setsNext ? { [pen]: { ...prefs[pen], color: next } } : {}) });
    if (picked.length > 0) changeStrokes(toRecolor, (s) => ({ ...s, color: next }));
  };
  const sizable = picked.filter((s) => s.nib !== 'tape');
  const isTextSize = picked.length > 0 ? typedIn.length > 0 || sizable.every((s) => s.text) : tool === 'text';
  const sizeKind =
    picked.length > 0
      ? isTextSize ? 'text' : sizable.every((s) => s.tool === 'marker') ? 'marker' : 'pen'
      : tool === 'eraser' ? 'eraser' : pen !== 'tape' ? pen : null;
  const size =
    picked.length > 0
      ? sizable.length > 0 ? ((isTextSize ? (sizable[0].textSize ?? prefs.text.width) : sizable[0].width) ?? 0) : null
      : tool === 'eraser' ? prefs.eraser.reach : pen && pen !== 'tape' ? prefs[pen].width : null;
  const pickSize = (next: number) => {
    if (picked.length > 0) {
      changeStrokes(isTextSize ? sizable : sizable.filter((s) => !s.nib || s.nib === 'fountain'), (s) =>
        isTextSize ? layoutText({ ...s, textSize: next }) : { ...s, width: next }
      );
    }
    if (tool === 'eraser') change({ eraser: { ...prefs.eraser, reach: next } });
    else if (pen && setsNext && sizeKind === (tool === 'text' ? 'text' : picked.length > 0 ? 'pen' : pen)) {
      change({ [pen]: { ...prefs[pen], width: next } });
    }
  };
  const sizePreview = (value: number) =>
    sizeKind === 'text' ? <span style={{ fontSize: Math.min(34, value * 0.09) }}>Aa</span>
      : sizeKind === 'eraser' ? (
        <span className="shrink-0 rounded-full border-[1.5px] border-current" style={{ width: value * 2, height: value * 2 }} />
      ) : <span className="w-full rounded-full bg-current" style={{ height: Math.max(1, value * 0.1), color: color ?? undefined }} />;

  const fillable = picked.filter((s) => s.nib === 'text' || isClosedShape(s));
  const fillTool = tool === 'text' || (tool === 'shape' && !isConverting) ? tool : null;
  const fill = picked.length > 0 ? fillable[0]?.fill : fillTool ? prefs.fills[fillTool] : undefined;
  const pickFill = (next: InkFill | undefined) => {
    if (picked.length > 0) changeStrokes(fillable, (s) => ({ ...s, fill: next }));
    if (fillTool) change({ fills: { ...prefs.fills, [fillTool]: next } });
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
          onClick={() => toggleRow('colors')}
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

  // The bar takes its room from the page, so the page scrolls by as much and stays where it was under the pen
  const barRef = useRef<HTMLDivElement | null>(null);
  const barHeight = useRef(0);
  const keepPageStill = (height: number) => {
    const page = document.getElementById('pdf-scroll-container');
    if (page) page.scrollTop += height - barHeight.current;
    barHeight.current = height;
  };
  useLayoutEffect(() => {
    keepPageStill(barRef.current?.offsetHeight ?? 0);
  });
  useLayoutEffect(() => () => keepPageStill(0), []);

  return (
    <div ref={barRef}>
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
            onClick={() => {
              onPickTool(id);
              setRow(id === 'shape' ? 'shapes' : row === 'shapes' ? null : row);
            }} className={`${button} ${tool === id ? chosen : quiet}`}>
            <Icon className="h-4 w-4" />
            {tool === id && <span>{label}</span>}
          </button>
        ))}
      </div>

      {pen && picked.length === 0 && colorButtons('Ink colour')}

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
        </>
      )}

      {picked.length > 0 && (
        <>
          {colorButtons('Colour of the selection')}
          {typedIn.length === 0 && (
            <div role="group" aria-label="Selection" className={group}>
              {picked.length === 1 && fillable.length === 1 && (
                <button type="button" aria-label={picked[0].text ? 'Edit text' : 'Add text'} title={picked[0].text ? 'Edit text' : 'Add text'}
                  onClick={() => typeIn(picked[0])} className={`${button} ${quiet}`}>
                  <Type className="h-4 w-4" />
                </button>
              )}
              <button type="button" aria-label="Duplicate" title="Duplicate" onClick={duplicateSelectedInk}
                className={`${button} ${quiet}`}>
                <Copy className="h-4 w-4" />
              </button>
              <button type="button" aria-label="Delete" title="Delete" onClick={deleteSelectedInk}
                className={`${button} text-red-600 dark:text-red-400`}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          )}
        </>
      )}

      {tool === 'shape' && (
        <button type="button" aria-label="Choose a shape" title="Choose a shape" aria-expanded={row === 'shapes'}
          onClick={() => toggleRow('shapes')} className={`${button} bg-[var(--bg-subtle)] ${row === 'shapes' ? chosen : quiet}`}>
          {prefs.shapeKind === 'convert' ? <WandSparkles className="h-4 w-4" /> : <ShapeIcon kind={prefs.shapeKind} />}
          <ChevronDown className="h-3 w-3" />
        </button>
      )}

      {size !== null && (
        <button type="button" aria-label="Size" title="Size" aria-expanded={row === 'size'} onClick={() => toggleRow('size')}
          className={`${button} bg-[var(--bg-subtle)] ${row === 'size' ? chosen : quiet}`}>
          {sizeKind === 'text' ? <ALargeSmall className="h-4 w-4" /> : (
            <span
              className={`rounded-full ${sizeKind === 'eraser' ? 'border-[1.5px] border-current' : 'bg-current'}`}
              style={
                sizeKind === 'eraser'
                  ? { width: Math.max(5, Math.min(20, size)), height: Math.max(5, Math.min(20, size)) }
                  : { width: 18, height: Math.max(1.5, Math.min(14, size * (sizeKind === 'marker' ? 0.035 : 0.12))) }
              }
            />
          )}
          Size
        </button>
      )}

      {tool === 'lasso' && picked.length === 0 && (
        <span className="shrink-0 text-xs whitespace-nowrap text-[var(--text-secondary)]">
          Draw a loop around your ink, or tap one stroke
        </span>
      )}

      {isConverting && (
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

      <button type="button" aria-label="More options" title="More options" aria-expanded={row === 'more'}
        onClick={() => toggleRow('more')}
        className={`${button} ${row === 'more' ? chosen : quiet}`}>
        <Ellipsis className="h-4 w-4" />
        More
        {(!ink.showInk || !showHighlights) && <EyeOff className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />}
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
    {row === 'shapes' && tool === 'shape' && (
      <div
        id="ink-shapes"
        role="group"
        aria-label="Shapes"
        className="scrollbar-none flex items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1"
      >
        <span className="ml-auto" />
        <button type="button" aria-pressed={isConverting} title="Tap a figure you drew to make it a real shape"
          onClick={() => change({ shapeKind: 'convert' })} className={`${button} ${isConverting ? chosen : quiet}`}>
          <WandSparkles className="h-4 w-4" />
          From my drawing
        </button>
        {READY_SHAPES.map(([kind, name]) => (
          <button key={kind} type="button" aria-label={name} title={name} aria-pressed={prefs.shapeKind === kind}
            onClick={() => change({ shapeKind: kind })} className={`${button} ${prefs.shapeKind === kind ? chosen : quiet}`}>
            <ShapeIcon kind={kind} />
          </button>
        ))}
        {!isConverting && (
          <span className="shrink-0 pl-2 text-xs whitespace-nowrap text-[var(--text-secondary)]">
            Drag to place. Tap a shape to move or resize it, and tap again to type in it.
          </span>
        )}
        <span className="mr-auto" />
      </div>
    )}
    {row === 'size' && size !== null && (
      <div
        id="ink-size"
        className="scrollbar-none flex items-center gap-3 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1"
      >
        <span className="ml-auto" />
        <SizeSlider
          key={`${sizeKind}-${size}`}
          label={sizeKind === 'text' ? 'Text size' : sizeKind === 'eraser' ? 'Eraser size' : 'Thickness'}
          value={size}
          range={SIZES[sizeKind ?? 'pen']}
          preview={sizePreview}
          onPick={pickSize}
        />
        {(fillTool || fillable.length > 0) && (
          <div role="group" aria-label="Background" className={group}>
            {(
              [
                ['No background', undefined],
                ['White', 'paper'],
                ['Tinted', 'tint'],
              ] as const
            ).map(([label, value]) => (
              <button key={label} type="button" aria-pressed={fill === value} onClick={() => pickFill(value)}
                className={`${button} px-2.5 ${fill === value ? chosen : quiet}`}>
                {label}
              </button>
            ))}
          </div>
        )}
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
        <div role="group" aria-label="Show on the page" className={group}>
          {eye('drawings', ink.showInk, () => ink.setShowInk(!ink.showInk))}
          {eye('highlights', showHighlights, () => onShowHighlights(!showHighlights))}
        </div>
        <span className="mr-auto" />
      </div>
    )}
    </div>
  );
};
