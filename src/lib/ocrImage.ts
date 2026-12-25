/**
 * Gets a picture of a page ready for OCR: grey, with an even white background, and level.
 * Plain arithmetic on pixels, so it needs no library and no connection.
 */

/** Tilt, in degrees, that is worth correcting. Smaller ones make no difference to the reading. */
const LEAST_TILT = 0.25;
const MOST_TILT = 5;

const canvasOf = (width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] => {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('This browser could not prepare the page for OCR.');
  return [canvas, ctx];
};

export function releaseCanvas(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

/**
 * Turns the page grey and divides out its background, so yellow paper, shadows near the spine
 * and tinted boxes all become white behind the letters.
 */
export function flattenBackground(canvas: HTMLCanvasElement): void {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return;
  const image = ctx.getImageData(0, 0, width, height);
  const px = image.data;
  const cell = Math.max(16, Math.round(width / 60));
  const cols = Math.ceil(width / cell);
  const rows = Math.ceil(height / cell);
  const counts = new Uint32Array(cols * rows * 32);

  for (let y = 0, i = 0; y < height; y++) {
    const row = Math.floor(y / cell) * cols;
    for (let x = 0; x < width; x++, i += 4) {
      const grey = (px[i] * 77 + px[i + 1] * 150 + px[i + 2] * 29) >> 8;
      px[i] = grey;
      if ((x & 1) === 0 && (y & 1) === 0) counts[(row + Math.floor(x / cell)) * 32 + (grey >> 3)]++;
    }
  }

  // The paper is the lighter part of each cell: letters rarely cover more than a third of it.
  const paper = new Float32Array(cols * rows);
  for (let c = 0; c < paper.length; c++) {
    let total = 0;
    for (let b = 0; b < 32; b++) total += counts[c * 32 + b];
    let left = total * 0.2;
    let b = 31;
    while (b > 0 && (left -= counts[c * 32 + b]) > 0) b--;
    // White letters on a dark box stay as they are, because Tesseract reads those itself.
    paper[c] = Math.max(110, b * 8 + 4);
  }

  for (let y = 0, i = 0; y < height; y++) {
    const fy = Math.max(0, Math.min(rows - 1, y / cell - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(rows - 1, y0 + 1);
    const ty = fy - y0;
    for (let x = 0; x < width; x++, i += 4) {
      const fx = Math.max(0, Math.min(cols - 1, x / cell - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(cols - 1, x0 + 1);
      const tx = fx - x0;
      const top = paper[y0 * cols + x0] * (1 - tx) + paper[y0 * cols + x1] * tx;
      const low = paper[y1 * cols + x0] * (1 - tx) + paper[y1 * cols + x1] * tx;
      const value = (px[i] / (top * (1 - ty) + low * ty)) * 262 - 7;
      px[i] = px[i + 1] = px[i + 2] = value;
      px[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
}

/**
 * How far the lines of text lean, in degrees (clockwise is positive). Dark pixels are added up
 * along lines at each angle: at the right one, lines of text and gaps between them stand out most.
 */
export function findTilt(canvas: HTMLCanvasElement): number {
  const scale = Math.min(1, 900 / canvas.width);
  const [small, ctx] = canvasOf(canvas.width * scale, canvas.height * scale);
  const { width, height } = small;
  ctx.drawImage(canvas, 0, 0, width, height);
  const px = ctx.getImageData(0, 0, width, height).data;
  releaseCanvas(small);

  const xs: number[] = [];
  const ys: number[] = [];
  const edge = Math.round(width * 0.04);
  for (let y = edge; y < height - edge; y++) {
    for (let x = edge; x < width - edge; x++) {
      if (px[(y * width + x) * 4] < 140) {
        xs.push(x - width / 2);
        ys.push(y);
      }
    }
  }
  if (xs.length < 400) return 0;
  // A photo fills far more of the page than letters do, and has no lines to level.
  if (xs.length > width * height * 0.4) return 0;
  const step = Math.max(1, Math.floor(xs.length / 40000));
  const pad = Math.ceil(width * 0.06);
  const bins = new Float64Array(height + pad * 2);

  const sharpness = (degrees: number) => {
    const slope = Math.tan((degrees * Math.PI) / 180);
    bins.fill(0);
    for (let i = 0; i < xs.length; i += step) bins[Math.round(ys[i] - xs[i] * slope) + pad]++;
    let sum = 0;
    for (let i = 1; i < bins.length; i++) sum += (bins[i] - bins[i - 1]) ** 2;
    return sum;
  };

  const level = sharpness(0);
  let best = 0;
  let bestScore = level;
  const search = (from: number, to: number, by: number) => {
    for (let a = from; a <= to + 1e-6; a += by) {
      const score = sharpness(a);
      if (score > bestScore) [best, bestScore] = [a, score];
    }
  };
  search(-MOST_TILT, MOST_TILT, 0.25);
  search(best - 0.2, best + 0.2, 0.05);
  return Math.abs(best) >= LEAST_TILT && bestScore > level * 1.15 ? best : 0;
}

/** Turns the page level about its middle. The size stays the same, so places are easy to turn back. */
export function levelPage(canvas: HTMLCanvasElement, tilt: number): HTMLCanvasElement {
  if (!tilt) return canvas;
  const { width, height } = canvas;
  const [level, ctx] = canvasOf(width, height);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.translate(width / 2, height / 2);
  ctx.rotate((-tilt * Math.PI) / 180);
  ctx.drawImage(canvas, -width / 2, -height / 2);
  releaseCanvas(canvas);
  return level;
}

/** The place on the real page of a point on the levelled one. */
export function untilt(
  x: number,
  y: number,
  tilt: number,
  width: number,
  height: number
): { x: number; y: number } {
  if (!tilt) return { x, y };
  const angle = (tilt * Math.PI) / 180;
  const dx = x - width / 2;
  const dy = y - height / 2;
  return {
    x: width / 2 + dx * Math.cos(angle) - dy * Math.sin(angle),
    y: height / 2 + dx * Math.sin(angle) + dy * Math.cos(angle),
  };
}
