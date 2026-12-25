import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { MessageSquare, NotebookPen, Sparkles, Trash2 } from 'lucide-react';
import { generateId } from '../lib/pdf';
import { liveNotes, readNoteDraft } from '../lib/notes';
import { colorName, PLAIN_COLORS } from '../lib/plainHighlights';
import type { HighlightThread, ThreadNote } from '../types';
import type { AnchorBox } from './PdfPage';
import { NewNote, NoteCard } from './ThreadNotes';

const GAP = 10;
const EDGE = 8;

const actionClass =
  'inline-flex h-10 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium whitespace-nowrap text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]';

interface PlainHighlightBarProps {
  thread: HighlightThread;
  /** What the colours mean to the reader */
  names: Record<string, string>;
  /** The note to show first, when the reader tapped one in the list */
  focusNoteId?: string;
  /** Where the highlight is on the screen now, or null while it is still being scrolled to */
  locate: () => AnchorBox | null;
  onClose: () => void;
  onColor: (color: string) => void;
  onSaveNote: (note: ThreadNote) => void;
  onDeleteNote: (note: ThreadNote) => void;
  /** Left out for words in the reader's own notes */
  onAskAi?: () => void;
  /** Set when an AI highlight lies under this one */
  onOpenChat?: () => void;
  onDelete: () => void;
}

/** Opens when a plain highlight is tapped. It stays beside the words and never covers them. */
export const PlainHighlightBar: React.FC<PlainHighlightBarProps> = ({
  thread,
  names,
  focusNoteId,
  locate,
  onClose,
  onColor,
  onSaveNote,
  onDeleteNote,
  onAskAi,
  onOpenChat,
  onDelete,
}) => {
  const root = useRef<HTMLDivElement | null>(null);
  const [isWriting, setIsWriting] = useState(() => readNoteDraft(thread.id) !== '');
  const notes = liveNotes(thread);

  const latest = useRef({ locate, onClose });
  useEffect(() => {
    latest.current = { locate, onClose };
  });

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const openedAt = performance.now();
    let frame = 0;
    const place = () => {
      const box = latest.current.locate();
      const view = window.visualViewport;
      const viewTop = view?.offsetTop ?? 0;
      const viewHeight = view?.height ?? window.innerHeight;
      const viewWidth = view?.width ?? window.innerWidth;
      const isRecent = performance.now() - openedAt < 1500;
      const isAway = !box || box.bottom < viewTop || box.top > viewTop + viewHeight;
      // Still scrolling to it. Later, or if it cannot be found, the bar waits at the bottom of the screen.
      if (isAway && isRecent) {
        el.style.visibility = 'hidden';
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(place);
        return;
      }
      const { offsetWidth: width, offsetHeight: height } = el;
      const lowest = viewTop + viewHeight - height - EDGE;
      let top = lowest;
      let left = (viewWidth - width) / 2;
      if (box && !isAway) {
        const below = box.bottom + GAP;
        const above = box.top - height - GAP;
        top = below <= lowest ? below : above >= viewTop + EDGE ? above : lowest;
        left = box.left + box.width / 2 - width / 2;
      }
      el.style.top = `${Math.max(viewTop + EDGE, top)}px`;
      el.style.left = `${Math.max(EDGE, Math.min(viewWidth - width - EDGE, left))}px`;
      el.style.visibility = 'visible';
    };
    const onOutside = (e: PointerEvent) => {
      if (e.target instanceof Node && !el.contains(e.target)) latest.current.onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') latest.current.onClose();
    };
    place();
    const resized = new ResizeObserver(place);
    resized.observe(el);
    document.addEventListener('scroll', place, { capture: true, passive: true });
    document.addEventListener('pointerdown', onOutside, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    return () => {
      cancelAnimationFrame(frame);
      resized.disconnect();
      document.removeEventListener('scroll', place, { capture: true });
      document.removeEventListener('pointerdown', onOutside, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
    };
  }, []);

  useLayoutEffect(() => {
    if (focusNoteId) root.current?.querySelector(`[data-note="${CSS.escape(focusNoteId)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [focusNoteId]);

  return (
    <div
      ref={root}
      id="plain-highlight-bar"
      role="dialog"
      aria-label="Highlight"
      className="fixed z-[60] w-max max-w-[min(26rem,calc(100vw-1rem))] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl"
    >
      {notes.length > 0 && (
        <div className="max-h-[36vh] space-y-2 overflow-y-auto p-2">
          {notes.map((note) => (
            <NoteCard
              key={note.id}
              thread={thread}
              note={note}
              highlighted={note.id === focusNoteId}
              onSave={(text) => onSaveNote({ ...note, text, updatedAt: Date.now() })}
              onDelete={() => onDeleteNote(note)}
            />
          ))}
        </div>
      )}
      {isWriting && (
        <NewNote
          threadId={thread.id}
          autoFocus
          onSave={(text) => {
            const now = Date.now();
            onSaveNote({ id: generateId(), text, createdAt: now, updatedAt: now });
          }}
          onClose={() => setIsWriting(false)}
        />
      )}
      {thread.plain && names[thread.plain.color] && (
        <p className="px-3 pt-2 text-center text-xs font-semibold text-[var(--text-secondary)]">{names[thread.plain.color]}</p>
      )}
      <div className="flex flex-wrap items-center justify-center gap-x-1 p-1">
        <div role="group" aria-label="Colour" className="flex">
          {PLAIN_COLORS.map(([, color]) => ({ color, name: colorName(color, names) })).map(({ color, name }) => (
            <button
              key={color}
              type="button"
              aria-label={name}
              title={name}
              aria-pressed={thread.plain?.color === color}
              onClick={() => onColor(color)}
              className="grid h-10 w-9 place-items-center"
            >
              <span
                className={`h-5.5 w-5.5 rounded-full ring-1 ring-black/20 dark:ring-white/30 ${
                  thread.plain?.color === color ? 'outline-2 outline-offset-2 outline-[var(--accent)]' : ''
                }`}
                style={{ backgroundColor: color }}
              />
            </button>
          ))}
        </div>
        <div className="flex">
          {!isWriting && (
            <button type="button" data-plain-note onClick={() => setIsWriting(true)} className={actionClass}>
              <NotebookPen className="h-3.5 w-3.5 text-amber-700 dark:text-amber-300" />
              Note
            </button>
          )}
          {onOpenChat && (
            <button type="button" data-plain-open-chat onClick={onOpenChat} className={actionClass}>
              <MessageSquare className="h-3.5 w-3.5 text-[var(--accent)]" />
              Open chat
            </button>
          )}
          {onAskAi && (
            <button type="button" data-plain-ask onClick={onAskAi} className={actionClass}>
              <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
              Ask AI
            </button>
          )}
          <button
            type="button"
            data-plain-delete
            onClick={onDelete}
            aria-label="Delete highlight"
            title="Delete highlight"
            className={`${actionClass} hover:text-red-600 dark:hover:text-red-400`}
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
