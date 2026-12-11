import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CornerDownRight,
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
  Zap,
} from 'lucide-react';
import { detectTouchDevice } from '../lib/device';
import {
  getDepthColorToken,
  sortOverlappingThreadsForSwitcher,
  type HighlightHierarchyNode,
} from '../lib/hierarchy';
import {
  getPresetById,
  MAX_PRESETS_PER_MESSAGE,
  QUESTION_PRESETS,
  type PresetId,
} from '../lib/presets';
import { getActiveModelId } from '../lib/settings';
import type {
  AppSettings,
  AutoSendMode,
  HighlightThread,
  SendMessageOptions,
  ThreadContextSnapshot,
  ThreadRequestState,
} from '../types';
import type { AnchorBox } from './PdfPage';

const POPUP_WIDTH = 432;
const POPUP_HEIGHT = 590;
const VIEWPORT_PAD = 12;
const TOP_SAFE_PAD = 64;

interface ReplyTextSelection {
  text: string;
  messageId: string;
  buttonX: number;
  buttonY: number;
}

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
  onSendMessage: (
    threadId: string,
    text: string,
    useWebSearch: boolean,
    options?: SendMessageOptions
  ) => void;
  onCancelRequest: (threadId: string) => void;
  onDismissError: (threadId: string) => void;
  onChangeAutoSendMode: (mode: AutoSendMode) => void;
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
  onChangeAutoSendMode,
  onQuickSwitchModel,
  onOpenSettings,
}) => {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(() => detectTouchDevice());
  const [inputText, setInputText] = useState('');
  const [selectedPresets, setSelectedPresets] = useState<PresetId[]>([]);
  const [presetCapHint, setPresetCapHint] = useState(false);
  const [quotedText, setQuotedText] = useState<string | null>(null);
  const [replySelection, setReplySelection] = useState<ReplyTextSelection | null>(null);
  const [useWebSearch, setUseWebSearch] = useState(false); // Strictly OFF by default
  const [isPreviewExpanded, setIsPreviewExpanded] = useState(true);
  const [isContextOpen, setIsContextOpen] = useState(false);
  const [isAutoSendMenuOpen, setIsAutoSendMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const [pos, setPos] = useState(() => {
    const w = Math.min(POPUP_WIDTH, typeof window !== 'undefined' ? window.innerWidth - VIEWPORT_PAD * 2 : POPUP_WIDTH);
    const h = Math.min(POPUP_HEIGHT, typeof window !== 'undefined' ? window.innerHeight - VIEWPORT_PAD * 2 : POPUP_HEIGHT);
    return computeAnchoredPosition(anchor, w, h);
  });
  const popupRef = useRef<HTMLElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const replySelectionRef = useRef<ReplyTextSelection | null>(null);
  const interactingWithQuoteRef = useRef(false);
  const replySelDebounceRef = useRef<number | null>(null);
  const capHintTimerRef = useRef<number | null>(null);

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

  // Track which preset IDs have already been used in this thread for subtle follow-up dimming
  const usedPresetIds = useMemo(() => {
    const used = new Set<string>();
    for (const msg of thread.messages) {
      if (msg.role === 'user' && msg.presets) {
        for (const p of msg.presets) used.add(p);
      }
    }
    return used;
  }, [thread.messages]);

  const updateReplySelection = useCallback((next: ReplyTextSelection | null) => {
    replySelectionRef.current = next;
    setReplySelection(next);
  }, []);

  // Keep touch / iPadOS detection responsive
  useEffect(() => {
    const mq =
      typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
    const syncTouch = () => setIsTouchDevice(detectTouchDevice());
    const onFirstTouch = () => setIsTouchDevice(true);
    mq?.addEventListener('change', syncTouch);
    window.addEventListener('touchstart', onFirstTouch, { passive: true, once: true });
    return () => {
      mq?.removeEventListener('change', syncTouch);
      window.removeEventListener('touchstart', onFirstTouch);
    };
  }, []);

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
    el.style.height = `${Math.min(120, Math.max(38, el.scrollHeight))}px`;
  }, [inputText]);

  // Cleanup hint timer on unmount
  useEffect(() => {
    return () => {
      if (capHintTimerRef.current !== null) window.clearTimeout(capHintTimerRef.current);
      if (replySelDebounceRef.current !== null) window.clearTimeout(replySelDebounceRef.current);
    };
  }, []);

  // Scoped selection listener strictly for assistant reply bubbles inside this chat popup
  const evaluateReplySelection = useCallback(() => {
    if (interactingWithQuoteRef.current) return;
    const msgContainer = messagesContainerRef.current;
    const popupEl = popupRef.current;
    if (!msgContainer || !popupEl) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      updateReplySelection(null);
      return;
    }

    const rawText = sel.toString().replace(/\s+/g, ' ').trim();
    if (!rawText) {
      updateReplySelection(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const toEl = (node: Node): HTMLElement | null =>
      node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;

    const startEl = toEl(range.startContainer);
    const endEl = toEl(range.endContainer);
    if (!startEl || !endEl) {
      updateReplySelection(null);
      return;
    }

    const startBubble = startEl.closest('[data-assistant-bubble]') as HTMLElement | null;
    const endBubble = endEl.closest('[data-assistant-bubble]') as HTMLElement | null;
    if (
      !startBubble ||
      !endBubble ||
      startBubble !== endBubble ||
      !msgContainer.contains(startBubble)
    ) {
      updateReplySelection(null);
      return;
    }

    const messageId = startBubble.getAttribute('data-assistant-bubble') ?? '';
    if (!messageId) {
      updateReplySelection(null);
      return;
    }

    const rangeRect = range.getBoundingClientRect();
    const popupRect = popupEl.getBoundingClientRect();
    const btnWidth = 132;
    const btnHeight = 32;

    // Clamp desktop floating pill strictly inside the popup bounds
    const rawRelX = rangeRect.left - popupRect.left + rangeRect.width / 2 - btnWidth / 2;
    const buttonX = Math.max(10, Math.min(popupRect.width - btnWidth - 10, rawRelX));
    const relTop = rangeRect.top - popupRect.top;
    const relBottom = rangeRect.bottom - popupRect.top;
    const preferAbove = relTop > 84;
    const rawRelY = preferAbove ? relTop - btnHeight - 8 : relBottom + 8;
    const buttonY = Math.max(48, Math.min(popupRect.height - 150, rawRelY));

    const cappedText = rawText.length > 600 ? `${rawText.slice(0, 600).trim()}…` : rawText;

    updateReplySelection({
      text: cappedText,
      messageId,
      buttonX,
      buttonY,
    });
  }, [updateReplySelection]);

  useEffect(() => {
    const onSelectionChange = () => {
      if (interactingWithQuoteRef.current) return;
      if (replySelDebounceRef.current !== null) {
        window.clearTimeout(replySelDebounceRef.current);
      }
      replySelDebounceRef.current = window.setTimeout(() => {
        replySelDebounceRef.current = null;
        evaluateReplySelection();
      }, 100);
    };
    const onPointerUp = () => {
      window.setTimeout(evaluateReplySelection, 20);
    };

    const msgContainer = messagesContainerRef.current;
    document.addEventListener('selectionchange', onSelectionChange);
    msgContainer?.addEventListener('mouseup', onPointerUp);
    msgContainer?.addEventListener('touchend', onPointerUp);
    return () => {
      if (replySelDebounceRef.current !== null) {
        window.clearTimeout(replySelDebounceRef.current);
        replySelDebounceRef.current = null;
      }
      document.removeEventListener('selectionchange', onSelectionChange);
      msgContainer?.removeEventListener('mouseup', onPointerUp);
      msgContainer?.removeEventListener('touchend', onPointerUp);
    };
  }, [evaluateReplySelection]);

  const confirmReplyQuote = useCallback(() => {
    const snap = replySelectionRef.current;
    if (!snap) return;
    replySelectionRef.current = null;
    setReplySelection(null);
    interactingWithQuoteRef.current = false;
    setQuotedText(snap.text);
    window.getSelection()?.removeAllRanges();
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 20);
  }, []);

  const dismissReplySelection = useCallback(() => {
    interactingWithQuoteRef.current = false;
    updateReplySelection(null);
    window.getSelection()?.removeAllRanges();
  }, [updateReplySelection]);

  const togglePreset = (presetId: PresetId) => {
    setSelectedPresets((prev) => {
      if (prev.includes(presetId)) {
        setPresetCapHint(false);
        return prev.filter((id) => id !== presetId);
      }
      // Auto (AI decides) is mutually exclusive with manual angle chips
      if (presetId === 'auto_decide') {
        setPresetCapHint(false);
        return ['auto_decide'];
      }
      const manualOnly = prev.filter((id) => id !== 'auto_decide');
      if (manualOnly.length >= MAX_PRESETS_PER_MESSAGE) {
        setPresetCapHint(true);
        if (capHintTimerRef.current !== null) window.clearTimeout(capHintTimerRef.current);
        capHintTimerRef.current = window.setTimeout(() => setPresetCapHint(false), 2800);
        return manualOnly;
      }
      setPresetCapHint(false);
      return [...manualOnly, presetId];
    });
  };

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

  const submitPrompt = (
    promptText: string,
    webSearchFlag = useWebSearch,
    options?: SendMessageOptions
  ) => {
    const trimmed = promptText.trim();
    const presetsToSend = (options?.presets ?? selectedPresets).slice(0, MAX_PRESETS_PER_MESSAGE);
    const quoteToSend =
      options && 'quotedText' in options
        ? options.quotedText?.trim() || undefined
        : quotedText?.trim() || undefined;

    if ((!trimmed && presetsToSend.length === 0) || isSending) return;

    setInputText('');
    setSelectedPresets([]);
    setPresetCapHint(false);
    setQuotedText(null);
    updateReplySelection(null);

    // Dispatch directly to the app-level background AI queue (never cancelled if popup closes)
    onSendMessage(thread.id, trimmed, webSearchFlag, {
      ...(presetsToSend.length > 0 ? { presets: presetsToSend } : {}),
      ...(quoteToSend ? { quotedText: quoteToSend } : {}),
    });
  };

  const handleQuickSimpler = (msgText: string) => {
    if (isSending) return;
    const plainSnippet = msgText.replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim();
    const compactQuote =
      plainSnippet.length > 140 ? `${plainSnippet.slice(0, 140).trim()}…` : plainSnippet;
    submitPrompt('Re-explain this in simpler, plain English.', useWebSearch, {
      presets: ['simplify_analogy'],
      quotedText: compactQuote || undefined,
    });
  };

  const canSend = !isSending && (inputText.trim().length > 0 || selectedPresets.length > 0);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (canSend) {
        submitPrompt(inputText, useWebSearch);
      }
    }
  };

  const popupWidth = Math.min(POPUP_WIDTH, typeof window !== 'undefined' ? window.innerWidth - VIEWPORT_PAD * 2 : POPUP_WIDTH);
  const popupHeight = Math.min(POPUP_HEIGHT, typeof window !== 'undefined' ? window.innerHeight - TOP_SAFE_PAD - VIEWPORT_PAD : POPUP_HEIGHT);

  const containerClasses = isMobile
    ? 'animate-sheet-in fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] pb-[env(safe-area-inset-bottom,0px)] shadow-[var(--shadow-popup)]'
    : isDocked
      ? 'relative flex h-full w-[432px] shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]'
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
        ref={popupRef}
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
            {/* Compact Auto-send on new highlight menu */}
            <div className="relative">
              <button
                type="button"
                id="popup-autosend-btn"
                data-autosend-mode={settings.autoSendOnNewHighlight}
                onClick={() => setIsAutoSendMenuOpen((v) => !v)}
                title={
                  settings.autoSendOnNewHighlight === 'off'
                    ? 'Auto-send on new highlight: Off (click to configure)'
                    : settings.autoSendOnNewHighlight === 'general_elaboration'
                      ? 'Auto-send on new highlight: General elaboration'
                      : 'Auto-send on new highlight: Auto (AI decides)'
                }
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-semibold transition-colors ${
                  settings.autoSendOnNewHighlight !== 'off'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/35'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Zap className="h-3 w-3 shrink-0" />
                {settings.autoSendOnNewHighlight !== 'off' && (
                  <span className="hidden sm:inline">
                    {settings.autoSendOnNewHighlight === 'auto_decide' ? 'Auto' : 'Gen'}
                  </span>
                )}
              </button>

              {isAutoSendMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setIsAutoSendMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div
                    id="popup-autosend-menu"
                    role="menu"
                    aria-label="Auto-send on new highlight"
                    className="animate-popup-in absolute top-full right-0 z-50 mt-1.5 w-56 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl"
                  >
                    <p className="px-2 py-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                      Auto-send on new highlight
                    </p>
                    {(
                      [
                        { id: 'off', label: 'Off', desc: 'Wait for Send' },
                        {
                          id: 'general_elaboration',
                          label: 'General elaboration',
                          desc: 'Full plain-English explain',
                        },
                        {
                          id: 'auto_decide',
                          label: 'Auto (AI decides)',
                          desc: 'AI picks 2–3 best angles',
                          sparkle: true,
                        },
                      ] as Array<{
                        id: AutoSendMode;
                        label: string;
                        desc: string;
                        sparkle?: boolean;
                      }>
                    ).map((opt) => {
                      const active = settings.autoSendOnNewHighlight === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="menuitemradio"
                          aria-checked={active}
                          data-popup-autosend-option={opt.id}
                          onClick={() => {
                            onChangeAutoSendMode(opt.id);
                            setIsAutoSendMenuOpen(false);
                          }}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                            active
                              ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                              : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1 text-[11.5px] font-medium">
                              {opt.sparkle && <Sparkles className="h-3 w-3 shrink-0" />}
                              <span>{opt.label}</span>
                            </div>
                            <p className="text-[10px] text-[var(--text-muted)]">{opt.desc}</p>
                          </div>
                          {active && <Check className="h-3.5 w-3.5 shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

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
        <div
          ref={messagesContainerRef}
          id="chat-messages-scroll"
          onScroll={() => {
            if (!isTouchDevice && replySelectionRef.current) {
              updateReplySelection(null);
            }
          }}
          className="flex-1 space-y-3.5 overflow-y-auto px-3.5 py-3.5"
        >
          {thread.messages.length === 0 ? (
            <div className="flex flex-col items-start gap-2 py-2">
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                Ask anything about this{' '}
                {thread.type === 'box' ? 'diagram/region' : 'passage'}. Gemini receives this
                selection, its surrounding context, and{' '}
                {(contextPreview ?? thread.contextSnapshot)?.pageRangeLabel ??
                  `Page ${thread.pageNumber}`}{' '}
                lesson context.
              </p>
              <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                Toggle 1–3 preset angles below, type your own question, or combine both.
              </p>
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
                    <div className="max-w-[90%] rounded-2xl rounded-br-sm bg-[#0f766e] px-3.5 py-2 text-[13.5px] leading-relaxed text-white shadow-xs">
                      {msg.quotedText && (
                        <div
                          data-user-quote="true"
                          className="mb-1.5 flex items-start gap-1.5 rounded-lg bg-black/20 px-2.5 py-1.5 text-[11.5px] leading-snug text-white/90"
                        >
                          <CornerDownRight className="mt-0.5 h-3 w-3 shrink-0 opacity-80" />
                          <span className="line-clamp-3 italic">“{msg.quotedText}”</span>
                        </div>
                      )}
                      {msg.presets && msg.presets.length > 0 && (
                        <div className="mb-1 flex flex-wrap gap-1">
                          {msg.presets.map((presetId) => {
                            const preset = getPresetById(presetId);
                            return (
                              <span
                                key={presetId}
                                data-user-preset-pill={presetId}
                                className="inline-flex items-center rounded-full bg-white/18 px-2 py-0.5 text-[11px] font-semibold text-white ring-1 ring-white/25"
                              >
                                {preset?.label ?? presetId}
                              </span>
                            );
                          })}
                        </div>
                      )}
                      {msg.text && <div className="whitespace-pre-wrap">{msg.text}</div>}
                    </div>
                  ) : (
                    <div
                      data-assistant-bubble={msg.id}
                      className="w-full rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5 select-text"
                    >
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

                      <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)] select-none">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate font-mono-code">
                            {msg.model || activeModel}
                          </span>
                          <span>·</span>
                          <span className="shrink-0">{formatTime(msg.timestamp)}</span>
                        </div>
                        <button
                          type="button"
                          data-simpler-btn={msg.id}
                          disabled={isSending}
                          onClick={() => handleQuickSimpler(msg.text)}
                          title="Re-explain this reply in simpler plain English"
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
                        >
                          <Sparkles className="h-2.5 w-2.5" />
                          <span>Simpler</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ))}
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

        {/* Desktop (fine pointer): Floating "Ask about this" pill clamped inside popup bounds */}
        {replySelection && !isTouchDevice && (
          <button
            id="chat-quote-floating-btn"
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              interactingWithQuoteRef.current = true;
              confirmReplyQuote();
            }}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              confirmReplyQuote();
            }}
            className="animate-popup-in absolute z-40 inline-flex items-center gap-1.5 rounded-full bg-[#0f766e] px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-[0_8px_22px_rgba(15,23,42,0.28)] ring-1 ring-white/20 transition-colors hover:bg-[#0d645d]"
            style={{
              left: `${replySelection.buttonX}px`,
              top: `${replySelection.buttonY}px`,
            }}
          >
            <Quote className="h-3 w-3" />
            <span>Ask about this</span>
          </button>
        )}

        {/* Touch / iPadOS: Docked "Ask about selected text" bar right above the composer */}
        {replySelection && isTouchDevice && (
          <div
            id="chat-quote-touch-bar"
            role="region"
            aria-label="Ask about selected reply text"
            onPointerDown={(e) => {
              e.stopPropagation();
              interactingWithQuoteRef.current = true;
            }}
            onPointerUp={() => {
              window.setTimeout(() => {
                interactingWithQuoteRef.current = false;
              }, 160);
            }}
            onPointerCancel={() => {
              interactingWithQuoteRef.current = false;
            }}
            className="animate-popup-in flex items-center gap-2 border-t border-[var(--accent)]/35 bg-[var(--accent-soft)] px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-semibold text-[var(--accent)]">
                Ask about selected text
              </p>
              <p
                id="chat-quote-touch-preview"
                className="truncate text-xs text-[var(--text-primary)]"
              >
                “{replySelection.text}”
              </p>
            </div>
            <button
              id="chat-quote-touch-btn"
              type="button"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                interactingWithQuoteRef.current = true;
                confirmReplyQuote();
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                confirmReplyQuote();
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-[11.5px] font-semibold text-white shadow-xs hover:bg-[#0d645d]"
            >
              <Quote className="h-3 w-3" />
              <span>Ask about this</span>
            </button>
            <button
              id="chat-quote-touch-dismiss"
              type="button"
              aria-label="Dismiss reply selection"
              onPointerDown={(e) => {
                e.preventDefault();
                e.stopPropagation();
                dismissReplySelection();
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                dismissReplySelection();
              }}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-black/5 dark:hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}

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
                        errorState.useWebSearch,
                        {
                          presets: errorState.presets,
                          quotedText: errorState.quotedText,
                        }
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

        {/* Multi-Select Presets + Pinned Quote Chip + Input Composer Footer */}
        <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 pt-2 pb-2.5">
          {/* Pinned Quote Chip (from selecting a part of Gemini's reply) */}
          {quotedText && (
            <div
              id="composer-quote-chip"
              className="mb-2 flex items-center gap-2 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-2.5 py-1.5 text-[11.5px]"
            >
              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <div className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
                <span className="font-semibold text-[var(--accent)]">Asking about:</span>{' '}
                <span className="italic">“{quotedText}”</span>
              </div>
              <button
                type="button"
                id="composer-quote-clear-btn"
                onClick={() => setQuotedText(null)}
                aria-label="Clear quoted text"
                className="shrink-0 rounded p-0.5 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Multi-Select Preset Question Shortcuts (Prepended General + Auto + 8 angle chips) */}
          <div id="preset-chips-bar" className="mb-2">
            {(selectedPresets.length > 0 || presetCapHint) && (
              <div className="mb-1 flex items-center justify-between gap-2 px-0.5 text-[10.5px]">
                <span
                  id="preset-selected-count"
                  className="font-semibold text-[var(--accent)]"
                >
                  {selectedPresets.includes('auto_decide')
                    ? 'Auto (AI decides) selected'
                    : `${selectedPresets.length}/${MAX_PRESETS_PER_MESSAGE} selected`}
                </span>
                {presetCapHint ? (
                  <span
                    id="preset-cap-hint"
                    className="font-medium text-amber-600 dark:text-amber-400"
                  >
                    Max {MAX_PRESETS_PER_MESSAGE} per message for full depth
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPresets([]);
                      setPresetCapHint(false);
                    }}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}

            <div className="flex flex-nowrap gap-1 overflow-x-auto pb-0.5 sm:flex-wrap sm:overflow-visible">
              {QUESTION_PRESETS.map((preset) => {
                const isSelected = selectedPresets.includes(preset.id);
                const wasUsed = usedPresetIds.has(preset.id);
                const isAuto = Boolean(preset.isAuto);
                return (
                  <button
                    key={preset.id}
                    type="button"
                    data-preset-chip={preset.id}
                    data-preset-used={wasUsed ? 'true' : undefined}
                    aria-pressed={isSelected}
                    disabled={isSending}
                    onClick={() => togglePreset(preset.id)}
                    title={
                      quotedText
                        ? `${preset.label}: ${preset.quoteInstruction}`
                        : `${preset.label}: ${preset.highlightInstruction}`
                    }
                    className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium transition-all disabled:opacity-45 ${
                      isSelected
                        ? 'border-[#0f766e] bg-[#0f766e] text-white shadow-xs'
                        : isAuto
                          ? wasUsed
                            ? 'border-[var(--accent)]/35 bg-[var(--accent-soft)]/60 text-[var(--accent)] opacity-70 hover:border-[var(--accent)] hover:opacity-100'
                            : 'border-[var(--accent)]/45 bg-[var(--accent-soft)] text-[var(--accent)] hover:border-[var(--accent)]'
                          : wasUsed
                            ? 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-muted)] opacity-60 hover:border-[var(--accent)] hover:text-[var(--text-primary)] hover:opacity-100'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)]'
                    }`}
                  >
                    {isAuto ? (
                      <Sparkles className="h-2.5 w-2.5 shrink-0" />
                    ) : (
                      isSelected && <Check className="h-2.5 w-2.5 shrink-0" />
                    )}
                    <span>{preset.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-strong)] bg-[var(--bg-subtle)] transition-colors focus-within:border-[var(--accent)]">
            <textarea
              ref={textareaRef}
              id="chat-input-textarea"
              rows={1}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                quotedText
                  ? 'Ask about this quote, or pick 1–3 presets above…'
                  : selectedPresets.length > 0
                    ? 'Add an optional custom question, or hit Send…'
                    : thread.messages.length > 0
                      ? 'Ask a follow-up question…'
                      : 'Ask Gemini about this highlight…'
              }
              disabled={isSending}
              className="block max-h-[120px] w-full resize-none bg-transparent px-3 pt-2 pb-1.5 text-[13.5px] leading-snug text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-60"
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
                  disabled={!canSend}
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
