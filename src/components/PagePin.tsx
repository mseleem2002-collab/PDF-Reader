import React, { useRef, useState } from 'react';
import { within, type Spot } from '../lib/pageChats';

/** A longer press-and-move than this moves the pin, in pixels */
const DRAG = 8;

/** A small round button on the page, for a note or a page chat: a tap opens it and dragging moves it. */
export const PagePin: React.FC<{
  spot: Spot;
  label: string;
  /** While drawing, erasing or placing another one, it lets the pen through */
  idle: boolean;
  onOpen: (pin: Element) => void;
  onMove: (spot: Spot) => void;
  data: Record<`data-${string}`, string | undefined>;
  children: (isMoving: boolean) => React.ReactNode;
}> = ({ spot: saved, label, idle, onOpen, onMove, data, children }) => {
  const press = useRef<{ id: number; x: number; y: number; page: DOMRect } | null>(null);
  const [moved, setMoved] = useState<Spot | null>(null);
  const spot = moved ?? saved;

  const follow = (e: React.PointerEvent) => {
    const from = press.current;
    if (from?.id !== e.pointerId) return null;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (!moved && Math.hypot(dx, dy) < DRAG) return null;
    return { x: within(saved.x + dx / from.page.width), y: within(saved.y + dy / from.page.height) };
  };

  return (
    <button
      type="button"
      {...data}
      aria-label={label}
      title={`${label}. Drag to move it.`}
      // Not onClick: the page cancels the Pencil's clicks in some highlight modes
      onPointerDown={(e) => {
        e.stopPropagation();
        const page = e.currentTarget.closest('[data-page-number]')?.getBoundingClientRect();
        if (!page || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, page };
      }}
      onPointerMove={(e) => {
        const next = follow(e);
        if (next) setMoved(next);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        if (press.current?.id !== e.pointerId) return;
        const next = follow(e);
        press.current = null;
        setMoved(null);
        if (next) onMove(next);
        else onOpen(e.currentTarget);
      }}
      onPointerCancel={() => {
        press.current = null;
        setMoved(null);
      }}
      onClick={(e) => {
        e.stopPropagation();
        // From the keyboard
        if (e.detail === 0) onOpen(e.currentTarget);
      }}
      className={`absolute z-[31] grid size-9 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center select-none ${
        idle ? 'pointer-events-none' : 'cursor-pointer'
      }`}
      style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, WebkitTouchCallout: 'none' }}
    >
      {children(Boolean(moved))}
    </button>
  );
};
