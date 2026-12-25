import React, { useRef } from 'react';
import { AMBER, NOTE_MARKS } from '../lib/bookNotes';
import { changeNote, openNote, placeNote, previewNote, useBookNotes, useOpenNote, usePlacingNote } from '../lib/bookNoteStore';
import type { BookNote } from '../lib/bookNotes';
import type { NoteSettings } from '../types';
import { NoteMarkIcon } from './NoteMarkIcon';
import { within, type Spot } from '../lib/pageChats';
import { PagePin } from './PagePin';

export interface NoteBadgePrefs extends NoteSettings {
  onCreate: (page: number, spot: { x: number; y: number }) => void;
}

function openFrom(note: BookNote, tap: NoteSettings['badgeTap'], badge: Element): void {
  if (tap === 'open') {
    openNote(note.id);
    return;
  }
  const { left, top, bottom } = badge.getBoundingClientRect();
  previewNote({ id: note.id, left, top, bottom });
}

const Badge: React.FC<{ note: BookNote; prefs: NoteBadgePrefs; isOpen: boolean; idle: boolean }> = ({ note, prefs, isOpen, idle }) => {
  const mark = prefs.badgeKinds ? NOTE_MARKS.find((m) => m.id === note.mark) : undefined;
  return (
    <PagePin
      id={note.id}
      spot={note.spot ?? { x: 0.5, y: 0.5 }}
      label={`${mark?.label ?? 'Note'}${note.title ? `: ${note.title}` : ''}`}
      idle={idle}
      data={{ 'data-note-badge': note.id }}
      onOpen={(pin) => openFrom(note, prefs.badgeTap, pin)}
      onMove={(spot) => changeNote(note.id, { spot })}
    >
      {(isMoving) => (
        <span
          className={`grid place-items-center rounded-full text-white shadow-md ${prefs.badgeScale < 0.75 ? 'ring-1' : 'ring-2'} ${isOpen ? 'ring-[#0f766e]' : 'ring-white'} ${isMoving ? 'scale-125' : ''}`}
          style={{ backgroundColor: mark?.color ?? AMBER, width: 24 * prefs.badgeScale, height: 24 * prefs.badgeScale }}
        >
          <NoteMarkIcon mark={mark?.id} className="size-[58%]" />
        </span>
      )}
    </PagePin>
  );
};

/** Note badges on one page, and the surface that takes the tap when a new note or page chat is being placed. */
export const NotePageLayer: React.FC<{
  pageNumber: number;
  prefs: NoteBadgePrefs;
  /** While drawing or erasing, badges let the pen through */
  idle: boolean;
  onPlaceChat: (page: number, spot: Spot) => void;
}> = ({ pageNumber, prefs, idle, onPlaceChat }) => {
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
            if (placing.chat) onPlaceChat(pageNumber, spot);
            else if (placing.noteId) changeNote(placing.noteId, { place: 'spot', spot, page: pageNumber });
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
