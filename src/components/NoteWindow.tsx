import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Images, MapPin, PenLine, Trash2, Type, X } from 'lucide-react';
import { inkBlock, isBlank, liveBlocks, NOTE_MARKS, AMBER, type BookNote, type NoteBlock } from '../lib/bookNotes';
import { changeNote, closeNote, finishTyping, markNoteInk, placeNote, putBlocks, useNoteSync, useOpenNote, writeBlock, type NoteSync } from '../lib/bookNoteStore';
import { closeInkBoard, openInkBoard } from '../lib/inkStore';
import type { InkTools } from '../lib/inkTools';
import { cleanNoteHtml } from '../lib/noteHtml';
import { noteLibrary, noteParts, textRoom } from '../lib/noteImages';
import { ImageViewerLayout } from '../lib/imageViewerLayout';
import type { PreferencesConfig, RelayPresenceStatus } from '../types';
import { NoteFormatBar } from './NoteFormatBar';
import { NoteMarkIcon } from './NoteMarkIcon';
import { NotePaper } from './NotePaper';
import { NotePictures } from './NotePictures';
import { ImageTools, type ImageToolsHandle } from './ThreadImages';
import { useNoteImages, type NoteNotify } from './useNoteImages';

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
const TextBlock: React.FC<{ noteId: string; block: NoteBlock; autoFocus: boolean; isLocked: boolean; room: string }> = ({ noteId, block, autoFocus, isLocked, room }) => {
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

  /** The box of a checklist line, which lies to the left of its words */
  const boxAt = (e: React.MouseEvent): HTMLElement | null => {
    const li = (e.target as Element).closest<HTMLElement>('ul[data-check] > li');
    return li && e.clientX < li.getBoundingClientRect().left ? li : null;
  };

  return (
    <div
      ref={root}
      data-note-block={block.id}
      role="textbox"
      aria-multiline="true"
      aria-label="Note text"
      contentEditable={!isLocked}
      suppressContentEditableWarning
      data-placeholder={room === 'min-h-24' ? 'Write here. The AI does not see it.' : 'Write here'}
      onInput={(e) => {
        const made = (e.nativeEvent as InputEvent).inputType === 'insertParagraph';
        // The line after a heading is normal text. Browsers disagree on this.
        const anchor = window.getSelection()?.anchorNode;
        const at = anchor instanceof Element ? anchor : anchor?.parentElement;
        if (made && at?.closest('h3, h4')?.textContent === '') document.execCommand('formatBlock', false, '<div>');
        // Browsers copy the size of the line before as a fixed number, which would be lost on saving
        for (const el of root.current?.querySelectorAll<HTMLElement>('[style*="font-size"]') ?? []) el.style.removeProperty('font-size');
        // A new line of a checklist starts unticked
        if (made) at?.closest('li')?.removeAttribute('data-done');
        save();
      }}
      onMouseDown={(e) => boxAt(e) && e.preventDefault()}
      onClick={(e) => {
        if (isLocked) return;
        const li = boxAt(e);
        if (!li) return;
        li.toggleAttribute('data-done');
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
      className={`note-rich ${room} w-full outline-none`}
    />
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
  ink: InkTools;
  /** Turns the app's drawing tools on, with a pen ready */
  onStartDrawing: () => void;
  /** The drawing tools, when the note fills the screen and hides the usual ones */
  tools: React.ReactNode;
  isDark: boolean;
  onNotify: NoteNotify;
  /** For the image search */
  preferences: PreferencesConfig;
  relayPresence: RelayPresenceStatus;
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
  note, side, marksOn, suggestedTopic, passageOf, onShowInBook, onDelete, ink, onStartDrawing, tools, isDark, onNotify, preferences, relayPresence,
}) => {
  const sync = useNoteSync();
  const panel = useRef<HTMLElement | null>(null);
  const [width, setWidth] = useState(savedWidth);
  const blocks = liveBlocks(note);
  const parts = noteParts(note);
  const images = useNoteImages(note, panel, onNotify);
  const imageTools = useRef<ImageToolsHandle>(null);
  const passage = passageOf(note);
  // A new note starts in the text, ready to write. An older one opens to be read, without the keyboard.
  const [isNew] = useState(() => !note.title && !note.threadId && blocks.every((b) => !b.html));

  const [wantsInk, setWantsInk] = useState(false);
  // "Done" in the drawing bar ends it here too
  if (wantsInk && !ink.open) setWantsInk(false);
  const isDrawing = wantsInk && ink.input !== null;
  /** Drawing was off before, so leaving the note's drawing turns it off again */
  const startedHere = useRef(false);
  const paperWidth = useRef(0);
  const draw = (start: boolean) => {
    setWantsInk(start);
    if (start) {
      startedHere.current = !ink.open;
      (document.activeElement as HTMLElement | null)?.blur();
      window.getSelection()?.removeAllRanges();
      if (!ink.input) onStartDrawing();
    } else if (startedHere.current) ink.setOpen(false);
  };
  const endDrawing = useRef(() => {});
  useEffect(() => {
    endDrawing.current = () => {
      if (isDrawing && startedHere.current) ink.setOpen(false);
    };
  });
  useEffect(() => {
    openInkBoard(note.id, (hasInk) => markNoteInk(note.id, hasInk, paperWidth.current));
    return () => {
      closeInkBoard();
      endDrawing.current();
    };
  }, [note.id]);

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
    <ImageViewerLayout value={preferences.imageSearch.viewerLayout}>
    <section
      ref={panel}
      id="note-window"
      role="dialog"
      aria-label="Note"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (isDrawing) draw(false);
        else closeNote();
      }}
      className="image-dock note-dock flex min-h-0 flex-col overflow-hidden bg-[var(--bg-surface)] text-sm text-[var(--text-primary)]"
      style={width ? ({ '--image-dock-width': `${width}px` } as React.CSSProperties) : undefined}
    >
      <header className="@container flex shrink-0 items-center gap-1 border-b border-amber-500/40 bg-amber-500/10 py-1 pr-1 pl-3">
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
        <button type="button" data-note-draw aria-pressed={isDrawing} title="Draw on this note with the same tools as on the page"
          onClick={() => draw(!isDrawing)}
          className={`inline-flex h-10 shrink-0 touch-manipulation items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold ${
            isDrawing
              ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
              : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)]'
          }`}>
          <PenLine className="h-4 w-4" />
          Draw
        </button>
        <button type="button" data-note-pictures aria-label="Pictures" title="Search for pictures to put in this note"
          onClick={() => {
            if (isDrawing) draw(false);
            // The search starts with the title, which may have been typed just now
            finishTyping();
            images.begin();
            imageTools.current?.search();
          }}
          className="inline-flex h-10 min-w-10 shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-primary)]">
          <Images className="h-4 w-4" />
          <span className="hidden @min-[400px]:inline">Pictures</span>
        </button>
        <button type="button" data-note-close aria-label="Close note" title="Close. Your note is saved." onClick={closeNote}
          className="grid size-11 shrink-0 touch-manipulation place-items-center rounded-lg hover:bg-amber-500/20">
          <X className="h-5 w-5" />
        </button>
      </header>
      {isDrawing && tools}
      <Place note={note} marksOn={marksOn} suggestedTopic={suggestedTopic} passage={passage} onShowInBook={() => onShowInBook(note)} />
      {isDrawing ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--accent-soft)] py-0.5 pr-1 pl-3 text-xs text-[var(--text-primary)]">
          <span className="min-w-0 flex-1">Draw anywhere on this note, over the words too.</span>
          <button type="button" data-note-write onClick={() => draw(false)}
            className="inline-flex min-h-10 shrink-0 touch-manipulation items-center gap-1 rounded-lg px-2.5 font-semibold text-[var(--accent)]">
            <Type className="h-3.5 w-3.5" />
            Back to writing
          </button>
        </div>
      ) : (
        <NoteFormatBar />
      )}
      <NotePaper input={isDrawing ? ink.input : null} inkWidth={inkBlock(note)?.width} inverted={isDark} widthRef={paperWidth} onNotify={onNotify}>
        {parts.map((part, i) =>
          part.kind === 'images' ? (
            <NotePictures key={part.id} part={part} edit={{
              onSearch: () => {
                images.begin(part.id, part.search?.search);
                imageTools.current?.search(part.search?.search);
              },
              onOpen: (index) => {
                images.begin(part.id, part.search?.search);
                imageTools.current?.show(part.pictures.map((b) => b.picture), index, part.search?.search);
              },
              onResize: (sizes) => putBlocks(note.id, part.pictures.map((b) => ({ ...b, size: sizes[b.id] ?? b.size }))),
              onFit: () => putBlocks(note.id, part.pictures.map(({ size: _size, ...b }) => b)),
              onRemove: () => images.remove(part.pictures),
            }} />
          ) : part.kind === 'text' ? (
            <TextBlock key={part.id} noteId={note.id} block={part.block} autoFocus={isNew && i === 0} isLocked={isDrawing} room={textRoom(parts, i)} />
          ) : (
            <p key={part.id} className="rounded-lg bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
              This part was made in a newer version of the app. Reload the app to see it.
            </p>
          )
        )}
      </NotePaper>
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
    <ImageTools
      ref={imageTools}
      place="note"
      id={note.id}
      excerpt={note.title || note.topic || passage || suggestedTopic}
      library={noteLibrary(note)}
      preferences={preferences}
      presence={relayPresence}
      onUpdate={images.onUpdate}
      onSearchClosed={() => {
        const group = images.lastGroup();
        if (group) panel.current?.querySelector(`[data-note-images="${group}"]`)?.scrollIntoView({ block: 'nearest' });
      }}
    />
    </ImageViewerLayout>
  );
};
