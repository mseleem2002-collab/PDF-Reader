import { useEffect, useMemo, useState } from 'react';
import type { InkInput, InkTool, PenTool } from './ink';
import { clearInkSelection } from './inkStore';

interface PenChoice {
  color: string;
  width: number;
}

interface InkPrefs {
  /** Draw only (highlights locked), or both together */
  mode: 'draw' | 'both';
  pen: PenChoice;
  fountain: PenChoice;
  marker: PenChoice;
  /** Its height comes from the text it covers, so `width` is not used */
  tape: PenChoice;
  eraser: { cuts: boolean; reach: number };
  /** Colours the reader mixed, newest first */
  myColors: string[];
  holdForShape: boolean;
  /** null until the reader chooses: see `fingerDrawsByDefault` */
  fingerDraws: boolean | null;
}

const PREFS_KEY = 'marginmd_ink_tools_v1';

const INKS = [
  ['Black', '#1b1f24'],
  ['Blue', '#1d4ed8'],
  ['Red', '#dc2626'],
  ['Green', '#15803d'],
  ['Purple', '#7e22ce'],
] as const;

export const COLORS: Record<PenTool, ReadonlyArray<readonly [name: string, hex: string]>> = {
  pen: INKS,
  fountain: INKS,
  marker: [
    ['Yellow', '#facc15'],
    ['Green', '#4ade80'],
    ['Pink', '#f472b6'],
    ['Blue', '#38bdf8'],
    ['Orange', '#fb923c'],
  ],
  tape: [
    ['Yellow', '#fde68a'],
    ['Pink', '#fbcfe8'],
    ['Blue', '#bfdbfe'],
    ['Green', '#bbf7d0'],
    ['Grey', '#d1d5db'],
  ],
};
const MORE_INKS = [
  ['Grey', '#6b7280'],
  ['Brown', '#92400e'],
  ['Maroon', '#881337'],
  ['Orange', '#ea580c'],
  ['Gold', '#ca8a04'],
  ['Olive', '#4d7c0f'],
  ['Teal', '#0f766e'],
  ['Sky blue', '#0284c7'],
  ['Navy', '#1e3a8a'],
  ['Violet', '#6d28d9'],
  ['Magenta', '#c026d3'],
  ['Pink', '#db2777'],
] as const;

export const MORE_COLORS: Record<PenTool, ReadonlyArray<readonly [name: string, hex: string]>> = {
  pen: MORE_INKS,
  fountain: MORE_INKS,
  marker: [
    ['Lemon', '#fde047'],
    ['Lime', '#a3e635'],
    ['Mint', '#6ee7b7'],
    ['Turquoise', '#2dd4bf'],
    ['Periwinkle', '#818cf8'],
    ['Lavender', '#c084fc'],
    ['Rose', '#fb7185'],
    ['Red', '#f87171'],
    ['Peach', '#fdba74'],
    ['Sand', '#d6b98c'],
    ['Grey', '#9ca3af'],
  ],
  tape: [
    ['Cream', '#fef3c7'],
    ['Peach', '#fed7aa'],
    ['Coral', '#fca5a5'],
    ['Lavender', '#ddd6fe'],
    ['Aqua', '#a5f3fc'],
    ['Teal', '#5eead4'],
    ['Tan', '#d6c7a1'],
    ['Slate', '#64748b'],
    ['Black', '#1b1f24'],
  ],
};

/** In units of 1/10,000 of the page width */
export const WIDTHS: Record<Exclude<PenTool, 'tape'>, ReadonlyArray<readonly [name: string, width: number]>> = {
  pen: [
    ['Thin', 14],
    ['Medium', 25],
    ['Thick', 46],
  ],
  // At middling pressure. It runs from about half to one and a half times this.
  fountain: [
    ['Thin', 22],
    ['Medium', 38],
    ['Thick', 66],
  ],
  marker: [
    ['Thin', 110],
    ['Medium', 190],
    ['Thick', 300],
  ],
};

export const ERASER_SIZES = [
  ['Small', 5],
  ['Medium', 11],
  ['Large', 24],
] as const;

const DEFAULTS: InkPrefs = {
  mode: 'draw',
  pen: { color: COLORS.pen[1][1], width: WIDTHS.pen[1][1] },
  fountain: { color: COLORS.fountain[0][1], width: WIDTHS.fountain[1][1] },
  marker: { color: COLORS.marker[0][1], width: WIDTHS.marker[1][1] },
  tape: { color: COLORS.tape[0][1], width: 0 },
  eraser: { cuts: false, reach: ERASER_SIZES[1][1] },
  myColors: [],
  holdForShape: true,
  fingerDraws: null,
};

function readPrefs(): InkPrefs {
  try {
    return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<InkPrefs>) };
  } catch {
    return DEFAULTS;
  }
}

/** Everything about drawing that is not the ink itself. `input` is null whenever the page should behave as usual. */
export function useInkTools(fingerDrawsByDefault: boolean) {
  const [open, setOpen] = useState(false);
  const [tool, setTool] = useState<InkTool | null>('pen');
  const [showInk, setShowInk] = useState(true);
  const [prefs, setPrefs] = useState(readPrefs);
  const fingerDraws = prefs.fingerDraws ?? fingerDrawsByDefault;
  const locked = open && prefs.mode === 'draw';

  const input = useMemo<InkInput | null>(() => {
    if (!open || !tool) return null;
    const { color, width } = prefs[tool === 'marker' || tool === 'fountain' || tool === 'tape' ? tool : 'pen'];
    const { cuts: eraserCuts, reach: eraserReach } = prefs.eraser;
    return { tool, color, width, fingerDraws, holdForShape: prefs.holdForShape, eraserCuts, eraserReach, locked, onStart: () => setShowInk(true) };
  }, [open, tool, prefs, fingerDraws, locked]);

  // A selection only means something while the lasso is in hand
  const lassoing = open && tool === 'lasso';
  useEffect(() => {
    if (!lassoing) clearInkSelection();
  }, [lassoing]);

  const change = (patch: Partial<InkPrefs>) => {
    const next = { ...prefs, ...patch };
    setPrefs(next);
    // In "Draw only" there is always an ink tool, because the highlight tools are locked
    if (next.mode === 'draw' && !tool) setTool('pen');
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // The choice still holds until the app is closed
    }
  };

  return { open, setOpen, tool, setTool, showInk, setShowInk, prefs, change, fingerDraws, locked, input };
}

export type InkTools = ReturnType<typeof useInkTools>;
