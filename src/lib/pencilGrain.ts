/**
 * The grain of the pencil: a small see-through tile for each colour, repeated along the line. The tiles are in one hidden
 * drawing of their own, because ink on pages, notes and previews all use them. A tile is made when a colour is first drawn.
 */
const TILE = 520;
let holder: SVGElement | null = null;
const made = new Set<string>();

/** Short specks, always the same, so a line never looks different the next time */
function specks(): string {
  let seed = 7;
  const next = (max: number) => {
    seed = (seed * 16807) % 2147483647;
    return seed % max;
  };
  let d = '';
  for (let i = 0; i < 900; i++) d += `M${next(TILE)} ${next(TILE)}l${next(15) - 7} ${next(15) - 7}`;
  return d;
}

/** What to fill a pencil line of this colour with */
export function pencilFill(color: string): string {
  const id = `pencil-${color.replace(/[^\w]/g, '')}`;
  if (!made.has(id)) {
    if (!holder) {
      document.body.insertAdjacentHTML('beforeend', '<svg aria-hidden="true" width="0" height="0" style="position:absolute"><defs></defs></svg>');
      holder = document.body.lastElementChild!.firstElementChild as SVGElement;
    }
    const svg = 'http://www.w3.org/2000/svg';
    const make = (name: string, attributes: Record<string, string>) => {
      const el = document.createElementNS(svg, name);
      for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
      return el;
    };
    const tile = make('pattern', { id, width: String(TILE), height: String(TILE), patternUnits: 'userSpaceOnUse' });
    tile.append(
      make('rect', { width: String(TILE), height: String(TILE), fill: color, 'fill-opacity': '0.56' }),
      make('path', { d: specks(), stroke: color, 'stroke-width': '13', 'stroke-linecap': 'round', 'stroke-opacity': '0.6' })
    );
    holder.append(tile);
    made.add(id);
  }
  return `url(#${id})`;
}
