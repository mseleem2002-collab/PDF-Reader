import React from 'react';
import { Check, Eraser, Eye, EyeOff, Hand, Highlighter, PenLine, Pointer, Redo2, Shapes, Undo2 } from 'lucide-react';
import { useInkState, type InkSync } from '../lib/inkStore';
import type { InkTool } from '../lib/ink';
import { COLORS, WIDTHS, type InkTools } from '../lib/inkTools';

const SYNC_NOTES: Partial<Record<InkSync, readonly [label: string, help: string]>> = {
  signed_out: ['This device only', 'Sign in to Cloud Sync to see your drawings on your other devices'],
  no_table: ['This device only', 'Drawings are saved here. To sync them, run the drawing SQL in Supabase once'],
  offline: ['Waiting to sync', 'Drawings are saved here and will sync when the connection is back'],
  not_saved: ['Not saved', 'This device could not save your drawings. They will be lost when the app closes'],
};

const TOOLS: ReadonlyArray<readonly [id: InkTool, label: string, icon: typeof PenLine]> = [
  ['pen', 'Pen', PenLine],
  ['marker', 'Marker', Highlighter],
  ['shape', 'Make shape', Shapes],
  ['eraser', 'Erase ink', Eraser],
];

const group = 'flex shrink-0 items-center rounded-lg bg-[var(--bg-subtle)]';
const button =
  'inline-flex h-9 min-w-9 shrink-0 items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-medium whitespace-nowrap';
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
  const pen = tool === 'pen' || tool === 'marker' ? tool : null;
  const note = SYNC_NOTES[sync];

  const eye = (label: string, on: boolean, toggle: () => void) => (
    <button type="button" aria-pressed={on} aria-label={`Show ${label}`} title={`${on ? 'Hide' : 'Show'} ${label}`}
      onClick={toggle} className={`${button} ${on ? quiet : 'text-amber-700 dark:text-amber-300'}`}>
      {on ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
      {label === 'drawings' ? 'Ink' : 'Highlights'}
    </button>
  );

  return (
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
          <div role="group" aria-label="Ink colour" className={group}>
            {COLORS[pen].map(([name, color]) => (
              <button key={color} type="button" aria-label={name} title={name} aria-pressed={prefs[pen].color === color}
                onClick={() => change({ [pen]: { ...prefs[pen], color } })}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center">
                <span
                  className={`h-5 w-5 rounded-full ring-1 ring-black/25 dark:ring-white/40 ${
                    prefs[pen].color === color
                      ? 'outline-2 outline-offset-2 outline-[var(--accent)]'
                      : ''
                  }`}
                  style={{ backgroundColor: color }}
                />
              </button>
            ))}
          </div>
          <div role="group" aria-label="Ink thickness" className={group}>
            {WIDTHS[pen].map(([name, width], i) => (
              <button key={name} type="button" aria-label={name} title={name} aria-pressed={prefs[pen].width === width}
                onClick={() => change({ [pen]: { ...prefs[pen], width } })}
                className={`${button} ${prefs[pen].width === width ? chosen : quiet}`}>
                <span className="w-4 rounded-full bg-current" style={{ height: `${[1.5, 3, 6][i]}px` }} />
              </button>
            ))}
          </div>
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
            Hold for shape: {prefs.holdForShape ? 'on' : 'off'}
          </button>
        </>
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
  );
};
