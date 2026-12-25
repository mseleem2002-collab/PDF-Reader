import { useEffect, useMemo, useRef, useState } from 'react';
import { isOn } from './deviceSwitches';
import type { InkFill, InkInput, InkLook, InkTool, PenTool } from './ink';
import { clearInkSelection, stopPlacing, stopTyping } from './inkStore';

interface PenChoice {
  color: string;
  width: number;
}

/** The tools worth keeping with a colour and a size */
export const KEPT_PENS = ['pen', 'fountain', 'pencil', 'marker'] as const;
export interface SavedPen extends PenChoice {
  tool: (typeof KEPT_PENS)[number];
}

interface InkPrefs {
  /** Draw only (highlights locked), or both together */
  mode: 'draw' | 'both';
  pen: PenChoice;
  fountain: PenChoice;
  marker: PenChoice;
  pencil: PenChoice;
  /** `width` is the height of its letters */
  stamp: PenChoice;
  stampText: string;
  /** Stamps with the reader's own words, newest first */
  myStamps: string[];
  /** Pens kept ready, in the row under the bar */
  myPens: SavedPen[];
  showMyPens: boolean;
  straight: boolean;
  /** Its height comes from the text it covers, so `width` is not used */
  tape: PenChoice;
  /** `width` is the height of the letters */
  text: PenChoice;
  /** `width` is the outline's thickness */
  shape: PenChoice;
  shapeKind: InkInput['shape'];
  looks: { text?: InkLook; shape?: InkLook };
  /** From before there were looks */
  fills?: { text?: InkFill; shape?: InkFill };
  /** Corners keep the proportions of a shape */
  keepRatio: boolean;
  eraser: { cuts: boolean; reach: number };
  /** Colours the reader mixed, newest first */
  myColors: string[];
  holdForShape: boolean;
  /** null until the reader chooses: see `fingerDrawsByDefault` */
  fingerDraws: boolean | null;
}

/** The mark after some signs keeps the iPad from drawing them as coloured emoji */
export const STAMPS = [
  ['Star', '\u2605'],
  ['Tick', '\u2714\uFE0E'],
  ['Cross', '\u2718\uFE0E'],
  ['Warning', '\u26A0\uFE0E'],
  ['Heart', '\u2665\uFE0E'],
  ['Question', '?'],
  ['Exclamation', '!'],
  ['Up', '\u2191'],
  ['Down', '\u2193'],
  ['Must know', 'Must know'],
  ['Exam favourite', 'Exam favourite'],
  ['Revise again', 'Revise again'],
  ['Look up', 'Look up'],
  ['Learned', 'Learned'],
] as const;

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
  pencil: [['Graphite', '#374151'], ...INKS.slice(1)],
  stamp: [INKS[2], INKS[1], INKS[3], INKS[4], INKS[0]],
  text: INKS,
  shape: INKS,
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
  pencil: MORE_INKS,
  stamp: MORE_INKS,
  text: MORE_INKS,
  shape: MORE_INKS,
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

export const FILLS = [
  ['White', '#ffffff'],
  ['Cream', '#fef3c7'],
  ['Peach', '#fed7aa'],
  ['Pink', '#fbcfe8'],
  ['Lavender', '#ddd6fe'],
  ['Light blue', '#bfdbfe'],
  ['Light green', '#bbf7d0'],
  ['Light grey', '#e5e7eb'],
  ['Yellow', '#facc15'],
  ['Red', '#dc2626'],
  ['Blue', '#1d4ed8'],
  ['Green', '#15803d'],
  ['Purple', '#7e22ce'],
  ['Black', '#1b1f24'],
] as const;

/** Colours for outlines and words */
export const LINES = [...INKS, ['White', '#ffffff'], ...MORE_INKS.filter(([name]) => !/Maroon|Navy|Violet/.test(name))] as const;

/** The smallest and largest a size slider goes. In units of 1/10,000 of the page width, but pixels for the eraser. */
export const SIZES: Record<Exclude<PenTool, 'tape'> | 'eraser', readonly [min: number, max: number]> = {
  pen: [6, 130],
  fountain: [10, 180],
  pencil: [10, 260],
  stamp: [120, 1400],
  marker: [50, 650],
  shape: [6, 130],
  text: [100, 900],
  eraser: [3, 60],
};

const DEFAULTS: InkPrefs = {
  mode: 'draw',
  pen: { color: COLORS.pen[1][1], width: 25 },
  fountain: { color: COLORS.fountain[0][1], width: 38 },
  pencil: { color: COLORS.pencil[0][1], width: 34 },
  stamp: { color: COLORS.stamp[0][1], width: 260 },
  stampText: STAMPS[0][1],
  myStamps: [],
  myPens: [],
  showMyPens: false,
  straight: false,
  marker: { color: COLORS.marker[0][1], width: 190 },
  tape: { color: COLORS.tape[0][1], width: 0 },
  text: { color: COLORS.text[1][1], width: 200 },
  shape: { color: COLORS.shape[1][1], width: 25 },
  shapeKind: 'box',
  looks: {},
  keepRatio: false,
  eraser: { cuts: false, reach: 11 },
  myColors: [],
  holdForShape: true,
  fingerDraws: null,
};

/** The formatting the next text box or shape starts with */
export const lookFor = (prefs: InkPrefs, tool: 'text' | 'shape'): InkLook =>
  prefs.looks[tool] ?? { fill: prefs.fills?.[tool] };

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
  const latest = useRef(prefs);
  const fingerDraws = prefs.fingerDraws ?? fingerDrawsByDefault;
  const locked = open && prefs.mode === 'draw';

  const input = useMemo<InkInput | null>(() => {
    if (!open || !tool) return null;
    const { color, width } = prefs[tool === 'eraser' || tool === 'lasso' ? 'pen' : tool];
    const { cuts: eraserCuts, reach: eraserReach } = prefs.eraser;
    return {
      tool, color, width, fingerDraws, eraserCuts, eraserReach, locked,
      holdForShape: prefs.holdForShape,
      straight: prefs.straight && isOn('penHelpers'),
      stamp: prefs.stampText,
      shape: prefs.shapeKind,
      textSize: prefs.text.width,
      look: tool === 'text' || tool === 'shape' ? lookFor(prefs, tool) : {},
      keepRatio: prefs.keepRatio,
      onStart: () => setShowInk(true),
    };
  }, [open, tool, prefs, fingerDraws, locked]);

  // A selection, or text being typed, belongs to the tool it was made with
  const { shapeKind } = prefs;
  useEffect(
    () => () => {
      stopTyping();
      clearInkSelection();
    },
    [open, tool, shapeKind]
  );

  useEffect(() => stopPlacing, [open]);

  const change = (patch: Partial<InkPrefs>) => {
    // Two changes can follow each other before the screen is drawn again
    const next = { ...latest.current, ...patch };
    latest.current = next;
    setPrefs(next);
    // In "Draw only" there is always an ink tool, because the highlight tools are locked
    if (next.mode === 'draw' && !tool) setTool('pen');
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(next));
    } catch {
      // The choice still holds until the app is closed
    }
  };

  const addMyColor = (color: string) =>
    change({ myColors: [color, ...latest.current.myColors.filter((c) => c !== color)].slice(0, 8) });

  return { addMyColor, open, setOpen, tool, setTool, showInk, setShowInk, prefs, change, fingerDraws, locked, input };
}

export type InkTools = ReturnType<typeof useInkTools>;
