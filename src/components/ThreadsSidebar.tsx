import { useScreenSign } from '../lib/screenSigns';
import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { FullButton } from './FullButton';
import { useFullPanel } from '../lib/fullPanel';
import { threadHasBoxCropImage } from '../lib/storageManager';
import { useThreadCropUrl } from '../lib/useThreadCropUrl';
import {
  AlertTriangle,
  CornerDownRight,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  MessageCircle,
  MessageSquare,
  Quote,
  Search,
  SquarePen,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildSidebarHierarchyList,
  type HighlightHierarchyNode,
  type SidebarHierarchyItem,
} from '../lib/hierarchy';
import { AMBER, liveBlocks, noteBody, NOTE_MARKS, noteText, type BookNote } from '../lib/bookNotes';
import { boardBlocks } from '../lib/boards';
import { openThreadNote, useBoards, useBookNotes } from '../lib/bookNoteStore';
import { notePictures, noteSearchWords } from '../lib/noteImages';
import { liveNotes } from '../lib/notes';
import { colorName, ownText, PLAIN_COLORS } from '../lib/plainHighlights';
import { formatUserMessagePreview } from '../lib/presets';
import { PAGE_CHAT, threadTitle } from '../lib/pageChats';
import { cleanPdfExcerptPreview } from '../lib/textCleanup';
import { formatMoment } from '../lib/time';
import { stripMarkdownForSearch } from '../lib/pdfSearch';
import { getEffectiveSideQuestionExcerpt } from '../lib/pdfTextOrganizer';
import { BoardPreview } from './BoardPreview';
import { LinkCount } from './LinkedThings';
import { NoteMarkIcon } from './NoteMarkIcon';
import { NoteTiles } from './NotePreviews';
import { NoteWords } from './NoteWords';
import { useNoteLook } from '../lib/noteLook';
import type { ChatMessage, HighlightThread, SideQuestionThread, ThreadNote, ThreadRequestState } from '../types';

interface ThreadsSidebarProps {
  isOpen: boolean;
  /** What the colours of plain highlights mean to the reader */
  colorNames: Record<string, string>;
  threads: HighlightThread[];
  /** Side chats opened from words inside an answer. Each one's thread is in `threads`. */
  sideQuestions: SideQuestionThread[];
  sideRequestStates: Record<string, ThreadRequestState>;
  onSelectSideQuestion: (question: SideQuestionThread, messageId?: string) => void;
  onDeleteSideQuestion: (id: string) => void;
  hierarchyMap: Map<string, HighlightHierarchyNode>;
  requestStates: Record<string, ThreadRequestState>;
  unreadThreadIds: ReadonlySet<string>;
  currentPage: number;
  activeThreadId: string | null;
  onClose: () => void;
  /** With a target, opens the thread at that message or note */
  onSelectThread: (thread: HighlightThread, target?: { messageId: string; isNote?: boolean }) => void;
  onDeleteThread: (threadId: string) => void;
  /** Plain highlights go at once, with an undo */
  onDeletePlain: (threadId: string) => void;
  onToggleHideThread: (threadId: string) => void;
  /** Notes that are not on a highlight: on a spot, a page or a topic. Also the whiteboards that are not in a note. */
  bookNotes: readonly BookNote[];
  /** Those that belong to the current page or its topic */
  notesOnPage: ReadonlySet<string>;
  onOpenNote: (note: BookNote) => void;
}

type Kind = 'all' | 'chats' | 'notes' | 'plain' | 'hidden';

/** Within Notes: what a note must hold */
type Holds = 'any' | 'pictures' | 'boards';
const HOLDS_EMPTY: Record<Holds, string> = { any: 'No notes yet', pictures: 'No notes with pictures', boards: 'No whiteboards' };

/** `boards` are all whiteboards of the book, because a note's board can hold the pictures */
function holds(note: BookNote | undefined, what: Holds, boards: readonly BookNote[]): boolean {
  if (what === 'any') return true;
  if (!note) return false;
  const has = (n: BookNote | undefined) => n !== undefined && notePictures(n).length > 0;
  return what === 'pictures' ? has(note) || boardBlocks(note).some((b) => has(boards.find((n) => n.id === b.board))) : Boolean(note.board) || boardBlocks(note).length > 0;
}

function isKind(thread: HighlightThread, kind: Kind): boolean {
  if (kind === 'chats') return !thread.plain;
  if (kind === 'notes') return liveNotes(thread).length > 0;
  if (kind === 'plain') return Boolean(thread.plain);
  if (kind === 'hidden') return Boolean(thread.isHidden);
  return true;
}

const EMPTY: Record<Kind, string> = {
  all: 'Nothing saved yet',
  chats: 'No AI chats yet',
  notes: 'No notes yet',
  plain: 'No plain highlights yet',
  hidden: 'Nothing hidden',
};

/** One row of choices, of which one is always on. */
function Switch<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string; count?: number }>;
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex rounded-lg bg-[var(--bg-subtle)] p-0.5">
      {options.map((option) => (
        <button
          key={option.id}
          type="button"
          data-threads-filter={option.id}
          aria-pressed={value === option.id}
          onClick={() => onChange(option.id)}
          className={`min-h-9 min-w-0 flex-auto rounded-md px-1 text-[11px] leading-tight font-medium ${
            value === option.id
              ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs ring-1 ring-[var(--border-strong)]'
              : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
          }`}
        >
          {option.label}
          {option.count !== undefined && <span className="block font-mono-code text-[10px] opacity-75">{option.count}</span>}
        </button>
      ))}
    </div>
  );
}

const PLACES = { answer: 'In an answer', note: 'In a note', excerpt: 'In the passage', question: 'In a question' } as const;

const PlainRow: React.FC<{
  thread: HighlightThread;
  /** The words of its newest note */
  noteText?: React.ReactNode;
  indent: number;
  onSelect: () => void;
  onDelete: () => void;
  onToggleHide: () => void;
}> = ({ thread, noteText: note, indent, onSelect, onDelete, onToggleHide }) => {
  const place = thread.replyAnchor ? PLACES[ownText(thread.replyAnchor) ?? 'answer'] : null;
  return (
    <div
      data-sidebar-thread-id={thread.id}
      data-sidebar-plain
      style={{ marginLeft: indent }}
      className={`flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] ${
        thread.isHidden ? 'opacity-60' : ''
      }`}
    >
      <button type="button" onClick={onSelect} className="flex min-h-9 min-w-0 flex-1 items-center gap-2 py-1 pl-2 text-left">
        <span className="h-5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: thread.plain?.color }} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs text-[var(--text-primary)]">
            {cleanPdfExcerptPreview(thread.selectedText) || 'Highlight'}
          </span>
          {note && (
            <span className="mt-0.5 line-clamp-5 text-[11.5px] leading-snug break-words whitespace-pre-wrap text-[var(--text-primary)]">
              <span className="font-medium text-amber-800 dark:text-amber-300">My note: </span>
              {note}
            </span>
          )}
        </span>
        <span className="shrink-0 text-right font-mono-code text-[10px] text-[var(--text-muted)]">
          p. {thread.pageNumber}
          {thread.lessonAnchor && ' 📗'}
          {place && <span className="block font-sans">{place}</span>}
          <span className="block font-sans"><LinkCount end={{ kind: 'thread', id: thread.id }} /></span>
        </span>
      </button>
      {thread.isHidden && (
        <button
          type="button"
          onClick={onToggleHide}
          aria-label="Show this highlight again"
          title="Show this highlight again"
          className="grid size-9 shrink-0 place-items-center text-[var(--text-muted)] hover:text-[var(--text-primary)]"
        >
          <Eye className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        onClick={onDelete}
        aria-label="Delete this highlight"
        title="Delete this highlight"
        className="grid size-9 shrink-0 place-items-center text-[var(--text-muted)] hover:text-red-600 dark:hover:text-red-400"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};

const DeleteButton: React.FC<{ onDelete: () => void }> = ({ onDelete }) => {
  const [isConfirming, setIsConfirming] = useState(false);
  if (!isConfirming) {
    return (
      <button
        type="button"
        onClick={() => setIsConfirming(true)}
        className="inline-flex min-h-9 items-center gap-1 rounded px-1.5 text-[10px] text-[var(--text-muted)] opacity-80 transition-colors hover:bg-red-500/10 hover:text-red-600 hover:opacity-100 dark:hover:text-red-400"
      >
        <Trash2 className="h-2.5 w-2.5" />
        Delete
      </button>
    );
  }
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="text-red-600 dark:text-red-400">Delete?</span>
      <button type="button" onClick={() => setIsConfirming(false)} className="min-h-9 px-1 text-[var(--text-secondary)] hover:underline">
        Cancel
      </button>
      <button type="button" onClick={onDelete} className="min-h-9 px-1 font-semibold text-red-600 hover:underline dark:text-red-400">
        Confirm
      </button>
    </div>
  );
};

const lineClass = 'block min-h-9 w-full px-2.5 py-1.5 text-left hover:bg-[var(--bg-subtle)]';

/** Goes to that message, not only to its chat. */
const LastMessage: React.FC<{ message?: ChatMessage; onSelect: (messageId: string) => void }> = ({ message, onSelect }) =>
  message ? (
    <button type="button" data-sidebar-last-message onClick={() => onSelect(message.id)} className={lineClass}>
      <span className="line-clamp-1 text-[11px] text-[var(--text-secondary)]">
        <span className="font-medium">{message.role === 'user' ? 'You: ' : 'Gemini: '}</span>
        {message.role === 'user'
          ? formatUserMessagePreview(message)
          : message.text.slice(0, 600).replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim()}
      </span>
    </button>
  ) : null;

function newestNote(thread: HighlightThread, largeNotes: ReadonlyMap<string, BookNote>): React.ReactNode {
  const note = liveNotes(thread).at(-1);
  const large = note && largeNotes.get(note.id);
  return large ? <NoteWords note={large} /> : note?.text;
}

const cardAction = 'inline-flex min-h-9 items-center gap-1 rounded-lg px-2 text-[11px] font-medium text-amber-800 hover:bg-amber-500/15 dark:text-amber-300';

/**
 * One note: its title, its words, and where it belongs. A note on a highlight has `thread` and `note`, and `large`
 * once it was opened large. Any other note has only `large`.
 */
const NoteRow: React.FC<{
  note?: ThreadNote;
  thread?: HighlightThread;
  large?: BookNote;
  onSelect: () => void;
  onOpenLarge?: () => void;
}> = ({ note, thread, large, onSelect, onOpenLarge }) => {
  const [isWhole, setIsWhole] = useState(false);
  const [isCut, setIsCut] = useState(false);
  const words = useRef<HTMLSpanElement | null>(null);
  const look = useNoteLook(large);
  // Words under tape must not be given away by the card: then it shows the sheet itself, tape and all
  const body = large ? (look.isCovered ? '' : noteBody(large)) : (note?.text ?? '');
  useLayoutEffect(() => {
    const el = words.current;
    if (el && !isWhole) setIsCut(el.scrollHeight > el.clientHeight + 2);
  }, [body, isWhole]);

  const mark = NOTE_MARKS.find((m) => m.id === large?.mark);
  const topic = (large?.topic || thread?.contextSnapshot?.topic || '').trim();
  const page = thread?.pageNumber ?? large?.page;
  const place = thread ? null : large?.place === 'topic' ? 'Topic note' : large?.place === 'spot' ? 'On the page' : 'Whole page';
  const quote = thread && threadTitle(thread);
  const changedAt = Math.max(note?.updatedAt ?? 0, large?.updatedAt ?? 0);
  const createdAt = large?.createdAt ?? note?.createdAt;
  const more = large ? liveBlocks(large).filter((b) => !['text', 'ink', 'search', 'picture', 'board'].includes(b.kind)).length : 0;
  const hasMore = Boolean(large?.blocks.some((b) => !b.deleted && b.kind !== 'text'));

  return (
    <div data-sidebar-note-id={note?.id ?? large?.id} className="overflow-hidden rounded-xl border border-amber-500/40 bg-amber-500/10 hover:border-amber-500">
      <button type="button" onClick={onSelect} className="block w-full px-3 pt-2.5 pb-2 text-left">
        <span className="mb-1.5 flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
          <span className="grid size-5 shrink-0 place-items-center rounded-full text-white" style={{ backgroundColor: mark?.color ?? AMBER }}>
            <NoteMarkIcon mark={mark?.id} className="h-3 w-3" />
          </span>
          <span className="shrink-0 font-semibold text-[var(--text-primary)]">p. {page}</span>
          <span className="min-w-0 flex-1 truncate">{[mark?.label, place].filter(Boolean).join(' · ')}</span>
          <LinkCount end={{ kind: 'note', id: (note?.id ?? large?.id)! }} />
        </span>
        {large?.title && <span className="mb-0.5 block text-sm font-semibold break-words text-[var(--text-primary)]">{large.title}</span>}
        <span
          ref={words}
          className={`text-sm leading-relaxed break-words whitespace-pre-wrap text-[var(--text-primary)] ${isWhole ? 'block' : 'line-clamp-[12]'}`}
        >
          {body || (large?.title || hasMore ? '' : <span className="text-[var(--text-muted)]">Nothing written yet</span>)}
        </span>
        {large && hasMore && <span className="mt-1.5 block"><NoteTiles note={large} look={look} /></span>}
        {more > 0 && <span className="mt-1 block text-[11px] text-[var(--text-secondary)]">+ {more} more in this note</span>}
        {quote && (
          <span className="mt-2 line-clamp-2 border-l-2 border-amber-600/50 pl-2 text-[11.5px] leading-snug break-words text-[var(--text-secondary)]">
            {quote}
          </span>
        )}
        <span className="mt-2 block space-y-0.5 text-[11px] text-[var(--text-secondary)]">
          {topic && <span className="block truncate">Topic: {topic}</span>}
          <span className="block">
            {formatMoment(createdAt)}
            {createdAt && changedAt > createdAt + 60_000 ? ` · edited ${formatMoment(changedAt)}` : ''}
          </span>
        </span>
      </button>
      {(isCut || onOpenLarge) && (
        <div className="flex flex-wrap items-center border-t border-amber-500/30 px-1">
          {isCut && (
            <button type="button" data-note-more aria-expanded={isWhole} onClick={() => setIsWhole((v) => !v)} className={cardAction}>
              {isWhole ? 'Show less' : 'Show more'}
            </button>
          )}
          {onOpenLarge && (
            <button type="button" data-note-large onClick={onOpenLarge} className={cardAction}>
              <Maximize2 className="h-3 w-3" />
              Open large
            </button>
          )}
        </div>
      )}
    </div>
  );
};

const BOARD_WIDTH = 252;

/** A whiteboard from a chat, or one whose note is gone */
const BoardRow: React.FC<{ board: BookNote; thread?: HighlightThread; onSelect: () => void }> = ({ board, thread, onSelect }) => (
  <button type="button" data-sidebar-board-id={board.id} onClick={onSelect}
    className="block w-full overflow-hidden rounded-xl border border-[var(--accent)]/45 bg-[var(--accent-soft)] px-3 pt-2.5 pb-2 text-left hover:border-[var(--accent)]">
    <span className="mb-1.5 flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
      <span className="grid size-5 shrink-0 place-items-center rounded-full bg-[#0f766e] text-white"><SquarePen className="h-3 w-3" /></span>
      <span className="shrink-0 font-semibold text-[var(--text-primary)]">p. {board.page}</span>
      <span className="min-w-0 flex-1 truncate">{thread ? 'Whiteboard from a chat' : 'Whiteboard'}</span>
      <LinkCount end={{ kind: 'board', id: board.id }} />
    </span>
    {board.title && <span className="mb-1 block text-sm font-semibold break-words text-[var(--text-primary)]">{board.title}</span>}
    <span className="block overflow-hidden rounded-lg border border-[var(--border-subtle)]">
      <BoardPreview id={board.id} width={BOARD_WIDTH} height={130} />
    </span>
    {thread && (
      <span className="mt-2 line-clamp-2 border-l-2 border-[var(--accent)]/50 pl-2 text-[11.5px] leading-snug break-words text-[var(--text-secondary)]">
        {threadTitle(thread)}
      </span>
    )}
    <span className="mt-2 block text-[11px] text-[var(--text-secondary)]">
      {formatMoment(board.createdAt)}
      {board.updatedAt > board.createdAt + 60_000 ? ` · edited ${formatMoment(board.updatedAt)}` : ''}
    </span>
  </button>
);

const SideRow: React.FC<{
  question: SideQuestionThread;
  indent: number;
  status?: ThreadRequestState['status'];
  onSelect: (messageId?: string) => void;
  onDelete: () => void;
}> = ({ question, indent, status, onSelect, onDelete }) => (
  <div
    data-sidebar-side-id={question.id}
    style={{ marginLeft: indent }}
    className="overflow-hidden rounded-xl border border-l-[3px] border-[var(--border-subtle)] border-l-[var(--accent)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)] hover:border-l-[var(--accent)]"
  >
    <button type="button" onClick={() => onSelect()} className="block w-full p-2.5 pb-1.5 text-left">
      <span className="mb-1.5 flex items-center justify-between gap-1.5 text-[10px] text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1 whitespace-nowrap font-medium text-[var(--accent)]">
          <CornerDownRight className="h-3 w-3 shrink-0" />
          In an answer · p. {question.pageNumber}
        </span>
        <span className="inline-flex shrink-0 items-center gap-1">
          <LinkCount end={{ kind: 'side', id: question.id }} />
          {status === 'pending' ? (
            <>
              <Loader2 className="h-2.5 w-2.5 animate-spin" />
              Thinking
            </>
          ) : status === 'error' ? (
            <>
              <AlertTriangle className="h-2.5 w-2.5" />
              Retry
            </>
          ) : (
            <>
              <MessageSquare className="h-2.5 w-2.5" />
              {question.messages.length} · {formatRelativeDate(question.updatedAt)}
            </>
          )}
        </span>
      </span>
      <p className="line-clamp-2 text-xs leading-snug font-medium text-[var(--text-primary)]">
        “{cleanPdfExcerptPreview(getEffectiveSideQuestionExcerpt(question)) || 'Side question'}”
      </p>
    </button>
    <LastMessage message={question.messages.at(-1)} onSelect={onSelect} />
    <div className="flex justify-end border-t border-[var(--border-subtle)]/60 px-2.5">
      <DeleteButton onDelete={onDelete} />
    </div>
  </div>
);

type Row =
  | (SidebarHierarchyItem & { question?: undefined; note?: undefined; book?: undefined })
  | { question: SideQuestionThread; note?: undefined; book?: undefined; visualDepth: number }
  | { note: ThreadNote; thread: HighlightThread; question?: undefined; book?: undefined }
  | { book: BookNote; note?: undefined; question?: undefined };

function formatRelativeDate(ts: number): string {
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return new Date(ts).toLocaleDateString();
}

type PanelProps = Pick<ThreadsSidebarProps, 'threads' | 'activeThreadId' | 'requestStates' | 'sideRequestStates' | 'unreadThreadIds' | 'onClose' | 'onSelectThread'
  | 'onSelectSideQuestion' | 'onDeleteSideQuestion' | 'onDeleteThread' | 'onDeletePlain' | 'onToggleHideThread' | 'onOpenNote'>;

/** One chat. It is drawn again only when something of its own changes, because there can be hundreds. */
const ThreadCard = React.memo<
  Pick<SidebarHierarchyItem, 'thread' | 'depth' | 'color' | 'visualDepth'> &
    Pick<PanelProps, 'onSelectThread' | 'onDeleteThread' | 'onToggleHideThread'> & {
      largeNotes: ReadonlyMap<string, BookNote>;
      isActive: boolean;
      isUnread: boolean;
      request?: ThreadRequestState;
    }
>(({ thread, depth, color, visualDepth, largeNotes, isActive, isUnread, request, onSelectThread, onDeleteThread, onToggleHideThread }) => {
  const lastNote = liveNotes(thread).at(-1);
  const reqState = request;
  const isPending = reqState?.status === 'pending';
  const isErrored = reqState?.status === 'error';
  const indentPx = Math.min(visualDepth, 4) * 14;

  return (
    <div
      key={thread.id}
      data-sidebar-thread-id={thread.id}
      data-sidebar-depth={depth}
      data-sidebar-visual-depth={visualDepth}
      className="relative"
      style={indentPx > 0 ? { marginLeft: `${indentPx}px` } : undefined}
    >
      {/* Tree connector line for nested child highlights */}
      {visualDepth > 0 && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-0 bottom-2 -left-2.5 w-2.5 rounded-bl-md border-b-2 border-l-2"
          style={{ borderColor: `${color.accent}66` }}
        />
      )}

      <div
        className={`list-card group overflow-hidden rounded-xl border transition-colors ${
          isActive
            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
            : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
        }`}
        style={
          isActive
            ? { borderColor: color.accent }
            : depth > 0
              ? { borderLeftWidth: '3px', borderLeftColor: color.accent }
              : undefined
        }
      >
        <button
          type="button"
          onClick={() => onSelectThread(thread)}
          className="block w-full p-2.5 pb-1.5 text-left"
        >
          <div className="mb-1.5 flex items-center justify-between gap-1.5">
            <div className="flex min-w-0 flex-wrap items-center gap-1">
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full ring-1 ring-black/10"
                style={{ backgroundColor: color.accent }}
                title={`Level ${depth} (${color.name})`}
              />
              <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 font-mono-code text-[10px] font-medium text-[var(--text-secondary)]">
                {thread.type === 'box' ? (
                  <ImageIcon className="h-2.5 w-2.5 shrink-0" style={{ color: color.accent }} />
                ) : thread.spot ? (
                  <MessageCircle className="h-2.5 w-2.5 shrink-0 text-[var(--accent)]" />
                ) : (
                  <Quote className="h-2.5 w-2.5 shrink-0" style={{ color: color.accent }} />
                )}
                p. {thread.pageNumber}
                {thread.lessonAnchor && ' 📗'}
              </span>
              {depth > 0 && (
                <span
                  className="shrink-0 whitespace-nowrap rounded px-1 py-0.5 font-mono-code text-[9.5px] font-semibold"
                  style={{ backgroundColor: color.softBg, color: color.accent }}
                >
                  L{depth}
                </span>
              )}
              {thread.isHidden && (
                <span
                  data-sidebar-hidden-badge={thread.id}
                  className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-full bg-neutral-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--text-secondary)]"
                  title="Hidden from PDF canvas"
                >
                  <EyeOff className="h-2.5 w-2.5 shrink-0" />
                  Hidden
                </span>
              )}
              {isPending && (
                <span
                  data-sidebar-pending={thread.id}
                  className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-[var(--accent-soft)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--accent)]"
                >
                  <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin" />
                  Thinking
                </span>
              )}
              {isErrored && !isPending && (
                <span
                  data-sidebar-error={thread.id}
                  className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[9.5px] font-semibold text-amber-700 dark:text-amber-300"
                >
                  <AlertTriangle className="h-2.5 w-2.5" />
                  Retry
                </span>
              )}
              {isUnread && !isPending && (
                <span
                  data-sidebar-unread={thread.id}
                  className="h-2 w-2 shrink-0 rounded-full bg-[#0f766e] dark:bg-[#2dd4bf]"
                  title="Unread reply ready"
                />
              )}
            </div>

            <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-[var(--text-muted)]">
              <LinkCount end={{ kind: 'thread', id: thread.id }} />
              <MessageSquare className="h-2.5 w-2.5" />
              {thread.messages.length} · {formatRelativeDate(thread.updatedAt)}
            </span>
          </div>

          {thread.type === 'box' && threadHasBoxCropImage(thread) ? (
            <div className="mb-1.5 overflow-hidden rounded-md border border-[var(--border-subtle)] bg-white">
              <SidebarCropImg
                thread={thread}
                alt={`Cropped region on page ${thread.pageNumber}`}
                className="h-16 w-full object-contain"
              />
            </div>
          ) : (
            <p className="line-clamp-2 text-xs font-medium leading-snug text-[var(--text-primary)]">
              {thread.spot ? threadTitle(thread) : `“${threadTitle(thread, 'Text highlight')}”`}
            </p>
          )}

          <p data-sidebar-created className="mt-1 text-[10px] text-[var(--text-muted)]">
            {thread.spot ? `${PAGE_CHAT}, started` : 'Highlighted'} {formatMoment(thread.createdAt)}
          </p>
        </button>

        {lastNote && (
          <button
            type="button"
            data-sidebar-last-note
            onClick={() => onSelectThread(thread, { messageId: lastNote.id, isNote: true })}
            className={lineClass}
          >
            <span className="line-clamp-6 text-xs leading-relaxed break-words whitespace-pre-wrap text-[var(--text-primary)]">
              <span className="font-medium text-amber-800 dark:text-amber-300">My note: </span>
              {newestNote(thread, largeNotes)}
            </span>
          </button>
        )}
        <LastMessage
          message={thread.messages.at(-1)}
          onSelect={(messageId) => onSelectThread(thread, { messageId })}
        />

        {/* Footer Hide/Show & Delete Actions */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)]/60 px-2.5">
          <button
            type="button"
            data-sidebar-toggle-hide={thread.id}
            onClick={() => onToggleHideThread(thread.id)}
            title={
              thread.isHidden
                ? 'Show this highlight on the PDF page'
                : 'Hide this highlight from the PDF page'
            }
            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium transition-colors ${
              thread.isHidden
                ? 'bg-[var(--accent-soft)] text-[var(--accent)] hover:opacity-85'
                : 'text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
            }`}
          >
            {thread.isHidden ? (
              <>
                <Eye className="h-3 w-3" />
                <span>Show</span>
              </>
            ) : (
              <>
                <EyeOff className="h-3 w-3" />
                <span>Hide</span>
              </>
            )}
          </button>

          <DeleteButton onDelete={() => onDeleteThread(thread.id)} />
        </div>
      </div>
    </div>
  );
});
ThreadCard.displayName = 'ThreadCard';

/** The list itself, apart from the panel, so that a page turned in the book does not draw it again */
const Rows = React.memo<PanelProps & { rows: readonly Row[]; largeNotes: ReadonlyMap<string, BookNote> }>(
  ({ rows, threads, largeNotes, activeThreadId, requestStates, sideRequestStates, unreadThreadIds, onClose, onSelectThread, onSelectSideQuestion, onDeleteSideQuestion, onDeleteThread, onDeletePlain, onToggleHideThread, onOpenNote }) =>
    rows.map((row) => {
      if (row.book) {
        const { book } = row;
        if (book.board) {
          const { threadId } = book.board;
          return <BoardRow key={book.id} board={book} thread={threads.find((t) => t.id === threadId)} onSelect={() => onOpenNote(book)} />;
        }
        return <NoteRow key={book.id} large={book} onSelect={() => onOpenNote(book)} />;
      }
      if (row.note) {
        const { note, thread } = row;
        return (
          <NoteRow
            key={note.id}
            note={note}
            thread={thread}
            large={largeNotes.get(note.id)}
            onSelect={() => onSelectThread(thread, { messageId: note.id, isNote: true })}
            onOpenLarge={() => {
              if (window.innerWidth < 1100) onClose();
              openThreadNote(thread, note);
            }}
          />
        );
      }
      if (row.question) {
        const { question } = row;
        return (
          <SideRow
            key={question.id}
            question={question}
            indent={Math.min(row.visualDepth, 4) * 14}
            status={sideRequestStates[question.id]?.status}
            onSelect={(messageId) => onSelectSideQuestion(question, messageId)}
            onDelete={() => onDeleteSideQuestion(question.id)}
          />
        );
      }
      const { thread, depth, color, visualDepth } = row;
      if (thread.plain) {
        return (
          <PlainRow
            key={thread.id}
            thread={thread}
            noteText={newestNote(thread, largeNotes)}
            indent={Math.min(visualDepth, 4) * 14}
            onSelect={() => onSelectThread(thread)}
            onDelete={() => onDeletePlain(thread.id)}
            onToggleHide={() => onToggleHideThread(thread.id)}
          />
        );
      }
      return (
        <ThreadCard
          key={thread.id}
          thread={thread}
          depth={depth}
          color={color}
          visualDepth={visualDepth}
          largeNotes={largeNotes}
          isActive={thread.id === activeThreadId}
          isUnread={unreadThreadIds.has(thread.id)}
          request={requestStates[thread.id]}
          onSelectThread={onSelectThread}
          onDeleteThread={onDeleteThread}
          onToggleHideThread={onToggleHideThread}
        />
      );
    })
);
Rows.displayName = 'Rows';

export const ThreadsSidebar: React.FC<ThreadsSidebarProps> = ({
  isOpen,
  colorNames,
  threads,
  sideQuestions,
  sideRequestStates,
  onSelectSideQuestion,
  onDeleteSideQuestion,
  hierarchyMap,
  requestStates,
  unreadThreadIds,
  currentPage,
  activeThreadId,
  onClose,
  onSelectThread,
  onDeleteThread,
  onDeletePlain,
  onToggleHideThread,
  bookNotes,
  notesOnPage,
  onOpenNote,
}) => {
  const isFull = useFullPanel() === 'threads';
  useScreenSign('threads-list', isOpen);
  const allNotes = useBookNotes();
  const boards = useBoards();
  const largeNotes = useMemo(() => new Map(allNotes.map((n) => [n.id, n])), [allNotes]);
  const [pageOnly, setPageOnly] = useState(false);
  const [kind, setKind] = useState<Kind>('all');
  /** Within Highlights: only this colour */
  const [onlyColor, setOnlyColor] = useState<string | null>(null);
  const [holding, setHolding] = useState<Holds>('any');
  const [query, setQuery] = useState('');

  const inScope = useMemo(
    () => (pageOnly ? threads.filter((t) => t.pageNumber === currentPage) : threads),
    [threads, pageOnly, currentPage]
  );
  const pageCount = useMemo(
    () => threads.filter((t) => t.pageNumber === currentPage).length,
    [threads, currentPage]
  );
  const sidesInScope = useMemo(
    () => (pageOnly ? sideQuestions.filter((sq) => sq.pageNumber === currentPage) : sideQuestions),
    [sideQuestions, pageOnly, currentPage]
  );
  const sidePageCount = useMemo(
    () => sideQuestions.filter((sq) => sq.pageNumber === currentPage).length,
    [sideQuestions, currentPage]
  );
  const notesInScope = useMemo(
    () => (pageOnly ? bookNotes.filter((n) => notesOnPage.has(n.id)) : bookNotes),
    [bookNotes, notesOnPage, pageOnly]
  );
  const counts = useMemo(() => {
    const count = (id: Kind) => inScope.filter((t) => isKind(t, id)).length;
    return { all: inScope.length + sidesInScope.length + notesInScope.length, chats: count('chats') + sidesInScope.length, notes: inScope.reduce((sum, t) => sum + liveNotes(t).length, notesInScope.length), plain: count('plain'), hidden: count('hidden') };
  }, [inScope, sidesInScope, notesInScope]);
  const effectiveKind = kind === 'hidden' && counts.hidden === 0 ? 'all' : kind;
  const holdCounts = useMemo(() => {
    const all = [...inScope.flatMap((t) => liveNotes(t).map((n) => largeNotes.get(n.id))), ...notesInScope];
    const count = (what: Holds) => all.filter((n) => holds(n, what, boards)).length;
    return { pictures: count('pictures'), boards: count('boards') };
  }, [inScope, notesInScope, largeNotes, boards]);
  const wanted = effectiveKind === 'notes' ? holding : 'any';
  /** The colours in use, in the order of the palette */
  const colors = useMemo(() => {
    const uses = new Map<string, number>();
    for (const { plain } of inScope) if (plain) uses.set(plain.color, (uses.get(plain.color) ?? 0) + 1);
    const place = (color: string) => PLAIN_COLORS.findIndex(([, hex]) => hex === color);
    return [...uses].sort(([a], [b]) => place(a) - place(b));
  }, [inScope]);
  const wantedColor = effectiveKind === 'plain' && colors.some(([color]) => color === onlyColor) ? onlyColor : null;

  const orderedItems = useMemo<Row[]>(() => {
    const q = query.trim().toLowerCase();
    const has = (text: string) => text.toLowerCase().includes(q);
    const noteHas = (note: ThreadNote) => {
      const large = largeNotes.get(note.id);
      return has(note.text) || Boolean(large && has(noteSearchWords(large)));
    };
    const inMessages = (messages: ChatMessage[]) =>
      messages.some((m) => has(m.text) || has(stripMarkdownForSearch(m.text)));
    const visible = inScope
      .filter((t) => isKind(t, effectiveKind) && (!wantedColor || t.plain?.color === wantedColor))
      .filter((t) => !q || has(t.selectedText) || liveNotes(t).some(noteHas) || inMessages(t.messages));
    const sides =
      effectiveKind === 'all' || effectiveKind === 'chats'
        ? sidesInScope.filter((sq) => !q || has(getEffectiveSideQuestionExcerpt(sq)) || inMessages(sq.messages))
        : [];
    const shownThreads = new Set(visible.map((t) => t.id));
    const shownSides = new Set(sides.map((sq) => sq.id));

    // What was made inside an answer or a note is listed under the chat that holds it. A chat that the filter
    // leaves out still keeps the place, but is not shown itself.
    const threadsById = new Map(threads.map((t) => [t.id, t]));
    const sidesById = new Map(sideQuestions.map((sq) => [sq.id, sq]));
    const holders = new Map<string, HighlightThread>();
    const under = new Map<string, { sides: SideQuestionThread[]; marks: HighlightThread[] }>();
    const heldBy = (id: string) => {
      if (!under.has(id)) under.set(id, { sides: [], marks: [] });
      return under.get(id)!;
    };
    /** Makes sure every chat between this one and the page highlight is reached. */
    const holdSide = (id: string | undefined, threadId: string) => {
      const seen = new Set<string>();
      let side = id ? sidesById.get(id) : undefined;
      while (side && !seen.has(side.id)) {
        seen.add(side.id);
        const above = side.parentSideQuestionId ? sidesById.get(side.parentSideQuestionId) : undefined;
        const holder = heldBy(above?.id ?? threadId);
        if (!holder.sides.includes(side)) holder.sides.push(side);
        side = above;
      }
    };
    const roots: HighlightThread[] = [];
    for (const t of visible) {
      const parent = t.replyAnchor && threadsById.get(t.replyAnchor.threadId);
      if (!parent || parent.id === t.id) {
        roots.push(t);
        continue;
      }
      if (!shownThreads.has(parent.id)) holders.set(parent.id, parent);
      const sideId = t.replyAnchor?.sideQuestionId;
      const inSide = sideId && sidesById.has(sideId);
      if (inSide) holdSide(sideId, parent.id);
      heldBy(inSide ? sideId : parent.id).marks.push(t);
    }
    for (const sq of sides) {
      const parent = threadsById.get(sq.parentThreadId);
      if (!parent) continue;
      if (!shownThreads.has(parent.id)) holders.set(parent.id, parent);
      holdSide(sq.id, parent.id);
    }

    // Notes that are not on a highlight come first on their page
    const books = effectiveKind === 'all' || effectiveKind === 'notes'
      ? notesInScope.filter((n) => holds(n, wanted, boards)).filter((n) => !q || has(noteText(n)) || has(n.topic ?? '') || has(noteSearchWords(n))).map((book) => ({ book }))
      : [];
    const rows: Row[] = [];
    let placed = 0;
    const placeBooks = (page: number) => {
      while (placed < books.length && books[placed].book.page <= page) rows.push(books[placed++]);
    };
    for (const item of buildSidebarHierarchyList([...roots, ...holders.values()], hierarchyMap)) {
      placeBooks(item.thread.pageNumber);
      const listed = shownThreads.has(item.thread.id);
      if (listed) rows.push(item);
      const visited = new Set<string>();
      const addUnder = (id: string, visualDepth: number) => {
        if (visited.has(id)) return;
        visited.add(id);
        const held = under.get(id);
        if (!held) return;
        for (const thread of held.marks) rows.push({ ...item, thread, visualDepth });
        for (const question of [...held.sides].sort((a, b) => a.createdAt - b.createdAt)) {
          const shown = shownSides.has(question.id);
          if (shown) rows.push({ question, visualDepth });
          addUnder(question.id, shown ? visualDepth + 1 : visualDepth);
        }
      };
      addUnder(item.thread.id, listed ? item.visualDepth + 1 : item.visualDepth);
    }
    placeBooks(Infinity);
    if (effectiveKind !== 'notes') return rows;
    return rows.flatMap<Row>((row) =>
      row.book
        ? [row]
        : 'thread' in row
        ? liveNotes(row.thread)
            .filter((note) => holds(largeNotes.get(note.id), wanted, boards))
            .filter((note) => !q || noteHas(note) || has(row.thread.selectedText))
            .map((note) => ({ note, thread: row.thread }))
        : []
    );
  }, [inScope, sidesInScope, notesInScope, threads, sideQuestions, effectiveKind, wanted, wantedColor, query, hierarchyMap, largeNotes, boards]);

  if (!isOpen) return null;

  return (
    <>
      {/* Mobile backdrop */}
      <div
        className="fixed inset-0 z-20 bg-black/30 md:hidden"
        onClick={onClose}
        aria-hidden="true"
      />

      <aside
        id="saved-threads-sidebar"
        aria-label="Saved Threads"
        data-threads-sidebar
        className={`fixed inset-y-0 left-0 z-30 flex w-[310px] max-w-[86vw] flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl md:static md:z-auto md:w-[300px] md:shrink-0 md:shadow-none ${isFull ? 'panel-full' : ''}`}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Threads and highlights</h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              {threads.length + sideQuestions.length + bookNotes.length} saved in this PDF
            </p>
          </div>
          <FullButton panel="threads" className="ml-auto" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sidebar"
            className="grid size-9 place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="full-fit space-y-2 border-b border-[var(--border-subtle)] px-3 py-2.5">
          <Switch
            label="Where"
            options={[
              { id: 'page', label: `This page (${pageCount + sidePageCount + notesOnPage.size})` },
              { id: 'book', label: `Whole book (${threads.length + sideQuestions.length + bookNotes.length})` },
            ]}
            value={pageOnly ? 'page' : 'book'}
            onChange={(id) => setPageOnly(id === 'page')}
          />
          <Switch
            label="Kind"
            options={[
              { id: 'all', label: 'All', count: counts.all },
              { id: 'chats', label: 'AI chats', count: counts.chats },
              { id: 'notes', label: 'Notes', count: counts.notes },
              { id: 'plain', label: 'Highlights', count: counts.plain },
              ...(counts.hidden > 0 ? [{ id: 'hidden' as const, label: 'Hidden', count: counts.hidden }] : []),
            ]}
            value={effectiveKind}
            onChange={setKind}
          />
          {effectiveKind === 'plain' && (colors.length > 1 || wantedColor) && (
            <div role="group" aria-label="Colour" className="flex flex-wrap gap-1">
              {colors.map(([color, uses]) => (
                <button key={color} type="button" data-threads-color={color} aria-pressed={wantedColor === color}
                  onClick={() => setOnlyColor(wantedColor === color ? null : color)}
                  className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2 text-[11px] font-medium text-[var(--text-primary)] ${
                    wantedColor === color ? 'border-[var(--accent)] ring-1 ring-[var(--accent)]' : 'border-[var(--border-subtle)]'
                  }`}>
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: color }} />
                  {colorName(color, colorNames)}
                  <span className="font-mono-code text-[10px] opacity-75">{uses}</span>
                </button>
              ))}
            </div>
          )}
          {effectiveKind === 'notes' && (
            <Switch
              label="Notes with"
              options={[
                { id: 'any', label: 'All notes', count: counts.notes },
                { id: 'pictures', label: 'With pictures', count: holdCounts.pictures },
                { id: 'boards', label: 'With whiteboards', count: holdCounts.boards },
              ]}
              value={holding}
              onChange={setHolding}
            />
          )}

          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter highlights, replies or notes…"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] py-1.5 pr-2.5 pl-8 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
        </div>

        {/* Thread Cards grouped hierarchically under parents per page */}
        <div className="full-fit flex-1 space-y-2 overflow-y-auto p-2.5">
          {orderedItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-8 text-center">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                {`${query.trim() ? 'Nothing found' : wanted === 'any' ? EMPTY[effectiveKind] : HOLDS_EMPTY[wanted]}${pageOnly ? ` on page ${currentPage}` : ''}`}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                Select words, then tap Ask AI for a chat, or Highlight to only mark them.
              </p>
            </div>
          ) : (
            <Rows
              rows={orderedItems}
              threads={threads}
              largeNotes={largeNotes}
              activeThreadId={activeThreadId}
              requestStates={requestStates}
              sideRequestStates={sideRequestStates}
              unreadThreadIds={unreadThreadIds}
              onClose={onClose}
              onSelectThread={onSelectThread}
              onSelectSideQuestion={onSelectSideQuestion}
              onDeleteSideQuestion={onDeleteSideQuestion}
              onDeleteThread={onDeleteThread}
              onDeletePlain={onDeletePlain}
              onToggleHideThread={onToggleHideThread}
              onOpenNote={onOpenNote}
            />
          )}
        </div>
      </aside>
    </>
  );
};

const SidebarCropImg: React.FC<{ thread: HighlightThread; alt: string; className?: string }> = ({
  thread,
  alt,
  className,
}) => {
  const url = useThreadCropUrl(thread);
  return url ? <img src={url} alt={alt} className={className} /> : null;
};
