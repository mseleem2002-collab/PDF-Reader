import { roomInShape, turn, type InkStroke } from './ink';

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

/** Fits a text box's frame to its words, or shrinks text that is too big for its shape. Use after changing either. */
export function layoutText(stroke: InkStroke): InkStroke {
  const { text, textSize } = stroke;
  if (!text || !textSize) return stroke;
  if (stroke.nib === 'text') {
    const { points, textWidth = 3000, textFixed, angle = 0 } = stroke;
    const size = measure(text, textWidth, textSize);
    const padding = textSize * TEXT_PADDING * 2;
    const [w, h] = [(textFixed ? textWidth : size.width) + padding, size.height + padding];
    // It turns about its middle, which moves as the box grows. The corner where the words begin stays put.
    const [oldW, oldH] = [points[3] - points[0], points[4] - points[1]];
    const [dx, dy] = turn((w - oldW) / 2, (h - oldH) / 2, angle);
    const [left, top] = [Math.round(points[0] + oldW / 2 + dx - w / 2), Math.round(points[1] + oldH / 2 + dy - h / 2)];
    return { ...stroke, points: [left, top, 50, Math.round(left + w), Math.round(top + h), 50] };
  }
  const room = roomInShape(stroke);
  const textWish = stroke.textWish ?? textSize;
  let size = textWish;
  while (size > SMALLEST) {
    const needed = measure(text, room.width, size);
    if (needed.height <= room.height && needed.width <= room.width * 1.01) break;
    size *= 0.93;
  }
  return { ...stroke, textWish, textSize: Math.round(size * 10) / 10 };
}

/** Sizes go with the width of the sheet. Typed ink as small as on a book page would be hard to read beside a note's words. */
export const TEXT_SCALE = 1.4;
