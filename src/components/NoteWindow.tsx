import { useScreenSign } from '../lib/screenSigns';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Images, MapPin, PenLine, SquarePen, Trash2, Type, X } from 'lucide-react';
import { FullButton } from './FullButton';
import { useTakesOverFull } from '../lib/fullPanel';
import { isBlank, NOTE_MARKS, AMBER, type BookNote } from '../lib/bookNotes';
import { boxShape, isBoardBlock, newBoardInfo, rememberBoard } from '../lib/boards';
import { changeNote, closeNote, createBoard, finishTyping, markNoteInk, noteNow, openNote, placeNote, putBlocks, useNoteProblem, useNoteSync, useOpenNote } from '../lib/bookNoteStore';
import { INK_UNITS, boxAround } from '../lib/ink';
import { BOARD_PAGE, closeInkBoard, openInkBoard, picturePage, rehomeInk, usePageInk } from '../lib/inkStore';
import type { InkTools } from '../lib/inkTools';
import { cleanNoteHtml } from '../lib/noteHtml';
import { tabInTable } from '../lib/noteTable';
import { freePlace, heightOf, newBoardBlock, noteLibrary, notePictures, removed, searchOf, sheetBlocks, sheetOf, type SheetBlock, type SheetItem } from '../lib/noteImages';
import { ImageViewerLayout } from '../lib/imageViewerLayout';
import type { PreferencesConfig, RelayPresenceStatus } from '../types';
import { BoardWindow } from './BoardWindow';
import { LinkButton, LinkedRow } from './LinkedThings';
import { NoteFormatBar } from './NoteFormatBar';
import { NoteMarkIcon } from './NoteMarkIcon';
import { NotePaper } from './NotePaper';
import { LargePicture, NotePictures, PictureBar } from './NotePictures';
import { problemText, SYNC_TEXT, useDockWidth } from './noteDock';
import { PaperButtons } from './PaperButtons';
import { ImageTools, type ImageToolsHandle } from './ThreadImages';
import { useNoteImages, type NoteNotify } from './useNoteImages';
import { useNoteSheet } from './useNoteSheet';

/** The writing. The browser owns its content while it is being written in. */
const SheetWords: React.FC<{ html: string; field: React.RefObject<HTMLDivElement | null>; onInput: () => void; hasPictures: boolean; autoFocus: boolean; isLocked: boolean }> = ({
  html, field: root, onInput, hasPictures, autoFocus, isLocked,
}) => {
  const shown = useRef<string | null>(null);

  useLayoutEffect(() => {
    const el = root.current;
    // Never while writing in it: that would move the cursor
    if (!el || shown.current === html || (shown.current !== null && document.activeElement === el)) return;
    shown.current = html;
    el.replaceChildren();
    el.insertAdjacentHTML('afterbegin', cleanNoteHtml(html));
  }, [html, root]);

  useEffect(() => {
    if (autoFocus) root.current?.focus();
  }, [autoFocus, root]);

  const save = () => {
    shown.current = root.current?.innerHTML ?? null;
    onInput();
  };

  /** The box of a checklist line, which lies to the left of its words */
  const boxAt = (e: React.MouseEvent): HTMLElement | null => {
    const li = (e.target as Element).closest<HTMLElement>('ul[data-check] > li');
    return li && e.clientX < li.getBoundingClientRect().left ? li : null;
  };

  return (
    <div
      ref={root}
      data-note-block
      role="textbox"
      aria-multiline="true"
      aria-label="Note text"
      contentEditable={!isLocked}
      suppressContentEditableWarning
      data-placeholder={hasPictures ? 'Write here' : 'Write here. The AI does not see it.'}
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
      onKeyDown={(e) => {
        if (e.key !== 'Tab' || e.ctrlKey || e.metaKey || e.altKey) return;
        const done = tabInTable(e.shiftKey);
        if (done) e.preventDefault();
        if (done === 'added') save();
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
      className={`note-rich min-h-24 w-full outline-none ${hasPictures ? 'note-wraps' : ''}`}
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
      <LinkButton end={{ kind: 'note', id: note.id }} className={`${chipClass(false)} ml-auto inline-flex shrink-0 items-center gap-1`} />
    </div>
    <LinkedRow end={{ kind: 'note', id: note.id }} />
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
  /** A whiteboard is over the whole screen */
  isFull: boolean;
  onFull: (full: boolean) => void;
  isDark: boolean;
  onNotify: NoteNotify;
  /** For the image search */
  preferences: PreferencesConfig;
  relayPresence: RelayPresenceStatus;
}

/** What a picture search from a whiteboard starts with */
function aboutBoard(note: BookNote, { passageOf, suggestedTopic }: NoteWindowProps): string {
  const holder = note.board?.noteId ? noteNow(note.board.noteId) : undefined;
  const from = holder ?? { ...note, threadId: note.board?.threadId };
  return note.title || holder?.title || holder?.topic || passageOf(from) || suggestedTopic;
}

/** A note or a whiteboard, large, in its own column beside the page. On a phone it takes the whole screen. */
export const NoteWindow: React.FC<NoteWindowProps> = (props) => {
  const note = useOpenNote();
  useTakesOverFull('note', Boolean(note));
  if (!note) return null;
  return (
    <div data-side={props.side} className="contents">
      {note.board ? (
        <BoardWindow key={note.id} note={note} side={props.side} ink={props.ink} onStartDrawing={props.onStartDrawing} tools={props.tools}
          isFull={props.isFull} onFull={props.onFull} isDark={props.isDark} paperByDefault={props.preferences.notes.boardPaperInPreview}
          onShowInBook={props.onShowInBook} onDelete={props.onDelete} onNotify={props.onNotify}
          preferences={props.preferences} relayPresence={props.relayPresence} suggestedSearch={aboutBoard(note, props)} />
      ) : <OpenNote key={note.id} note={note} {...props} />}
    </div>
  );
};

const OpenNote: React.FC<NoteWindowProps & { note: BookNote }> = ({
  note, side, marksOn, suggestedTopic, passageOf, onShowInBook, onDelete, ink, onStartDrawing, tools, isFull, onFull, isDark, onNotify, preferences, relayPresence,
}) => {
  const sync = useNoteSync();
  const problem = useNoteProblem();
  useScreenSign('dock', true);
  useScreenSign('note-dock', true);
  useScreenSign('note-full', isFull);
  const panel = useRef<HTMLElement | null>(null);
  const dock = useDockWidth(panel, side);
  const content = sheetOf(note);
  const boardInk = usePageInk(BOARD_PAGE);
  const [selected, setSelected] = useState<string | null>(null);
  const across = preferences.notes.pictureInk === 'across';
  /**
   * Ink that was drawn on this picture in an older version, or across it, becomes the picture's own, so it moves along.
   * Ink older than the picture's last change was not drawn on it: the picture was moved over it.
   */
  const adoptInk = ({ block, at }: SheetItem) => {
    const isOld = !block.at;
    if (across || isBoardBlock(block)) return;
    const near = INK_UNITS * 0.004;
    const [left, top, right, bottom] = [at.x, at.y, at.x + at.w, at.y + heightOf(block, at)].map((v) => v * INK_UNITS);
    const inside = boardInk.filter((s) => {
      if (s.createdAt < block.updatedAt && !isOld) return false;
      const box = boxAround([s]);
      return box.left > left - near && box.right < right + near && box.top > top - near && box.bottom < bottom + near;
    });
    const sized = (v: number | undefined) => v && v / at.w;
    rehomeInk(inside, (s) => ({
      ...s,
      page: picturePage(block.id),
      width: s.width / at.w,
      points: s.points.map((v, i) => (i % 3 === 2 ? v : Math.round((v - (i % 3 === 0 ? left : top)) / at.w))),
      ...(s.textSize ? { textSize: sized(s.textSize) } : {}),
      ...(s.textWish ? { textWish: sized(s.textWish) } : {}),
      ...(s.textWidth ? { textWidth: sized(s.textWidth) } : {}),
    }));
  };
  const sheet = useNoteSheet(note, preferences.notes.pictureOverlap, (items) => items.forEach(adoptInk));
  const images = useNoteImages(note, panel, sheet, onNotify);
  const picked = sheet.items.find((item) => item.block.id === selected);
  /** How pictures lay before each change, for the undo button */
  const [past, setPast] = useState<readonly { id: string; all: readonly SheetItem[] }[]>([]);
  // The others too, because the change may push them
  const remember = ({ block }: SheetItem) => setPast((all) => [...all.slice(-49), { id: block.id, all: sheet.items }]);
  const putBack = () => {
    const last = past.at(-1);
    if (!last) return;
    setPast(past.slice(0, -1));
    const before = new Map(last.all.map(({ block, at }) => [block.id, at]));
    putBlocks(note.id, sheetBlocks(note).flatMap((b) => (before.has(b.id) ? [{ ...b, at: before.get(b.id) }] : [])));
    if (sheetBlocks(note).some((b) => b.id === last.id)) setSelected(last.id);
  };
  // Once the words have changed, only the picture itself goes back: the others have moved on with their words
  const onWords = () => {
    if (past.some((p) => p.all.length > 1)) setPast(past.map((p) => ({ ...p, all: p.all.filter((item) => item.block.id === p.id) })));
    sheet.onInput();
  };
  const imageTools = useRef<ImageToolsHandle>(null);
  const passage = passageOf(note);
  // A new note starts in the text, ready to write. An older one opens to be read, without the keyboard.
  const pictures = notePictures(note);
  const [isNew] = useState(() => !note.title && !content.html && content.pictures.length === 0);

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
      setSelected(null);
      sheet.items.forEach(adoptInk);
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
    openInkBoard(note.id, (hasInk) => {
      const now = noteNow(note.id);
      markNoteInk(note.id, hasInk, (now && sheetOf(now).width) ?? paperWidth.current);
    });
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

  const avoid = across ? undefined : sheet.items.map(({ block, at }) => ({
    left: at.x * INK_UNITS, right: (at.x + at.w) * INK_UNITS, top: at.y * INK_UNITS, bottom: (at.y + heightOf(block, at)) * INK_UNITS,
  }));
  const openLarge = (block: SheetBlock) => {
    if (isBoardBlock(block)) {
      if (noteNow(block.board)?.board) openNote(block.board);
      else onNotify('This whiteboard has not arrived from your other device yet.');
      return;
    }
    images.begin(sheet.items.find((item) => item.block.id === block.id)?.at.y);
    imageTools.current?.show(pictures.map((b) => b.picture), pictures.findIndex((b) => b.id === block.id));
  };
  const removePicture = (block: SheetBlock) => {
    setSelected(null);
    if (!isBoardBlock(block)) {
      images.remove(block);
      return;
    }
    const board = noteNow(block.board);
    if (board && !board.deleted) onDelete(board);
    else putBlocks(note.id, [removed(block)]);
  };
  /** A new whiteboard, beside the line with the cursor */
  const addBoard = () => {
    // The drawing tools close with the note's drawing, before the board opens them for itself
    if (isDrawing) flushSync(() => draw(false));
    sheet.commit();
    const y = images.heightNow();
    const now = noteNow(note.id);
    const width = (now && sheetOf(now).width) ?? panel.current?.querySelector('[data-note-page]')?.clientWidth;
    if (!now || !width) return;
    const board = createBoard(note.page, { ...newBoardInfo(preferences.notes.boardPaper), noteId: note.id });
    if (!board) return;
    putBlocks(note.id, [newBoardBlock(now, board.id, freePlace(now, boxShape(undefined), y, width), width)]);
    openNote(board.id);
  };

  return (
    <ImageViewerLayout value={preferences.imageSearch.viewerLayout}>
    <section
      ref={panel}
      id="note-window"
      role="dialog"
      aria-label="Note"
      onPointerDown={(e) => {
        if (selected && !(e.target as Element).closest('[data-note-picture], [data-picture-frame], [data-picture-bar], [data-image-window]')) setSelected(null);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        if (isDrawing) draw(false);
        else if (selected) setSelected(null);
        else if (isFull) onFull(false);
        else closeNote();
      }}
      className={`image-dock note-dock flex min-h-0 flex-col overflow-hidden bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] ${isFull ? 'board-full' : ''}`}
      style={dock.style}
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
            setSelected(null);
            images.begin();
            imageTools.current?.search();
          }}
          className="inline-flex h-10 min-w-10 shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-primary)]">
          <Images className="h-4 w-4" />
          <span className="hidden @min-[520px]:inline">Pictures</span>
        </button>
        <button type="button" data-note-board aria-label="Whiteboard" title="Add a whiteboard to this note" onClick={addBoard}
          className="inline-flex h-10 min-w-10 shrink-0 touch-manipulation items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 text-xs font-semibold text-[var(--text-primary)]">
          <SquarePen className="h-4 w-4" />
          <span className="hidden @min-[520px]:inline">Whiteboard</span>
        </button>
        <FullButton panel="note" className="board-full-button text-[var(--text-primary)] hover:bg-amber-500/20" />
        <button type="button" data-note-close aria-label="Close note" title="Close. Your note is saved." onClick={closeNote}
          className="grid size-11 shrink-0 touch-manipulation place-items-center rounded-lg hover:bg-amber-500/20">
          <X className="h-5 w-5" />
        </button>
      </header>
      {isDrawing && tools}
      <Place note={note} marksOn={marksOn} suggestedTopic={suggestedTopic} passage={passage} onShowInBook={() => onShowInBook(note)} />
      {isDrawing ? (
        <div className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--accent-soft)] py-0.5 pr-1 pl-3 text-xs text-[var(--text-primary)]">
          <span className="min-w-0 flex-1">
            {avoid?.length ? 'Draw over the words, or on a picture. What you draw on a picture moves with it.' : 'Draw anywhere on this note, over the words too.'}
          </span>
          <button type="button" data-note-write onClick={() => draw(false)}
            className="inline-flex min-h-10 shrink-0 touch-manipulation items-center gap-1 rounded-lg px-2.5 font-semibold text-[var(--accent)]">
            <Type className="h-3.5 w-3.5" />
            Back to writing
          </button>
        </div>
      ) : picked ? (
        <PictureBar
          item={picked}
          found={isBoardBlock(picked.block) ? undefined : searchOf(note, picked.block)?.query}
          onDraw={() => draw(true)}
          onOpen={() => openLarge(picked.block)}
          onUndo={past.length > 0 ? putBack : undefined}
          onBeside={() => {
            sheet.commit();
            remember(picked);
            const now = noteNow(note.id);
            const block = now && sheetBlocks(now).find((b) => b.id === picked.block.id);
            if (block?.at) putBlocks(note.id, [{ ...block, at: { ...block.at, alone: !block.at.alone || undefined } }]);
          }}
          onSearch={() => {
            images.begin(picked.at.y);
            if (!isBoardBlock(picked.block)) imageTools.current?.search(searchOf(note, picked.block));
          }}
          onRemove={() => removePicture(picked.block)}
          onClose={() => setSelected(null)}
        />
      ) : (
        <NoteFormatBar />
      )}
      <NotePaper input={isDrawing ? ink.input : null} inkWidth={content.width} inverted={isDark} backdrop={note.paper} widthRef={paperWidth} onNotify={onNotify}
        page={sheet.page}
        avoid={avoid}
        pictures={(width, natural) => (
          <NotePictures
            sheet={sheet} width={width} natural={natural} ink={boardInk} across={across} isLocked={isDrawing} inverted={isDark}
            input={isDrawing && !across ? ink.input : null}
            selected={selected} onSelect={setSelected} onNotify={onNotify}
            onGrab={(item) => {
              // Ink is given to the picture where it lies now
              adoptInk(item);
              sheet.commit();
              remember(item);
            }}
            onOpen={openLarge}
            onRemove={removePicture}
          />
        )}>
        <div ref={sheet.bands} className="contents" />
        <SheetWords html={content.html} field={sheet.words} onInput={onWords} hasPictures={content.pictures.length > 0} autoFocus={isNew} isLocked={isDrawing} />
        {content.unknown.map((block) => (
          <p key={block.id} className="mt-3 rounded-lg bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
            This part was made in a newer version of the app. Reload the app to see it.
          </p>
        ))}
      </NotePaper>
      <footer className="note-foot flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-subtle)] py-0.5 pr-1 pl-3">
        <span data-note-sync={sync} className={`min-w-0 flex-1 text-[11px] ${sync === 'not_saved' || sync === 'no_table' ? 'text-amber-800 dark:text-amber-300' : 'text-[var(--text-muted)]'}`}>
          {problem ? problemText(problem) : SYNC_TEXT[sync]}
        </span>
        <PaperButtons value={note.paper ?? 'plain'}
          onPick={(paper) => {
            rememberBoard({ notePaper: paper });
            changeNote(note.id, { paper });
          }}
        />
        <button type="button" data-note-delete onClick={() => onDelete(note)}
          className="inline-flex min-h-10 shrink-0 items-center gap-1 rounded-lg px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-red-600 dark:hover:text-red-400">
          <Trash2 className="h-3.5 w-3.5" />
          Delete
        </button>
      </footer>
      {dock.edge}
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
        if (!images.added) return;
        setSelected(images.added);
        panel.current?.querySelector(`[data-note-picture="${images.added}"]`)?.scrollIntoView({ block: 'nearest' });
      }}
      large={(image) => {
        const block = pictures.find((b) => b.picture.imageUrl === image.imageUrl);
        return block && <LargePicture block={block} />;
      }}
    />
    </ImageViewerLayout>
  );
};
