import React, { useRef, useState } from 'react';
import { AMBER, NOTE_MARKS } from '../lib/bookNotes';
import { changeNote, openNote, placeNote, previewNote, useBookNotes, useOpenNote, usePlacingNote } from '../lib/bookNoteStore';
import type { BookNote } from '../lib/bookNotes';
import type { NoteSettings } from '../types';
import { NoteMarkIcon } from './NoteMarkIcon';

export interface NoteBadgePrefs extends NoteSettings {
  onCreate: (page: number, spot: { x: number; y: number }) => void;
}

/** A longer press-and-move than this moves the badge, in pixels */
const DRAG = 8;
const within = (n: number) => Math.min(0.985, Math.max(0.015, n));

function openFrom(note: BookNote, tap: NoteSettings['badgeTap'], badge: Element): void {
  if (tap === 'open') {
    openNote(note.id);
    return;
  }
  const { left, top, bottom } = badge.getBoundingClientRect();
  previewNote({ id: note.id, left, top, bottom });
}

const Badge: React.FC<{ note: BookNote; prefs: NoteBadgePrefs; isOpen: boolean; idle: boolean }> = ({ note, prefs, isOpen, idle }) => {
  const press = useRef<{ id: number; x: number; y: number; page: DOMRect } | null>(null);
  const [moved, setMoved] = useState<{ x: number; y: number } | null>(null);
  const spot = moved ?? note.spot ?? { x: 0.5, y: 0.5 };
  const mark = prefs.badgeKinds ? NOTE_MARKS.find((m) => m.id === note.mark) : undefined;
  const label = `${mark?.label ?? 'Note'}${note.title ? `: ${note.title}` : ''}`;

  const follow = (e: React.PointerEvent) => {
    const from = press.current;
    if (from?.id !== e.pointerId) return null;
    const dx = e.clientX - from.x;
    const dy = e.clientY - from.y;
    if (!moved && Math.hypot(dx, dy) < DRAG) return null;
    const start = note.spot ?? spot;
    return { x: within(start.x + dx / from.page.width), y: within(start.y + dy / from.page.height) };
  };

  return (
    <button
      type="button"
      data-note-badge={note.id}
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
        if (next) changeNote(note.id, { spot: next });
        else openFrom(note, prefs.badgeTap, e.currentTarget);
      }}
      onPointerCancel={() => {
        press.current = null;
        setMoved(null);
      }}
      onClick={(e) => {
        e.stopPropagation();
        // From the keyboard
        if (e.detail === 0) openFrom(note, prefs.badgeTap, e.currentTarget);
      }}
      className={`absolute z-[31] grid size-9 -translate-x-1/2 -translate-y-1/2 touch-none place-items-center select-none ${
        idle ? 'pointer-events-none' : 'cursor-pointer'
      }`}
      style={{ left: `${spot.x * 100}%`, top: `${spot.y * 100}%`, WebkitTouchCallout: 'none' }}
    >
      <span
        className={`grid place-items-center rounded-full text-white shadow-md ${prefs.badgeScale < 0.75 ? 'ring-1' : 'ring-2'} ${isOpen ? 'ring-[#0f766e]' : 'ring-white'} ${moved ? 'scale-125' : ''}`}
        style={{ backgroundColor: mark?.color ?? AMBER, width: 24 * prefs.badgeScale, height: 24 * prefs.badgeScale }}
      >
        <NoteMarkIcon mark={mark?.id} className="size-[58%]" />
      </span>
    </button>
  );
};

/** Note badges on one page, and the surface that takes the tap when a new one is being placed. */
export const NotePageLayer: React.FC<{
  pageNumber: number;
  prefs: NoteBadgePrefs;
  /** While drawing or erasing, badges let the pen through */
  idle: boolean;
}> = ({ pageNumber, prefs, idle }) => {
  const notes = useBookNotes();
  const open = useOpenNote();
  const placing = usePlacingNote();
  const press = useRef<{ id: number; x: number; y: number } | null>(null);

  return (
    <>
      {prefs.showBadges &&
        notes
          .filter((note) => note.page === pageNumber && note.place === 'spot' && !note.threadId)
          .map((note) => <Badge key={note.id} note={note} prefs={prefs} isOpen={open?.id === note.id} idle={idle || Boolean(placing)} />)}
      {placing && (
        <div
          data-note-placing={pageNumber}
          onPointerDown={(e) => {
            e.stopPropagation();
            press.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
          }}
          onPointerUp={(e) => {
            e.stopPropagation();
            const from = press.current;
            press.current = null;
            if (from?.id !== e.pointerId || Math.hypot(e.clientX - from.x, e.clientY - from.y) > 10) return;
            const page = e.currentTarget.getBoundingClientRect();
            const spot = { x: within((e.clientX - page.left) / page.width), y: within((e.clientY - page.top) / page.height) };
            if (placing.noteId) changeNote(placing.noteId, { place: 'spot', spot, page: pageNumber });
            else prefs.onCreate(pageNumber, spot);
            placeNote(null);
          }}
          onPointerCancel={() => {
            press.current = null;
          }}
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-0 z-[32] cursor-copy select-none"
          style={{ touchAction: 'pan-x pan-y pinch-zoom', WebkitTouchCallout: 'none' }}
        />
      )}
    </>
  );
};
