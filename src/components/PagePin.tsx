import React, { useEffect, useRef, useState } from 'react';
import { arrangeBadges, useArrangingBadges } from '../lib/bookNoteStore';
import { spotSize, within, type Spot } from '../lib/pageChats';

/** A finger may shake this much, in pixels, without it being a drag */
const SHAKE = 8;
/** Holding a badge this long, in milliseconds, turns moving on */
const HOLD = 550;

/**
 * A small round button on the page, for a note or a page chat. A tap opens it. It stays where it is until moving is
 * turned on, by holding it or from the eye menu: then it is dragged, and a tap chooses it to change its size.
 */
export const PagePin: React.FC<{
  id: string;
  spot: Spot;
  label: string;
  /** While drawing, erasing or placing another one, it lets the pen through */
  idle: boolean;
  onOpen: (pin: Element) => void;
  onMove: (spot: Spot) => void;
  data: Record<`data-${string}`, string | undefined>;
  children: (isMoving: boolean) => React.ReactNode;
}> = ({ id, spot: saved, label, idle, onOpen, onMove, data, children }) => {
  const arranging = useArrangingBadges();
  const press = useRef<{ id: number; x: number; y: number; page: DOMRect; strayed: boolean } | null>(null);
  const hold = useRef<number | undefined>(undefined);
  const [moved, setMoved] = useState<Spot | null>(null);
  const spot = moved ?? saved;
  const size = spotSize(saved);
  const isChosen = arranging?.id === id;
  useEffect(() => () => window.clearTimeout(hold.current), []);

  const follow = (e: React.PointerEvent): Spot | null => {
    const from = press.current;
    if (!arranging || from?.id !== e.pointerId) return null;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (!moved && Math.hypot(dx, dy) < SHAKE) return null;
    return { x: within(saved.x + dx / from.page.width), y: within(saved.y + dy / from.page.height), ...(saved.size ? { size: saved.size } : {}) };
  };
  const letGo = () => {
    window.clearTimeout(hold.current);
    press.current = null;
    setMoved(null);
  };

  return (
    <button
      type="button"
      {...data}
      aria-label={label}
      title={arranging ? `${label}. Drag to move it.` : `${label}. Hold to move it or change its size.`}
      // Not onClick: the page cancels the Pencil's clicks in some highlight modes
      onPointerDown={(e) => {
        e.stopPropagation();
        const page = e.currentTarget.closest('[data-page-number]')?.getBoundingClientRect();
        if (!page || e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        press.current = { id: e.pointerId, x: e.clientX, y: e.clientY, page, strayed: false };
        window.clearTimeout(hold.current);
        if (arranging) arrangeBadges({ id });
        else hold.current = window.setTimeout(() => {
          if (!press.current || press.current.strayed) return;
          // Letting go now must not open it as well
          press.current.strayed = true;
          arrangeBadges({ id });
        }, HOLD);
      }}
      onPointerMove={(e) => {
        const from = press.current;
        if (from?.id !== e.pointerId) return;
        if (Math.hypot(e.clientX - from.x, e.clientY - from.y) >= SHAKE) from.strayed = true;
        const next = follow(e);
        if (next) setMoved(next);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const from = press.current;
        if (from?.id !== e.pointerId) return;
        const next = follow(e);
        letGo();
        if (next) onMove(next);
        else if (!arranging && !from.strayed) onOpen(e.currentTarget);
      }}
      onPointerCancel={letGo}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation();
        // From the keyboard
        if (e.detail !== 0) return;
        if (arranging) arrangeBadges({ id });
        else onOpen(e.currentTarget);
      }}
      className={`absolute z-[31] grid -translate-x-1/2 -translate-y-1/2 touch-none place-items-center select-none ${
        idle && !arranging ? 'pointer-events-none' : arranging ? 'cursor-move' : 'cursor-pointer'
      } ${arranging ? `rounded-full outline-2 outline-dashed ${isChosen ? 'bg-[#0f766e]/15 outline-[#0f766e]' : 'outline-[#0f766e]/55'}` : ''}`}
      style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, width: Math.max(36, 28 * size), height: Math.max(36, 28 * size), WebkitTouchCallout: 'none' }}
    >
      <span className="grid place-items-center" style={size === 1 ? undefined : { transform: `scale(${size})` }}>{children(Boolean(moved))}</span>
    </button>
  );
};
