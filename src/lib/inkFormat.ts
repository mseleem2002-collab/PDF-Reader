import { fillOf, isClosedShape, type InkFill, type InkLook, type InkStroke, type InkTool } from './ink';
import { isShape } from './inkFrame';
import { changeStrokes } from './inkStore';
import { layoutText } from './inkText';
import { lookFor, type InkTools } from './inkTools';

/** What the format buttons act on: the selected ink, or the next shape or text box when nothing is selected */
export function inkFormat(ink: InkTools, tool: InkTool | null, picked: readonly InkStroke[]) {
  const { prefs, change } = ink;
  const next = tool === 'text' || (tool === 'shape' && prefs.shapeKind !== 'convert') ? tool : null;
  const shapes = picked.filter(isShape);
  const holders = picked.filter((s) => s.nib === 'text' || isClosedShape(s));
  const isPicked = picked.length > 0;
  const kind = prefs.shapeKind;
  const nextHolds = next === 'text' || (next === 'shape' && !['line', 'arrow', 'double-arrow', 'brace'].includes(kind));
  const look: InkLook = next ? lookFor(prefs, next) : {};
  const nextColor = next ? prefs[next].color : '#1d4ed8';

  /** For new ink of the same tool as well as the selection, so several can be made alike */
  const setLook = (patch: InkLook) => {
    if (next) change({ looks: { ...prefs.looks, [next]: { ...look, ...patch } } });
  };
  const current = holders[0] ?? shapes[0];
  const line = shapes[0];
  return {
    /** Everything in hand can be formatted. Otherwise the usual colour buttons are shown. */
    applies: isPicked ? picked.every((s) => s.nib === 'text' || isShape(s)) : next !== null,
    hasFill: isPicked ? holders.length > 0 : nextHolds,
    hasOutline: isPicked ? shapes.length > 0 : next === 'shape',
    hasShapes: shapes.length > 0,
    shapes,
    holders,
    fill: isPicked ? (holders[0] ? fillOf(holders[0]) : null) : fillOf({ ...look, color: nextColor }),
    setFill: (fill: InkFill | undefined) => {
      const recolor = <T extends InkLook>(s: T): T => {
        // The strength that made the older light wash would leave a new colour almost invisible
        const fillOpacity = s.fill === 'tint' && s.fillOpacity === undefined ? 0.4 : s.fillOpacity;
        return { ...s, fill, fillOpacity };
      };
      changeStrokes(holders, (s) => {
        const after = recolor(s);
        // A shape with no fill, no outline and no words could never be found again
        return !fill && s.dash === 'none' && !s.text ? { ...after, dash: undefined } : after;
      });
      setLook({ ...recolor(look), ...(!fill && look.dash === 'none' ? { dash: undefined } : {}) });
    },
    setStrength: (fillOpacity: number) => {
      changeStrokes(holders.filter((s) => s.fill), (s) => ({ ...s, fillOpacity }));
      setLook({ fillOpacity });
    },
    outline: isPicked
      ? { color: line?.color ?? nextColor, width: line?.width ?? 25, dash: line?.dash }
      : { color: nextColor, width: prefs.shape.width, dash: look.dash },
    canHideOutline: isPicked ? shapes.every((s) => isClosedShape(s) && (s.fill || s.text)) : nextHolds && Boolean(look.fill),
    setOutline: (patch: { color?: string; width?: number; dash?: InkStroke['dash'] | 'solid' }) => {
      const { dash, ...line } = patch;
      changeStrokes(shapes, (s) => ({
        ...s,
        ...line,
        // Choosing a colour or thickness brings a hidden outline back
        dash: dash === 'solid' ? undefined : (dash ?? (s.dash === 'none' ? undefined : s.dash)),
        // The words keep the colour they had
        ...(line.color && s.text && !s.textColor ? { textColor: s.color } : {}),
      }));
      if (next !== 'shape') return;
      change({
        shape: { ...prefs.shape, ...line },
        looks: {
          ...prefs.looks,
          shape: { ...look, dash: dash === 'solid' ? undefined : (dash ?? (look.dash === 'none' ? undefined : look.dash)) },
        },
      });
    },
    words: isPicked
      ? {
          color: current ? (current.nib === 'text' ? current.color : (current.textColor ?? current.color)) : nextColor,
          size: current?.textWish ?? current?.textSize ?? prefs.text.width,
        }
      : { color: next === 'shape' ? (look.textColor ?? nextColor) : nextColor, size: prefs.text.width },
    setWords: ({ color, size }: { color?: string; size?: number }) => {
      changeStrokes(holders, (s) =>
        layoutText({
          ...s,
          ...(color ? (s.nib === 'text' ? { color } : { textColor: color }) : {}),
          ...(size ? { textSize: size, ...(s.nib === 'text' ? {} : { textWish: size }) } : {}),
        })
      );
      if (!next) return;
      change({
        text: { color: color && next === 'text' ? color : prefs.text.color, width: size ?? prefs.text.width },
        ...(color && next === 'shape' ? { looks: { ...prefs.looks, shape: { ...look, textColor: color } } } : {}),
      });
    },
  };
}

export type InkFormat = ReturnType<typeof inkFormat>;
