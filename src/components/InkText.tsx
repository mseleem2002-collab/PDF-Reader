import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { INK_UNITS, roomInShape, type InkInput, type InkStroke } from '../lib/ink';
import { addStroke, changeStrokes, eraseStrokes, selectInk, stopTyping, type InkTyping } from '../lib/inkStore';
import { layoutText, LINE_HEIGHT, TEXT_PADDING } from '../lib/inkText';

/** Where the words of a text box or shape go, in ink units. Text in a shape is centred on x, y. */
function placeOf(stroke: InkStroke) {
  const size = stroke.textSize ?? 200;
  if (stroke.nib !== 'text') return { ...roomInShape(stroke), size, centred: true };
  const padding = size * TEXT_PADDING;
  return { x: stroke.points[0] + padding, y: stroke.points[1] + padding, width: stroke.textWidth ?? 3000, size, centred: false };
}

const wordsColor = (stroke: InkStroke) => (stroke.nib === 'text' ? stroke.color : (stroke.textColor ?? stroke.color));

/** The typed words of one stroke. They never take a press: the page and the drawing surface handle those. */
export const InkText: React.FC<{ stroke: InkStroke; pageWidth: number; fading: boolean }> = ({ stroke, pageWidth, fading }) => {
  const px = pageWidth / INK_UNITS;
  const { x, y, width, size, centred } = placeOf(stroke);
  const [left, top, , right, bottom] = stroke.points;
  return (
    <div
      data-ink-text={stroke.id}
      className={`absolute font-sans [overflow-wrap:anywhere] whitespace-pre-wrap ${centred ? 'text-center' : ''}`}
      style={{
        left: x * px,
        top: y * px,
        width: width * px,
        fontSize: size * px,
        lineHeight: LINE_HEIGHT,
        color: wordsColor(stroke),
        opacity: fading ? 0.25 : undefined,
        transform: `${centred ? 'translate(-50%, -50%)' : ''} rotate(${stroke.angle ?? 0}deg)`,
        // A text box turns about its middle
        transformOrigin: centred
          ? undefined
          : `${((left + right) / 2 - x) * px}px ${((top + bottom) / 2 - y) * px}px`,
      }}
    >
      {stroke.text}
    </div>
  );
};

/**
 * Types straight onto the page. Closing it is what saves, however it closes: a tap elsewhere, another tool, Escape,
 * or the page scrolling out of view.
 */
export const InkTextEditor: React.FC<{
  typing: InkTyping;
  strokes: readonly InkStroke[];
  input: InkInput | null;
  pageWidth: number;
}> = ({ typing, strokes, input, pageWidth }) => {
  const [value, setValue] = useState(typing.stroke.text ?? '');
  const ref = useRef<HTMLTextAreaElement | null>(null);
  // New text follows the bar's colour and size. Text on the page is changed by the bar directly.
  const isStyled = typing.isNew && input?.tool === 'text';
  const saved = strokes.find((s) => s.id === typing.stroke.id) ?? typing.stroke;
  const stroke: InkStroke = typing.isNew
    ? isStyled
      ? { ...typing.stroke, color: input.color, textSize: input.textSize, ...input.look }
      : typing.stroke
    : { ...saved, textSize: saved.textSize ?? input?.textSize ?? 200 };

  const latest = useRef({ value, stroke });
  const isTextTool = useRef(false);
  useEffect(() => {
    isTextTool.current = input?.tool === 'text';
    // The bar already shows the next tool when this closes, and its colour is not meant for this text
    if (!typing.isNew || isStyled) latest.current = { value, stroke };
  });
  useEffect(() => {
    const { isNew } = typing;
    return () => {
      const { value: typed, stroke: target } = latest.current;
      const text = typed.trimEnd();
      if (isNew) {
        const { id: _id, pdf: _pdf, createdAt: _createdAt, updatedAt: _updatedAt, ...rest } = layoutText({ ...target, text });
        const added = text.trim() ? addStroke(rest) : null;
        // Ready to be moved or widened
        if (added && isTextTool.current) selectInk(added.page, [added]);
      } else if (text !== (target.text ?? '')) {
        if (text.trim()) changeStrokes([target], (s) => layoutText({ ...s, textSize: target.textSize, text }));
        else if (target.nib === 'text') eraseStrokes([target]);
        else changeStrokes([target], (s) => ({ ...s, text: undefined, textSize: undefined, textWish: undefined }));
      }
    };
  }, [typing]);

  useEffect(() => {
    const el = ref.current;
    el?.focus({ preventScroll: true });
    el?.setSelectionRange(el.value.length, el.value.length);
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    // The app may be closed for good while it is in the background
    const onHide = () => document.visibilityState === 'hidden' && stopTyping();
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = '0';
    el.style.height = `${el.scrollHeight}px`;
  });

  const px = pageWidth / INK_UNITS;
  const { x, y, width, size, centred } = placeOf(stroke);
  // Always 16px inside and then scaled, because Safari zooms the whole page for smaller fields
  const scale = (size * px) / 16;
  const hold = (e: React.SyntheticEvent) => e.stopPropagation();
  return (
    <textarea
      ref={ref}
      data-ink-typing
      aria-label={stroke.nib === 'text' ? 'Text box' : 'Text in this shape'}
      value={value}
      placeholder="Type here"
      rows={1}
      onChange={(e) => setValue(e.target.value)}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Escape') stopTyping();
      }}
      onPointerDown={hold}
      onPointerMove={hold}
      onPointerUp={hold}
      onClick={hold}
      className={`absolute z-[29] block resize-none overflow-hidden rounded-sm bg-white/85 p-0 font-sans outline-[#0f766e] outline-dashed select-text placeholder:text-neutral-400 ${
        centred ? 'text-center' : ''
      }`}
      style={{
        left: x * px,
        top: y * px,
        width: (width * px) / scale,
        fontSize: 16,
        lineHeight: LINE_HEIGHT,
        // The same frame at every letter size
        outlineWidth: 2 / scale,
        outlineOffset: 4 / scale,
        color: wordsColor(stroke),
        touchAction: 'manipulation',
        transformOrigin: '0 0',
        transform: `scale(${scale})${centred ? ' translate(-50%, -50%)' : ''}`,
      }}
    />
  );
};
