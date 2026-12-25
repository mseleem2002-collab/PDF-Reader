import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, MessageCircle, NotebookPen, Trash2, X } from 'lucide-react';
import { isNoteHere, type BookNote } from '../lib/bookNotes';
import { sheetOf } from '../lib/noteImages';
import { SmallSheet } from './NotePreviews';
import { useNoteLook } from '../lib/noteLook';
import { NoteWords } from './NoteWords';
import { openNote, placeNote, previewNote, useBookNote, useNotePreview, usePlacingNote } from '../lib/bookNoteStore';

const EDGE = 8;

/** Shown while the app waits for a tap on the page. Notes without a badge and chats about the whole page start here too. */
export const PlacingBanner: React.FC<{ onCreate: (place: 'page' | 'topic') => void; onChat: () => void }> = ({ onCreate, onChat }) => {
  const placing = usePlacingNote();
  useEffect(() => {
    if (!placing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') placeNote(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [placing]);
  if (!placing) return null;
  const other = 'min-h-9 touch-manipulation rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 font-medium text-[var(--text-primary)] hover:border-amber-600';
  const start = (place: 'page' | 'topic') => {
    placeNote(null);
    onCreate(place);
  };
  const isChat = Boolean(placing.chat);
  return (
    <div className="pointer-events-none absolute top-3 right-3 left-3 z-[33] flex justify-center">
      <div id="note-placing" role="status" className="pointer-events-auto flex flex-wrap items-center justify-center gap-1.5 rounded-3xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs shadow-lg">
        <span className={`inline-flex items-center gap-1.5 font-semibold ${isChat ? 'text-[var(--accent)]' : 'text-amber-800 dark:text-amber-300'}`}>
          {isChat ? <MessageCircle className="h-4 w-4" /> : <NotebookPen className="h-4 w-4" />}
          {isChat ? 'Tap the part you want to ask about' : 'Tap the page where the note goes'}
        </span>
        {isChat && (
          <button type="button" data-chat-new="page" className={`${other} hover:border-[var(--accent)]`}
            onClick={() => {
              placeNote(null);
              onChat();
            }}>
            Whole page
          </button>
        )}
        {!isChat && !placing.noteId && (
          <>
            <button type="button" data-note-new="page" className={other} onClick={() => start('page')}>Whole page</button>
            <button type="button" data-note-new="topic" className={other} onClick={() => start('topic')}>Topic</button>
          </>
        )}
        <button type="button" aria-label="Cancel" title="Cancel" onClick={() => placeNote(null)}
          className="grid size-9 touch-manipulation place-items-center rounded-full hover:bg-[var(--bg-subtle)]">
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
};

/** The notes that belong to this page or its topic and have no badge. */
export const NotesHere: React.FC<{ notes: readonly BookNote[]; page: number; topics: readonly string[]; side: 'left' | 'right' }> = ({
  notes, page, topics, side,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const here = useMemo(() => notes.filter((n) => isNoteHere(n, page, topics)), [notes, page, topics]);
  if (here.length === 0) return null;
  const allTopic = here.every((n) => n.place === 'topic');
  const label = `${allTopic ? 'Topic' : here.some((n) => n.place === 'topic') ? 'Page and topic' : 'Page'} notes`;
  return (
    <div className={`absolute bottom-4 z-[24] flex flex-col ${side === 'left' ? 'left-3 items-start' : 'right-3 items-end'}`}>
      {isOpen && (
        <>
          <div className="fixed inset-0" onClick={() => setIsOpen(false)} />
          <div className="relative mb-2 max-h-[50vh] w-72 max-w-[calc(100vw-24px)] space-y-1 overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-1.5 shadow-xl">
            {here.map((note) => (
              <button key={note.id} type="button" data-note-here={note.id}
                onClick={() => {
                  setIsOpen(false);
                  openNote(note.id);
                }}
                className="block min-h-11 w-full rounded-lg px-2.5 py-1.5 text-left hover:bg-amber-500/15">
                <span className="line-clamp-1 text-sm font-medium text-[var(--text-primary)]"><NoteWords note={note} /></span>
                <span className="line-clamp-1 text-[11px] text-[var(--text-secondary)]">
                  {note.place === 'topic' ? `Topic: ${note.topic || 'not named'}` : `Whole page ${note.page}`}
                </span>
              </button>
            ))}
          </div>
        </>
      )}
      <button type="button" id="notes-here-btn" aria-expanded={here.length > 1 ? isOpen : undefined}
        onClick={() => (here.length === 1 ? openNote(here[0].id) : setIsOpen((v) => !v))}
        className="relative inline-flex min-h-10 touch-manipulation items-center gap-1.5 rounded-full border border-amber-600/60 bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-primary)] shadow-md">
        <NotebookPen className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />
        {label} ({here.length})
      </button>
    </div>
  );
};

/** A first look at a note beside its badge, for readers who choose that over opening it at once. */
export const NotePreview: React.FC<{ onDelete: (note: BookNote) => void }> = ({ onDelete }) => {
  const at = useNotePreview();
  const note = useBookNote(at?.id ?? null);
  const look = useNoteLook(note);
  const root = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !at) return;
    const place = () => {
      const { offsetWidth: width, offsetHeight: height } = el;
      const below = at.bottom + EDGE;
      const top = below + height < window.innerHeight ? below : Math.max(EDGE, at.top - height - EDGE);
      el.style.top = `${top}px`;
      el.style.left = `${Math.max(EDGE, Math.min(window.innerWidth - width - EDGE, at.left - 24))}px`;
    };
    place();
    // A drawing is read from the device first, and then makes it taller
    const observer = new ResizeObserver(place);
    observer.observe(el);
    return () => observer.disconnect();
  }, [at, note]);

  useEffect(() => {
    if (!at) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !(e.target instanceof Node && root.current?.contains(e.target))) previewNote(null);
    };
    document.addEventListener('pointerdown', close, true);
    document.addEventListener('scroll', close, { capture: true, passive: true });
    window.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close, true);
      document.removeEventListener('scroll', close, { capture: true });
      window.removeEventListener('keydown', close);
    };
  }, [at]);

  if (!at || !note) return null;
  const action = 'inline-flex min-h-10 touch-manipulation items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium hover:bg-[var(--bg-subtle)]';
  return (
    <div ref={root} id="note-preview" role="dialog" aria-label="Note" className="fixed z-[60] w-80 max-w-[calc(100vw-16px)] overflow-hidden rounded-xl border border-amber-600/50 bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xl">
      <div className="max-h-[36vh] space-y-2 overflow-y-auto px-3.5 py-3">
        {note.title && <p className="text-sm font-semibold break-words">{note.title}</p>}
        {look.strokes && (look.strokes.length > 0 || sheetOf(note).pictures.length > 0
          ? <SmallSheet note={note} strokes={look.strokes} />
          // Only ever the few tags `cleanNoteHtml` allows: the store cleans every note it saves or receives
          : <div className="note-rich" dangerouslySetInnerHTML={{ __html: sheetOf(note).html }} />)}
      </div>
      <div className="flex justify-between border-t border-[var(--border-subtle)] p-1">
        <button type="button" data-preview-open className={`${action} text-amber-800 dark:text-amber-300`} onClick={() => openNote(note.id)}>
          <Maximize2 className="h-3.5 w-3.5" />
          Open large
        </button>
        <button type="button" aria-label="Delete note" className={action} onClick={() => onDelete(note)}>
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
