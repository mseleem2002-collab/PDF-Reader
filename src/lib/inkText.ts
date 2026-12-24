import { boxAround, roomInShape, type InkStroke } from './ink';

/** Line height, and the space between a text box's edge and its words, as shares of the letter size */
export const LINE_HEIGHT = 1.3;
export const TEXT_PADDING = 0.3;
const SMALLEST = 70;

/** The size the text takes up, in ink units. Measured at 16px, so it is the same at every zoom. */
function measure(text: string, width: number, size: number): { width: number; height: number } {
  const px = 16 / size;
  const el = document.createElement('div');
  el.className = 'font-sans';
  Object.assign(el.style, {
    position: 'fixed',
    visibility: 'hidden',
    left: '0',
    top: '0',
    width: `${width * px}px`,
    fontSize: '16px',
    lineHeight: String(LINE_HEIGHT),
    whiteSpace: 'pre-wrap',
    overflowWrap: 'anywhere',
  });
  el.textContent = text;
  document.body.append(el);
  const range = document.createRange();
  range.selectNodeContents(el);
  const result = { width: range.getBoundingClientRect().width / px, height: el.getBoundingClientRect().height / px };
  el.remove();
  return result;
}

/** The smallest a shape can be made, in ink units */
const NARROWEST = 150;

/**
 * One stroke pulled wider or taller until its frame ends at `right` or `bottom`. Its line and letters keep their size.
 * A text box only gets longer or shorter lines.
 */
export function stretchStroke(stroke: InkStroke, edge: { right?: number; bottom?: number }): InkStroke {
  const box = boxAround([stroke]);
  const width = Math.max(NARROWEST, (edge.right ?? box.right) - box.left);
  const height = Math.max(NARROWEST, (edge.bottom ?? box.bottom) - box.top);
  if (stroke.nib === 'text') {
    const size = stroke.textSize ?? 200;
    return layoutText({ ...stroke, textWidth: Math.round(Math.max(size, width - size * TEXT_PADDING * 2)) });
  }
  if (stroke.nib === 'tape') {
    const y = Math.round(edge.bottom === undefined ? stroke.points[1] : box.top + height / 2);
    const { points } = stroke;
    return {
      ...stroke,
      width: edge.bottom === undefined ? stroke.width : Math.round(height),
      points: [points[0], y, 50, edge.right === undefined ? points[3] : Math.round(box.left + width), y, 50],
    };
  }
  // The frame includes the line's thickness, which does not stretch
  const line = stroke.width;
  const [left, top] = [box.left + line / 2, box.top + line / 2];
  const across = edge.right === undefined ? 1 : (width - line) / (box.right - box.left - line || 1);
  const down = edge.bottom === undefined ? 1 : (height - line) / (box.bottom - box.top - line || 1);
  return layoutText({
    ...stroke,
    points: stroke.points.map((v, i) =>
      i % 3 === 0 ? Math.round(left + (v - left) * across) : i % 3 === 1 ? Math.round(top + (v - top) * down) : v
    ),
  });
}

/** Fits a text box's frame to its words, or shrinks text that is too big for its shape. Use after changing either. */
export function layoutText(stroke: InkStroke): InkStroke {
  const { text, textSize } = stroke;
  if (!text || !textSize) return stroke;
  if (stroke.nib === 'text') {
    const [left, top] = stroke.points;
    const size = measure(text, stroke.textWidth ?? 3000, textSize);
    const padding = textSize * TEXT_PADDING * 2;
    const [right, bottom] = [left + size.width + padding, top + size.height + padding];
    return { ...stroke, points: [left, top, 50, Math.round(right), Math.round(bottom), 50] };
  }
  const room = roomInShape(stroke.points);
  let size = textSize;
  while (size > SMALLEST) {
    const needed = measure(text, room.width, size);
    if (needed.height <= room.height && needed.width <= room.width * 1.01) break;
    size *= 0.93;
  }
  return { ...stroke, textSize: Math.round(size * 10) / 10 };
}
