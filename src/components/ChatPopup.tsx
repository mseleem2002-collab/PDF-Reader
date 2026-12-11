import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ExternalLink,
  Globe,
  GripHorizontal,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  PanelRight,
  PictureInPicture2,
  Quote,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import {
  getDepthColorToken,
  sortOverlappingThreadsForSwitcher,
  type HighlightHierarchyNode,
} from '../lib/hierarchy';
import { getActiveModelId } from '../lib/settings';
import type {
  AppSettings,
  HighlightThread,
  ThreadContextSnapshot,
  ThreadRequestState,
} from '../types';
import type { AnchorBox } from './PdfPage';

const STARTER_CHIPS = [
  'Explain simply',
  'Why does this happen?',
  'Exam traps?',
];

const POPUP_WIDTH = 420;
const POPUP_HEIGHT = 540;
const VIEWPORT_PAD = 12;
const TOP_SAFE_PAD = 64;

interface ChatPopupProps {
  thread: HighlightThread;
  overlappingThreads?: HighlightThread[];
  hierarchyMap: Map<string, HighlightHierarchyNode>;
  requestState: ThreadRequestState | null;
  contextPreview: ThreadContextSnapshot | null;
  anchor: AnchorBox | null;
  settings: AppSettings;
  isDocked: boolean;
  onToggleDock: () => void;
  onSwitchThread?: (threadId: string) => void;
  onClose: () => void;
  onDeleteThread: (threadId: string) => void;
  onSendMessage: (threadId: string, text: string, useWebSearch: boolean) => void;
  onCancelRequest: (threadId: string) => void;
  onDismissError: (threadId: string) => void;
  onQuickSwitchModel: (modelId: string) => void;
  onOpenSettings: () => void;
}

function clampPosition(x: number, y: number, width: number, height: number) {
  const maxX = Math.max(VIEWPORT_PAD, window.innerWidth - width - VIEWPORT_PAD);
  const maxY = Math.max(TOP_SAFE_PAD, window.innerHeight - height - VIEWPORT_PAD);
  return {
    x: Math.max(VIEWPORT_PAD, Math.min(maxX, x)),
    y: Math.max(TOP_SAFE_PAD, Math.min(maxY, y)),
  };
}

function computeAnchoredPosition(anchor: AnchorBox | null, width: number, height: number) {
  if (!anchor) {
    return clampPosition(
      window.innerWidth - width - 24,
      TOP_SAFE_PAD + 8,
      width,
      height
    );
  }

  const gap = 14;
  // Prefer placing to the right of the highlight if room exists
  if (anchor.right + gap + width + VIEWPORT_PAD <= window.innerWidth) {
    return clampPosition(anchor.right + gap, anchor.top - 12, width, height);
  }
  // Otherwise try placing to the left of the highlight
  if (anchor.left - gap - width >= VIEWPORT_PAD) {
    return clampPosition(anchor.left - gap - width, anchor.top - 12, width, height);
  }
  // Otherwise place below or above the highlight, nudged toward the right side so reading flow stays open
  const preferredX = Math.min(
    window.innerWidth - width - 20,
    Math.max(VIEWPORT_PAD, anchor.right - width)
  );
  if (anchor.bottom + gap + height + VIEWPORT_PAD <= window.innerHeight) {
    return clampPosition(preferredX, anchor.bottom + gap, width, height);
  }
  if (anchor.top - gap - height >= TOP_SAFE_PAD) {
    return clampPosition(preferredX, anchor.top - height - gap, width, height);
  }
  return clampPosition(preferredX, Math.max(TOP_SAFE_PAD, anchor.bottom + gap), width, height);
}

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

export const ChatPopup: React.FC<ChatPopupProps> = ({
  thread,
  overlappingThreads,
  hierarchyMap,
  requestState,
  contextPreview,
  anchor,
  settings,
  isDocked,
  onToggleDock,
  onSwitchThread,
  onClose,
  onDeleteThread,
  onSendMessage,
  onCancelRequest,
  onDismissError,
  onQuickSwitchModel,
  onOpenSettings,
}) => {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [inputText, setInputText] = useState('');
  const [useWebSearch, setUseWebSearch] = useState(false); // Strictly OFF by default
  const [isPreviewExpanded, setIsPreviewExpanded] = useState(true);
  const [isContextOpen, setIsContextOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const [pos, setPos] = useState(() => {
    const w = Math.min(POPUP_WIDTH, typeof window !== 'undefined' ? window.innerWidth - VIEWPORT_PAD * 2 : POPUP_WIDTH);
    const h = Math.min(POPUP_HEIGHT, typeof window !== 'undefined' ? window.innerHeight - VIEWPORT_PAD * 2 : POPUP_HEIGHT);
    return computeAnchoredPosition(anchor, w, h);
  });
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const activeModel = getActiveModelId(settings);
  const isSending = requestState?.status === 'pending';
  const errorState = requestState?.status === 'error' ? requestState : null;

  const threadNode = hierarchyMap.get(thread.id);
  const threadDepth = threadNode?.depth ?? 0;
  const threadColor = threadNode?.color ?? getDepthColorToken(threadDepth);

  const orderedOverlapping = useMemo(() => {
    if (!overlappingThreads || overlappingThreads.length < 2) return [];
    return sortOverlappingThreadsForSwitcher(overlappingThreads, hierarchyMap);
  }, [overlappingThreads, hierarchyMap]);

  // Responsive breakpoint listener
  useEffect(() => {
    const onResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile(mobile);
      if (!mobile) {
        const w = Math.min(POPUP_WIDTH, window.innerWidth - VIEWPORT_PAD * 2);
        const h = Math.min(POPUP_HEIGHT, window.innerHeight - VIEWPORT_PAD * 2);
        setPos((prev) => clampPosition(prev.x, prev.y, w, h));
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Re-anchor popup cleanly when sidebar scroll provides an updated anchor box
  useLayoutEffect(() => {
    if (!anchor) return;
    const w = Math.min(POPUP_WIDTH, window.innerWidth - VIEWPORT_PAD * 2);
    const h = Math.min(POPUP_HEIGHT, window.innerHeight - VIEWPORT_PAD * 2);
    const nextPos = computeAnchoredPosition(anchor, w, h);
    const id = requestAnimationFrame(() => setPos(nextPos));
    return () => cancelAnimationFrame(id);
  }, [anchor]);

  // Auto-scroll chat history to newest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [thread.messages.length, isSending]);

  // Focus textarea when opening an empty thread
  useEffect(() => {
    if (thread.messages.length === 0 && !isMobile) {
      textareaRef.current?.focus();
    }
  }, [thread.id, thread.messages.length, isMobile]);

  // Auto-resize textarea height
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(120, Math.max(40, el.scrollHeight))}px`;
  }, [inputText]);

  // Dragging handlers for desktop floating popup
  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isMobile || isDocked) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pos.x,
      origY: pos.y,
    };
  };

  const handleHeaderPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const w = Math.min(POPUP_WIDTH, window.innerWidth - VIEWPORT_PAD * 2);
    const h = Math.min(POPUP_HEIGHT, window.innerHeight - VIEWPORT_PAD * 2);
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setPos(clampPosition(dragRef.current.origX + dx, dragRef.current.origY + dy, w, h));
  };

  const handleHeaderPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    dragRef.current = null;
  };

  const submitPrompt = (promptText: string, webSearchFlag = useWebSearch) => {
    const trimmed = promptText.trim();
    if (!trimmed || isSending) return;

    setInputText('');
    // Dispatch directly to the app-level background AI queue (never cancelled if popup closes)
    onSendMessage(thread.id, trimmed, webSearchFlag);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submitPrompt(inputText, useWebSearch);
    }
  };

  const popupWidth = Math.min(POPUP_WIDTH, typeof window !== 'undefined' ? window.innerWidth - VIEWPORT_PAD * 2 : POPUP_WIDTH);
  const popupHeight = Math.min(POPUP_HEIGHT, typeof window !== 'undefined' ? window.innerHeight - TOP_SAFE_PAD - VIEWPORT_PAD : POPUP_HEIGHT);

  const containerClasses = isMobile
    ? 'animate-sheet-in fixed inset-x-0 bottom-0 z-50 flex max-h-[82dvh] flex-col rounded-t-2xl border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] pb-[env(safe-area-inset-bottom,0px)] shadow-[var(--shadow-popup)]'
    : isDocked
      ? 'flex h-full w-[420px] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]'
      : 'animate-popup-in fixed z-50 flex flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-[var(--shadow-popup)]';

  const containerStyle: React.CSSProperties | undefined =
    !isMobile && !isDocked
      ? {
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          width: `${popupWidth}px`,
          height: `${popupHeight}px`,
        }
      : undefined;

  return (
    <>
      {/* Subtle mobile backdrop */}
      {isMobile && (
        <div
          className="fixed inset-0 z-40 bg-black/35 backdrop-blur-[1px]"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        id="gemini-chat-popup"
        aria-label="Gemini Study Chat"
        className={containerClasses}
        style={containerStyle}
      >
        {/* Mobile grab handle */}
        {isMobile && (
          <div className="flex justify-center pt-2 pb-0.5">
            <div className="h-1 w-10 rounded-full bg-[var(--border-strong)]" />
          </div>
        )}

        {/* Header (Draggable on desktop floating mode) */}
        <div
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
          onPointerCancel={handleHeaderPointerUp}
          className={`flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5 select-none ${
            !isMobile && !isDocked ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            {!isMobile && !isDocked && (
              <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            )}
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent)]">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span
                  id="popup-level-badge"
                  data-highlight-depth={threadDepth}
                  data-highlight-color={threadColor.name}
                  title={`Highlight Level ${threadDepth} (${threadColor.name})`}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 font-mono-code text-[10px] font-semibold"
                  style={{
                    backgroundColor: threadColor.softBg,
                    color: threadColor.accent,
                  }}
                >
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: threadColor.accent }}
                  />
                  <span>L{threadDepth}</span>
                </span>
                <h2 className="shrink-0 text-xs font-semibold text-[var(--text-primary)]">
                  Page {thread.pageNumber} · {thread.type === 'box' ? 'Region Note' : 'Highlight'}
                </h2>
                <span className="truncate font-mono-code text-[10px] text-[var(--text-muted)]">
                  {activeModel}
                </span>
              </div>
              {(contextPreview ?? thread.contextSnapshot) && (
                <div className="mt-1 flex items-center">
                  <button
                    type="button"
                    id="popup-context-badge"
                    onClick={() => setIsContextOpen((v) => !v)}
                    title="Inspect detected topic and surrounding context sent to Gemini"
                    className={`inline-flex max-w-[265px] items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                      isContextOpen
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                    }`}
                  >
                    <Layers className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">
                      Context: {(contextPreview ?? thread.contextSnapshot)?.summaryBadge}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {!isMobile && (
              <button
                type="button"
                id="popup-dock-toggle-btn"
                onClick={onToggleDock}
                title={isDocked ? 'Switch to floating popup' : 'Dock as right side panel'}
                className="rounded-md p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              >
                {isDocked ? (
                  <PictureInPicture2 className="h-3.5 w-3.5" />
                ) : (
                  <PanelRight className="h-3.5 w-3.5" />
                )}
              </button>
            )}
            <button
              type="button"
              id="popup-delete-btn"
              onClick={() => setConfirmDelete((v) => !v)}
              title="Delete highlight and conversation"
              className="rounded-md p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              id="popup-close-btn"
              onClick={onClose}
              title="Close popup (background replies continue safely)"
              className="rounded-md p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Overlap Switcher Bar in strict hierarchy order (Level 0 › Level 1 › Level 2) */}
        {orderedOverlapping.length >= 2 && onSwitchThread && (
          <div
            id="popup-overlap-switcher"
            className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-1.5"
          >
            <span className="shrink-0 text-[10.5px] font-semibold text-[var(--text-muted)]">
              Overlapping ({orderedOverlapping.length}):
            </span>
            <div className="flex items-center gap-1">
              {orderedOverlapping.map((item, idx) => {
                const isCurrent = item.id === thread.id;
                const itemNode = hierarchyMap.get(item.id);
                const itemDepth = itemNode?.depth ?? 0;
                const itemColor = itemNode?.color ?? getDepthColorToken(itemDepth);
                const rawLabel =
                  item.type === 'box'
                    ? `Region p.${item.pageNumber}`
                    : item.selectedText || `Highlight p.${item.pageNumber}`;
                const label =
                  rawLabel.length > 22 ? `${rawLabel.slice(0, 22).trim()}…` : rawLabel;
                return (
                  <React.Fragment key={item.id}>
                    {idx > 0 && (
                      <ChevronRight className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-70" />
                    )}
                    <button
                      type="button"
                      data-overlap-chip={item.id}
                      data-highlight-depth={itemDepth}
                      data-highlight-color={itemColor.name}
                      aria-pressed={isCurrent}
                      onClick={() => onSwitchThread(item.id)}
                      title={`Level ${itemDepth} (${itemColor.name}): ${rawLabel}`}
                      className="inline-flex max-w-[175px] shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors"
                      style={
                        isCurrent
                          ? {
                              borderColor: itemColor.accent,
                              backgroundColor: itemColor.softBg,
                              color: itemColor.accent,
                            }
                          : {
                              borderColor: 'var(--border-subtle)',
                              backgroundColor: 'var(--bg-surface)',
                              color: 'var(--text-secondary)',
                            }
                      }
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: itemColor.accent }}
                      />
                      <span className="shrink-0 font-mono-code text-[9.5px] font-semibold opacity-80">
                        L{itemDepth}
                      </span>
                      <span className="truncate">{label}</span>
                      {item.messages.length > 0 && (
                        <span className="shrink-0 font-mono-code text-[10px] opacity-75">
                          ·{item.messages.length}
                        </span>
                      )}
                    </button>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        )}

        {/* Collapsible Context Inspector Preview */}
        {isContextOpen && (contextPreview ?? thread.contextSnapshot) && (() => {
          const snap = (contextPreview ?? thread.contextSnapshot)!;
          return (
            <div
              id="popup-context-inspector"
              className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-[11px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="font-semibold text-[var(--text-primary)]">Topic:</span>
                  <span className="truncate font-medium text-[var(--accent)]">{snap.topic}</span>
                  <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
                    {snap.topicSource === 'pinned'
                      ? 'Pinned'
                      : snap.topicSource === 'outline'
                        ? 'TOC'
                        : snap.topicSource === 'heading'
                          ? 'Heading'
                          : 'PDF'}
                  </span>
                </div>
                <span className="font-mono-code text-[10px] text-[var(--text-muted)]">
                  {snap.pageRangeLabel}
                </span>
              </div>

              {snap.usedFullPageFallback && (
                <p className="mt-1.5 rounded-md bg-amber-50 px-2 py-1 text-[10.5px] font-medium text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                  Sparse/scanned page detected (&lt;150 chars) — a downscaled full-page JPEG is
                  attached alongside your selection for lesson context.
                </p>
              )}

              <div className="mt-2">
                <p className="mb-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                  Immediate Surrounding Context
                </p>
                {snap.surroundingContext ? (
                  <div className="max-h-28 overflow-y-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                    {snap.surroundingContext}
                  </div>
                ) : (
                  <p className="italic text-[var(--text-muted)]">
                    No selectable text around this selection; Gemini uses the full-page/region image
                    and adjacent pages.
                  </p>
                )}
              </div>
            </div>
          );
        })()}

        {/* Inline Delete Confirmation Bar */}
        {confirmDelete && (
          <div className="flex items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-3.5 py-2 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-200">
            <span>Delete this highlight &amp; all messages?</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="rounded px-2 py-1 font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                id="popup-confirm-delete-btn"
                onClick={() => onDeleteThread(thread.id)}
                className="rounded bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700"
              >
                Delete
              </button>
            </div>
          </div>
        )}

        {/* Collapsible Highlight / Cropped Region Preview */}
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <button
            type="button"
            id="popup-preview-toggle"
            onClick={() => setIsPreviewExpanded((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2 text-left text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <span className="flex items-center gap-1.5">
              {thread.type === 'box' ? (
                <ImageIcon className="h-3.5 w-3.5" style={{ color: threadColor.accent }} />
              ) : (
                <Quote className="h-3.5 w-3.5" style={{ color: threadColor.accent }} />
              )}
              <span>
                {thread.type === 'box' ? 'Captured Region Preview' : 'Highlighted Excerpt'}
              </span>
            </span>
            {isPreviewExpanded ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {isPreviewExpanded && (
            <div className="px-3.5 pb-2.5">
              {thread.cropDataUrl && (
                <div className="group relative overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white">
                  <img
                    src={thread.cropDataUrl}
                    alt="Cropped PDF region"
                    className="max-h-36 w-full cursor-zoom-in object-contain"
                    onClick={() => setLightboxOpen(true)}
                  />
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    title="Expand cropped image"
                    className="absolute right-1.5 bottom-1.5 rounded bg-black/65 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100"
                  >
                    <Maximize2 className="h-3 w-3" />
                  </button>
                </div>
              )}
              {thread.selectedText && (
                <p
                  className="line-clamp-4 rounded-md border-l-2 bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--text-secondary)]"
                  style={{ borderLeftColor: threadColor.accent }}
                >
                  “{thread.selectedText}”
                </p>
              )}
            </div>
          )}
        </div>

        {/* Conversation Messages Area */}
        <div className="flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3.5">
          {thread.messages.length === 0 ? (
            <div className="flex flex-col items-start gap-3 py-2">
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                Ask anything about this{' '}
                {thread.type === 'box' ? 'diagram/region' : 'passage'}. Gemini receives this
                selection, its surrounding context, and{' '}
                {(contextPreview ?? thread.contextSnapshot)?.pageRangeLabel ??
                  `Page ${thread.pageNumber}`}{' '}
                lesson context.
              </p>
              <div className="flex flex-wrap gap-1.5">
                {STARTER_CHIPS.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    disabled={isSending}
                    onClick={() => submitPrompt(chip, useWebSearch)}
                    className="rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    {chip}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <>
              {thread.messages.map((msg) => (
                <div
                  key={msg.id}
                  data-message-role={msg.role}
                  className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  {msg.role === 'user' ? (
                    <div className="max-w-[88%] rounded-2xl rounded-br-sm bg-[#0f766e] px-3.5 py-2 text-[13.5px] leading-relaxed whitespace-pre-wrap text-white shadow-xs">
                      {msg.text}
                    </div>
                  ) : (
                    <div className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5">
                      <div className="chat-markdown">
                        <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.text}</ReactMarkdown>
                      </div>

                      {/* Grounding Sources (when Web / NICE Check returned links) */}
                      {msg.groundingSources && msg.groundingSources.length > 0 && (
                        <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2">
                          <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                            <Globe className="h-3 w-3" />
                            <span>Web / NICE Sources</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {msg.groundingSources.map((src, idx) => (
                              <a
                                key={`${msg.id}-src-${idx}`}
                                href={src.uri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex max-w-full items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] transition-colors hover:border-[var(--accent)]"
                              >
                                <span className="truncate">{src.title}</span>
                                <ExternalLink className="h-2.5 w-2.5 shrink-0" />
                              </a>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="mt-1.5 flex items-center justify-between text-[10px] text-[var(--text-muted)]">
                        <span className="font-mono-code">{msg.model || activeModel}</span>
                        <span>{formatTime(msg.timestamp)}</span>
                      </div>
                    </div>
                  )}
                </div>
              ))}

              {/* Subtle starter chips after messages if user wants quick follow-ups */}
              {!isSending && thread.messages.length < 4 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {STARTER_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() => submitPrompt(chip, useWebSearch)}
                      className="rounded-full border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      {chip}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}

          {isSending && (
            <div
              id="popup-pending-indicator"
              className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
                <span className="truncate">
                  Thinking with {requestState?.model || activeModel}… (safe to close)
                </span>
              </span>
              <button
                type="button"
                id="popup-stop-btn"
                onClick={() => onCancelRequest(thread.id)}
                className="flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
              >
                <Square className="h-2.5 w-2.5 fill-current" />
                Stop
              </button>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Inline Error / Rate-Limit Banner (persists on threadId so reopening offers one-tap Retry) */}
        {errorState && (
          <div
            id="popup-error-banner"
            role="alert"
            className="mx-3 mb-2 rounded-lg border border-amber-300/80 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-100"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <p className="leading-snug">{errorState.errorMessage}</p>
              </div>
              <button
                type="button"
                onClick={() => onDismissError(thread.id)}
                className="rounded p-0.5 opacity-70 hover:opacity-100"
                aria-label="Dismiss error"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {errorState.errorCode === 'missing_key' || errorState.errorCode === 'auth' ? (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                >
                  <Settings className="h-3 w-3" />
                  Open Settings
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    id="popup-retry-btn"
                    onClick={() =>
                      submitPrompt(
                        inputText.trim() || errorState.promptText,
                        errorState.useWebSearch
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md bg-amber-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-700"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Retry
                  </button>

                  {settings.availableModels.length > 1 && (
                    <select
                      aria-label="Quick switch Gemini model"
                      value={activeModel}
                      onChange={(e) => onQuickSwitchModel(e.target.value)}
                      className="rounded-md border border-amber-400/70 bg-white px-2 py-1 font-mono-code text-[11px] text-neutral-900 dark:border-amber-700 dark:bg-neutral-900 dark:text-neutral-100"
                    >
                      {settings.availableModels.map((m) => (
                        <option key={m.id} value={m.id}>
                          Switch: {m.id}
                        </option>
                      ))}
                    </select>
                  )}

                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="rounded-md px-2 py-1 text-[11px] font-medium underline underline-offset-2 hover:opacity-80"
                  >
                    Settings
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Input Composer Footer */}
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
          <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] transition-colors focus-within:border-[var(--accent)]">
            <textarea
              ref={textareaRef}
              id="chat-input-textarea"
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                thread.messages.length > 0
                  ? 'Ask a follow-up question…'
                  : 'Ask Gemini about this highlight…'
              }
              disabled={isSending}
              className="block max-h-[120px] w-full resize-none bg-transparent px-3 pt-2.5 pb-1.5 text-[13.5px] leading-snug text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-60"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              {/* Optional Web / NICE Check toggle (strictly OFF by default) */}
              <button
                type="button"
                id="web-nice-check-toggle"
                role="switch"
                aria-checked={useWebSearch}
                onClick={() => setUseWebSearch((v) => !v)}
                title="Optional Google Search grounding for UK/NICE guideline verification (OFF by default to protect Free Tier quota)"
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  useWebSearch
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Globe className="h-3 w-3" />
                <span>Web / NICE Check</span>
                <span className="text-[10px] opacity-80">{useWebSearch ? 'ON' : 'OFF'}</span>
              </button>

              <div className="flex items-center gap-2">
                <span className="hidden text-[10px] text-[var(--text-muted)] sm:inline">
                  Enter to send
                </span>
                <button
                  type="button"
                  id="chat-send-btn"
                  disabled={isSending || !inputText.trim()}
                  onClick={() => submitPrompt(inputText, useWebSearch)}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#0f766e] text-white transition-colors hover:bg-[#0d645d] disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label="Send message"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Optional Lightbox for Cropped Region Image */}
      {lightboxOpen && thread.cropDataUrl && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-[90vw] overflow-hidden rounded-xl bg-white p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setLightboxOpen(false)}
              className="absolute top-3 right-3 rounded-full bg-black/70 p-1.5 text-white hover:bg-black"
              aria-label="Close expanded preview"
            >
              <X className="h-4 w-4" />
            </button>
            <img
              src={thread.cropDataUrl}
              alt="Expanded cropped PDF region"
              className="max-h-[85vh] max-w-[85vw] object-contain"
            />
          </div>
        </div>
      )}
    </>
  );
};
