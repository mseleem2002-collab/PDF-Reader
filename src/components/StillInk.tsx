import React from 'react';
import { INK_UNITS, boxAround, savedLook, strokeLook, type InkStroke } from '../lib/ink';
import { InkText } from './InkText';

/** A line too thin for its shape to be seen, such as on the map, without the points nobody could tell apart */
function thinLook({ points, color }: InkStroke, width: number) {
  let [x, y] = points;
  let d = `M${x} ${y}`;
  for (let i = 3; i < points.length; i += 3) {
    if (i + 3 < points.length && Math.hypot(points[i] - x, points[i + 1] - y) < width) continue;
    [x, y] = [points[i], points[i + 1]];
    d += `L${x} ${y}`;
  }
  return { d: points.length > 3 ? d : `${d}h0.01`, fill: 'none', stroke: color, strokeWidth: width };
}

/** With `width`, thicker than it is. Kept, so one new stroke does not work out all the others again. */
const StillPath = React.memo<{ stroke: InkStroke; width?: number }>(({ stroke, width }) => (
  <path {...(!width ? savedLook(stroke) : stroke.shape || stroke.fill || stroke.dash ? strokeLook({ ...stroke, width }) : thinLook(stroke, width))} />
));
StillPath.displayName = 'StillPath';

/** Ink that is only looked at. Tape covers unless its id is in `lifted`. */
export const StillInk: React.FC<{
  strokes: readonly InkStroke[];
  width: number;
  /** Height divided by width, for ink that fills a picture */
  aspect?: number;
  lifted?: ReadonlySet<string>;
  /** Pen lines are never thinner than this, in pixels, so a drawing made very small can still be seen */
  least?: number;
  /** Dark ink turned light. Without it, this follows the app's dark mode. */
  inverted?: boolean;
  /** There are pictures under it, on which blended light ink could not be seen */
  overPictures?: boolean;
}> = ({ strokes, width, aspect, lifted, least = 0, inverted, overPictures }) => {
  if (strokes.length === 0) return null;
  const px = width / INK_UNITS;
  const widthOf = (s: InkStroke) => (least && s.tool === 'pen' && s.nib !== 'text' && s.width * px < least ? least / px : undefined);
  const box = boxAround(strokes);
  // A whiteboard can go on left of 0 and above it
  const [left, top] = aspect ? [0, 0] : [Math.min(0, box.left), Math.min(0, box.top)];
  const height = aspect ? aspect * INK_UNITS : Math.max(1, box.bottom - top);
  const svg = {
    viewBox: `${left} ${top} ${INK_UNITS - left} ${height}`, width: (INK_UNITS - left) * px, height: height * px, style: { left: left * px, top: top * px }, fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round',
    className: 'absolute overflow-visible', 'aria-hidden': true,
  } as const;
  const runs: InkStroke[][] = [[]];
  for (const s of strokes) {
    if (s.tool !== 'pen') continue;
    runs[runs.length - 1].push(s);
    if (s.text) runs.push([]);
  }
  return (
    <>
      <div className={`absolute inset-0 opacity-[0.42] ${overPictures ? '' : inverted === undefined ? 'mix-blend-multiply dark:mix-blend-screen' : inverted ? 'mix-blend-screen' : 'mix-blend-multiply'}`}>
        <svg {...svg}>
          {strokes.map((s) => s.tool === 'marker' && s.nib !== 'tape' && <StillPath key={s.id} stroke={s} />)}
        </svg>
      </div>
      <div className={`absolute inset-0 ${inverted === undefined ? 'dark:[filter:invert(1)_hue-rotate(180deg)_drop-shadow(0_0_1px_#000)]' : inverted ? '[filter:invert(1)_hue-rotate(180deg)_drop-shadow(0_0_1px_#000)]' : ''}`}>
        {runs.map((run, i) => {
          const last = run.at(-1);
          return (
            <React.Fragment key={i}>
              <svg {...svg}>{run.map((s) => <StillPath key={s.id} stroke={s} width={widthOf(s)} />)}</svg>
              {last?.text && <InkText stroke={last} pageWidth={width} fading={false} />}
            </React.Fragment>
          );
        })}
        {strokes.map((s) => {
          if (s.nib !== 'tape' || lifted?.has(s.id)) return null;
          const { left, top, right, bottom } = boxAround([s]);
          return (
            <span key={s.id} data-still-tape className="absolute rounded-[3px]"
              style={{ left: left * px, top: top * px, width: (right - left) * px, height: (bottom - top) * px, backgroundColor: s.color }} />
          );
        })}
      </div>
    </>
  );
};
