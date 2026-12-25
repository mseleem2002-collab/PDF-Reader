import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  Bandage, Brush, Check, ChevronDown, ClipboardPaste, CopyPlus, Ellipsis, Eraser, Eye, EyeOff, Hand, Lasso, Pencil, PenLine, PenTool, Plus, Pointer, Redo2, Shapes, Ruler, Scissors, SendToBack, SquarePen, Stamp, Star, StarOff, Trash2, Type, Undo2, WandSparkles,
} from 'lucide-react';
import {
  changeStrokes, copySelectedInk, coverAllTape, deleteSelectedInk, duplicateSelectedInk, liftAllTape, selectedInk, startPlacing, stopPlacing, useClipboard, useInkSelection, useInkState, usePageInk,
  useInkTyping, usePlacing, type InkSync,
} from '../lib/inkStore';
import type { InkTool } from '../lib/ink';
import { READY_SHAPES } from '../lib/inkShapes';
import { AnyColor, BarRow, button, chosen, Colors, FormatButton, FormatRows, group, quiet, RAINBOW, ShapeIcon, SizeSlider, type FormatRow } from './InkFormat';
import { inkFormat } from '../lib/inkFormat';
import { useSwitches } from '../lib/deviceSwitches';
import { COLORS, KEPT_PENS, MORE_COLORS, SIZES, STAMPS, type InkTools, type SavedPen } from '../lib/inkTools';
import { shownIn, type BarLayout, type InkPart } from '../lib/layout';
import { BarGrip, FloatRoom, TurnBar } from './BarZone';

const SYNC_NOTES: Partial<Record<InkSync, readonly [label: string, help: string]>> = {
  signed_out: ['This device only', 'Sign in to Cloud Sync to see your drawings on your other devices'],
  no_table: ['This device only', 'Drawings are saved here. To sync them, run the drawing SQL in Supabase once'],
  offline: ['Waiting to sync', 'Drawings are saved here and will sync when the connection is back'],
  not_saved: ['Not saved yet', 'This device has trouble with its storage. The app keeps trying. Leave it open until this goes away'],
};

const TOOLS: ReadonlyArray<readonly [id: InkTool, label: string, icon: typeof PenLine]> = [
  ['pen', 'Pen', PenLine],
  ['fountain', 'Fountain', PenTool],
  ['pencil', 'Pencil', Pencil],
  ['marker', 'Marker', Brush],
  ['tape', 'Tape', Bandage],
  ['text', 'Text', Type],
  ['stamp', 'Stamps', Stamp],
  ['shape', 'Shapes', Shapes],
  ['lasso', 'Lasso', Lasso],
  ['eraser', 'Erase ink', Eraser],
];

const FORMAT_ROWS: ReadonlySet<string> = new Set<FormatRow>(['fill', 'outline', 'words', 'become', 'arrange']);

/**
 * The drawing tools, shown while drawing is on. The reader chooses where the bar lies: along an
 * edge, where it takes its room from the page, or floating on it.
 */
export const InkToolbar: React.FC<{
  ink: InkTools;
  touch: boolean;
  showHighlights: boolean;
  onShowHighlights: (show: boolean) => void;
  onPickTool: (tool: InkTool) => void;
  onUndo: () => void;
  onRedo: () => void;
  layout: BarLayout['ink'];
  /** Without it the bar stays on top and cannot be moved, as in a note that fills the screen */
  onLayout?: (next: Partial<BarLayout['ink']>) => void;
}> = ({ layout, onLayout, ink, touch, showHighlights, onShowHighlights, onPickTool, onUndo, onRedo }) => {
  const { canUndo, canRedo, sync } = useInkState();
  const { prefs, tool, change } = ink;
  const isConverting = tool === 'shape' && prefs.shapeKind === 'convert';
  const pen = tool && tool !== 'eraser' && tool !== 'lasso' && !isConverting ? tool : null;
  // Drawn again when the selected ink changes, not only when the selection does
  usePageInk(useInkSelection()?.page ?? -1);
  const typing = useInkTyping();
  const pickedPage = usePageInk(typing?.stroke.page ?? -1);
  const typedIn = typing && !typing.isNew ? pickedPage.filter((s) => s.id === typing.stroke.id) : [];
  /** What the bar changes: the lasso's selection, or the text or shape being typed in. Otherwise it sets up the next stroke. */
  const picked = typedIn.length > 0 ? typedIn : selectedInk();
  const format = inkFormat(ink, tool, picked);
  const setsNext = pen !== null && picked.length === 0;
  const pickedPens = picked.filter((s) => s.tool === 'pen');
  // Marker colours are too pale for writing, so a mixed selection recolours only its pen strokes
  const toRecolor = pickedPens.length > 0 ? pickedPens : picked;
  const note = SYNC_NOTES[sync];

  /** What the row under the tools shows, if anything */
  const [row, setRow] = useState<'colors' | 'more' | 'size' | 'shapes' | 'stamps' | FormatRow | null>(null);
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
    pickColor(next);
    ink.addMyColor(next);
  };
  const sizable = picked.filter((s) => s.nib !== 'tape' && s.nib !== 'text');
  const sizeKind =
    picked.length > 0
      ? sizable.every((s) => s.tool === 'marker') ? 'marker' : 'pen'
      : tool === 'eraser' ? 'eraser' : pen !== 'tape' ? pen : null;
  const size = format.applies
    ? null
    : picked.length > 0
      ? (sizable[0]?.width ?? null)
      : tool === 'eraser' ? prefs.eraser.reach : pen && pen !== 'tape' ? prefs[pen].width : null;
  const pickSize = (next: number) => {
    if (picked.length > 0) changeStrokes(sizable, (s) => ({ ...s, width: next }));
    else if (tool === 'eraser') change({ eraser: { ...prefs.eraser, reach: next } });
    else if (pen) change({ [pen]: { ...prefs[pen], width: next } });
  };
  const sizePreview = (value: number) =>
    sizeKind === 'eraser' ? (
      <span className="shrink-0 rounded-full border-[1.5px] border-current" style={{ width: value * 2, height: value * 2 }} />
    ) : <span className="w-full rounded-full bg-current" style={{ height: Math.max(1, value * 0.1), color: color ?? undefined }} />;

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
  const dock = onLayout ? layout.dock : 'top';
  useLayoutEffect(() => {
    keepPageStill(dock === 'top' ? (barRef.current?.offsetHeight ?? 0) : 0);
  });
  useLayoutEffect(() => () => keepPageStill(0), []);

  const vertical = dock === 'left' || dock === 'right' || (dock === 'float' && layout.place.vertical);
  const at = (id: InkPart) => ({ order: layout.parts.order.indexOf(id) });
  const shows = (id: InkPart) => !layout.parts.hidden.includes(id);
  const switches = useSwitches();
  const tools = shownIn(layout.tools, tool).flatMap((id) =>
    (id === 'pencil' && !switches.pencil) || (id === 'stamp' && !switches.stamps) ? [] : TOOLS.filter((t) => t[0] === id));
  const clipboard = useClipboard();
  const isPlacing = usePlacing();
  const moveInk = (cut: boolean) => {
    copySelectedInk();
    if (cut) deleteSelectedInk();
    onPickTool('lasso');
    setRow(null);
    startPlacing();
  };
  const [myWords, setMyWords] = useState('');
  const pickStamp = (stampText: string) => change({ stampText });
  const addStamp = () => {
    const words = myWords.trim();
    if (!words) return;
    change({ stampText: words, myStamps: [words, ...prefs.myStamps.filter((s) => s !== words)].slice(0, 12) });
    setMyWords('');
  };
  const keptTool = KEPT_PENS.find((id) => id === tool);
  const present: SavedPen | null = keptTool ? { tool: keptTool, ...prefs[keptTool] } : null;
  const isPresent = (p: SavedPen) => p.tool === present?.tool && p.color === present.color && p.width === present.width;
  const isKept = prefs.myPens.some(isPresent);

  const bar = (
    <div ref={barRef} className="ink-bar" data-moves data-dock={dock} data-vertical={vertical || undefined}
      data-side={dock === 'right' || (dock === 'float' && layout.place.x > 0.5) ? 'right' : undefined}
      data-low={layout.place.y > 0.5 || undefined}>
    <div id="ink-toolbar" role="toolbar" aria-label="Drawing tools" className="ink-scroll scrollbar-none">
    <div className="ink-parts">
      {onLayout && (
        <div className="bar-ends" style={{ order: -1 }}>
          <BarGrip vertical={vertical}
            onDock={(next) => onLayout({ dock: next })}
            onPlace={(x, y) => onLayout({ dock: 'float', place: { x, y, vertical } })} />
          {dock === 'float' && <TurnBar onTurn={() => onLayout({ place: { ...layout.place, vertical: !vertical } })} />}
        </div>
      )}
      {shows('mode') && <div role="group" aria-label="Highlights while drawing" className={group} style={at('mode')}>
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
      </div>}

      <div role="group" aria-label="Ink tool" className={group} style={at('tools')}>
        {tools.map(([id, label, Icon]) => (
          <button key={id} type="button" data-ink-tool={id} aria-label={label} title={label} aria-pressed={tool === id}
            onClick={() => {
              onPickTool(id);
              stopPlacing();
              setRow(id === 'shape' ? 'shapes' : id === 'stamp' ? 'stamps' : row === 'shapes' || row === 'stamps' ? null : row);
            }} className={`${button} ${tool === id ? chosen : quiet}`}>
            <Icon className="h-4 w-4" />
            {tool === id && picked.length === 0 && <span className="bar-label">{label}</span>}
          </button>
        ))}
      </div>

      <div className="ink-context" style={at('colors')}>
      {shows('colors') && pen && picked.length === 0 && !format.applies && colorButtons('Ink colour')}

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

      {format.hasFill && (
        <FormatButton label="Fill" color={format.fill?.color ?? null} open={row === 'fill'} onClick={() => toggleRow('fill')} />
      )}
      {format.applies && format.hasOutline && (
        <FormatButton label="Outline" color={format.outline.dash === 'none' ? null : format.outline.color} open={row === 'outline'}
          onClick={() => toggleRow('outline')} />
      )}
      {format.applies && format.hasFill && (
        <FormatButton label="Text style" color={format.words.color} open={row === 'words'} onClick={() => toggleRow('words')}>
          Text
        </FormatButton>
      )}

      {picked.length > 0 && (
        <>
          {!format.applies && colorButtons('Colour of the selection')}
          {typedIn.length === 0 && (
            <div role="group" aria-label="Selection" className={group}>
              {format.applies && format.hasShapes && (
                <button type="button" aria-label="Change shape" title="Change shape" aria-expanded={row === 'become'}
                  onClick={() => toggleRow('become')} className={`${button} ${row === 'become' ? chosen : quiet}`}>
                  <SquarePen className="h-4 w-4" />
                  Change
                </button>
              )}
              <button type="button" aria-label="Arrange" title="Arrange: layers, turn, flip" aria-expanded={row === 'arrange'}
                onClick={() => toggleRow('arrange')} className={`${button} ${row === 'arrange' ? chosen : quiet}`}>
                <SendToBack className="h-4 w-4" />
              </button>
              {switches.moveInk && (
                  <button type="button" aria-label="Cut" title="Cut, to put it on another page" onClick={() => moveInk(true)} className={`${button} ${quiet}`}>
                    <Scissors className="h-4 w-4" />
                  </button>
              )}
              <button type="button" aria-label="Duplicate" title="Duplicate" onClick={duplicateSelectedInk}
                className={`${button} ${quiet}`}>
                <CopyPlus className="h-4 w-4" />
              </button>
              <button type="button" aria-label="Delete" title="Delete" onClick={deleteSelectedInk}
                className={`${button} text-red-600 dark:text-red-400`}>
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          )}
        </>
      )}

      {tool === 'shape' && picked.length === 0 && (
        <button type="button" aria-label="Choose a shape" title="Choose a shape" aria-expanded={row === 'shapes'}
          onClick={() => toggleRow('shapes')} className={`${button} bg-[var(--bg-subtle)] ${row === 'shapes' ? chosen : quiet}`}>
          {prefs.shapeKind === 'convert' ? <WandSparkles className="h-4 w-4" /> : <ShapeIcon kind={prefs.shapeKind} />}
          <ChevronDown className="h-3 w-3" />
        </button>
      )}

      {tool === 'stamp' && picked.length === 0 && (
        <button type="button" aria-label="Choose a stamp" title="Choose a stamp" aria-expanded={row === 'stamps'}
          onClick={() => toggleRow('stamps')} className={`${button} bg-[var(--bg-subtle)] ${row === 'stamps' ? chosen : quiet}`}>
          <span className="max-w-24 truncate" style={{ color: prefs.stamp.color }}>{prefs.stampText}</span>
          <ChevronDown className="h-3 w-3" />
        </button>
      )}

      {isPlacing && (
        <span role="status" className="flex shrink-0 items-center gap-2 text-xs font-semibold whitespace-nowrap text-[var(--accent)]">
          Go to any page and tap where it should go
          <button type="button" onClick={stopPlacing} className={`${button} bg-[var(--bg-subtle)] ${quiet}`}>Cancel</button>
        </span>
      )}
      {!isPlacing && switches.moveInk && tool === 'lasso' && picked.length === 0 && clipboard.length > 0 && (
        <button type="button" title="Tap where it should go" onClick={startPlacing} className={`${button} bg-[var(--bg-subtle)] ${quiet}`}>
          <ClipboardPaste className="h-4 w-4" />
          Paste
        </button>
      )}
      </div>

      {shows('size') && size !== null && (
        <button type="button" aria-label="Size" title="Size" aria-expanded={row === 'size'} onClick={() => toggleRow('size')}
          style={at('size')}
          className={`${button} bg-[var(--bg-subtle)] ${row === 'size' ? chosen : quiet}`}>
          <span
            className={`rounded-full ${sizeKind === 'eraser' ? 'border-[1.5px] border-current' : 'bg-current'}`}
            style={
              sizeKind === 'eraser'
                ? { width: Math.max(5, Math.min(20, size)), height: Math.max(5, Math.min(20, size)) }
                : { width: 18, height: Math.max(1.5, Math.min(14, size * (sizeKind === 'marker' ? 0.035 : 0.12))) }
            }
          />
          {picked.length === 0 && 'Size'}
        </button>
      )}

      {tool === 'lasso' && !isPlacing && picked.length === 0 && (
        <span className="shrink-0 text-xs whitespace-nowrap text-[var(--text-secondary)]">
          Draw a loop around your ink, or tap one stroke
        </span>
      )}

      {isConverting && (
        <span className="shrink-0 text-xs whitespace-nowrap text-[var(--text-secondary)]">
          Tap a figure you drew, or draw through all its lines
        </span>
      )}

      {shows('undo') && <div role="group" aria-label="Undo and redo" className={group} style={at('undo')}>
        <button type="button" aria-label="Undo drawing" title="Undo (Ctrl/Cmd+Z)" disabled={!canUndo} onClick={onUndo}
          className={`${button} ${quiet}`}>
          <Undo2 className="h-4 w-4" />
        </button>
        <button type="button" aria-label="Redo drawing" title="Redo (Ctrl/Cmd+Shift+Z)" disabled={!canRedo} onClick={onRedo}
          className={`${button} ${quiet}`}>
          <Redo2 className="h-4 w-4" />
        </button>
      </div>}

      {shows('more') && <button type="button" aria-label="More options" title="More options" aria-expanded={row === 'more'}
        onClick={() => toggleRow('more')} style={at('more')}
        className={`${button} ${row === 'more' ? chosen : quiet}`}>
        <Ellipsis className="h-4 w-4" />
        More
        {(!ink.showInk || !showHighlights) && <EyeOff className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />}
      </button>}

      {note && sync === 'not_saved' && (
        <span role="status" title={note[1]} style={{ order: -1 }} className="shrink-0 text-[11px] font-semibold whitespace-nowrap text-red-600 dark:text-red-400">
          {note[0]}
        </span>
      )}

      <button type="button" id="ink-done-btn" onClick={() => ink.setOpen(false)} style={{ order: 21 }}
        className={`${button} sticky right-0 bottom-0 bg-[#0f766e] px-3 text-white hover:bg-[#0d645d]`}>
        <Check className="h-3.5 w-3.5" />
        Done
      </button>
    </div>
    </div>
    {moreColors && palette && (
      <BarRow id="ink-more-colors">
        <Colors label="More colours" colors={MORE_COLORS[palette]} current={color} onPick={pickColor} />
        {prefs.myColors.length > 0 && (
          <Colors label="My colours" colors={prefs.myColors.map((c) => [`My colour ${c}`, c] as const)} current={color}
            onPick={pickColor} />
        )}
        <AnyColor value={color ?? '#1d4ed8'} onPick={mixColor} />
      </BarRow>
    )}
    {row === 'shapes' && tool === 'shape' && (
      <BarRow id="ink-shapes" label="Shapes">
        <button type="button" aria-pressed={isConverting} title="Tap a figure you drew to make it a real shape"
          onClick={() => change({ shapeKind: 'convert' })} className={`${button} ${isConverting ? chosen : quiet}`}>
          <WandSparkles className="h-4 w-4" />
          From my drawing
        </button>
        <div className="flex shrink-0 items-center">
        {READY_SHAPES.map(([kind, name]) => (
          <button key={kind} type="button" aria-label={name} title={name} aria-pressed={prefs.shapeKind === kind}
            onClick={() => change({ shapeKind: kind })} className={`${button} ${prefs.shapeKind === kind ? chosen : quiet}`}>
            <ShapeIcon kind={kind} />
          </button>
        ))}
        </div>
        {!isConverting && (
          <span className="shrink-0 pl-2 text-xs whitespace-nowrap text-[var(--text-secondary)]">
            Drag to place. Tap inside a shape to type.
          </span>
        )}
      </BarRow>
    )}
    {row === 'stamps' && tool === 'stamp' && (
      <BarRow id="ink-stamps" label="Stamps">
        <div className="flex shrink-0 items-center">
          {[...STAMPS, ...prefs.myStamps.map((s) => [s, s] as const)].map(([name, text]) => (
            <button key={text} type="button" aria-label={name} title={name} aria-pressed={prefs.stampText === text} onClick={() => pickStamp(text)}
              className={`${button} ${prefs.stampText === text ? chosen : quiet} ${text.length <= 2 ? 'text-lg!' : ''}`}>
              {text}
            </button>
          ))}
        </div>
        {prefs.myStamps.includes(prefs.stampText) && (
          <button type="button" onClick={() => change({ myStamps: prefs.myStamps.filter((s) => s !== prefs.stampText), stampText: STAMPS[0][1] })}
            className={`${button} text-red-600 dark:text-red-400`}>
            <Trash2 className="h-4 w-4" />
            Remove this one
          </button>
        )}
        <form className="flex shrink-0 items-center gap-1" onSubmit={(e) => {
          e.preventDefault();
          addStamp();
        }}>
          <input value={myWords} onChange={(e) => setMyWords(e.target.value)} maxLength={40} placeholder="Your own words" aria-label="Your own stamp"
            className="h-9 w-40 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-base" />
          <button type="submit" disabled={!myWords.trim()} className={`${button} bg-[var(--bg-subtle)] ${quiet}`}>Add</button>
        </form>
      </BarRow>
    )}
    {row === 'size' && size !== null && (
      <BarRow id="ink-size">
        <SizeSlider
          key={`${sizeKind}-${size}`}
          label={sizeKind === 'eraser' ? 'Eraser size' : 'Thickness'}
          value={size}
          range={SIZES[sizeKind ?? 'pen']}
          preview={sizePreview}
          onPick={pickSize}
        />
      </BarRow>
    )}
    {row && FORMAT_ROWS.has(row) && <FormatRows row={row as FormatRow} format={format} picked={picked} ink={ink} onCopy={switches.moveInk && typedIn.length === 0 ? () => moveInk(false) : undefined} />}
    {row === 'more' && (
      <BarRow id="ink-more-options">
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
        {switches.penHelpers && (
          <>
            <button type="button" aria-pressed={prefs.straight} title="The pen, pencil and marker draw straight lines, level or upright when nearly so"
              onClick={() => change({ straight: !prefs.straight })}
              className={`${button} bg-[var(--bg-subtle)] ${prefs.straight ? 'text-[var(--accent)]' : quiet}`}>
              <Ruler className="h-3.5 w-3.5" />
              Straight lines: {prefs.straight ? 'on' : 'off'}
            </button>
            <button type="button" aria-pressed={prefs.showMyPens} title="A row of pens you saved, each with its colour and size"
              onClick={() => change({ showMyPens: !prefs.showMyPens })}
              className={`${button} bg-[var(--bg-subtle)] ${prefs.showMyPens ? 'text-[var(--accent)]' : quiet}`}>
              <Star className="h-3.5 w-3.5" />
              My pens: {prefs.showMyPens ? 'on' : 'off'}
            </button>
          </>
        )}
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
        {note && sync !== 'not_saved' && (
          <span role="status" title={note[1]} className="shrink-0 text-xs whitespace-nowrap text-[var(--text-secondary)]">{note[0]}: {note[1]}</span>
        )}
      </BarRow>
    )}
    {switches.penHelpers && prefs.showMyPens && (
      <BarRow id="ink-my-pens" label="My pens">
        {prefs.myPens.map((p) => {
          const [, name, Icon] = TOOLS.find((t) => t[0] === p.tool)!;
          return (
            <button key={`${p.tool}${p.color}${p.width}`} type="button" aria-label={`My ${name.toLowerCase()}, size ${Math.round(p.width)}`} title={name}
              aria-pressed={isPresent(p)}
              onClick={() => {
                stopPlacing();
                change({ [p.tool]: { color: p.color, width: p.width } });
                onPickTool(p.tool);
              }}
              className={`${button} w-14 flex-col gap-1! ${isPresent(p) ? chosen : `bg-[var(--bg-subtle)] ${quiet}`}`}>
              <Icon className="h-4 w-4" />
              <span className="w-8 rounded-full ring-1 ring-black/15 dark:ring-white/30"
                style={{ backgroundColor: p.color, height: Math.max(2, Math.min(9, p.width * (p.tool === 'marker' ? 0.025 : 0.08))) }} />
            </button>
          );
        })}
        {present ? (
          <button type="button" disabled={!isKept && prefs.myPens.length >= 12}
            onClick={() => change({ myPens: isKept ? prefs.myPens.filter((p) => !isPresent(p)) : [...prefs.myPens, present] })}
            className={`${button} bg-[var(--bg-subtle)] ${quiet}`}>
            {isKept ? <StarOff className="h-4 w-4" /> : <Star className="h-4 w-4" />}
            {isKept ? 'Remove this pen' : 'Save this pen'}
          </button>
        ) : prefs.myPens.length === 0 && (
          <span className="shrink-0 text-xs text-[var(--text-secondary)]">Choose a pen, pencil or marker to save it here</span>
        )}
      </BarRow>
    )}
    </div>
  );
  return dock === 'float' ? <FloatRoom place={layout.place}>{bar}</FloatRoom> : bar;
};
