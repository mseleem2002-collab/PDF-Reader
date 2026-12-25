import type { ToolbarVisibilitySettings } from '../types';
import { detectTouchDevice, isIPhone } from './device';

/**
 * Where every button of the app lies. The reader arranges it in "Arrange the screen"
 * (`InterfaceEditor.tsx`), once for each kind of device, and `BarZone.tsx` shows it.
 */

export const BAR_ITEMS = [
  'library', 'threads', 'topic', 'pages', 'zoom', 'highlight', 'draw', 'note', 'chat', 'search', 'eye', 'more',
  'relay', 'open', 'export', 'import', 'theme', 'sync', 'settings', 'view', 'input', 'ocr', 'modes', 'presets', 'overview', 'turn',
] as const;
export type BarItem = (typeof BAR_ITEMS)[number];

export const ZONES = [
  'topLeft', 'topMiddle', 'topRight', 'row', 'left', 'right', 'bottom', 'float', 'menu', 'hidden',
] as const;
export type ZoneId = (typeof ZONES)[number];

export const INK_TOOL_IDS = ['pen', 'fountain', 'pencil', 'marker', 'tape', 'text', 'stamp', 'shape', 'lasso', 'eraser'] as const;
export type InkToolId = (typeof INK_TOOL_IDS)[number];
export const INK_PARTS = ['mode', 'tools', 'colors', 'size', 'undo', 'more'] as const;
export type InkPart = (typeof INK_PARTS)[number];
export const HIGHLIGHT_PARTS = ['text', 'swipe', 'textbox', 'box', 'kind', 'erase'] as const;
export type HighlightPart = (typeof HIGHLIGHT_PARTS)[number];

export type Dock = 'top' | 'bottom' | 'left' | 'right' | 'float';
/** Where a floating bar lies: parts of the room it can move in, so it fits every screen. */
export interface FloatPlace {
  x: number;
  y: number;
  vertical: boolean;
}

export interface Ordered<T extends string> {
  order: T[];
  hidden: T[];
}

export interface BarLayout {
  zones: Record<ZoneId, BarItem[]>;
  float: FloatPlace;
  ink: { dock: Dock; place: FloatPlace; parts: Ordered<InkPart>; tools: Ordered<InkToolId> };
  highlight: Ordered<HighlightPart>;
  labels: 'auto' | 'icons' | 'text';
  size: 'normal' | 'large';
  /** On a narrow window, buttons move into the More menu by themselves. */
  tidy: boolean;
}

export const DEVICE_KINDS = ['computer', 'tablet', 'phone'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export interface SavedLayout {
  id: string;
  name: string;
  layout: BarLayout;
}

export interface InterfaceSettings {
  computer?: BarLayout;
  tablet?: BarLayout;
  phone?: BarLayout;
  saved: SavedLayout[];
}

/** The kind of device, not the width of the window: an iPad keeps its layout in Split View. */
export function deviceKind(): DeviceKind {
  if (isIPhone() || Math.min(window.screen.width, window.screen.height) < 600) return 'phone';
  return detectTouchDevice() ? 'tablet' : 'computer';
}

const emptyZones = (): Record<ZoneId, BarItem[]> => ({
  topLeft: [], topMiddle: [], topRight: [], row: [], left: [], right: [], bottom: [], float: [], menu: [], hidden: [],
});

const all = <T extends string>(order: readonly T[]): Ordered<T> => ({ order: [...order], hidden: [] });

export function standardLayout(shown?: ToolbarVisibilitySettings): BarLayout {
  const layout: BarLayout = {
    zones: {
      ...emptyZones(),
      topLeft: ['library', 'overview', 'threads', 'topic'],
      topMiddle: ['pages', 'zoom', 'highlight', 'draw', 'note', 'chat', 'search', 'eye', 'more'],
      topRight: ['relay', 'sync', 'settings'],
      menu: ['ocr', 'turn', 'theme', 'open', 'export', 'import'],
      hidden: ['input', 'view', 'modes', 'presets'],
    },
    float: { x: 0.5, y: 1, vertical: false },
    ink: { dock: 'top', place: { x: 0.5, y: 0.02, vertical: false }, parts: all(INK_PARTS), tools: all(INK_TOOL_IDS) },
    highlight: all(HIGHLIGHT_PARTS),
    labels: 'auto',
    size: 'normal',
    tidy: true,
  };
  if (!shown) return layout;
  // The four switches that Settings had before this screen existed
  const off: BarItem[] = [
    ...(shown.showTopicPill ? [] : ['topic' as const]),
    ...(shown.showZoomControls ? [] : ['zoom' as const]),
    ...(shown.showHighlightsToggle ? [] : ['eye' as const]),
    ...(shown.showExportImport ? [] : (['export', 'import'] as const)),
  ];
  return off.reduce((l, item) => moveItem(l, item, 'hidden'), layout);
}

export const READY_LAYOUTS: ReadonlyArray<{ id: string; name: string; help: string; make: () => BarLayout }> = [
  { id: 'standard', name: 'Standard', help: 'Everything along the top', make: () => standardLayout() },
  {
    id: 'bottom',
    name: 'Tools at the bottom',
    help: 'Pages and tools under your thumbs',
    make: () => {
      const l = standardLayout();
      l.zones.topMiddle = ['search', 'eye', 'more'];
      l.zones.bottom = ['pages', 'zoom', 'highlight', 'draw', 'note', 'chat'];
      l.ink.dock = 'bottom';
      return l;
    },
  },
  {
    id: 'right-hand',
    name: 'Right-handed',
    help: 'Tools down the right side, near the Pencil',
    make: () => {
      const l = standardLayout();
      l.zones.topMiddle = ['pages', 'zoom', 'eye', 'more'];
      l.zones.right = ['highlight', 'draw', 'note', 'chat', 'search'];
      l.ink.dock = 'right';
      return l;
    },
  },
  {
    id: 'left-hand',
    name: 'Left-handed',
    help: 'Tools down the left side',
    make: () => {
      const l = standardLayout();
      l.zones.topMiddle = ['pages', 'zoom', 'eye', 'more'];
      l.zones.left = ['highlight', 'draw', 'note', 'chat', 'search'];
      l.ink.dock = 'left';
      return l;
    },
  },
  {
    id: 'calm',
    name: 'Calm',
    help: 'Only the page, with one small bar floating on it',
    make: () => {
      const l = standardLayout();
      l.zones = {
        ...emptyZones(),
        float: ['threads', 'pages', 'highlight', 'draw', 'more'],
        menu: ['library', 'overview', 'zoom', 'note', 'chat', 'search', 'eye', 'topic', 'open', 'theme', 'sync', 'settings', 'ocr', 'turn'],
        hidden: ['input', 'view', 'relay', 'export', 'import', 'modes', 'presets'],
      };
      l.ink.dock = 'float';
      return l;
    },
  },
];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const part = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : fallback;
const oneOf = <T extends string>(v: unknown, options: readonly T[], fallback: T): T =>
  options.includes(v as T) ? (v as T) : fallback;

function readPlace(raw: unknown, fallback: FloatPlace): FloatPlace {
  if (!isRecord(raw)) return fallback;
  return { x: part(raw.x, fallback.x), y: part(raw.y, fallback.y), vertical: raw.vertical === true };
}

function readOrdered<T extends string>(raw: unknown, known: readonly T[]): Ordered<T> {
  const list = (v: unknown) => (Array.isArray(v) ? [...new Set(v)].filter((x): x is T => known.includes(x)) : []);
  const order = isRecord(raw) ? list(raw.order) : [];
  // Something a later version added goes at the end, and is shown
  return { order: [...order, ...known.filter((x) => !order.includes(x))], hidden: isRecord(raw) ? list(raw.hidden) : [] };
}

/**
 * Makes any stored layout safe: every button in exactly one place, nothing unknown, and always
 * a way back. More can be moved but not lost, and Settings is at least in the More menu.
 */
export function readLayout(raw: unknown): BarLayout {
  const base = standardLayout();
  if (!isRecord(raw)) return base;
  const zones = emptyZones();
  const placed = new Set<BarItem>();
  const from = isRecord(raw.zones) ? raw.zones : {};
  for (const zone of ZONES) {
    const items = from[zone];
    if (!Array.isArray(items)) continue;
    for (const item of items as BarItem[]) {
      if (!BAR_ITEMS.includes(item) || placed.has(item)) continue;
      if (item === 'more' && (zone === 'menu' || zone === 'hidden')) continue;
      placed.add(item);
      zones[item === 'settings' && zone === 'hidden' ? 'menu' : zone].push(item);
    }
  }
  for (const zone of ZONES) {
    base.zones[zone].forEach((item, i) => {
      if (placed.has(item)) return;
      // A button that is new since this layout was saved goes beside its usual neighbour
      const beside = zones[zone].indexOf(base.zones[zone][i - 1]);
      zones[zone].splice(beside < 0 ? zones[zone].length : beside + 1, 0, item);
    });
  }
  const ink = isRecord(raw.ink) ? raw.ink : {};
  return {
    zones,
    float: readPlace(raw.float, base.float),
    ink: {
      dock: oneOf(ink.dock, ['top', 'bottom', 'left', 'right', 'float'] as const, 'top'),
      place: readPlace(ink.place, base.ink.place),
      parts: readOrdered(ink.parts, INK_PARTS),
      tools: readOrdered(ink.tools, INK_TOOL_IDS),
    },
    highlight: readOrdered(raw.highlight, HIGHLIGHT_PARTS),
    labels: oneOf(raw.labels, ['auto', 'icons', 'text'] as const, 'auto'),
    size: oneOf(raw.size, ['normal', 'large'] as const, 'normal'),
    tidy: raw.tidy !== false,
  };
}

export function readInterface(raw: unknown): InterfaceSettings {
  const out: InterfaceSettings = { saved: [] };
  if (!isRecord(raw)) return out;
  for (const kind of DEVICE_KINDS) if (isRecord(raw[kind])) out[kind] = readLayout(raw[kind]);
  if (Array.isArray(raw.saved)) {
    out.saved = raw.saved.filter(isRecord).slice(0, 20).map((s, i) => ({
      id: typeof s.id === 'string' ? s.id : `saved-${i}`,
      name: typeof s.name === 'string' && s.name.trim() ? s.name.slice(0, 40) : 'My layout',
      layout: readLayout(s.layout),
    }));
  }
  return out;
}

export function layoutFor(
  prefs: { interface: InterfaceSettings; toolbarVisibility: ToolbarVisibilitySettings },
  kind: DeviceKind
): BarLayout {
  return prefs.interface[kind] ?? standardLayout(prefs.toolbarVisibility);
}

export const zoneOf = (layout: BarLayout, item: BarItem): ZoneId =>
  ZONES.find((z) => layout.zones[z].includes(item)) ?? 'hidden';

/** Which places a button may go to. */
export const mayLie = (item: BarItem, zone: ZoneId): boolean =>
  item === 'more' ? zone !== 'menu' && zone !== 'hidden' : item !== 'settings' || zone !== 'hidden';

/** Moves a button to a place, before the one now at `index`, or to the end. */
export function moveItem(layout: BarLayout, item: BarItem, zone: ZoneId, index?: number): BarLayout {
  if (!mayLie(item, zone)) return layout;
  const zones = { ...layout.zones };
  const old = zoneOf(layout, item);
  const was = zones[old].indexOf(item);
  zones[old] = zones[old].filter((x) => x !== item);
  let at = index ?? zones[zone].length;
  if (old === zone && was >= 0 && was < at) at--;
  const next = [...zones[zone]];
  next.splice(Math.max(0, Math.min(next.length, at)), 0, item);
  zones[zone] = next;
  return { ...layout, zones };
}

export function moveInOrder<T extends string>(list: Ordered<T>, id: T, by: -1 | 1): Ordered<T> {
  const order = [...list.order];
  const from = order.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= order.length) return list;
  [order[from], order[to]] = [order[to], order[from]];
  return { ...list, order };
}

export const toggleShown = <T extends string>(list: Ordered<T>, id: T): Ordered<T> => ({
  ...list,
  hidden: list.hidden.includes(id) ? list.hidden.filter((x) => x !== id) : [...list.hidden, id],
});

/** Shown ones in the reader's order. The one in use always shows, so it can be switched off. */
export const shownIn = <T extends string>(list: Ordered<T>, inUse?: T | null): T[] =>
  list.order.filter((id) => id === inUse || !list.hidden.includes(id));

/**
 * The layout as it fits the window. The top bar must stay on one line, so on a narrow window its
 * spare buttons go to the More menu, the zoom bar onto the page and, on a phone, the tools to a
 * second row. Places the reader chose outside the top bar are never changed.
 */
export function fitZones(layout: BarLayout, width: number): Record<ZoneId, BarItem[]> & { page: BarItem[] } {
  const zones = { ...layout.zones, page: [] as BarItem[] };
  if (!layout.tidy) return zones;
  const send = (items: readonly BarItem[], to: 'menu' | 'row' | 'page', first = false) => {
    for (const zone of ['topLeft', 'topMiddle', 'topRight'] as const) {
      const moved = zones[zone].filter((x) => items.includes(x));
      if (!moved.length) continue;
      zones[zone] = zones[zone].filter((x) => !items.includes(x));
      zones[to] = first ? [...moved, ...zones[to]] : [...zones[to], ...moved];
    }
  };
  if (width < 1780) send(['topic'], 'menu', true);
  if (width < 1536) send(['export', 'import'], 'menu');
  if (width < 1600) send(['relay'], 'menu');
  if (width < 900) {
    send(['eye'], 'menu', true);
    send(['theme', 'open', ...(width < 640 ? (['sync'] as const) : [])], 'menu', true);
    send(['zoom'], 'page');
    send(['view', 'modes', 'presets', 'input', 'ocr'], 'menu');
  }
  if (width < 640) send(['overview'], 'menu', true);
  if (width < 640) send(['highlight', 'draw', 'note', 'chat'], 'row');
  return zones;
}
