import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bandage, BookMarked, Brush, ChevronLeft, ChevronRight, Cloud, Columns2, Download, Ellipsis, Eraser, Eye, EyeOff, FileUp, GraduationCap, Hand, Highlighter,
  Lasso, LayoutDashboard, LayoutGrid, MessageCircle, MessageSquareText, Moon, NotebookPen, Palette, Pencil, PenLine, PenTool, Pin, Radio, RotateCwSquare, Save, ScanText, Search, Settings, Shapes, SlidersHorizontal,
  SquareDashedMousePointer, Stamp, TextCursor, TextSelect, Trash2, Type, Undo2, Upload, WandSparkles, X, ZoomIn, type LucideIcon,
} from 'lucide-react';
import { generateId } from '../lib/pdf';
import {
  DEVICE_KINDS, READY_LAYOUTS, layoutFor, mayLie, moveInOrder, moveItem, standardLayout, toggleShown, zoneOf,
  type BarItem, type BarLayout, type DeviceKind, type Dock, type HighlightPart, type InkPart, type InkToolId, type InterfaceSettings, type Ordered, type ZoneId,
} from '../lib/layout';
import type { AppSettings } from '../types';

type Named<T extends string> = Record<T, readonly [name: string, icon: LucideIcon]>;

const ITEMS: Named<BarItem> = {
  library: ['Library', BookMarked],
  threads: ['Threads', MessageSquareText],
  topic: ['Topic', Pin],
  pages: ['Page number', ChevronRight],
  zoom: ['Zoom', ZoomIn],
  highlight: ['Highlight tools', Highlighter],
  draw: ['Draw', PenLine],
  note: ['Note', NotebookPen],
  chat: ['Page chat', MessageCircle],
  search: ['Search', Search],
  eye: ['Show or hide', Eye],
  more: ['More menu', Ellipsis],
  relay: ['PC relay', Radio],
  open: ['Open PDF', FileUp],
  export: ['Save backup', Download],
  import: ['Load backup', Upload],
  theme: ['Light or dark', Moon],
  sync: ['Cloud Sync', Cloud],
  settings: ['Settings', Settings],
  view: ['Page layout', Columns2],
  input: ['Finger or Pencil', Hand],
  ocr: ['Scanned page', ScanText],
  modes: ['Modes', GraduationCap],
  presets: ['Presets', WandSparkles],
  overview: ['All pages', LayoutGrid],
  turn: ['Turn page', RotateCwSquare],
};
const INK_PART_NAMES: Named<InkPart> = {
  mode: ['Draw only / Both', Highlighter],
  tools: ['Tools', PenLine],
  colors: ['Colours and options', Palette],
  size: ['Size', SlidersHorizontal],
  undo: ['Undo and redo', Undo2],
  more: ['More', Ellipsis],
};
const INK_TOOL_NAMES: Named<InkToolId> = {
  pen: ['Pen', PenLine],
  fountain: ['Fountain pen', PenTool],
  pencil: ['Pencil', Pencil],
  marker: ['Marker', Brush],
  tape: ['Tape', Bandage],
  text: ['Text', Type],
  stamp: ['Stamps', Stamp],
  shape: ['Shapes', Shapes],
  lasso: ['Lasso', Lasso],
  eraser: ['Eraser', Eraser],
};
const HIGHLIGHT_NAMES: Named<HighlightPart> = {
  text: ['Text', TextCursor],
  swipe: ['Swipe', Highlighter],
  textbox: ['Text Box', TextSelect],
  box: ['Box', SquareDashedMousePointer],
  kind: ['AI / Plain', MessageSquareText],
  erase: ['Erase', Eraser],
};
const PLACES: ReadonlyArray<readonly [ZoneId, string]> = [
  ['topLeft', 'Top left'], ['topMiddle', 'Top middle'], ['topRight', 'Top right'], ['row', 'Second row'], ['left', 'Left side'],
  ['right', 'Right side'], ['bottom', 'Bottom'], ['float', 'Floating'], ['menu', 'More menu'], ['hidden', 'Hidden'],
];
const DEVICE_NAMES: Record<DeviceKind, string> = { computer: 'Computer', tablet: 'iPad', phone: 'Phone' };

/** The drawing bar is moved like a button, but goes only where a whole bar can lie. */
type Piece = BarItem | 'ink';
const DOCK_OF: Partial<Record<ZoneId, Dock>> = {
  topLeft: 'top', topMiddle: 'top', topRight: 'top', row: 'top', left: 'left', right: 'right', bottom: 'bottom', float: 'float',
};
const ZONE_OF: Record<Dock, ZoneId> = { top: 'row', left: 'left', right: 'right', bottom: 'bottom', float: 'float' };
const mayGo = (piece: Piece, zone: ZoneId) => (piece === 'ink' ? Boolean(DOCK_OF[zone]) : mayLie(piece, zone));

const BUTTON = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border px-3 text-xs font-medium disabled:opacity-35';
const QUIET = 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent)]';
const ON = 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]';

const Choice = <T extends string>({ label, help, value, options, onPick }: {
  label: string;
  help?: string;
  value: T;
  options: ReadonlyArray<readonly [T, string]>;
  onPick: (value: T) => void;
}) => (
  <div className="flex flex-wrap items-center justify-between gap-2">
    <div className="min-w-0 flex-1 basis-40">
      <p className="text-xs font-medium">{label}</p>
      {help && <p className="text-[11px] text-[var(--text-muted)]">{help}</p>}
    </div>
    <div role="group" aria-label={label} className="flex rounded-lg bg-[var(--bg-subtle)] p-0.5">
      {options.map(([id, name]) => (
        <button key={id} type="button" aria-pressed={value === id} onClick={() => onPick(id)}
          className={`min-h-9 rounded-md px-3 text-xs font-medium ${value === id ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-xs' : 'text-[var(--text-secondary)]'}`}>
          {name}
        </button>
      ))}
    </div>
  </div>
);

/** Reorder with the arrows, show or hide with the eye */
const OrderList = <T extends string>({ label, names, list, onChange }: {
  label: string;
  names: Named<T>;
  list: Ordered<T>;
  onChange: (next: Ordered<T>) => void;
}) => (
  <div>
    <p className="mb-1.5 text-xs font-medium">{label}</p>
    <ol className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-1.5">
      {list.order.map((id, i) => {
        const [name, Icon] = names[id];
        const hidden = list.hidden.includes(id);
        const lastShown = !hidden && list.hidden.length === list.order.length - 1;
        return (
          <li key={id} className={`flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] pl-2.5 text-xs ${hidden ? 'text-[var(--text-muted)]' : ''}`}>
            <Icon className="mr-2 h-4 w-4 shrink-0" />
            <span className={`min-w-0 flex-1 truncate ${hidden ? 'line-through' : ''}`}>{name}</span>
            <button type="button" aria-label={`Move ${name} earlier`} disabled={i === 0} onClick={() => onChange(moveInOrder(list, id, -1))} className="flex h-9 w-9 items-center justify-center disabled:opacity-25">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <button type="button" aria-label={`Move ${name} later`} disabled={i === list.order.length - 1} onClick={() => onChange(moveInOrder(list, id, 1))} className="flex h-9 w-9 items-center justify-center disabled:opacity-25">
              <ChevronRight className="h-4 w-4" />
            </button>
            <button type="button" aria-label={`Show ${name}`} aria-pressed={!hidden} disabled={lastShown} onClick={() => onChange(toggleShown(list, id))} className="flex h-9 w-9 items-center justify-center disabled:opacity-25">
              {hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4 text-[var(--accent)]" />}
            </button>
          </li>
        );
      })}
    </ol>
  </div>
);

const Section: React.FC<{ title: string; help?: string; children: React.ReactNode }> = ({ title, help, children }) => (
  <section className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 p-3 sm:p-4">
    <div>
      <h3 className="text-sm font-semibold">{title}</h3>
      {help && <p className="mt-0.5 text-xs text-[var(--text-secondary)]">{help}</p>}
    </div>
    {children}
  </section>
);

type Snapshot = Pick<AppSettings['preferences'], 'interface' | 'sidebarPosition'>;

/** "Arrange the screen": a small picture of the app in which every button can be moved. */
export const InterfaceEditor: React.FC<{
  settings: AppSettings;
  setSettings: React.Dispatch<React.SetStateAction<AppSettings>>;
  /** The device in use */
  device: DeviceKind;
  onClose: () => void;
}> = ({ settings, setSettings, device, onClose }) => {
  const prefs = settings.preferences;
  const [kind, setKind] = useState(device);
  const [picked, setPicked] = useState<Piece | null>(null);
  const [past, setPast] = useState<Snapshot[]>([]);
  const [name, setName] = useState('');
  const layout = layoutFor(prefs, kind);

  const save = (next: Partial<Snapshot>) => {
    setPast((prev) => [...prev.slice(-49), { interface: prefs.interface, sidebarPosition: prefs.sidebarPosition }]);
    setSettings((prev) => ({ ...prev, preferences: { ...prev.preferences, ...next, updatedAt: Date.now() } }));
  };
  const saveInterface = (next: Partial<InterfaceSettings>) => save({ interface: { ...prefs.interface, ...next } });
  const change = (next: BarLayout) => {
    if (next !== layout) saveInterface({ [kind]: next });
  };
  const undo = () => {
    const last = past[past.length - 1];
    if (!last) return;
    setPast(past.slice(0, -1));
    setSettings((prev) => ({ ...prev, preferences: { ...prev.preferences, ...last, updatedAt: Date.now() } }));
  };

  const put = (piece: Piece, zone: ZoneId, index?: number) => {
    if (piece === 'ink') {
      const dock = DOCK_OF[zone];
      if (dock && dock !== layout.ink.dock) change({ ...layout, ink: { ...layout.ink, dock } });
    } else change(moveItem(layout, piece, zone, index));
  };
  const placeOf = (piece: Piece): ZoneId => (piece === 'ink' ? ZONE_OF[layout.ink.dock] : zoneOf(layout, piece));
  const step = (piece: BarItem, by: -1 | 1) => {
    const zone = zoneOf(layout, piece);
    const at = layout.zones[zone].indexOf(piece);
    put(piece, zone, by < 0 ? at - 1 : at + 2);
  };

  // --- Dragging: a copy follows the finger, and the place under it lights up ---
  const drag = useRef<{ piece: Piece; x: number; y: number; moved: boolean } | null>(null);
  const dragged = useRef(false);
  const [ghost, setGhost] = useState<{ piece: Piece; x: number; y: number; zone: ZoneId | null; index: number } | null>(null);
  // Near the top or bottom of the window, the list moves along under the finger
  const scroller = useRef<HTMLDivElement | null>(null);
  const isDragging = ghost !== null;
  useEffect(() => {
    if (!isDragging) return;
    const timer = window.setInterval(() => {
      const at = drag.current;
      const box = scroller.current?.getBoundingClientRect();
      if (!at || !box) return;
      const by = at.y < box.top + 50 ? -7 : at.y > box.bottom - 50 ? 7 : 0;
      if (by) scroller.current?.scrollBy(0, by);
    }, 16);
    return () => window.clearInterval(timer);
  }, [isDragging]);
  const targetAt = (x: number, y: number, piece: Piece): { zone: ZoneId | null; index: number } => {
    const under = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-place]');
    const zone = under?.dataset.place as ZoneId | undefined;
    if (!under || !zone || !mayGo(piece, zone)) return { zone: null, index: 0 };
    const chips = [...under.querySelectorAll<HTMLElement>('[data-piece]:not([data-piece="ink"])')];
    const stacked = zone === 'left' || zone === 'right';
    const index = chips.findIndex((chip) => {
      const r = chip.getBoundingClientRect();
      if (stacked) return y < r.top + r.height / 2;
      return y < r.top || (y <= r.bottom && x < r.left + r.width / 2);
    });
    return { zone, index: index < 0 ? chips.length : index };
  };

  const chip = (piece: Piece) => {
    const [label, Icon] = piece === 'ink' ? (['Drawing bar', PenLine] as const) : ITEMS[piece];
    const isPicked = picked === piece;
    return (
      <button key={piece} type="button" data-piece={piece} aria-pressed={isPicked} title={`${label}: drag it, or tap it and then a place`}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          dragged.current = false;
          drag.current = { piece, x: e.clientX, y: e.clientY, moved: false };
        }}
        onPointerMove={(e) => {
          const from = drag.current;
          if (!from || (!from.moved && Math.hypot(e.clientX - from.x, e.clientY - from.y) < 7)) return;
          from.moved = true;
          dragged.current = true;
          drag.current = { ...from, y: e.clientY };
          setGhost({ piece, x: e.clientX, y: e.clientY, ...targetAt(e.clientX, e.clientY, piece) });
        }}
        onPointerUp={(e) => {
          const from = drag.current;
          drag.current = null;
          setGhost(null);
          if (!from?.moved) return;
          const { zone, index } = targetAt(e.clientX, e.clientY, piece);
          if (zone) put(piece, zone, index);
          setPicked(piece);
        }}
        onPointerCancel={() => { drag.current = null; setGhost(null); }}
        onClick={(e) => {
          e.stopPropagation();
          // The click that ends a drag is not a tap
          if (!dragged.current) setPicked((prev) => (prev === piece ? null : piece));
        }}
        className={`inline-flex min-h-9 max-w-full touch-none items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium select-none ${
          isPicked ? 'border-[var(--accent)] bg-[var(--accent)] text-white dark:text-black'
            : piece === 'ink' ? 'border-blue-500/50 bg-blue-500/12 text-blue-800 dark:text-blue-200'
              : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
        } ${ghost?.piece === piece ? 'opacity-35' : ''}`}>
        <Icon className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{label}</span>
      </button>
    );
  };

  const place = (zone: ZoneId, className = '') => {
    const items = layout.zones[zone];
    const hasInk = ZONE_OF[layout.ink.dock] === zone;
    const canTake = picked !== null && mayGo(picked, zone) && placeOf(picked) !== zone;
    const isTarget = ghost?.zone === zone;
    const title = PLACES.find(([id]) => id === zone)?.[1] ?? '';
    return (
      <div data-place={zone} role="group" aria-label={title}
        onClick={() => { if (canTake && picked) put(picked, zone); }}
        className={`min-h-16 rounded-lg border border-dashed p-1.5 transition-colors ${
          isTarget ? 'border-[var(--accent)] bg-[var(--accent-soft)] ring-2 ring-[var(--accent)]/50'
            : canTake ? 'cursor-pointer border-[var(--accent)] bg-[var(--accent-soft)]/40'
              : 'border-[var(--border-strong)]'
        } ${className}`}>
        <p className="mb-1 text-[10px] text-[var(--text-muted)]">{title}</p>
        <div className="flex flex-wrap gap-1">
          {items.map(chip)}
          {hasInk && chip('ink')}
        </div>
      </div>
    );
  };

  const pickedName = picked === 'ink' ? 'Drawing bar' : picked ? ITEMS[picked][0] : '';
  const pickedZone = picked && placeOf(picked);
  const siblings = picked && picked !== 'ink' && pickedZone ? layout.zones[pickedZone] : [];

  return createPortal(
    <div data-app-modal="true" className="fixed inset-0 z-[62] flex items-center justify-center bg-black/50 p-2 sm:p-4" onClick={onClose}>
      <div id="interface-editor" role="dialog" aria-modal="true" aria-labelledby="interface-editor-title" onClick={(e) => e.stopPropagation()}
        className="animate-popup-in flex h-full max-h-[1000px] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] px-4 py-2.5">
          <LayoutDashboard className="hidden h-5 w-5 shrink-0 sm:block text-[var(--accent)]" />
          <h2 id="interface-editor-title" className="mr-auto text-base font-semibold">Arrange the screen</h2>
          <button type="button" disabled={!past.length} onClick={undo} className={`${BUTTON} ${QUIET}`}>
            <Undo2 className="h-4 w-4" />
            <span className="max-sm:sr-only">Undo</span>
          </button>
          <button type="button" onClick={() => change(standardLayout())} className={`${BUTTON} ${QUIET}`}>Reset</button>
          <button type="button" id="interface-done" onClick={onClose} className={`${BUTTON} border-transparent bg-[#0f766e] text-white hover:bg-[#0d645d]`}>Done</button>
        </div>

        <div ref={scroller} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 sm:p-4">
          <Choice label="Layout for" help="Each kind of device keeps its own." value={kind}
            options={DEVICE_KINDS.map((k) => [k, k === device ? `This ${DEVICE_NAMES[k].replace(/^[CP]/, (c) => c.toLowerCase())}` : DEVICE_NAMES[k]] as const)}
            onPick={(k) => { setKind(k); setPicked(null); }} />

          <Section title="Where everything lies" help="Drag a button to a new place. Or tap it, then tap a place.">
            <div id="interface-map" className="space-y-1.5 rounded-xl border-2 border-[var(--border-strong)] bg-[var(--bg-canvas)] p-1.5">
              <div className="grid gap-1.5 md:grid-cols-[1fr_1.7fr_1fr]">
                {place('topLeft')}
                {place('topMiddle')}
                {place('topRight')}
              </div>
              {place('row', 'min-h-14')}
              <div className="grid grid-cols-[minmax(84px,150px)_1fr_minmax(84px,150px)] gap-1.5">
                {place('left', 'min-h-52')}
                <div className="flex flex-col justify-between gap-1.5 rounded-lg bg-white p-2 dark:bg-neutral-800">
                  <div aria-hidden className="space-y-1.5 p-2">
                    {[92, 100, 84, 96, 60].map((w) => <div key={w} className="h-1.5 rounded bg-black/8 dark:bg-white/10" style={{ width: `${w}%` }} />)}
                  </div>
                  {place('float')}
                </div>
                {place('right', 'min-h-52')}
              </div>
              {place('bottom', 'min-h-14')}
            </div>
            <div className="grid gap-1.5 md:grid-cols-2">
              {place('menu')}
              {place('hidden')}
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              On the page itself, bars that have dots on one end can be dragged by them. The drawing bar sticks to an edge when you let go of it there.
            </p>
          </Section>

          <Section title="Ready-made layouts" help="A quick start. You can still change everything afterwards.">
            <div className="grid grid-cols-2 gap-1.5 md:grid-cols-5">
              {READY_LAYOUTS.map(({ id, name: label, help, make }) => (
                <button key={id} type="button" data-ready-layout={id} onClick={() => change({ ...make(), labels: layout.labels, size: layout.size })}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-left hover:border-[var(--accent)]">
                  <span className="block text-xs font-semibold">{label}</span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-[var(--text-muted)]">{help}</span>
                </button>
              ))}
            </div>
            {prefs.interface.saved.map((saved) => (
              <div key={saved.id} className="flex items-center gap-2">
                <button type="button" onClick={() => change(saved.layout)} className={`${BUTTON} ${QUIET} min-w-0 flex-1 justify-start!`}>
                  <span className="truncate">{saved.name}</span>
                </button>
                <button type="button" aria-label={`Delete ${saved.name}`} onClick={() => saveInterface({ saved: prefs.interface.saved.filter((s) => s.id !== saved.id) })}
                  className={`${BUTTON} ${QUIET} px-2.5!`}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
            <form className="flex gap-2" onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              saveInterface({ saved: [...prefs.interface.saved, { id: generateId(), name: name.trim().slice(0, 40), layout }] });
              setName('');
            }}>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name this layout to keep it" aria-label="Name for this layout"
                className="min-h-9 min-w-0 flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-base sm:text-xs" />
              <button type="submit" disabled={!name.trim() || prefs.interface.saved.length >= 20} className={`${BUTTON} ${QUIET}`}>
                <Save className="h-4 w-4" />
                Save
              </button>
            </form>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-[var(--text-secondary)]">Use this layout also on:</span>
              {DEVICE_KINDS.filter((k) => k !== kind).map((k) => (
                <button key={k} type="button" onClick={() => saveInterface({ [k]: layout })} className={`${BUTTON} ${QUIET}`}>{DEVICE_NAMES[k]}</button>
              ))}
            </div>
          </Section>

          <Section title="Look">
            <Choice label="Names beside icons" help="With names always shown, the top bar may need two lines." value={layout.labels}
              options={[['auto', 'If there is room'], ['icons', 'Never'], ['text', 'Always']]} onPick={(labels) => change({ ...layout, labels })} />
            <Choice label="Button size" value={layout.size} options={[['normal', 'Normal'], ['large', 'Large']]} onPick={(size) => change({ ...layout, size })} />
            <Choice label="Tidy up on a narrow window" help="Spare buttons of the top bar move into the More menu by themselves." value={layout.tidy ? 'on' : 'off'}
              options={[['on', 'On'], ['off', 'Off']]} onPick={(v) => change({ ...layout, tidy: v === 'on' })} />
            <Choice label="Chat opens on the" help="The same on every device." value={prefs.sidebarPosition} options={[['left', 'Left'], ['right', 'Right']]} onPick={(sidebarPosition) => save({ sidebarPosition })} />
          </Section>

          <Section title="Drawing bar" help="Move the whole bar in the picture above.">
            {layout.ink.dock === 'float' && (
              <Choice label="Floating bar lies" value={layout.ink.place.vertical ? 'up' : 'flat'} options={[['flat', 'Flat'], ['up', 'Upright']]}
                onPick={(v) => change({ ...layout, ink: { ...layout.ink, place: { ...layout.ink.place, vertical: v === 'up' } } })} />
            )}
            <OrderList label="Tools" names={INK_TOOL_NAMES} list={layout.ink.tools} onChange={(tools) => change({ ...layout, ink: { ...layout.ink, tools } })} />
            <OrderList label="Parts of the bar" names={INK_PART_NAMES} list={layout.ink.parts} onChange={(parts) => change({ ...layout, ink: { ...layout.ink, parts } })} />
          </Section>

          <Section title="Highlight tools">
            <OrderList label="Order" names={HIGHLIGHT_NAMES} list={layout.highlight} onChange={(highlight) => change({ ...layout, highlight })} />
          </Section>
        </div>

        {picked && (
          <div id="interface-picked" className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
            <span className="mr-1 text-xs font-semibold">{pickedName}</span>
            {picked !== 'ink' && (
              <>
                <button type="button" aria-label="Move earlier" disabled={siblings.indexOf(picked) <= 0} onClick={() => step(picked, -1)} className={`${BUTTON} ${QUIET} px-2.5!`}>
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <button type="button" aria-label="Move later" disabled={siblings.indexOf(picked) === siblings.length - 1} onClick={() => step(picked, 1)} className={`${BUTTON} ${QUIET} px-2.5!`}>
                  <ChevronRight className="h-4 w-4" />
                </button>
              </>
            )}
            {PLACES.filter(([zone]) => mayGo(picked, zone) && !(picked === 'ink' && zone.startsWith('top'))).map(([zone, label]) => (
              <button key={zone} type="button" aria-pressed={pickedZone === zone} onClick={() => put(picked, zone)} className={`${BUTTON} ${pickedZone === zone ? ON : QUIET} px-2.5!`}>
                {picked === 'ink' && zone === 'row' ? 'Top' : label}
              </button>
            ))}
            <button type="button" aria-label="Close" onClick={() => setPicked(null)} className="ml-auto flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)]">
              <X className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
      {ghost && (
        <span aria-hidden className="pointer-events-none fixed z-[90] -translate-x-1/2 -translate-y-[130%] rounded-lg bg-[var(--accent)] px-3 py-2 text-xs font-semibold text-white shadow-xl dark:text-black" style={{ left: ghost.x, top: ghost.y }}>
          {ghost.piece === 'ink' ? 'Drawing bar' : ITEMS[ghost.piece][0]}
        </span>
      )}
    </div>,
    document.body
  );
};
