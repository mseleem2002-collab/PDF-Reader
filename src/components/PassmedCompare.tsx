import { useScreenSign } from '../lib/screenSigns';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Highlighter, Loader2, RefreshCw, Search, Sparkles, X } from 'lucide-react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { FullButton } from './FullButton';
import { useFullPanel, useTakesOverFull } from '../lib/fullPanel';
import {
  cardKey,
  COMBINED,
  detectPageOffset,
  extrasOnly,
  findDroppedLines,
  getRunningNote,
  importLessons,
  isOldNote,
  noteMaker,
  guessVolumeFromName,
  lessonsOnPage,
  loadDoneCards,
  loadLessonNote,
  loadLessonText,
  loadVolumeLessons,
  makeLessonNote,
  readBookPage,
  setCardDone,
  toBookPage,
  VOLUME_PAGES,
  type LessonNote,
  type LessonSummary,
  type LessonText,
  type NearbyCard,
  type NoteResult,
} from '../lib/passmed';
import { sanitizeMedicalMarkdown } from '../lib/markdownSanitizer';
import {
  applyLessonHighlights,
  buildMarkdownTextIndex,
  captureSideQuestionAnchor,
  flashInlineHighlightMarks,
  unwrapInlineHighlights,
} from '../lib/inlineHighlights';
import type { HighlighterKind } from '../lib/plainHighlights';
import type {
  AppSettings,
  HighlightThread,
  LessonAnchor,
  PassmedBookConfig,
  RelayPresenceStatus,
  ThemeMode,
} from '../types';
import type { AnchorBox } from './PdfPage';
import { MemoizedMarkdownBody } from './ChatMessageBubble';
import { PassmedSearch } from './PassmedSearch';
import { findPdfPage, showFound, type LessonFind } from '../lib/passmedSearch';
import { readWords } from '../lib/searchWords';

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : 'Something went wrong.');
const noop = () => {};

const buttonClass =
  'inline-flex min-h-9 touch-manipulation items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50';
const primaryClass =
  'inline-flex min-h-9 touch-manipulation items-center justify-center gap-1.5 rounded-lg bg-[#0f766e] px-3 text-xs font-semibold text-white hover:bg-[#0d655e] disabled:opacity-50';

const NOT_A_BOOK = -1;

/** Volume + printed page number for one PDF. Used in the panel and in Settings. */
export const PassmedBookSetup: React.FC<{
  config: PassmedBookConfig | undefined;
  suggestedVolume: number | null;
  currentPage: number;
  onSave: (config: PassmedBookConfig | null) => void;
}> = ({ config, suggestedVolume, currentPage, onSave }) => {
  const [volume, setVolume] = useState(config?.volume ?? suggestedVolume ?? NOT_A_BOOK);
  const [printed, setPrinted] = useState(
    config && config.volume !== COMBINED ? String(currentPage - config.offset) : ''
  );
  const range = VOLUME_PAGES[volume];
  const pageNumber = Number(printed);
  const valid = !range || (pageNumber >= range[0] && pageNumber <= range[1]);

  return (
    <form
      className="space-y-3 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        if (volume === NOT_A_BOOK) onSave(null);
        else if (volume === COMBINED) onSave({ volume, offset: 0 });
        else if (valid) onSave({ volume, offset: currentPage - pageNumber });
      }}
    >
      <label className="block space-y-1">
        <span className="font-semibold">Essentials volume of this PDF</span>
        <select
          value={volume}
          onChange={(e) => setVolume(Number(e.target.value))}
          className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2"
        >
          <option value={NOT_A_BOOK}>Not an Essentials book</option>
          <option value={COMBINED}>All volumes combined, or pages reordered</option>
          {Object.entries(VOLUME_PAGES).map(([v, [from, to]]) => (
            <option key={v} value={v}>
              Volume {v} (pages {from}–{to})
            </option>
          ))}
        </select>
      </label>
      {range && (
        <label className="block space-y-1">
          <span className="font-semibold">Page number printed on the page you are on now</span>
          <input
            type="number"
            inputMode="numeric"
            value={printed}
            onChange={(e) => setPrinted(e.target.value)}
            placeholder={`${range[0]}–${range[1]}`}
            className="h-9 w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 text-base sm:text-xs"
          />
          {printed !== '' && !valid && (
            <span className="block text-red-600 dark:text-red-400">
              Volume {volume} has pages {range[0]} to {range[1]}.
            </span>
          )}
        </label>
      )}
      {volume === COMBINED && (
        <p className="text-[var(--text-secondary)]">
          The printed page number is read from each page, so the order of the pages does not matter.
        </p>
      )}
      <button type="submit" className={primaryClass} disabled={!valid}>
        Save
      </button>
    </form>
  );
};

/** Loads the lesson file into the signed-in reader's private Supabase rows. */
export const PassmedImport: React.FC<{ onImported: () => void }> = ({ onImported }) => {
  const input = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const run = async (file: File) => {
    setBusy(true);
    setMessage({ ok: true, text: 'Reading the file…' });
    try {
      const count = await importLessons(file, (done, total) =>
        setMessage({ ok: true, text: `Saving ${done} of ${total}…` })
      );
      setMessage({ ok: true, text: `Done. ${count} lessons saved to your account.` });
      onImported();
    } catch (err) {
      setMessage({ ok: false, text: messageOf(err) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
      <p className="text-[var(--text-secondary)]">
        One-time setup: choose <strong>mrcp-lessons.json</strong>. It is saved privately to your account, and Compare is
        turned on.
      </p>
      <input
        ref={input}
        id="passmed-import-input"
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void run(file);
        }}
      />
      <button type="button" className={buttonClass} disabled={busy} onClick={() => input.current?.click()}>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
        Import lesson file
      </button>
      {message && (
        <p role="status" className={message.ok ? 'text-[var(--text-primary)]' : 'text-red-600 dark:text-red-400'}>
          {message.text}
        </p>
      )}
    </div>
  );
};

/** What the highlightable texts of the panel need to show and open their threads. */
interface LessonHighlights {
  threads: readonly HighlightThread[];
  activeThreadId: string | null;
  /** Thread to scroll to, set when it is opened from outside the panel */
  focus: HighlightThread | null;
  onFocusDone: () => void;
  /** Words to show, found by a search */
  find: LessonFind | null;
  onOpen: (thread: HighlightThread, anchor: AnchorBox) => void;
}

/** Lesson text the reader can highlight. Remount it (`key`) when its text changes. */
const HighlightableText: React.FC<{
  lesson: LessonSummary;
  part: string;
  highlights: LessonHighlights;
  onFocusMissing?: () => void;
  className: string;
  children: React.ReactNode;
}> = ({ lesson, part, highlights, onFocusMissing, className, children }) => {
  const root = useRef<HTMLDivElement | null>(null);
  const { threads, activeThreadId, focus, onFocusDone, find, onOpen } = highlights;
  const mine = useMemo(
    () => threads.filter((t) => t.lessonAnchor?.lessonId === lesson.id && t.lessonAnchor.part === part),
    [threads, lesson.id, part]
  );

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    applyLessonHighlights(el, mine, activeThreadId);
    return () => unwrapInlineHighlights(el);
  }, [mine, activeThreadId]);

  useEffect(() => {
    const el = root.current;
    if (!el || !focus || !mine.some((t) => t.id === focus.id)) return;
    const card = el.closest('details');
    if (card) card.open = true;
    if (flashInlineHighlightMarks(el, focus.id) || !onFocusMissing) onFocusDone();
    else onFocusMissing();
  }, [mine, focus, onFocusDone, onFocusMissing]);

  // After the marks above, which change the pieces the text is in
  const isFoundHere = find?.place?.lessonId === lesson.id && find.place.part === part;
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || !find || !isFoundHere) return;
    const card = el.closest('details');
    if (card) card.open = true;
    return showFound(el, find);
  }, [mine, activeThreadId, find, isFoundHere]);

  const openMark = (target: EventTarget): boolean => {
    const mark = target instanceof Element ? target.closest('mark[data-side-highlight-id]') : null;
    const thread = mark && mine.find((t) => t.id === mark.getAttribute('data-side-highlight-id'));
    if (!mark || !thread) return false;
    onOpen(thread, mark.getBoundingClientRect());
    return true;
  };

  return (
    <div
      ref={root}
      data-lesson-part={part}
      data-lesson-id={lesson.id}
      className={`${className} select-text`}
      onClick={(e) => {
        if (window.getSelection()?.isCollapsed !== false) openMark(e.target);
      }}
      onKeyDown={(e) => {
        if ((e.key === 'Enter' || e.key === ' ') && openMark(e.target)) e.preventDefault();
      }}
    >
      {children}
    </div>
  );
};

interface LessonSelection {
  text: string;
  box: AnchorBox;
  anchor: Omit<LessonAnchor, 'lessonTitle'>;
}

const CONTEXT_EACH_SIDE = 1200;

/** Reads the current text selection if it starts inside a highlightable text of the panel. */
function readLessonSelection(panel: HTMLElement): LessonSelection | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0).cloneRange();
  const start = range.startContainer;
  const root = (start instanceof Element ? start : start.parentElement)?.closest<HTMLElement>('[data-lesson-part]');
  if (!root || !panel.contains(root)) return null;
  // A triple click ends the selection at the start of whatever follows, so keep only this text.
  const inside = root.contains(range.endContainer);
  if (!inside) range.setEnd(root, root.childNodes.length);

  const index = buildMarkdownTextIndex(root);
  const found = captureSideQuestionAnchor(root, range, '', undefined, index);
  if (!found) return null;
  const { exact, prefix, suffix, startOffset, endOffset } = found;
  const { left, top, right, bottom, width, height } = range.getBoundingClientRect();
  return {
    text: inside ? selection.toString().replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim() : exact,
    box: { left, top, right, bottom, width, height },
    anchor: {
      lessonId: Number(root.dataset.lessonId),
      part: root.dataset.lessonPart ?? '',
      exact,
      ...(prefix ? { prefix } : {}),
      ...(suffix ? { suffix } : {}),
      context: index.normOrig.slice(Math.max(0, startOffset - CONTEXT_EACH_SIDE), endOffset + CONTEXT_EACH_SIDE),
    },
  };
}

/** "Ask AI" bar for text selected in the panel. It sits at the bottom, clear of the iPad's own copy menu. */
const AskBar: React.FC<{
  panel: React.RefObject<HTMLElement | null>;
  isAppendMode: boolean;
  onUse: (selection: LessonSelection, kind: HighlighterKind) => void;
}> = ({ panel, isAppendMode, onUse }) => {
  const [selection, setSelection] = useState<LessonSelection | null>(null);
  const pressedAt = useRef(-Infinity);

  useEffect(() => {
    let timer = 0;
    const onSelectionChange = () => {
      window.clearTimeout(timer);
      // Pressing the button can clear the selection on iPad before the tap arrives.
      if (performance.now() - pressedAt.current < 700) return;
      timer = window.setTimeout(() => {
        if (panel.current) setSelection(readLessonSelection(panel.current));
      }, 150);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('selectionchange', onSelectionChange);
    };
  }, [panel]);

  if (!selection) return null;
  const finish = () => {
    pressedAt.current = -Infinity;
    setSelection(null);
    window.getSelection()?.removeAllRanges();
  };
  return (
    <div
      id="passmed-ask-bar"
      onPointerDown={(e) => {
        e.preventDefault();
        pressedAt.current = performance.now();
      }}
      className="flex shrink-0 items-center gap-2 border-t border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-2"
    >
      <span className="min-w-0 flex-1 truncate text-xs text-[var(--text-secondary)]">“{selection.text}”</span>
      {!isAppendMode && (
        <button
          type="button"
          data-plain-highlight-btn
          className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3 text-xs font-semibold"
          onClick={() => {
            onUse(selection, 'plain');
            finish();
          }}
        >
          <Highlighter className="h-3.5 w-3.5" />
          Highlight
        </button>
      )}
      <button
        type="button"
        className={`${primaryClass} shrink-0`}
        onClick={() => {
          onUse(selection, 'ai');
          finish();
        }}
      >
        <Sparkles className="h-3.5 w-3.5" />
        {isAppendMode ? 'Add area' : 'Ask AI'}
      </button>
      <button
        type="button"
        aria-label="Dismiss selection"
        onClick={finish}
        className="grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg hover:bg-[var(--bg-subtle)]"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
};

const CardItem: React.FC<{
  card: NearbyCard;
  lesson: LessonSummary;
  showLesson: boolean;
  highlights: LessonHighlights;
  done: boolean;
  onToggle: (done: boolean) => void;
}> = ({ card, lesson, showLesson, highlights, done, onToggle }) => (
  <details className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
    <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-3 py-2">
      <span className={`min-w-0 flex-1 text-sm font-medium ${done ? 'text-[var(--text-muted)] line-through' : ''}`}>
        {card.title}
        <span className="block text-[11px] font-normal text-[var(--text-muted)]">
          PassMedicine p. {card.pages}
          {showLesson && ` · beside ${lesson.title} (p. ${lesson.page})`}
        </span>
      </span>
      <label className="flex min-h-9 shrink-0 items-center gap-1.5 text-xs" onClick={(e) => e.stopPropagation()}>
        <input
          type="checkbox"
          checked={done}
          onChange={(e) => onToggle(e.target.checked)}
          className="h-4 w-4 accent-[#0f766e]"
        />
        Done
      </label>
    </summary>
    <HighlightableText
      lesson={lesson}
      part={`card:${cardKey(card)}`}
      highlights={highlights}
      className="border-t border-[var(--border-subtle)] px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap"
    >
      {card.text}
    </HighlightableText>
  </details>
);

interface LessonViewProps {
  lesson: LessonSummary;
  settings: AppSettings;
  relayPresence: RelayPresenceStatus;
  theme: ThemeMode;
  highlights: LessonHighlights;
  children: React.ReactNode;
}

const EXTRAS_KEY = 'marginmd.passmed.extrasOnly';
const readStored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage can be unavailable; the choice then lasts until the panel closes.
  }
};

const LessonView: React.FC<LessonViewProps> = ({ lesson, settings, relayPresence, theme, highlights, children }) => {
  const [text, setText] = useState<LessonText | null>(null);
  const [note, setNote] = useState<LessonNote | null>(null);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const { focus, find } = highlights;
  const [seenFocus, setSeenFocus] = useState<HighlightThread | null>(null);
  if (focus !== seenFocus) {
    setSeenFocus(focus);
    if (focus?.lessonAnchor?.part === 'source') setShowSource(true);
  }
  const [seenFind, setSeenFind] = useState<LessonFind | null>(null);
  if (find !== seenFind) {
    setSeenFind(find);
    if (find?.place?.part === 'source' && find.place.lessonId === lesson.id) setShowSource(true);
  }
  const controller = useRef<AbortController | null>(null);
  const [extras, setExtras] = useState(() => readStored(EXTRAS_KEY) === '1');
  const [canCancel, setCanCancel] = useState(false);
  const live = useRef(true);

  const follow = async (job: Promise<NoteResult>) => {
    try {
      const { note: next, saveError } = await job;
      if (!live.current) return;
      setNote(next);
      if (saveError) setError(`The note is shown here but was not saved: ${saveError}`);
    } catch (err) {
      if (live.current && !controller.current?.signal.aborted) setError(messageOf(err));
    } finally {
      if (live.current) {
        setStatus(null);
        setCanCancel(false);
      }
    }
  };

  useEffect(() => {
    live.current = true;
    Promise.all([loadLessonText(lesson.id), loadLessonNote(lesson.id)])
      .then(([nextText, nextNote]) => {
        if (!live.current) return;
        setText(nextText);
        setNote(nextNote);
        const job = getRunningNote(lesson.id);
        if (job) {
          setStatus('Still working on this comparison…');
          void follow(job);
        }
      })
      .catch((err) => live.current && setError(messageOf(err)))
      .finally(() => live.current && setReady(true));
    return () => {
      live.current = false;
    };
  }, [lesson.id]);

  const dropped = useMemo(
    () => (text && note ? findDroppedLines(text.essentials_text, note.markdown) : []),
    [text, note]
  );
  const markdown = useMemo(() => {
    if (!note) return '';
    return sanitizeMedicalMarkdown(extras ? extrasOnly(note.markdown) : note.markdown);
  }, [note, extras]);

  const generate = () => {
    if (!text || status) return;
    const ctrl = new AbortController();
    controller.current = ctrl;
    setError(null);
    setStatus('Starting…');
    setCanCancel(true);
    void follow(
      makeLessonNote({
        settings,
        relayPresence,
        lesson,
        text,
        signal: ctrl.signal,
        onStatus: (message) => {
          if (live.current && !ctrl.signal.aborted) setStatus(message);
        },
      })
    );
  };

  const hasPassmed = Boolean(text?.passmedicine_text);

  return (
    <div className="space-y-3">
      {!ready && <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-[var(--text-muted)]" />}

      {ready && text && !hasPassmed && (
        <p className="text-sm text-[var(--text-secondary)]">PassMedicine has no matching section for this lesson.</p>
      )}

      {lesson.match === 'check' && hasPassmed && (
        <p className="rounded-lg bg-amber-500/15 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          Match not certain. Compared with: {lesson.passmedicine_sections.map((s) => s.title).join(', ')}.
        </p>
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}

      {hasPassmed && (
        <div className="flex flex-wrap items-center gap-2">
          {status ? (
            <>
              <span role="status" className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <Loader2 className="h-4 w-4 animate-spin" />
                {status}
              </span>
              {canCancel && (
                <button type="button" className={buttonClass} onClick={() => controller.current?.abort()}>
                  Cancel
                </button>
              )}
            </>
          ) : (
            <button type="button" className={note ? buttonClass : primaryClass} onClick={generate}>
              {note && <RefreshCw className="h-3.5 w-3.5" />}
              {note ? 'Regenerate' : 'Make comparison'}
            </button>
          )}
          <button type="button" className={buttonClass} onClick={() => setShowSource((v) => !v)}>
            {showSource ? 'Hide 📗 text' : 'Show 📗 text'}
          </button>
        </div>
      )}

      {showSource && text && (
        <HighlightableText
          lesson={lesson}
          part="source"
          highlights={highlights}
          className="max-h-80 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-sm leading-relaxed whitespace-pre-wrap"
        >
          {text.passmedicine_text}
        </HighlightableText>
      )}

      {note && (
        <div role="group" aria-label="What to show" className="flex gap-1 rounded-lg bg-[var(--bg-subtle)] p-1 text-xs">
          {(
            [
              [false, 'Full comparison'],
              [true, '📗 Extras only'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={label}
              type="button"
              aria-pressed={extras === value}
              onClick={() => {
                setExtras(value);
                store(EXTRAS_KEY, value ? '1' : '0');
              }}
              className={`min-h-9 flex-1 touch-manipulation rounded-md font-semibold ${
                extras === value
                  ? 'bg-[var(--bg-surface)] text-[var(--accent)] shadow-sm'
                  : 'text-[var(--text-secondary)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {note && !status && isOldNote(note) && (
        <p className="rounded-lg bg-amber-500/15 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          This note was made before repeated facts were removed. Tap Regenerate to update it.
        </p>
      )}

      {!extras && dropped.length > 0 && (
        <details className="rounded-lg bg-amber-500/15 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
          <summary className="cursor-pointer font-semibold">
            {dropped.length === 1 ? '1 line of the lesson may be missing' : `${dropped.length} lines of the lesson may be missing`}
          </summary>
          <ul className="mt-1.5 list-disc space-y-1 pl-4">
            {dropped.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </details>
      )}

      {note && extras && !markdown && (
        <p className="text-sm text-[var(--text-secondary)]">PassMedicine adds nothing new to this lesson.</p>
      )}

      {note && markdown && (
        <HighlightableText
          key={markdown}
          lesson={lesson}
          part="note"
          highlights={highlights}
          onFocusMissing={extras ? () => setExtras(false) : undefined}
          className="chat-markdown text-sm"
        >
          <MemoizedMarkdownBody sanitizedText={markdown} theme={theme} deferDiagrams={false} onRetryDiagram={noop} />
        </HighlightableText>
      )}

      {note && noteMaker(note) && (
        <p data-note-maker className="font-mono-code text-[10.5px] text-[var(--text-muted)]">Made with {noteMaker(note)}</p>
      )}

      {/* Shown with the note, so the note cannot push a card away after a highlight was scrolled to. */}
      {ready && children}
    </div>
  );
};

const WIDTH_KEY = 'marginmd.passmed.width';
const HEIGHT_KEY = 'marginmd.passmed.height';
const storedSize = (key: string, fallback: number) => Number(readStored(key)) || fallback;

interface PassmedCompareProps {
  settings: AppSettings;
  relayPresence: RelayPresenceStatus;
  theme: ThemeMode;
  doc: PDFDocumentProxy;
  fingerprint: string;
  pdfName: string;
  currentPage: number;
  side: 'left' | 'right';
  onConfigure: (fingerprint: string, config: PassmedBookConfig | null) => void;
  onNotify: (message: string) => void;
  threads: readonly HighlightThread[];
  activeThreadId: string | null;
  focusThread: HighlightThread | null;
  onFocusDone: () => void;
  /** What the main search wants shown here */
  mainFind: LessonFind | null;
  onGoToPage: (page: number) => void;
  isAppendMode: boolean;
  onOpenThread: (thread: HighlightThread, anchor: AnchorBox) => void;
  onCreateThread: (
    pageNumber: number,
    text: string,
    lessonAnchor: LessonAnchor,
    anchor: AnchorBox,
    kind: HighlighterKind
  ) => void;
}

/** Mounted only while the feature is on, so turning it off removes the UI and every request. */
export const PassmedCompare: React.FC<PassmedCompareProps> = ({
  settings,
  relayPresence,
  theme,
  doc,
  fingerprint,
  pdfName,
  currentPage,
  side,
  onConfigure,
  onNotify,
  threads,
  activeThreadId,
  focusThread,
  onFocusDone,
  mainFind,
  onGoToPage,
  isAppendMode,
  onOpenThread,
  onCreateThread,
}) => {
  const config = settings.preferences.passmed.books[fingerprint];
  const suggestedVolume = useMemo(() => guessVolumeFromName(pdfName), [pdfName]);
  const volume = config?.volume;

  const isFull = useFullPanel() === 'passmed';
  const [open, setOpen] = useState(false);
  useScreenSign('book-full', open && isFull);
  useTakesOverFull('passmed', open);
  const [view, setView] = useState<'page' | 'cards' | 'search' | 'setup'>('page');
  const [selected, setSelected] = useState<LessonSummary | null>(null);
  const [hideDone, setHideDone] = useState(true);
  const [lessons, setLessons] = useState<LessonSummary[] | null>(null);
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [printedPage, setPrintedPage] = useState<{ pdfPage: number; value: number | null } | null>(null);
  const [width, setWidth] = useState(() => storedSize(WIDTH_KEY, 380));
  const [height, setHeight] = useState(() => storedSize(HEIGHT_KEY, 340));
  const panel = useRef<HTMLElement | null>(null);
  const triedDetect = useRef(false);
  /** PDF page the open lesson was chosen on; its highlights are filed under that page */
  const [openedOnPage, setOpenedOnPage] = useState(currentPage);

  // Recognise the book and its page numbers once, so usually there is nothing to set up.
  useEffect(() => {
    if (config || suggestedVolume === null || triedDetect.current) return;
    triedDetect.current = true;
    if (suggestedVolume === COMBINED) {
      onConfigure(fingerprint, { volume: COMBINED, offset: 0 });
      return;
    }
    void detectPageOffset(doc, suggestedVolume, currentPage)
      .then((offset) => {
        if (offset !== null) onConfigure(fingerprint, { volume: suggestedVolume, offset });
      })
      .catch(noop);
  }, [config, suggestedVolume, doc, currentPage, fingerprint, onConfigure]);

  useEffect(() => {
    if (volume === undefined) return;
    let live = true;
    Promise.all([loadVolumeLessons(volume), loadDoneCards()])
      .then(([nextLessons, nextDone]) => {
        if (!live) return;
        setLessons(nextLessons);
        setDone(nextDone);
        setError(null);
      })
      .catch((err) => live && setError(messageOf(err)));
    return () => {
      live = false;
    };
  }, [volume, attempt]);

  // Combined PDFs: read the printed number of the page once scrolling settles on it.
  useEffect(() => {
    if (volume !== COMBINED || !lessons) return;
    let live = true;
    const timer = window.setTimeout(() => {
      readBookPage(doc, currentPage, lessons)
        .catch(() => null)
        .then((value) => live && setPrintedPage({ pdfPage: currentPage, value }));
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [volume, lessons, doc, currentPage]);

  // A highlight opened from the thread list, search or chat brings its lesson back.
  const [seenFocus, setSeenFocus] = useState<HighlightThread | null>(null);
  if (lessons && focusThread !== seenFocus) {
    setSeenFocus(focusThread);
    const lesson = lessons.find((l) => l.id === focusThread?.lessonAnchor?.lessonId);
    if (focusThread && lesson) {
      setOpenedOnPage(focusThread.pageNumber);
      setSelected(lesson);
      setOpen(true);
    }
  }

  const [query, setQuery] = useState('');
  const [find, setFind] = useState<LessonFind | null>(null);
  const showFind = (next: LessonFind) => {
    const lesson = lessons?.find((l) => l.id === next.place?.lessonId);
    setOpen(true);
    if (!next.place) {
      setQuery(next.query);
      setView('search');
      setSelected(null);
    } else if (lesson) {
      setOpenedOnPage(currentPage);
      setSelected(lesson);
      setFind(next);
    }
  };
  // One from before this panel was there has been shown already
  const [seenFind, setSeenFind] = useState<LessonFind | null>(mainFind);
  if (lessons && mainFind !== seenFind) {
    setSeenFind(mainFind);
    if (mainFind) showFind(mainFind);
  }

  // Highlights made in a found lesson belong to its page, and the main search takes the book there too.
  useEffect(() => {
    const lesson = lessons?.find((l) => l.id === find?.place?.lessonId);
    if (!find || !lesson || !config || !lessons) return;
    let live = true;
    findPdfPage(doc, config, lesson.page, lessons)
      .catch(() => null)
      .then((page) => {
        if (!live || page === null) return;
        setOpenedOnPage(page);
        if (find.movesBook) onGoToPage(page);
      });
    return () => {
      live = false;
    };
    // Only for a new search: the reader may have moved on since
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [find]);

  const highlights = useMemo<LessonHighlights>(
    () => ({
      threads: threads.filter((t) => t.lessonAnchor && !t.isHidden),
      activeThreadId,
      focus: focusThread,
      onFocusDone,
      find,
      onOpen: onOpenThread,
    }),
    [threads, activeThreadId, focusThread, onFocusDone, find, onOpenThread]
  );

  // PDFs that are not an Essentials book never show anything.
  if (!config && suggestedVolume === null) return null;

  const isCombined = volume === COMBINED;
  const isReading = isCombined && !error && printedPage?.pdfPage !== currentPage;
  const bookPage = !config
    ? null
    : !isCombined
      ? toBookPage(config, currentPage)
      : isReading
        ? null
        : (printedPage?.value ?? null);
  const here = lessons && bookPage !== null ? lessonsOnPage(lessons, bookPage) : [];
  const cardsHere = here.filter((l) => l.end_page === bookPage).flatMap((lesson) => lesson.nearby_passmedicine.map((card) => ({ card, lesson })));
  const allCards = (lessons ?? []).flatMap((lesson) => lesson.nearby_passmedicine.map((card) => ({ card, lesson })));
  const openCards = allCards.filter(({ card }) => !done.has(cardKey(card)));

  const toggleDone = (card: NearbyCard, next: boolean) => {
    const key = cardKey(card);
    const apply = (value: boolean) =>
      setDone((prev) => {
        const copy = new Set(prev);
        if (value) copy.add(key);
        else copy.delete(key);
        return copy;
      });
    apply(next);
    setCardDone(key, next).catch((err) => {
      apply(!next);
      onNotify(`Could not save the tick: ${messageOf(err)}`);
    });
  };

  const renderCard = (card: NearbyCard, lesson: LessonSummary, showLesson = false) => (
    <CardItem
      key={cardKey(card)}
      card={card}
      lesson={lesson}
      showLesson={showLesson}
      highlights={highlights}
      done={done.has(cardKey(card))}
      onToggle={(next) => toggleDone(card, next)}
    />
  );

  // Beside the book when there is room, below it otherwise; `side by side` is decided by CSS.
  const startResize = (e: React.PointerEvent<HTMLElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const moveResize = (e: React.PointerEvent<HTMLElement>) => {
    const box = panel.current?.getBoundingClientRect();
    if (!box || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    if (getComputedStyle(e.currentTarget).cursor === 'ew-resize') {
      setWidth(Math.round(side === 'left' ? e.clientX - box.left : box.right - e.clientX));
    } else {
      setHeight(Math.round(box.bottom - e.clientY));
    }
  };
  const endResize = () => {
    const box = panel.current?.getBoundingClientRect();
    if (!box) return;
    // Keep what was actually shown, so dragging past a limit does not leave a dead zone.
    if (box.width < (panel.current?.parentElement?.clientWidth ?? 0)) {
      setWidth(Math.round(box.width));
      store(WIDTH_KEY, String(Math.round(box.width)));
    } else {
      setHeight(Math.round(box.height));
      store(HEIGHT_KEY, String(Math.round(box.height)));
    }
  };

  const activeView = config ? view : 'setup';
  const newCards = cardsHere.filter(({ card }) => !done.has(cardKey(card))).length;
  const sideClass = side === 'left' ? 'left-3' : 'right-3';

  if (!open) {
    const matched = here.filter((l) => l.match !== 'none').length;
    if (config && !error && matched === 0 && newCards === 0) return null;
    const label = !config ? 'Set up' : error ? '!' : matched > 0 ? String(matched) : 'New';
    return (
      <button
        type="button"
        id="passmed-open-btn"
        onClick={() => setOpen(true)}
        aria-label="Open PassMedicine Compare"
        title={here.map((l) => l.title).join(' · ') || 'PassMedicine Compare'}
        className={`absolute bottom-4 ${sideClass} z-[24] inline-flex min-h-10 touch-manipulation items-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-primary)] shadow-md`}
      >
        <span aria-hidden="true">📗</span>
        {label}
        {newCards > 0 && matched > 0 && <span className="h-2 w-2 rounded-full bg-amber-500" />}
      </button>
    );
  }

  return (
    <section
      ref={panel}
      id="passmed-panel"
      role="region"
      aria-label="PassMedicine Compare"
      style={{ '--passmed-w': `${width}px`, '--passmed-h': `${height}px` } as React.CSSProperties}
      className={`relative flex h-[var(--passmed-h)] max-h-[70%] min-h-[160px] w-full shrink-0 flex-col overflow-hidden border-t border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] @3xl:h-auto @3xl:max-h-none @3xl:w-[var(--passmed-w)] @3xl:max-w-[60%] @3xl:min-w-[280px] @3xl:border-t-0 ${
        side === 'left' ? '@3xl:order-first @3xl:border-r' : '@3xl:border-l'
      } ${isFull ? 'panel-full' : ''}`}
    >
      <div
        id="passmed-resize"
        hidden={isFull}
        title="Drag to resize"
        aria-hidden="true"
        onPointerDown={startResize}
        onPointerMove={moveResize}
        onPointerUp={endResize}
        onPointerCancel={endResize}
        className={`absolute inset-x-0 top-0 z-10 flex h-3 touch-none cursor-ns-resize justify-center pt-1 @3xl:inset-x-auto @3xl:inset-y-0 @3xl:h-auto @3xl:w-3 @3xl:cursor-ew-resize @3xl:items-center @3xl:pt-0 ${
          side === 'left' ? '@3xl:right-0' : '@3xl:left-0'
        }`}
      >
        <span className="h-1 w-10 rounded-full bg-[var(--border-strong)] @3xl:h-10 @3xl:w-1" />
      </div>
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 pt-3 pb-2">
        {selected && (
          <button
            type="button"
            aria-label={view === 'search' ? 'Back to the search' : 'Back to the lessons on this page'}
            onClick={() => {
              setSelected(null);
              setFind(null);
            }}
            className="grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg hover:bg-[var(--bg-subtle)]"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
        )}
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold">
          {selected ? selected.title : '📗 PassMedicine Compare'}
          {selected && (
            <span className="block text-[11px] font-normal text-[var(--text-muted)]">
              Vol {selected.volume}, p. {selected.page}
              {selected.end_page > selected.page && `–${selected.end_page}`}
            </span>
          )}
        </h2>
        <FullButton panel="passmed" />
        <button
          type="button"
          aria-label="Close PassMedicine Compare"
          onClick={() => setOpen(false)}
          className="grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg hover:bg-[var(--bg-subtle)]"
        >
          <X className="h-4 w-4" />
        </button>
      </header>

      {config && !selected && (
        <nav className="flex shrink-0 gap-1 border-b border-[var(--border-subtle)] px-2 py-1.5 text-xs">
          {(
            [
              ['page', bookPage === null ? 'This page' : `Page ${bookPage}`],
              ['cards', `Not in 📘 (${openCards.length})`],
              ['setup', 'Book'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={activeView === id}
              onClick={() => setView(id)}
              className={`min-h-9 touch-manipulation rounded-lg px-3 font-semibold ${
                activeView === id
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {label}
            </button>
          ))}
          <button
            type="button"
            id="passmed-search-btn"
            aria-pressed={activeView === 'search'}
            aria-label="Search all of PassMedicine"
            title="Search all of PassMedicine"
            onClick={() => setView('search')}
            className={`ml-auto grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg ${
              activeView === 'search' ? 'bg-[var(--accent-soft)] text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <Search className="h-4 w-4" />
          </button>
        </nav>
      )}

      <div className="full-fit min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3">
        {activeView === 'setup' && !selected && (
          <PassmedBookSetup
            key={`${volume}:${config?.offset}:${currentPage}`}
            config={config}
            suggestedVolume={suggestedVolume}
            currentPage={currentPage}
            onSave={(next) => {
              onConfigure(fingerprint, next);
              setView('page');
            }}
          />
        )}

        {error && activeView !== 'setup' && !selected && (
          <div role="alert" className="space-y-2 rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
            <p>{error}</p>
            <button type="button" className={buttonClass} onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </div>
        )}

        {selected ? (
          <LessonView
            key={selected.id}
            lesson={selected}
            settings={settings}
            relayPresence={relayPresence}
            theme={theme}
            highlights={highlights}
          >
            {selected.nearby_passmedicine.length > 0 && (
              <div className="space-y-2 pt-2">
                <h3 className="text-xs font-semibold text-[var(--text-secondary)]">📗 Not in this lesson</h3>
                {selected.nearby_passmedicine.map((card) => renderCard(card, selected))}
              </div>
            )}
          </LessonView>
        ) : (
          <>
            {activeView === 'page' && !error && (
              <>
                {(!lessons || isReading) && <Loader2 className="mx-auto my-6 h-5 w-5 animate-spin text-[var(--text-muted)]" />}
                {lessons && !isReading && here.length === 0 && (
                  <p className="text-sm text-[var(--text-secondary)]">
                    {isCombined
                      ? 'No printed page number or lesson heading could be read here. Try the next page.'
                      : 'No lesson on this page. If this looks wrong, check the page number under Book.'}
                  </p>
                )}
                <div className="space-y-2">
                  {here.map((lesson) => (
                    <button
                      key={lesson.id}
                      type="button"
                      onClick={() => {
                        setFind(null);
                        setOpenedOnPage(currentPage);
                        setSelected(lesson);
                      }}
                      className="flex min-h-11 w-full touch-manipulation items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-left text-sm font-medium hover:border-[var(--border-strong)]"
                    >
                      <span className="min-w-0 flex-1">{lesson.title}</span>
                      <span className="shrink-0 text-[11px] font-normal text-[var(--text-muted)]">
                        {lesson.match === 'none' ? 'no 📗 match' : '📗'}
                      </span>
                    </button>
                  ))}
                </div>
                {cardsHere.length > 0 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-semibold text-[var(--text-secondary)]">📗 Not in this lesson</h3>
                    {cardsHere.map(({ card, lesson }) => renderCard(card, lesson))}
                  </div>
                )}
              </>
            )}

            {activeView === 'search' && lessons && (
              <PassmedSearch
                lessons={lessons}
                query={query}
                onQuery={setQuery}
                onOpen={({ section, at }) =>
                  showFind({
                    place: { lessonId: section.lesson.id, part: section.part },
                    query,
                    words: readWords(query, 'all', false),
                    from: section.text.slice(at),
                    nonce: Date.now(),
                  })
                }
              />
            )}

            {activeView === 'cards' && !error && (
              <>
                <label className="flex min-h-9 items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={hideDone}
                    onChange={(e) => setHideDone(e.target.checked)}
                    className="h-4 w-4 accent-[#0f766e]"
                  />
                  Hide the ones I have done
                </label>
                <div className="space-y-2">
                  {(hideDone ? openCards : allCards).map(({ card, lesson }) => renderCard(card, lesson, true))}
                </div>
                {lessons && hideDone && openCards.length === 0 && (
                  <p className="text-sm text-[var(--text-secondary)]">All done for this volume.</p>
                )}
              </>
            )}
          </>
        )}
      </div>
      <AskBar
        panel={panel}
        isAppendMode={isAppendMode}
        onUse={({ text, box, anchor }, kind) => {
          const lesson = lessons?.find((l) => l.id === anchor.lessonId);
          if (!lesson) return;
          onCreateThread(
            selected ? openedOnPage : currentPage,
            text,
            { ...anchor, lessonTitle: lesson.title },
            box,
            kind
          );
        }}
      />
    </section>
  );
};
