import React, { useRef } from 'react';
import type { BoardArea } from '../lib/boards';
import type { PlacedPicture } from '../lib/boardPictures';
import type { PicturePlace } from '../lib/bookNotes';
import { blurActiveInput } from '../lib/device';
import { INK_UNITS, type InkBox } from '../lib/ink';
import { shapeOf } from '../lib/noteImages';
import { Picture } from './NotePictures';
import { PreviewImage } from './ThreadImages';
import type { BoardImages } from './useBoardPictures';

const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
type How = 'move' | (typeof CORNERS)[number];
/** In ink units */
const SMALLEST = 300;
/** A press that moves less than this is a tap, in pixels */
const SLACK = 8;

const placeOf = (box: InkBox, left: number, top: number, px: number): React.CSSProperties => ({
  left: (box.left - left) * px, top: (box.top - top) * px, width: (box.right - box.left) * px, height: (box.bottom - box.top) * px,
});

/** For previews and the map. `px` is pixels for one ink unit. */
export const StillPictures: React.FC<{ pictures: readonly PlacedPicture[]; px: number }> = ({ pictures, px }) =>
  pictures.map(({ block: { id, picture }, box }) => (
    <span key={id} data-still-picture className="absolute block overflow-hidden bg-white text-gray-500" style={placeOf(box, 0, 0, px)}>
      <PreviewImage key={picture.copyUrl ?? picture.imageUrl} image={picture} full={(box.right - box.left) * px > 260} />
    </span>
  ));

/** The place after a drag of dx, dy ink units. Nothing leaves the board, which can be given more space. */
function placeAfter({ block, at }: PlacedPicture, how: How, dx: number, dy: number, area: BoardArea): PicturePlace {
  const ratio = shapeOf(block);
  const [x, y, w] = [at.x, at.y, at.w].map((v) => v * INK_UNITS);
  const h = w / ratio;
  const [right, bottom] = [area.x + area.w, area.y + area.h];
  if (how === 'move') {
    return {
      ...at,
      x: Math.max(area.x, Math.min(right - w, x + dx)) / INK_UNITS,
      y: Math.max(area.y, Math.min(bottom - h, y + dy)) / INK_UNITS,
    };
  }
  const isEast = how.endsWith('e');
  const isSouth = how.startsWith('s');
  // The corner across stays where it is
  const byX = isEast ? dx : -dx;
  const byY = (isSouth ? dy : -dy) * ratio;
  const room = Math.min(isEast ? right - x : x + w - area.x, (isSouth ? bottom - y : y + h - area.y) * ratio);
  const wide = Math.min(room, Math.max(SMALLEST, w + (Math.abs(byX) > Math.abs(byY) ? byX : byY)));
  return { ...at, w: wide / INK_UNITS, x: (isEast ? x : x + w - wide) / INK_UNITS, y: (isSouth ? y : y + h - wide / ratio) / INK_UNITS };
}

/** The pictures on an open whiteboard, under its ink. With the pen away, tap one, then drag it or pull its corners. */
export const BoardPictures: React.FC<{
  pictures: readonly PlacedPicture[];
  images: BoardImages;
  size: BoardArea;
  /** Pixels for one ink unit */
  px: number;
  /** Nothing is moved while drawing */
  isLocked: boolean;
  /** What is near the screen. Zoomed far in, the other pictures would only take memory. */
  near: InkBox;
  onOpen: (picture: PlacedPicture) => void;
}> = ({ pictures, near, ...props }) =>
  pictures.map((picture) => {
    const { box } = picture;
    const isNear = box.right >= near.left && box.left <= near.right && box.bottom >= near.top && box.top <= near.bottom;
    return (isNear || props.images.held?.block.id === picture.block.id) && <BoardPicture key={picture.block.id} picture={picture} {...props} />;
  });

const BoardPicture: React.FC<Omit<React.ComponentProps<typeof BoardPictures>, 'pictures' | 'near'> & { picture: PlacedPicture }> = ({
  picture, images, size, px, isLocked, onOpen,
}) => {
  const { block } = picture;
  const { box } = images.held?.block.id === block.id ? images.held : picture;
  const root = useRef<HTMLDivElement | null>(null);
  const press = useRef({ x: 0, y: 0 });
  const isSelected = images.selected === block.id && !isLocked;
  const where = placeOf(box, size.x, size.y, px);

  const grab = (e: React.PointerEvent, how: How) => {
    press.current = { x: e.clientX, y: e.clientY };
    // A second finger is for zooming
    if (isLocked || e.button !== 0 || !e.isPrimary) return;
    // A finger or pen that starts on a picture may only want to move the board, until the picture is selected
    if (how === 'move' && !isSelected && e.pointerType !== 'mouse') return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    // Measured on screen, because the board may be stretched while it zooms
    const board = root.current!.parentElement!.getBoundingClientRect();
    const scale = board.width / size.w;
    images.grab(picture, e, (dx, dy) => placeAfter(picture, how, dx / scale, dy / scale, size));
  };
  const handlers = { onPointerMove: images.onMove, onPointerUp: images.onUp, onPointerCancel: images.onCancel, onLostPointerCapture: images.onCancel };

  return (
    <>
      <div
        ref={root}
        data-board-picture={block.id}
        role="button"
        tabIndex={isLocked ? -1 : 0}
        aria-pressed={isSelected}
        aria-label={`${block.picture.title || 'Picture'}. Tap to select, then drag to move.`}
        onPointerDown={(e) => grab(e, 'move')}
        {...handlers}
        onClick={(e) => {
          if (isLocked) return;
          e.stopPropagation();
          // The board was moved, not the picture tapped
          if (e.detail > 0 && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) >= SLACK) return;
          blurActiveInput();
          images.select(block.id);
        }}
        onDoubleClick={() => !isLocked && onOpen(picture)}
        onKeyDown={(e) => {
          const step = (e.shiftKey ? 100 : 15) * (e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 1);
          if (/^Arrow/.test(e.key)) {
            const isAcross = e.key === 'ArrowLeft' || e.key === 'ArrowRight';
            images.move(picture, placeAfter(picture, 'move', isAcross ? step : 0, isAcross ? 0 : step, size));
          } else if (e.key === 'Enter') images.select(block.id);
          else if (isSelected && (e.key === 'Delete' || e.key === 'Backspace')) images.remove(picture);
          else if (isSelected && e.key === 'Escape') images.select(null);
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
        className={`absolute z-[10] overflow-hidden bg-white text-gray-500 outline-none select-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] [&_img]:pointer-events-none ${isLocked ? '' : isSelected ? 'cursor-move' : 'cursor-pointer'}`}
        style={{ ...where, WebkitTouchCallout: 'none' }}
      >
        <Picture picture={block.picture} />
      </div>
      {isSelected && (
        <div data-picture-frame className="pointer-events-none absolute ring-2 ring-[var(--accent)]" style={{ ...where, zIndex: 29 }}>
          {CORNERS.map((corner) => (
            <div
              key={corner}
              data-picture-corner={corner}
              onPointerDown={(e) => grab(e, corner)}
              {...handlers}
              onClick={(e) => e.stopPropagation()}
              className={`pointer-events-auto absolute grid size-9 place-items-center ${corner === 'nw' || corner === 'se' ? 'cursor-nwse-resize' : 'cursor-nesw-resize'}`}
              style={{ [corner[0] === 'n' ? 'top' : 'bottom']: -18, [corner[1] === 'w' ? 'left' : 'right']: -18 }}
            >
              <span className="size-3.5 rounded-full border-2 border-white bg-[var(--accent)] shadow" />
            </div>
          ))}
        </div>
      )}
    </>
  );
};
