/**
 * Flattens pages whose lines of text are curved, as in photos of an open book. Tesseract reads
 * along straight lines, so on such a page it mixes words of neighbouring lines.
 *
 * The lean of the text is measured in many small windows, a smooth surface is laid through those
 * measurements, and each line is followed across the page. Dots only move up or down.
 */

const WINDOW_W = 0.16;
const WINDOW_H = 0.12;
const ACROSS = 11;
const DOWN = 13;
const MOST_LEAN = 13;
/** Degrees by which half the page must differ from an even tilt. */
const LEAST_BEND = 0.6;
const GRID_X = 48;
const GRID_Y = 72;

export interface Bend {
  /** Empty rows added above and below, so no line is pushed off the page. */
  pad: number;
  /** Row on the real page of a point on the flattened one. */
  rowOnPage: (x: number, y: number) => number;
}

interface Lean {
  u: number;
  v: number;
  slope: number;
  weight: number;
}

const terms = (u: number, v: number) => [1, u, v, u * u, u * v, v * v, u * u * u, u * u * v, u * v * v, v * v * v, u ** 4, u ** 3 * v, u ** 5, u ** 4 * v];

/** Least squares with a slight pull to zero on the curved terms, so empty corners stay calm. */
function fitSurface(leans: readonly Lean[]): number[] | null {
  const n = 14;
  const m = Array.from({ length: n }, () => new Array<number>(n + 1).fill(0));
  let total = 0;
  for (const { u, v, slope, weight } of leans) {
    const t = terms(u, v);
    total += weight;
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) m[i][j] += weight * t[i] * t[j];
      m[i][n] += weight * t[i] * slope;
    }
  }
  for (let i = 0; i < n; i++) m[i][i] += total * (i === 0 ? 1e-6 : i < 6 ? 0.001 : 0.0025);
  for (let i = 0; i < n; i++) {
    let top = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(m[r][i]) > Math.abs(m[top][i])) top = r;
    if (Math.abs(m[top][i]) < 1e-12) return null;
    [m[i], m[top]] = [m[top], m[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = m[r][i] / m[i][i];
      for (let c = i; c <= n; c++) m[r][c] -= f * m[i][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

const sharp = (bins: Float64Array) => {
  let sum = 0;
  for (let i = 1; i < bins.length; i++) sum += (bins[i] - bins[i - 1]) ** 2;
  return sum;
};

/** Finds how the lines run, or null when the page is flat enough or has too little text to tell. */
export function findBend(canvas: HTMLCanvasElement): Bend | null {
  const { width: fullW, height: fullH } = canvas;
  const scale = Math.min(1, 1000 / fullW);
  const small = document.createElement('canvas');
  const w = (small.width = Math.max(1, Math.round(fullW * scale)));
  const h = (small.height = Math.max(1, Math.round(fullH * scale)));
  const ctx = small.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(canvas, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  small.width = small.height = 0;
  const dark = (x: number, y: number) => px[(y * w + x) * 4] < 150;

  const leans: Lean[] = [];
  const winW = Math.round(w * WINDOW_W);
  const winH = Math.round(h * WINDOW_H);
  const pad = Math.ceil(winW * 0.24);
  const bins = new Float64Array(winH + pad * 2 + 2);
  for (let r = 0; r < DOWN; r++) {
    for (let c = 0; c < ACROSS; c++) {
      const cx = Math.round(w * (0.01 + WINDOW_W / 2) + ((w * (0.98 - WINDOW_W)) * c) / (ACROSS - 1));
      const cy = Math.round(h * (0.02 + WINDOW_H / 2) + ((h * (0.96 - WINDOW_H)) * r) / (DOWN - 1));
      const xs: number[] = [];
      const ys: number[] = [];
      for (let y = cy - (winH >> 1); y < cy + (winH >> 1); y++) {
        if (y < 0 || y >= h) continue;
        for (let x = cx - (winW >> 1); x < cx + (winW >> 1); x++) {
          if (x >= 0 && x < w && dark(x, y)) {
            xs.push(x - cx);
            ys.push(y - cy + (winH >> 1));
          }
        }
      }
      // Too empty to have a line, or so full that it is a photo or a dark box.
      if (xs.length < 160 || xs.length > winW * winH * 0.4) continue;
      const score = (degrees: number) => {
        const slope = Math.tan((degrees * Math.PI) / 180);
        bins.fill(0);
        for (let i = 0; i < xs.length; i++) {
          const at = Math.round(ys[i] - xs[i] * slope) + pad;
          if (at >= 0 && at < bins.length) bins[at]++;
        }
        return sharp(bins);
      };
      let best = 0;
      let bestScore = 0;
      let sum = 0;
      let tries = 0;
      for (let a = -MOST_LEAN; a <= MOST_LEAN; a += 0.5) {
        const s = score(a);
        sum += s;
        tries++;
        if (s > bestScore) [best, bestScore] = [a, s];
      }
      const middle = best;
      for (let a = middle - 0.4; a <= middle + 0.41; a += 0.1) {
        const s = score(a);
        if (s > bestScore) [best, bestScore] = [a, s];
      }
      const clear = bestScore / (sum / tries) - 1;
      if (clear < 0.25 || Math.abs(best) > MOST_LEAN - 0.6) continue;
      leans.push({
        u: (cx / w) * 2 - 1,
        v: (cy / h) * 2 - 1,
        slope: Math.tan((best * Math.PI) / 180),
        weight: Math.min(2, clear),
      });
    }
  }
  if (leans.length < 14) return null;

  let fit = fitSurface(leans);
  if (!fit) return null;
  const at = (k: readonly number[], u: number, v: number) => terms(u, v).reduce((s, t, i) => s + t * k[i], 0);
  // Drawings and handwriting lean their own way. Measurements far from the rest lose their say.
  for (let round = 0; round < 4; round++) {
    const known: readonly number[] = fit;
    const next = fitSurface(
      leans.map((l) => ({ ...l, weight: l.weight / (1 + ((l.slope - at(known, l.u, l.v)) / 0.02) ** 2) }))
    );
    if (!next) return null;
    fit = next;
  }
  const surface = fit;
  // An even tilt must fail to explain the page, and the surface must explain it far better.
  const middleOf = (list: number[]) => list.sort((a, b) => a - b)[list.length >> 1];
  const even = middleOf(leans.map((l) => l.slope));
  const offEven = middleOf(leans.map((l) => Math.abs(l.slope - even)));
  const offSurface = middleOf(leans.map((l) => Math.abs(l.slope - at(surface, l.u, l.v))));
  if (offEven < Math.tan((LEAST_BEND * Math.PI) / 180) || offSurface > offEven * 0.5) return null;

  // Follow each line from the middle of the page to both sides. Outside the measured part the
  // surface is a guess, so it is held at its edge value.
  const [uLow, uHigh] = [Math.min(...leans.map((l) => l.u)), Math.max(...leans.map((l) => l.u))];
  const [vLow, vHigh] = [Math.min(...leans.map((l) => l.v)), Math.max(...leans.map((l) => l.v))];
  const slopeAt = (x: number, y: number) =>
    at(
      surface,
      Math.max(uLow, Math.min(uHigh, (x / fullW) * 2 - 1)),
      Math.max(vLow, Math.min(vHigh, (y / fullH) * 2 - 1))
    );
  const step = fullW / GRID_X;
  const most = Math.ceil(fullW * 0.12);
  const rowsOf = (from: number, to: number) => {
    const grid = new Float32Array((GRID_X + 1) * (GRID_Y + 1));
    for (let r = 0; r <= GRID_Y; r++) {
      const start = from + ((to - from) * r) / GRID_Y;
      const mid = GRID_X / 2;
      grid[r * (GRID_X + 1) + mid] = start;
      for (const way of [-1, 1]) {
        let y = start;
        for (let c = mid; c !== (way < 0 ? 0 : GRID_X); c += way) {
          const half = y + (slopeAt(c * step, y) * way * step) / 2;
          y += slopeAt((c + way / 2) * step, half) * way * step;
          grid[r * (GRID_X + 1) + c + way] = y;
        }
      }
    }
    return grid;
  };
  const trial = rowsOf(0, fullH);
  let over = 0;
  for (let c = 0; c <= GRID_X; c++) {
    over = Math.max(over, trial[c], fullH - trial[GRID_Y * (GRID_X + 1) + c]);
  }
  const added = Math.min(most, Math.ceil(over));
  const grid = rowsOf(-added, fullH + added);
  const tall = fullH + added * 2;
  const rowOnPage = (x: number, y: number) => {
    const gx = Math.max(0, Math.min(GRID_X - 1e-4, x / step));
    const gy = Math.max(0, Math.min(GRID_Y - 1e-4, (y / tall) * GRID_Y));
    const c = Math.floor(gx);
    const r = Math.floor(gy);
    const tx = gx - c;
    const ty = gy - r;
    const i = r * (GRID_X + 1) + c;
    const j = i + GRID_X + 1;
    return (grid[i] * (1 - tx) + grid[i + 1] * tx) * (1 - ty) + (grid[j] * (1 - tx) + grid[j + 1] * tx) * ty;
  };
  return { pad: added, rowOnPage };
}

/** Draws the grey page again with its lines flat. The old canvas is released. */
export function flattenLines(canvas: HTMLCanvasElement, bend: Bend): HTMLCanvasElement {
  const { width, height } = canvas;
  const from = canvas.getContext('2d', { willReadFrequently: true });
  const flat = document.createElement('canvas');
  flat.width = width;
  flat.height = height + bend.pad * 2;
  const to = flat.getContext('2d', { willReadFrequently: true });
  if (!from || !to) return canvas;
  const grey = new Uint8Array(width * height);
  // In parts, because Safari has little room for several copies of a page.
  const part = 256;
  for (let y = 0; y < height; y += part) {
    const rows = Math.min(part, height - y);
    const px = from.getImageData(0, y, width, rows).data;
    for (let i = 0, k = y * width; i < px.length; i += 4) grey[k++] = px[i];
  }
  canvas.width = canvas.height = 0;

  const cell = 8;
  const cols = Math.ceil(width / cell) + 1;
  const left = new Float32Array(cols);
  for (let y = 0; y < flat.height; y += part) {
    const rows = Math.min(part, flat.height - y);
    const image = to.createImageData(width, rows);
    const px = image.data;
    for (let r = 0, i = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) left[c] = bend.rowOnPage(c * cell, y + r);
      for (let x = 0; x < width; x++, i += 4) {
        const c = x >> 3;
        const row = left[c] + ((left[c + 1] - left[c]) * (x & 7)) / cell;
        const top = Math.floor(row);
        let value = 255;
        if (top >= 0 && top < height - 1) {
          const k = top * width + x;
          value = grey[k] + (grey[k + width] - grey[k]) * (row - top);
        }
        px[i] = px[i + 1] = px[i + 2] = value;
        px[i + 3] = 255;
      }
    }
    to.putImageData(image, 0, y);
  }
  return flat;
}
