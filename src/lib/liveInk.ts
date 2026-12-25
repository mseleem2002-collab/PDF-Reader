import { invertedColor, nibRadius, type InkBox } from './ink';

/**
 * The line being drawn, on canvases of its own above the saved ink. Drawn among the saved strokes, each move of the pen
 * would paint all of them again. The newest bit is on a small canvas that follows the
 * pen and is wiped each time, which is enough for handwriting. Only a long line also needs the canvas over the whole
 * screen, which costs some browsers time in every frame even when nothing on it changes. The curve and thickness are those of `nibPath`.
 */
export interface LiveLine {
  /** The part on screen, in CSS pixels from the ink's 0, 0 */
  left: number;
  top: number;
  width: number;
  height: number;
  /** CSS pixels for one ink unit */
  px: number;
  color: string;
  /** In ink units */
  thickness: number;
  /** The same thickness all along, instead of following the pressure */
  isEven: boolean;
  isMarker: boolean;
  /** Shown light, on a dark board or note */
  inverted: boolean;
  opacity: number;
}

/** The small canvas, in CSS pixels. It grows for a quick line. */
const PATCH = 192;
/** So many points stay on it before they go to the large one */
const BATCH = 64;

const NOTHING: InkBox = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity };

export class LiveInk {
  private line: LiveLine | null = null;
  /** The next point whose curve is not final yet */
  private next = 1;
  private readonly kept: CanvasRenderingContext2D | null;
  private readonly tail: CanvasRenderingContext2D | null;
  private keptBox = NOTHING;
  private sharp = 1;
  private readonly holder: HTMLElement;

  /** `holder` has two canvases in it */
  constructor(holder: HTMLElement) {
    this.holder = holder;
    const [a, b] = holder.querySelectorAll('canvas');
    this.kept = a.getContext('2d');
    this.tail = b.getContext('2d');
  }

  begin(line: LiveLine): void {
    this.end();
    this.line = line;
    this.next = 1;
    const { left, top } = line;
    this.sharp = Math.min(2, window.devicePixelRatio || 1);
    Object.assign(this.holder.style, {
      left: `${left}px`, top: `${top}px`,
      opacity: String(line.opacity),
      // The marker lies under the pen's lines, as it will when it is saved
      zIndex: line.isMarker ? '0' : '1',
    });
    if (this.kept) this.kept.canvas.style.display = 'none';
    if (this.tail) this.prepare(this.tail, left, top, PATCH, PATCH);
  }

  /** `ahead` is where the pen is expected to be in a moment. It is only shown until the next call. */
  draw(points: readonly number[], ahead: readonly number[] = []): void {
    const { line, kept, tail } = this;
    if (!line || !kept || !tail || points.length < 3) return;
    this.holder.style.visibility = '';
    const n = points.length / 3;
    // The next point still bends the last piece. The thickness of the pressure pen is averaged over two more.
    const last = n - (line.isEven ? 1 : 3);
    let box = this.around(points, ahead);
    if (last > this.next && (last - this.next >= BATCH || Math.max(box.right - box.left, box.bottom - box.top) * line.px > PATCH)) {
      if (this.next === 1) {
        this.prepare(kept, line.left, line.top, line.width, line.height);
        kept.canvas.style.display = 'block';
        this.keptBox = this.dot(kept, points, this.keptBox);
      }
      for (; this.next < last; this.next++) this.keptBox = this.piece(kept, points, this.next, this.keptBox);
      box = this.around(points, ahead);
    }
    const { px } = line;
    const edge = 2;
    // In steps, because a new size means new memory
    const fit = (from: number, to: number) => Math.max(PATCH, Math.ceil(((to - from) * px + 2 * edge) / 128) * 128);
    this.prepare(tail, Math.floor(box.left * px - edge), Math.floor(box.top * px - edge), fit(box.left, box.right), fit(box.top, box.bottom));
    const all = ahead.length > 0 ? [...points, ...ahead] : points;
    if (this.next === 1) this.dot(tail, all, NOTHING);
    for (let i = this.next; i < all.length / 3; i++) this.piece(tail, all, i, NOTHING);
  }

  /** While something else is shown in its place */
  hide(): void {
    this.holder.style.visibility = 'hidden';
  }

  end(): void {
    if (!this.line) return;
    const { left, top, right, bottom } = this.keptBox;
    const edge = 2 / this.line.px;
    if (right >= left) this.kept?.clearRect(left - edge, top - edge, right - left + 2 * edge, bottom - top + 2 * edge);
    this.keptBox = NOTHING;
    // The small canvas stays, only empty. If it came and went, the browser would sort its layers and paint all ink again.
    if (this.tail) this.prepare(this.tail, this.line.left, this.line.top, PATCH, PATCH);
    if (this.kept) this.kept.canvas.style.display = 'none';
    this.line = null;
    this.holder.style.visibility = '';
  }

  /** What is not on the large canvas yet */
  private around(points: readonly number[], ahead: readonly number[]): InkBox {
    const r = this.line!.isEven ? this.line!.thickness / 2 : this.line!.thickness * 1.3;
    let box = NOTHING;
    for (let i = Math.max(0, this.next - 2) * 3; i < points.length; i += 3) box = grown(box, points[i], points[i + 1], r);
    for (let i = 0; i < ahead.length; i += 3) box = grown(box, ahead[i], ahead[i + 1], r);
    return box;
  }

  /** An empty canvas over this part, in CSS pixels from the ink's 0, 0 */
  private prepare(ctx: CanvasRenderingContext2D, left: number, top: number, width: number, height: number): void {
    const { sharp, line } = this;
    const { canvas } = ctx;
    const [w, h] = [width, height].map((v) => Math.max(1, Math.ceil(v * sharp)));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      canvas.style.width = `${w / sharp}px`;
      canvas.style.height = `${h / sharp}px`;
    } else if (ctx === this.tail) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, w, h);
    }
    if (ctx === this.tail) canvas.style.transform = `translate(${left - line!.left}px, ${top - line!.top}px)`;
    ctx.setTransform(sharp * line!.px, 0, 0, sharp * line!.px, -left * sharp, -top * sharp);
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.strokeStyle = ctx.fillStyle = line!.inverted && !line!.isMarker ? invertedColor(line!.color) : line!.color;
  }

  private radius(points: readonly number[], i: number): number {
    const { isEven, thickness } = this.line!;
    return isEven ? thickness / 2 : nibRadius(points, thickness, i);
  }

  private dot(ctx: CanvasRenderingContext2D, points: readonly number[], box: InkBox): InkBox {
    const [x, y] = points;
    const r = this.radius(points, 0);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 2 * Math.PI);
    ctx.fill();
    return grown(box, x, y, r);
  }

  /** The curve around point `i`, from halfway the point before to halfway the next */
  private piece(ctx: CanvasRenderingContext2D, points: readonly number[], i: number, box: InkBox): InkBox {
    const at = (k: number) => [points[k * 3], points[k * 3 + 1], this.radius(points, k)] as const;
    const half = (a: ReturnType<typeof at>, b: ReturnType<typeof at>) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2] as const;
    const [before, c] = [at(i - 1), at(i)];
    const from = i === 1 ? before : half(before, c);
    const to = (i + 1) * 3 < points.length ? half(c, at(i + 1)) : c;
    if (this.line!.isEven) {
      ctx.lineWidth = 2 * c[2];
      ctx.beginPath();
      ctx.moveTo(from[0], from[1]);
      ctx.quadraticCurveTo(c[0], c[1], to[0], to[1]);
      ctx.stroke();
    } else {
      const length = Math.hypot(c[0] - from[0], c[1] - from[1]) + Math.hypot(to[0] - c[0], to[1] - c[1]);
      const steps = Math.min(24, Math.max(1, Math.ceil((length * this.line!.px) / 3)));
      let [x, y] = from;
      for (let k = 1; k <= steps; k++) {
        const t = k / steps;
        const [a, b, d] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
        ctx.lineWidth = 2 * (a * from[2] + b * c[2] + d * to[2]);
        ctx.beginPath();
        ctx.moveTo(x, y);
        [x, y] = [a * from[0] + b * c[0] + d * to[0], a * from[1] + b * c[1] + d * to[1]];
        ctx.lineTo(x, y);
        ctx.stroke();
      }
    }
    return [from, c, to].reduce((all, [x, y, r]) => grown(all, x, y, r), box);
  }
}

const grown = (box: InkBox, x: number, y: number, r: number): InkBox => ({
  left: Math.min(box.left, x - r), top: Math.min(box.top, y - r), right: Math.max(box.right, x + r), bottom: Math.max(box.bottom, y + r),
});
