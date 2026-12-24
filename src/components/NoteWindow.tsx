import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Bold, Heading, Highlighter, List, MapPin, Trash2, X } from 'lucide-react';
import { isBlank, liveBlocks, NOTE_MARKS, AMBER, type BookNote, type NoteBlock } from '../lib/bookNotes';
import { changeNote, closeNote, placeNote, useNoteSync, useOpenNote, writeBlock, type NoteSync } from '../lib/bookNoteStore';
import { cleanNoteHtml, HILITES } from '../lib/noteHtml';
import { NoteMarkIcon } from './NoteMarkIcon';

const WIDTH_KEY = 'marginmd.noteDock.width';

const SYNC_TEXT: Record<NoteSync, string> = {
  idle: 'Saves as you write',
  synced: 'Saved, and synced to your other devices',
  signed_out: 'Saved on this device. Sign in to sync it.',
  no_table: 'Saved on this device only, until the notes SQL has been run in Supabase',
  offline: 'Saved on this device. It will sync when you are online.',
  not_saved: 'This device refused to save. Copy your note before closing the app.',
};

function savedWidth(): number | undefined {
  try {
    return Number(localStorage.getItem(WIDTH_KEY)) || undefined;
  } catch {
    return undefined;
  }
}

/** One piece of writing. The browser owns its content while it is being written in. */
const TextBlock: React.FC<{ noteId: string; block: NoteBlock; autoFocus: boolean }> = ({ noteId, block, autoFocus }) => {
  const root = useRef<HTMLDivElement | null>(null);
  const shown = useRef<string | null>(null);

  useLayoutEffect(() => {
    const el = root.current;
    const html = block.html ?? '';
    // Never while writing in it: that would move the cursor
    if (!el || shown.current === html || (shown.current !== null && document.activeElement === el)) return;
    shown.current = html;
    el.innerHTML = cleanNoteHtml(html);
  }, [block.html]);

  useEffect(() => {
    if (autoFocus) root.current?.focus();
  }, [autoFocus]);

  const save = () => {
    const el = root.current;
    if (!el) return;
    shown.current = el.innerHTML;
    writeBlock(noteId, block.id, el.innerHTML);
  };

  return (
    <div
      ref={root}
      data-note-block={block.id}
      role="textbox"
      aria-multiline="true"
      aria-label="Note text"
      contentEditable
      suppressContentEditableWarning
      data-placeholder="Write here. The AI does not see it."
      onInput={(e) => {
        const made = (e.nativeEvent as InputEvent).inputType === 'insertParagraph';
        // The line after a heading is normal text. Browsers disagree on this.
        const anchor = window.getSelection()?.anchorNode;
        const at = anchor instanceof Element ? anchor : anchor?.parentElement;
        if (made && at?.closest('h3')?.textContent === '') document.execCommand('formatBlock', false, '<div>');
        save();
      }}
      onPaste={(e) => {
        const html = e.clipboardData.getData('text/html');
        const text = e.clipboardData.getData('text/plain');
        e.preventDefault();
        if (html) document.execCommand('insertHTML', false, cleanNoteHtml(html));
        else if (text) document.execCommand('insertText', false, text);
      }}
      onDrop={(e) => e.preventDefault()}
      className="note-rich min-h-24 w-full outline-none"
    />
  );
};

const toolClass = (on: boolean) =>
  `inline-flex h-10 min-w-10 touch-manipulation items-center justify-center gap-1 rounded-lg px-2 text-xs font-medium ${
    on ? 'bg-amber-500/25 text-[var(--text-primary)] ring-1 ring-amber-500/60' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
  }`;

const FormatBar: React.FC = () => {
  const [on, setOn] = useState({ bold: false, heading: false, list: false });
  /** Where the reader was writing, in case a tap on the bar takes the cursor away */
  const range = useRef<Range | null>(null);

  useEffect(() => {
    const read = () => {
      const selection = window.getSelection();
      const node = selection?.anchorNode;
      const el = node instanceof Element ? node : node?.parentElement;
      if (!selection?.rangeCount || !el?.closest('[data-note-block]')) return;
      range.current = selection.getRangeAt(0).cloneRange();
      setOn({
        bold: document.queryCommandState('bold'),
        heading: Boolean(el.closest('h3')),
        list: Boolean(el.closest('li')),
      });
    };
    document.addEventListener('selectionchange', read);
    return () => document.removeEventListener('selectionchange', read);
  }, []);

  const run = (command: string, value?: string) => {
    const inNote = document.activeElement?.closest('[data-note-block]');
    if (!inNote) {
      const start = range.current?.startContainer;
      const lost = start?.isConnected ? (start instanceof Element ? start : start.parentElement) : null;
      const field = lost?.closest<HTMLElement>('[data-note-block]') ?? document.querySelector<HTMLElement>('[data-note-block]');
      field?.focus();
      if (lost && range.current) {
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range.current);
      }
    }
    document.execCommand('styleWithCSS', false, command === 'hiliteColor' ? 'true' : 'false');
    document.execCommand(command, false, value);
    document.dispatchEvent(new Event('selectionchange'));
  };
  const keepCursor = { onPointerDown: (e: React.PointerEvent) => e.preventDefault(), onMouseDown: (e: React.MouseEvent) => e.preventDefault() };

  return (
    <div role="toolbar" aria-label="Formatting" className="flex shrink-0 flex-wrap items-center border-b border-[var(--border-subtle)] px-2 py-0.5">
      <button type="button" {...keepCursor} data-note-format="bold" aria-label="Bold" title="Bold" aria-pressed={on.bold} className={toolClass(on.bold)} onClick={() => run('bold')}>
        <Bold className="h-4 w-4" />
      </button>
      <button type="button" {...keepCursor} data-note-format="heading" aria-label="Heading" title="Heading" aria-pressed={on.heading} className={toolClass(on.heading)}
        onClick={() => run('formatBlock', on.heading ? '<div>' : '<h3>')}>
        <Heading className="h-4 w-4" />
      </button>
      <button type="button" {...keepCursor} data-note-format="list" aria-label="Bullets" title="Bullets" aria-pressed={on.list} className={toolClass(on.list)} onClick={() => run('insertUnorderedList')}>
        <List className="h-4 w-4" />
      </button>
      <span className="mx-1 h-5 w-px bg-[var(--border-subtle)]" />
      <Highlighter className="mr-0.5 h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
      {HILITES.map(([name, color]) => (
        <button key={name} type="button" {...keepCursor} data-note-hilite={name} aria-label={`${name} highlighter`} title={`${name}: select words first`}
          className="grid h-10 w-9 touch-manipulation place-items-center" onClick={() => run('hiliteColor', color)}>
          <span className="h-5 w-5 rounded-full bg-white ring-1 ring-black/20">
            <span className="block h-full w-full rounded-full" style={{ backgroundColor: color }} />
          </span>
        </button>
      ))}
      <button type="button" {...keepCursor} data-note-hilite="none" className={toolClass(false)} onClick={() => run('hiliteColor', 'transparent')}>
        Clear
      </button>
    </div>
  );
};

const chipClass = (on: boolean) =>
  `min-h-9 touch-manipulation rounded-lg border px-2.5 text-xs font-medium ${
    on
      ? 'border-amber-600 bg-amber-500/15 text-[var(--text-primary)]'
      : 'border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
  }`;

const Place: React.FC<{ note: BookNote; marksOn: boolean; suggestedTopic: string; passage?: string; onShowInBook: () => void }> = ({
  note, marksOn, suggestedTopic, passage, onShowInBook,
}) => (
  <div className="shrink-0 space-y-1.5 border-b border-[var(--border-subtle)] px-3 py-2">
    <div className="flex flex-wrap items-center gap-1.5">
      <button type="button" data-note-show onClick={onShowInBook} className={`${chipClass(false)} inline-flex items-center gap-1`} title="Show where this note is in the book">
        <MapPin className="h-3.5 w-3.5" />
        p. {note.page}
      </button>
      {passage === undefined ? (
        <div role="group" aria-label="This note belongs to" className="flex flex-wrap gap-1.5">
          <button type="button" data-note-place="spot" aria-pressed={note.place === 'spot'} className={chipClass(note.place === 'spot')}
            onClick={() => {
              if (note.place === 'spot') return;
              const empty = isBlank(note);
              // On a phone the note fills the screen, and closing it removes an empty one
              const mustClose = window.innerWidth < 700;
              if (mustClose) closeNote();
              placeNote(mustClose && empty ? {} : { noteId: note.id });
            }}>
            Badge
          </button>
          <button type="button" data-note-place="page" aria-pressed={note.place === 'page'} className={chipClass(note.place === 'page')}
            onClick={() => changeNote(note.id, { place: 'page', spot: undefined })}>
            Whole page
          </button>
          <button type="button" data-note-place="topic" aria-pressed={note.place === 'topic'} className={chipClass(note.place === 'topic')}
            onClick={() => changeNote(note.id, { place: 'topic', spot: undefined, topic: note.topic || suggestedTopic })}>
            Topic
          </button>
        </div>
      ) : (
        <span className="min-w-0 flex-1 truncate text-xs text-[var(--text-secondary)]">On a highlight: “{passage}”</span>
      )}
    </div>
    {note.place === 'topic' && passage === undefined && (
      <input
        key={note.id}
        aria-label="Topic"
        data-note-topic
        defaultValue={note.topic}
        placeholder="Topic name"
        onChange={(e) => changeNote(note.id, { topic: e.target.value }, true)}
        className="block h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2.5 text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-amber-500 focus:outline-none"
      />
    )}
    {marksOn && note.place === 'spot' && passage === undefined && (
      <div role="group" aria-label="Badge type" className="flex flex-wrap gap-1.5">
        {[{ id: undefined, label: 'Note', color: AMBER }, ...NOTE_MARKS].map((mark) => (
          <button key={mark.label} type="button" data-note-mark={mark.id ?? 'note'} aria-pressed={note.mark === mark.id}
            onClick={() => changeNote(note.id, { mark: mark.id })}
            className={`${chipClass(note.mark === mark.id)} inline-flex items-center gap-1`}>
            <span className="grid h-5 w-5 place-items-center rounded-full text-white" style={{ backgroundColor: mark.color }}>
              <NoteMarkIcon mark={mark.id} className="h-3 w-3" />
            </span>
            {mark.label}
          </button>
        ))}
      </div>
    )}
  </div>
);

interface NoteWindowProps {
  side: 'left' | 'right';
  marksOn: boolean;
  /** The heading of the page being read */
  suggestedTopic: string;
  /** The highlighted words, when the note is on a highlight that still exists */
  passageOf: (note: BookNote) => string | undefined;
  onShowInBook: (note: BookNote) => void;
  onDelete: (note: BookNote) => void;
}

/** A note, large, in its own column beside the page. On a phone it takes the whole screen. */
export const NoteWindow: React.FC<NoteWindowProps> = (props) => {
  const note = useOpenNote();
  if (!note) return null;
  return (
    <div data-side={props.side} className="contents">
      <OpenNote key={note.id} note={note} {...props} />
    </div>
  );
};

const OpenNote: React.FC<NoteWindowProps & { note: BookNote }> = ({
  note, side, marksOn, suggestedTopic, passageOf, onShowInBook, onDelete,
}) => {
  const sync = useNoteSync();
  const panel = useRef<HTMLElement | null>(null);
  const [width, setWidth] = useState(savedWidth);
  const blocks = liveBlocks(note);
  // A new note starts in the text, ready to write. An older one opens to be read, without the keyboard.
  const [isNew] = useState(() => !note.title && !note.threadId && blocks.every((b) => !b.html));

  // Fits above the on-screen keyboard
  const measure = useCallback(() => {
    const el = panel.current;
    el?.style.setProperty('--note-top', `${el.getBoundingClientRect().top + (window.visualViewport?.offsetTop ?? 0)}px`);
  }, []);
  useLayoutEffect(() => {
    measure();
    const view = window.visualViewport;
    view?.addEventListener('resize', measure);
    return () => view?.removeEventListener('resize', measure);
  }, [measure]);

  return (
    <section
      ref={panel}
      id="note-window"
      role="dialog"
      aria-label="Note"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        closeNote();
      }}
      className="image-dock note-dock flex min-h-0 flex-col overflow-hidden bg-[var(--bg-surface)] text-sm text-[var(--text-primary)]"
      style={width ? ({ '--image-dock-width': `${width}px` } as React.CSSProperties) : undefined}
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-amber-500/40 bg-amber-500/10 py-1 pr-1 pl-3">
        <input
          aria-label="Title"
          data-note-title
          defaultValue={note.title}
          placeholder="Title"
          onChange={(e) => changeNote(note.id, { title: e.target.value }, true)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return;
            e.preventDefault();
            panel.current?.querySelector<HTMLElement>('[data-note-block]')?.focus();
          }}
          className="h-11 min-w-0 flex-1 bg-transparent text-[17px] font-semibold text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />
        <button type="button" data-note-close aria-label="Close note" title="Close. Your note is saved." onClick={closeNote}
          className="grid size-11 shrink-0 touch-manipulation place-items-center rounded-lg hover:bg-amber-500/20">
          <X className="h-5 w-5" />
        </button>
      </header>
      <Place note={note} marksOn={marksOn} suggestedTopic={suggestedTopic} passage={passageOf(note)} onShowInBook={() => onShowInBook(note)} />
      <FormatBar />
      <div
        className="min-h-0 flex-1 cursor-text space-y-3 overflow-y-auto overscroll-contain px-4 py-3"
        onClick={(e) => {
          if (e.target !== e.currentTarget) return;
          // Below the writing: go on from its end
          const fields = e.currentTarget.querySelectorAll<HTMLElement>('[data-note-block]');
          const last = fields[fields.length - 1];
          if (!last) return;
          last.focus();
          window.getSelection()?.selectAllChildren(last);
          window.getSelection()?.collapseToEnd();
        }}
      >
        {blocks.map((block, i) =>
          block.kind === 'text' ? (
            <TextBlock key={block.id} noteId={note.id} block={block} autoFocus={isNew && i === 0} />
          ) : (
            <p key={block.id} className="rounded-lg bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
              This part was made in a newer version of the app. Reload the app to see it.
            </p>
          )
        )}
      </div>
      <footer className="note-foot flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-subtle)] py-0.5 pr-1 pl-3">
        <span data-note-sync={sync} className={`text-[11px] ${sync === 'not_saved' || sync === 'no_table' ? 'text-amber-800 dark:text-amber-300' : 'text-[var(--text-muted)]'}`}>
          {SYNC_TEXT[sync]}
        </span>
        <button type="button" data-note-delete onClick={() => onDelete(note)}
          className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-red-600 dark:hover:text-red-400">
          <Trash2 className="h-3.5 w-3.5" />
          Delete
        </button>
      </footer>
      <div
        className="image-dock-resize"
        title="Drag to resize"
        aria-hidden="true"
        onPointerDown={(e) => {
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
          const box = panel.current!.getBoundingClientRect();
          setWidth(Math.round(side === 'left' ? e.clientX - box.left : box.right - e.clientX));
        }}
        onPointerUp={() => {
          // What was really shown, so dragging past a limit leaves no dead zone
          const shown = Math.round(panel.current!.getBoundingClientRect().width);
          setWidth(shown);
          try {
            localStorage.setItem(WIDTH_KEY, String(shown));
          } catch {
            // Lasts until the app closes
          }
        }}
      >
        <span className="h-10 w-1 rounded-full bg-[var(--border-strong)]" />
      </div>
    </section>
  );
};
