import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, MessageSquarePlus, NotebookPen, Pencil, Trash2 } from 'lucide-react';
import { applyPlainMarks, unwrapInlineHighlights } from '../lib/inlineHighlights';
import { marksIn } from '../lib/plainHighlights';
import { formatMoment } from '../lib/time';
import { noteText } from '../lib/bookNotes';
import { useNoteLook } from '../lib/noteLook';
import { NoteTiles } from './NotePreviews';
import { openThreadNote, useBookNote } from '../lib/bookNoteStore';
import type { HighlightThread, ThreadNote } from '../types';
import { usePlainHighlights } from './plainHighlightContext';
import { LinkButton, LinkedRow } from './LinkedThings';
import { toolButton, toolName } from './ThreadImages';

export type ThreadView = 'all' | 'chat' | 'notes';

const actionClass =
  'inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-amber-500/15 hover:text-[var(--text-primary)]';
const fieldClass =
  'block max-h-60 w-full resize-none rounded-lg border border-amber-500/50 bg-[var(--bg-surface)] px-3 py-2 text-[14px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber-500 focus:outline-none';

/** Grows with the writing. Ctrl or Cmd + Enter saves; Enter alone starts a new line. */
const NoteField: React.FC<{
  label: string;
  value: string;
  autoFocus?: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
}> = ({ label, value, autoFocus, onChange, onSave }) => (
  <textarea
    aria-label={label}
    value={value}
    autoFocus={autoFocus}
    rows={Math.min(8, Math.max(3, value.split('\n').length + 1))}
    placeholder="Write a note. The AI does not see it."
    onChange={(e) => onChange(e.target.value)}
    onKeyDown={(e) => {
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        onSave();
      }
    }}
    className={fieldClass}
  />
);

const SaveButton: React.FC<{ disabled: boolean; onClick: () => void }> = ({ disabled, onClick }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className="min-h-9 rounded-lg bg-amber-700 px-3.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-40"
  >
    Save note
  </button>
);

/** Beside Images and Whiteboard, and shaped like them. Opens a new note large, ready to write. */
export const AddNoteButton: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <button type="button" data-add-note title="Write a note. The AI does not see it." onClick={onClick} className={toolButton}>
    <NotebookPen size={14} className="shrink-0 text-amber-700 dark:text-amber-300" /> <span className={toolName}>Note</span>
  </button>
);

/** Goes to the notes of a chat, and back */
export const NotesChip: React.FC<{ count: number; isOn: boolean; onClick: () => void }> = ({ count, isOn, onClick }) => (
  <button type="button" data-thread-notes aria-pressed={isOn} title={isOn ? 'Show the whole chat again' : 'Show only my notes'} onClick={onClick}
    className={`inline-flex h-9 shrink-0 touch-manipulation items-center gap-1 rounded-lg border px-2.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300 ${
      isOn ? 'border-amber-600 bg-amber-500/25' : 'border-amber-500/40 bg-amber-500/10'
    }`}>
    {count} {count === 1 ? 'note' : 'notes'}
  </button>
);

/** Shown while the thread is filtered. The notes chip above the messages opens it. */
export const ThreadViewBar: React.FC<{
  view: ThreadView;
  noteCount: number;
  onChangeView: (view: ThreadView) => void;
}> = ({ view, noteCount, onChangeView }) => (
  <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-3 py-1">
    <div role="group" aria-label="Show in this thread" className="flex rounded-lg bg-[var(--bg-subtle)]">
      {(['all', 'chat', 'notes'] as const).map((id) => (
        <button
          key={id}
          type="button"
          aria-pressed={view === id}
          data-thread-view={id}
          onClick={() => onChangeView(id)}
          className={`min-h-9 rounded-lg px-3 text-xs font-medium ${
            view === id
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm ring-1 ring-[var(--border-strong)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {id === 'all' ? 'All' : id === 'chat' ? 'Chat' : `Notes${noteCount > 0 ? ` (${noteCount})` : ''}`}
        </button>
      ))}
    </div>
  </div>
);

/** A note's words, with the highlights the reader made in them. Remount it (`key`) when the words change. */
const NoteText: React.FC<{ note: ThreadNote }> = ({ note }) => {
  const root = useRef<HTMLParagraphElement | null>(null);
  const { marks, open } = usePlainHighlights();
  const mine = useMemo(() => marksIn(marks, note.id), [marks, note.id]);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || mine.length === 0) return;
    applyPlainMarks(el, mine);
    return () => unwrapInlineHighlights(el);
  }, [mine]);
  return (
    <p
      ref={root}
      data-note-text={note.id}
      onClick={(e) => {
        const mark = e.target instanceof Element ? e.target.closest('mark[data-plain]') : null;
        const id = mark?.getAttribute('data-side-highlight-id');
        if (id && window.getSelection()?.isCollapsed !== false) open(id);
      }}
      className="text-[13.5px] leading-relaxed break-words whitespace-pre-wrap text-[var(--text-primary)] select-text"
    >
      {note.text}
    </p>
  );
};

export const NoteCard: React.FC<{
  thread: HighlightThread;
  note: ThreadNote;
  highlighted: boolean;
  onSave: (text: string) => void;
  onDelete: () => void;
  /** Left out where there is no question box */
  onUseInChat?: () => void;
}> = ({ thread, note: saved, highlighted, onSave, onDelete, onUseInChat }) => {
  // Once a note has been opened large and changed, the large one holds the writing
  const large = useBookNote(saved.id);
  const note = large ? { ...saved, text: noteText(large), updatedAt: Math.max(saved.updatedAt, large.updatedAt) } : saved;
  const look = useNoteLook(large);
  const openLarge = () => openThreadNote(thread, saved);
  const [draft, setDraft] = useState<string | null>(null);
  const save = () => {
    const text = draft?.trim();
    if (!text) return;
    if (text !== note.text) onSave(text);
    setDraft(null);
  };

  return (
    <div
      data-message-id={note.id}
      data-note={note.id}
      className={`rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 pt-2 pb-1 ${
        highlighted ? 'ring-2 ring-amber-500' : ''
      }`}
    >
      <p className="mb-1 flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
        <NotebookPen className="h-3 w-3 shrink-0 text-amber-700 dark:text-amber-300" />
        <span className="font-semibold text-amber-800 dark:text-amber-300">My note</span>
        <span>
          {formatMoment(note.createdAt)}
          {note.updatedAt > note.createdAt ? ' (edited)' : ''}
        </span>
      </p>
      {draft === null ? (
        <>
          {/* With tape in the note, the sheet itself is shown below, tape and all */}
          {!(large && look.isCovered) && <NoteText key={note.updatedAt} note={note} />}
          {large && <div className="mt-1.5"><NoteTiles note={large} look={look} /></div>}
          <LinkedRow end={{ kind: 'note', id: note.id }} className="mt-1.5" />
          <div className="-ml-2 flex flex-wrap items-center">
            {onUseInChat && (
              <button type="button" onClick={onUseInChat} title="Copy this note into the question box" className={actionClass}>
                <MessageSquarePlus className="h-3 w-3" />
                Use in chat
              </button>
            )}
            <button type="button" data-note-large onClick={openLarge} title="Open in a large window beside the page" className={actionClass}>
              <Maximize2 className="h-3 w-3" />
              Open large
            </button>
            <button type="button" onClick={() => (large ? openLarge() : setDraft(note.text))} className={actionClass}>
              <Pencil className="h-3 w-3" />
              Edit
            </button>
            <LinkButton end={{ kind: 'note', id: note.id }} className={actionClass} />
            <button type="button" onClick={onDelete} className={actionClass}>
              <Trash2 className="h-3 w-3" />
              Delete
            </button>
          </div>
        </>
      ) : (
        <div className="pb-1.5">
          <NoteField label="Edit note" value={draft} autoFocus onChange={setDraft} onSave={save} />
          <div className="mt-1.5 flex justify-end gap-1.5">
            <button type="button" onClick={() => setDraft(null)} className={actionClass}>
              Cancel
            </button>
            <SaveButton disabled={!draft.trim()} onClick={save} />
          </div>
        </div>
      )}
    </div>
  );
};

/** In the question box's place while only the notes are shown */
export const NewNoteBar: React.FC<{ onClick: () => void }> = ({ onClick }) => (
  <div data-new-note className="shrink-0 border-t border-amber-500/40 bg-amber-500/10 px-3 py-2">
    <button type="button" onClick={onClick}
      className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-amber-700 px-3.5 text-xs font-semibold text-white hover:bg-amber-800">
      <NotebookPen className="h-3.5 w-3.5" />
      New note
    </button>
  </div>
);
