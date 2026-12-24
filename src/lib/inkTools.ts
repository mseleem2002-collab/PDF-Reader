import { useMemo, useState } from 'react';
import type { InkInput, InkPen, InkTool } from './ink';

interface PenChoice {
  color: string;
  width: number;
}

interface InkPrefs {
  /** Draw only (highlights locked), or both together */
  mode: 'draw' | 'both';
  pen: PenChoice;
  marker: PenChoice;
  holdForShape: boolean;
  /** null until the reader chooses: see `fingerDrawsByDefault` */
  fingerDraws: boolean | null;
}

const PREFS_KEY = 'marginmd_ink_tools_v1';

export const COLORS: Record<InkPen, ReadonlyArray<readonly [name: string, hex: string]>> = {
  pen: [
    ['Black', '#1b1f24'],
    ['Blue', '#1d4ed8'],
    ['Red', '#dc2626'],
    ['Green', '#15803d'],
    ['Purple', '#7e22ce'],
  ],
  marker: [
    ['Yellow', '#facc15'],
    ['Green', '#4ade80'],
    ['Pink', '#f472b6'],
    ['Blue', '#38bdf8'],
    ['Orange', '#fb923c'],
  ],
};
/** In units of 1/10,000 of the page width */
export const WIDTHS: Record<InkPen, ReadonlyArray<readonly [name: string, width: number]>> = {
  pen: [
    ['Thin', 14],
    ['Medium', 25],
    ['Thick', 46],
  ],
  marker: [
    ['Thin', 110],
    ['Medium', 190],
    ['Thick', 300],
  ],
};

const DEFAULTS: InkPrefs = {
  mode: 'draw',
  pen: { color: COLORS.pen[1][1], width: WIDTHS.pen[1][1] },
  marker: { color: COLORS.marker[0][1], width: WIDTHS.marker[1][1] },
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
    const { color, width } = prefs[tool === 'marker' ? 'marker' : 'pen'];
    return { tool, color, width, fingerDraws, holdForShape: prefs.holdForShape, locked, onStart: () => setShowInk(true) };
  }, [open, tool, prefs, fingerDraws, locked]);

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
