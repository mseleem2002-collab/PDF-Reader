import React from 'react';
import { mergeSameLineRects } from '../lib/hierarchy';
import type { NormalizedRect } from '../types';

/** Room between the words and the frame, in pixels */
const PAD = 4;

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
 * own switch. Only the opacity of small layers is animated, so the page itself is never painted again.
 */
export const OpenHighlight: React.FC<{
  textRects: readonly NormalizedRect[];
  boxes: readonly NormalizedRect[];
  width: number;
  height: number;
  color: string;
  frame: boolean;
  glow: boolean;
  isDarkPage: boolean;
}> = ({ textRects, boxes, width, height, color, frame, glow, isDarkPage }) => (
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
            {block.lines.map((line, k) => (
              <span
                key={k}
                className="absolute block"
                style={{
                  left: (line.x - block.x) * width + PAD,
                  top: (line.y - block.y) * height + PAD,
                  width: line.width * width,
                  height: line.height * height,
                }}
              />
            ))}
          </div>
        )}
      </div>
    ))}
  </div>
);
