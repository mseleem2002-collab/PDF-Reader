import React, { useId } from 'react';
import { mergeSameLineRects } from '../lib/hierarchy';
import type { NormalizedRect } from '../types';

/** Thickness of the frame, in pixels. It lies right against the colour. */
const LINE = 2;
const HALF = LINE / 2;
/** Edges that differ by less than this become one straight edge */
const SAME_EDGE = 5;
const CORNER = 3;

/** In pixels on the page */
interface Line {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/**
 * Lines that stand under each other share one frame. Separate words on a line, another column, or a line that begins
 * past the end of the next one get a frame of their own.
 */
function blocksOf(rects: readonly NormalizedRect[], width: number, height: number): Line[][] {
  const blocks: Line[][] = [];
  for (const r of mergeSameLineRects(rects)) {
    const line = { left: r.x * width, right: (r.x + r.width) * width, top: r.y * height, bottom: (r.y + r.height) * height };
    const tall = line.bottom - line.top;
    const block = blocks.find((b) => {
      const last = b[b.length - 1];
      const gap = line.top - last.bottom;
      const shared = Math.min(line.right, last.right) - Math.max(line.left, last.left);
      return gap > -tall * 0.5 && gap < tall * 1.2 && shared > CORNER * 4;
    });
    if (block) block.push(line);
    else blocks.push([line]);
  }
  for (const block of blocks) {
    const straighten = (a: Line, b: Line) => {
      if (Math.abs(a.left - b.left) < SAME_EDGE) a.left = b.left = Math.min(a.left, b.left);
      if (Math.abs(a.right - b.right) < SAME_EDGE) a.right = b.right = Math.max(a.right, b.right);
    };
    for (let i = 1; i < block.length; i++) straighten(block[i - 1], block[i]);
    for (let i = block.length - 1; i > 0; i--) straighten(block[i - 1], block[i]);
  }
  return blocks;
}

/** The outline of the lines themselves, with a step wherever one is longer than the next, so no other words are inside. */
function outlineOf(lines: readonly Line[]): string {
  /** Where the edge goes from one line's end to that of the next: right against the longer one */
  const stepAt = (above: Line, below: Line, aboveIsLonger: boolean) => {
    const middle = (above.bottom + below.top) / 2;
    return aboveIsLonger ? Math.min(middle, above.bottom + HALF) : Math.max(middle, below.top - HALF);
  };
  const first = lines[0];
  const last = lines[lines.length - 1];
  const points: Array<[x: number, y: number]> = [[first.left - HALF, first.top - HALF], [first.right + HALF, first.top - HALF]];
  for (let i = 1; i < lines.length; i++) {
    const [above, below] = [lines[i - 1], lines[i]];
    if (above.right === below.right) continue;
    const y = stepAt(above, below, above.right > below.right);
    points.push([above.right + HALF, y], [below.right + HALF, y]);
  }
  points.push([last.right + HALF, last.bottom + HALF], [last.left - HALF, last.bottom + HALF]);
  for (let i = lines.length - 1; i > 0; i--) {
    const [above, below] = [lines[i - 1], lines[i]];
    if (above.left === below.left) continue;
    const y = stepAt(above, below, above.left < below.left);
    points.push([below.left - HALF, y], [above.left - HALF, y]);
  }
  return `${points
    .map(([x, y], i) => {
      const [px, py] = points[(i + points.length - 1) % points.length];
      const [nx, ny] = points[(i + 1) % points.length];
      const before = Math.hypot(px - x, py - y) || 1;
      const after = Math.hypot(nx - x, ny - y) || 1;
      const r = Math.min(CORNER, before / 2, after / 2);
      const from = `${x + ((px - x) / before) * r} ${y + ((py - y) / before) * r}`;
      return `${i ? 'L' : 'M'}${from}Q${x} ${y} ${x + ((nx - x) / after) * r} ${y + ((ny - y) / after) * r}`;
    })
    .join('')}Z`;
}

/**
 * Shows which highlight is open: a frame in a colour no highlighter has, and a glow that comes and goes. Each has its
 * own switch. The glow stays inside the frame and off the other highlights (`others`), so their colours stay true.
 * Only the opacity of small layers is animated, so the page itself is never painted again.
 */
export const OpenHighlight: React.FC<{
  textRects: readonly NormalizedRect[];
  boxes: readonly NormalizedRect[];
  others: readonly NormalizedRect[];
  width: number;
  height: number;
  color: string;
  frame: boolean;
  glow: boolean;
  isDarkPage: boolean;
}> = ({ textRects, boxes, others, width, height, color, frame, glow, isDarkPage }) => {
  const maskId = `open-glow-${useId().replace(/[^a-zA-Z0-9_-]/g, '_')}`;
  const blocks = [
    ...blocksOf(textRects, width, height),
    ...boxes.map((b) => [{ left: b.x * width, right: (b.x + b.width) * width, top: b.y * height, bottom: (b.y + b.height) * height }]),
  ];
  return (
    <div aria-hidden="true" data-open-highlight data-dark-page={isDarkPage || undefined} className="pointer-events-none absolute inset-0 z-[27]">
      {blocks.map((lines, i) => {
        const left = Math.min(...lines.map((l) => l.left)) - LINE;
        const top = lines[0].top - LINE;
        const w = Math.max(...lines.map((l) => l.right)) + LINE - left;
        const h = lines[lines.length - 1].bottom + LINE - top;
        const place = { style: { left, top, width: w, height: h }, viewBox: `${left} ${top} ${w} ${h}` };
        return (
          <React.Fragment key={i}>
            {glow && (
              <svg {...place} className="open-highlight-glow absolute block">
                <mask id={`${maskId}-${i}`} maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
                  <rect width={width} height={height} fill="white" />
                  {others.map((r, k) => (
                    <rect key={k} x={r.x * width} y={r.y * height} width={r.width * width} height={r.height * height} rx={2.5} fill="black" />
                  ))}
                </mask>
                <g mask={`url(#${maskId}-${i})`} fill={color}>
                  {lines.map((l, k) => (
                    <rect key={k} x={l.left} y={l.top} width={l.right - l.left} height={l.bottom - l.top} rx={2} />
                  ))}
                </g>
              </svg>
            )}
            {frame && (
              <svg {...place} className="open-highlight-frame absolute block overflow-visible">
                <path d={outlineOf(lines)} strokeWidth={LINE} />
              </svg>
            )}
          </React.Fragment>
        );
      })}
    </div>
  );
};
