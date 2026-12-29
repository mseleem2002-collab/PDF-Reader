import React, { useId } from 'react';
import { mergeSameLineRects } from '../lib/hierarchy';
import type { NormalizedRect } from '../types';

/** Room round the highlight for the frame, in pixels: as much as its line is thick, so it lies right against the colour */
const PAD = 2;

interface Block extends NormalizedRect {
  lines: NormalizedRect[];
}

/** Lines that follow each other become one block with one frame. Another column or a separate area gets its own. */
function blocksOf(rects: readonly NormalizedRect[]): Block[] {
  const blocks: Block[] = [];
  for (const line of mergeSameLineRects(rects)) {
    const near = blocks.filter((b) => {
      const gap = line.y - (b.y + b.height);
      return gap > -line.height * 0.6 && gap < line.height * 1.2;
    });
    const block = near.find((b) => line.x < b.x + b.width && b.x < line.x + line.width) ?? near[0];
    if (!block) {
      blocks.push({ ...line, lines: [line] });
      continue;
    }
    const right = Math.max(block.x + block.width, line.x + line.width);
    const bottom = Math.max(block.y + block.height, line.y + line.height);
    block.x = Math.min(block.x, line.x);
    block.y = Math.min(block.y, line.y);
    block.width = right - block.x;
    block.height = bottom - block.y;
    block.lines.push(line);
  }
  return blocks;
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
  return (
  <div aria-hidden="true" data-open-highlight data-dark-page={isDarkPage || undefined} className="pointer-events-none absolute inset-0 z-[27]">
    {[...blocksOf(textRects), ...boxes.map((box) => ({ ...box, lines: [box] }))].map((block, i) => (
      <div
        key={i}
        className={frame ? 'open-highlight-frame absolute' : 'absolute'}
        style={{
          left: block.x * width - PAD,
          top: block.y * height - PAD,
          width: block.width * width + PAD * 2,
          height: block.height * height + PAD * 2,
        }}
      >
        {glow && (
          <div className="open-highlight-glow absolute" style={{ '--glow': color, inset: 0 } as React.CSSProperties}>
            <svg
              className="block h-full w-full"
              viewBox={`${block.x * width - PAD} ${block.y * height - PAD} ${block.width * width + PAD * 2} ${block.height * height + PAD * 2}`}
            >
              <mask id={`${maskId}-${i}`} maskUnits="userSpaceOnUse" x={0} y={0} width={width} height={height}>
                <rect width={width} height={height} fill="white" />
                {others.map((r, k) => (
                  <rect key={k} x={r.x * width} y={r.y * height} width={r.width * width} height={r.height * height} rx={2.5} fill="black" />
                ))}
              </mask>
              <g mask={`url(#${maskId}-${i})`}>
                {block.lines.map((r, k) => (
                  <rect key={k} data-line x={r.x * width} y={r.y * height} width={r.width * width} height={r.height * height} rx={2} />
                ))}
              </g>
            </svg>
          </div>
        )}
      </div>
    ))}
  </div>
  );
};
