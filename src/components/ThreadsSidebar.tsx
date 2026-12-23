import React, { useMemo, useState } from 'react';
import { threadHasBoxCropImage } from '../lib/storageManager';
import { useThreadCropUrl } from '../lib/useThreadCropUrl';
import {
  AlertTriangle,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  NotebookPen,
  Quote,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  buildSidebarHierarchyList,
  type HighlightHierarchyNode,
} from '../lib/hierarchy';
import { liveNotes } from '../lib/notes';
import { formatUserMessagePreview } from '../lib/presets';
import { cleanPdfExcerptPreview } from '../lib/textCleanup';
import { formatMoment } from '../lib/time';
import type { HighlightThread, ThreadRequestState } from '../types';

interface ThreadsSidebarProps {
  isOpen: boolean;
  threads: HighlightThread[];
  hierarchyMap: Map<string, HighlightHierarchyNode>;
  requestStates: Record<string, ThreadRequestState>;
  unreadThreadIds: ReadonlySet<string>;
  currentPage: number;
  activeThreadId: string | null;
  onClose: () => void;
  onSelectThread: (thread: HighlightThread) => void;
  onDeleteThread: (threadId: string) => void;
  onToggleHideThread: (threadId: string) => void;
}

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

export const ThreadsSidebar: React.FC<ThreadsSidebarProps> = ({
  isOpen,
  threads,
  hierarchyMap,
  requestStates,
  unreadThreadIds,
  currentPage,
  activeThreadId,
  onClose,
  onSelectThread,
  onDeleteThread,
  onToggleHideThread,
}) => {
  const [filterScope, setFilterScope] = useState<'page' | 'all' | 'notes' | 'hidden'>('all');
  const [query, setQuery] = useState('');
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const pageCount = useMemo(
    () => threads.filter((t) => t.pageNumber === currentPage).length,
    [threads, currentPage]
  );

  const hiddenCount = useMemo(
    () => threads.filter((t) => Boolean(t.isHidden)).length,
    [threads]
  );

  const notedCount = useMemo(() => threads.filter((t) => liveNotes(t).length > 0).length, [threads]);

  const effectiveScope =
    (filterScope === 'hidden' && hiddenCount === 0) || (filterScope === 'notes' && notedCount === 0)
      ? 'all'
      : filterScope;

  const orderedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const visible = threads
      .filter((t) => {
        if (effectiveScope === 'page') return t.pageNumber === currentPage;
        if (effectiveScope === 'hidden') return Boolean(t.isHidden);
        if (effectiveScope === 'notes') return liveNotes(t).length > 0;
        return true;
      })
      .filter((t) => {
        if (!q) return true;
        if (t.selectedText.toLowerCase().includes(q)) return true;
        if (liveNotes(t).some((n) => n.text.toLowerCase().includes(q))) return true;
        return t.messages.some((m) => m.text.toLowerCase().includes(q));
      });
    return buildSidebarHierarchyList(visible, hierarchyMap);
  }, [threads, effectiveScope, currentPage, query, hierarchyMap]);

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
        className="fixed inset-y-0 left-0 z-30 flex w-[310px] max-w-[86vw] flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl md:static md:z-auto md:w-[300px] md:shrink-0 md:shadow-none"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3.5 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">Saved Threads</h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              {threads.length} saved in this PDF
              {hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sidebar"
            className="rounded-md p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Filter toggle: This Page vs All Pages (+ Hidden filter when any highlights are hidden) */}
        <div className="space-y-2 border-b border-[var(--border-subtle)] px-3 py-2.5">
          <div
            className="grid auto-cols-fr grid-flow-col rounded-lg bg-[var(--bg-subtle)] p-0.5 text-xs"
          >
            <button
              type="button"
              id="sidebar-filter-page"
              onClick={() => setFilterScope('page')}
              className={`rounded-md py-1.5 font-medium transition-colors ${
                effectiveScope === 'page'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              Page ({pageCount})
            </button>
            <button
              type="button"
              id="sidebar-filter-all"
              onClick={() => setFilterScope('all')}
              className={`rounded-md py-1.5 font-medium transition-colors ${
                effectiveScope === 'all'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              All ({threads.length})
            </button>
            {notedCount > 0 && (
              <button
                type="button"
                id="sidebar-filter-notes"
                onClick={() => setFilterScope('notes')}
                title="Highlights with my notes"
                aria-label={`Highlights with my notes (${notedCount})`}
                className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition-colors ${
                  effectiveScope === 'notes'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <NotebookPen className="h-3 w-3 shrink-0" />
                <span>{notedCount}</span>
              </button>
            )}
            {hiddenCount > 0 && (
              <button
                type="button"
                id="sidebar-filter-hidden"
                onClick={() => setFilterScope('hidden')}
                className={`inline-flex items-center justify-center gap-1 rounded-md py-1.5 font-medium transition-colors ${
                  effectiveScope === 'hidden'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                <EyeOff className="h-3 w-3 shrink-0" />
                <span>{hiddenCount}</span>
              </button>
            )}
          </div>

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
        <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
          {orderedItems.length === 0 ? (
            <div className="rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-8 text-center">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                {effectiveScope === 'page'
                  ? `No saved threads on Page ${currentPage}`
                  : effectiveScope === 'hidden'
                    ? 'No hidden highlights'
                    : 'No saved threads yet'}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                Highlight text or drag a box around a diagram to start a persistent Gemini thread.
              </p>
            </div>
          ) : (
            orderedItems.map(({ thread, depth, color, visualDepth }) => {
              const isActive = thread.id === activeThreadId;
              const lastMsg = thread.messages[thread.messages.length - 1];
              const lastNote = liveNotes(thread).at(-1);
              const isConfirming = confirmId === thread.id;
              const reqState = requestStates[thread.id];
              const isPending = reqState?.status === 'pending';
              const isErrored = reqState?.status === 'error';
              const isUnread = unreadThreadIds.has(thread.id);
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
                    className={`group rounded-xl border transition-colors ${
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
                      className="block w-full p-2.5 text-left"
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
                          “{cleanPdfExcerptPreview(thread.selectedText) || 'Text highlight'}”
                        </p>
                      )}

                      <p data-sidebar-created className="mt-1 text-[10px] text-[var(--text-muted)]">
                        Highlighted {formatMoment(thread.createdAt)}
                      </p>

                      {lastNote && (
                        <p className="mt-1 line-clamp-2 text-[11px] text-[var(--text-secondary)]">
                          <span className="font-medium text-amber-800 dark:text-amber-300">My note: </span>
                          {lastNote.text}
                        </p>
                      )}

                      {lastMsg && (
                        <p className="mt-1 line-clamp-1 text-[11px] text-[var(--text-secondary)]">
                          <span className="font-medium">
                            {lastMsg.role === 'user' ? 'You: ' : 'Gemini: '}
                          </span>
                          {lastMsg.role === 'user'
                            ? formatUserMessagePreview(lastMsg)
                            : lastMsg.text.replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim()}
                        </p>
                      )}
                    </button>

                    {/* Footer Hide/Show & Delete Actions */}
                    <div className="flex items-center justify-between border-t border-[var(--border-subtle)]/60 px-2.5 py-1">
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

                      {isConfirming ? (
                        <div className="flex items-center gap-2 text-[11px]">
                          <span className="text-red-600 dark:text-red-400">Delete?</span>
                          <button
                            type="button"
                            onClick={() => setConfirmId(null)}
                            className="text-[var(--text-secondary)] hover:underline"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmId(null);
                              onDeleteThread(thread.id);
                            }}
                            className="font-semibold text-red-600 hover:underline dark:text-red-400"
                          >
                            Confirm
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmId(thread.id)}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] opacity-80 transition-colors hover:bg-red-500/10 hover:text-red-600 hover:opacity-100 dark:hover:text-red-400"
                        >
                          <Trash2 className="h-2.5 w-2.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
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
