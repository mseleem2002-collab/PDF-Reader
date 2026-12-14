import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Eye,
  EyeOff,
  GripHorizontal,
  Image as ImageIcon,
  Layers,
  List,
  Loader2,
  Maximize2,
  Minimize2,
  PanelRight,
  PictureInPicture2,
  Quote,
  RefreshCw,
  Settings,
  SlidersHorizontal,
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
import { formatUserMessagePreview, resolveCanonicalPresetId } from '../lib/presets';
import { getActiveModelId } from '../lib/settings';
import type {
  AppSettings,
  AutoSendMode,
  ChatMessage,
  HighlightThread,
  SendMessageOptions,
  StudyMode,
  ThreadContextSnapshot,
  ThreadRequestState,
} from '../types';
import { ChatComposer, type ChatComposerHandle } from './ChatComposer';
import { ChatMessageBubble } from './ChatMessageBubble';
import type { AnchorBox } from './PdfPage';

const POPUP_WIDTH = 440;
const POPUP_HEIGHT = 600;
const VIEWPORT_PAD = 12;
const TOP_SAFE_PAD = 64;
const MIN_SIDEBAR_WIDTH = 340;
const DEFAULT_SIDEBAR_WIDTH = 460;
const LEGACY_MODE_FILTER_KEY = '__legacy_unspecified__';

interface ReplyTextSelection {
  text: string;
  messageId: string;
  buttonX: number;
  buttonY: number;
}

interface ChatTurn {
  index: number;
  userMsg?: ChatMessage;
  modelMsg?: ChatMessage;
  anchorMessageId: string;
  summaryText: string;
  hasQuote: boolean;
}

function getMessageModeFilterKey(msg: ChatMessage): string {
  if (msg.modeId && msg.modeId.trim()) return msg.modeId.trim();
  if (msg.modeName && msg.modeName.trim()) return msg.modeName.trim();
  return LEGACY_MODE_FILTER_KEY;
}

function getMessageModelFilterKey(msg: ChatMessage): string {
  return (msg.modelUsed || msg.model || '').trim();
}

function buildChatTurns(messages: ChatMessage[]): ChatTurn[] {
  const turns: ChatTurn[] = [];
  let i = 0;
  while (i < messages.length) {
    const cur = messages[i];
    if (cur.role === 'user') {
      const next = messages[i + 1];
      if (next && next.role === 'model') {
        turns.push({
          index: turns.length + 1,
          userMsg: cur,
          modelMsg: next,
          anchorMessageId: cur.id,
          summaryText: formatUserMessagePreview(cur),
          hasQuote: Boolean(cur.quotedText?.trim() || next.quotedExcerpt?.trim()),
        });
        i += 2;
        continue;
      }
      turns.push({
        index: turns.length + 1,
        userMsg: cur,
        anchorMessageId: cur.id,
        summaryText: formatUserMessagePreview(cur),
        hasQuote: Boolean(cur.quotedText?.trim()),
      });
      i += 1;
      continue;
    }

    // Standalone assistant reply (e.g., user deleted the triggering prompt)
    const label =
      cur.addressedLabel?.trim() ||
      cur.text.replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80) ||
      'Assistant reply';
    turns.push({
      index: turns.length + 1,
      modelMsg: cur,
      anchorMessageId: cur.id,
      summaryText: label,
      hasQuote: Boolean(cur.quotedExcerpt?.trim()),
    });
    i += 1;
  }
  return turns;
}

interface ChatPopupProps {
  thread: HighlightThread;
  overlappingThreads?: HighlightThread[];
  hierarchyMap: Map<string, HighlightHierarchyNode>;
  requestState: ThreadRequestState | null;
  contextPreview: ThreadContextSnapshot | null;
  anchor: AnchorBox | null;
  settings: AppSettings;
  modes: StudyMode[];
  activeMode: StudyMode;
  isDocked: boolean;
  sidebarWidth: number;
  onChangeSidebarWidth: (width: number) => void;
  onToggleDock: () => void;
  onSwitchThread?: (threadId: string) => void;
  onClose: () => void;
  onDeleteThread: (threadId: string) => void;
  onToggleHideThread: (threadId: string) => void;
  onDeleteMessage: (threadId: string, messageId: string) => void;
  onSendMessage: (
    threadId: string,
    text: string,
    useWebSearch: boolean,
    options?: SendMessageOptions
  ) => void;
  onCancelRequest: (threadId: string) => void;
  onDismissError: (threadId: string) => void;
  onChangeAutoSendMode: (mode: AutoSendMode) => void;
  onSelectMode: (modeId: string) => void;
  onOpenModesManager: () => void;
  onToggleBriefMode: () => void;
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

function clampSidebarWidth(width: number): number {
  if (typeof window === 'undefined') return DEFAULT_SIDEBAR_WIDTH;
  const maxW = Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.6));
  return Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxW, Math.round(width)));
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
  if (anchor.right + gap + width + VIEWPORT_PAD <= window.innerWidth) {
    return clampPosition(anchor.right + gap, anchor.top - 12, width, height);
  }
  if (anchor.left - gap - width >= VIEWPORT_PAD) {
    return clampPosition(anchor.left - gap - width, anchor.top - 12, width, height);
  }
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

function isNarrowOrPortraitViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth < 768) return true;
  // Portrait iPad (~768–860px wide with height > width) uses full-height slide-over drawer
  return window.innerWidth < 900 && window.innerHeight > window.innerWidth;
}

export const ChatPopup: React.FC<ChatPopupProps> = ({
  thread,
  overlappingThreads,
  hierarchyMap,
  requestState,
  contextPreview,
  anchor,
  settings,
  modes,
  activeMode,
  isDocked,
  sidebarWidth,
  onChangeSidebarWidth,
  onToggleDock,
  onSwitchThread,
  onClose,
  onDeleteThread,
  onToggleHideThread,
  onDeleteMessage,
  onSendMessage,
  onCancelRequest,
  onDismissError,
  onChangeAutoSendMode,
  onSelectMode,
  onOpenModesManager,
  onToggleBriefMode,
  onQuickSwitchModel,
  onOpenSettings,
}) => {
  const [isSlideOverDrawer, setIsSlideOverDrawer] = useState(() => isNarrowOrPortraitViewport());
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(() => detectTouchDevice());
  const [quotedText, setQuotedText] = useState<string | null>(null);
  const [replySelection, setReplySelection] = useState<ReplyTextSelection | null>(null);
  // Highlighted Excerpt collapsed by default to maximize reading height
  const [isPreviewExpanded, setIsPreviewExpanded] = useState(false);
  const [isContextOpen, setIsContextOpen] = useState(false);
  const [isChatLogOpen, setIsChatLogOpen] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isAutoSendMenuOpen, setIsAutoSendMenuOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [deliveredMessageId, setDeliveredMessageId] = useState<string | null>(null);
  const [jumpHighlightId, setJumpHighlightId] = useState<string | null>(null);

  // Two strictly independent filter groups: Mode filters and Model filters
  const [selectedModeFilters, setSelectedModeFilters] = useState<string[]>([]);
  const [selectedModelFilters, setSelectedModelFilters] = useState<string[]>([]);
  // Keep newly sent turns visible even when active filters wouldn't match them
  const [pinnedAfterTimestamp, setPinnedAfterTimestamp] = useState<number | null>(null);

  const [pos, setPos] = useState(() => {
    const w = Math.min(
      POPUP_WIDTH,
      typeof window !== 'undefined' ? window.innerWidth - VIEWPORT_PAD * 2 : POPUP_WIDTH
    );
    const h = Math.min(
      POPUP_HEIGHT,
      typeof window !== 'undefined' ? window.innerHeight - VIEWPORT_PAD * 2 : POPUP_HEIGHT
    );
    return computeAnchoredPosition(anchor, w, h);
  });

  const popupRef = useRef<HTMLElement | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<ChatComposerHandle | null>(null);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );
  const resizeRef = useRef<{ startX: number; origWidth: number } | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const replySelectionRef = useRef<ReplyTextSelection | null>(null);
  const interactingWithQuoteRef = useRef(false);
  const replySelDebounceRef = useRef<number | null>(null);
  const jumpTimerRef = useRef<number | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const prevMsgSnapshotRef = useRef<{ count: number; lastId: string | null }>({
    count: thread.messages.length,
    lastId: thread.messages[thread.messages.length - 1]?.id ?? null,
  });

  const activeModel = getActiveModelId(settings);
  const isSending = requestState?.status === 'pending';
  const errorState = requestState?.status === 'error' ? requestState : null;

  const threadNode = hierarchyMap.get(thread.id);
  const threadDepth = threadNode?.depth ?? 0;
  const threadColor = threadNode?.color ?? getDepthColorToken(threadDepth);

  // Structured chronological turns for both Chat Log and contextual Mode/Model filtering
  const chatTurns = useMemo(() => buildChatTurns(thread.messages), [thread.messages]);

  const modeFilterOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const msg of thread.messages) {
      if (msg.role !== 'model') continue;
      const key = getMessageModeFilterKey(msg);
      if (!seen.has(key)) {
        seen.set(
          key,
          key === LEGACY_MODE_FILTER_KEY ? 'Unspecified (legacy)' : msg.modeName || key
        );
      }
    }
    return Array.from(seen.entries()).map(([key, label]) => ({ key, label }));
  }, [thread.messages]);

  const modelFilterOptions = useMemo(() => {
    const seen = new Set<string>();
    for (const msg of thread.messages) {
      if (msg.role !== 'model') continue;
      const key = getMessageModelFilterKey(msg);
      if (key) seen.add(key);
    }
    return Array.from(seen);
  }, [thread.messages]);

  const activeModeFilters = useMemo(() => {
    const valid = new Set(modeFilterOptions.map((o) => o.key));
    return selectedModeFilters.filter((k) => valid.has(k));
  }, [selectedModeFilters, modeFilterOptions]);

  const activeModelFilters = useMemo(() => {
    const valid = new Set(modelFilterOptions);
    return selectedModelFilters.filter((k) => valid.has(k));
  }, [selectedModelFilters, modelFilterOptions]);

  const isFiltering = activeModeFilters.length > 0 || activeModelFilters.length > 0;
  const activeFilterCount = activeModeFilters.length + activeModelFilters.length;

  const turnVisibility = useMemo(() => {
    const matchesByAnchor = new Map<string, boolean>();
    const visibleMessages: ChatMessage[] = [];
    let totalReplies = 0;
    let matchingReplies = 0;
    let hasPinnedNewTurn = false;

    for (const turn of chatTurns) {
      if (turn.modelMsg) totalReplies++;

      let matches = true;
      if (isFiltering) {
        if (turn.modelMsg) {
          const modeOk =
            activeModeFilters.length === 0 ||
            activeModeFilters.includes(getMessageModeFilterKey(turn.modelMsg));
          const modelOk =
            activeModelFilters.length === 0 ||
            activeModelFilters.includes(getMessageModelFilterKey(turn.modelMsg));
          matches = modeOk && modelOk;
        } else {
          matches = false;
        }
      }

      const isPinnedNew =
        isFiltering &&
        pinnedAfterTimestamp !== null &&
        ((turn.userMsg && turn.userMsg.timestamp >= pinnedAfterTimestamp) ||
          (turn.modelMsg && turn.modelMsg.timestamp >= pinnedAfterTimestamp));

      if (turn.modelMsg && matches) matchingReplies++;
      if (isPinnedNew && !matches) hasPinnedNewTurn = true;

      const showTurn = !isFiltering || matches || Boolean(isPinnedNew);
      matchesByAnchor.set(turn.anchorMessageId, matches);
      if (showTurn) {
        if (turn.userMsg) visibleMessages.push(turn.userMsg);
        if (turn.modelMsg) visibleMessages.push(turn.modelMsg);
      }
    }

    return {
      matchesByAnchor,
      visibleMessages,
      totalReplies,
      matchingReplies,
      hasPinnedNewTurn,
    };
  }, [chatTurns, isFiltering, activeModeFilters, activeModelFilters, pinnedAfterTimestamp]);

  const activeFilterSummaryLabel = useMemo(() => {
    if (!isFiltering) return '';
    const modeLabelMap = new Map(modeFilterOptions.map((o) => [o.key, o.label]));
    const parts: string[] = [];
    if (activeModeFilters.length > 0) {
      parts.push(activeModeFilters.map((k) => modeLabelMap.get(k) || k).join(', '));
    }
    if (activeModelFilters.length > 0) {
      parts.push(activeModelFilters.join(', '));
    }
    return parts.join(' · ');
  }, [isFiltering, modeFilterOptions, activeModeFilters, activeModelFilters]);

  const orderedOverlapping = useMemo(() => {
    if (!overlappingThreads || overlappingThreads.length < 2) return [];
    return sortOverlappingThreadsForSwitcher(overlappingThreads, hierarchyMap);
  }, [overlappingThreads, hierarchyMap]);

  // Track which canonical preset IDs have already been used in this thread for subtle follow-up dimming
  const usedPresetIds = useMemo(() => {
    const used = new Set<string>();
    for (const msg of thread.messages) {
      if (msg.role === 'user' && msg.presets) {
        for (const p of msg.presets) {
          const canonical = resolveCanonicalPresetId(p);
          used.add(canonical ?? p);
        }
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
      const slideOver = isNarrowOrPortraitViewport();
      setIsSlideOverDrawer(slideOver);
      if (!slideOver) {
        const w = Math.min(POPUP_WIDTH, window.innerWidth - VIEWPORT_PAD * 2);
        const h = Math.min(POPUP_HEIGHT, window.innerHeight - VIEWPORT_PAD * 2);
        setPos((prev) => clampPosition(prev.x, prev.y, w, h));
      }
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Re-anchor cleanly when floating mode is active and anchor updates
  useLayoutEffect(() => {
    if (!anchor || isDocked || isSlideOverDrawer) return;
    const w = Math.min(POPUP_WIDTH, window.innerWidth - VIEWPORT_PAD * 2);
    const h = Math.min(POPUP_HEIGHT, window.innerHeight - VIEWPORT_PAD * 2);
    const nextPos = computeAnchoredPosition(anchor, w, h);
    const id = requestAnimationFrame(() => setPos(nextPos));
    return () => cancelAnimationFrame(id);
  }, [anchor, isDocked, isSlideOverDrawer]);

  // Preserve reading position on new AI replies:
  // - Never force-scroll when the user is scrolled up reading earlier messages; show "Reply delivered ↓" pill.
  // - When already sitting at the bottom waiting, gently scroll ONLY to the start of the new reply.
  // - Deletions and Undo restores never jump scroll position.
  useEffect(() => {
    const prev = prevMsgSnapshotRef.current;
    const count = thread.messages.length;
    const lastMsg = count > 0 ? thread.messages[count - 1] : null;
    const lastId = lastMsg?.id ?? null;

    prevMsgSnapshotRef.current = { count, lastId };

    if (!lastMsg || count <= prev.count || lastId === prev.lastId) {
      return;
    }

    if (lastMsg.role === 'user') {
      const rafId = requestAnimationFrame(() => {
        setDeliveredMessageId(null);
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
      return () => cancelAnimationFrame(rafId);
    }

    // Newly delivered assistant reply
    const wasNearBottom = isNearBottomRef.current;
    const targetId = lastMsg.id;
    const rafId = requestAnimationFrame(() => {
      const container = messagesContainerRef.current;
      const bubbleEl = container?.querySelector(
        `[data-assistant-bubble="${CSS.escape(targetId)}"]`
      ) as HTMLElement | null;

      if (!wasNearBottom) {
        // User is scrolled up -> preserve exact scroll position and show subtle delivery pill
        setDeliveredMessageId(targetId);
        return;
      }

      // User was waiting at bottom -> gently scroll only to the START of the new reply
      if (container && bubbleEl) {
        const containerRect = container.getBoundingClientRect();
        const bubbleRect = bubbleEl.getBoundingClientRect();
        const targetTop = Math.max(0, container.scrollTop + (bubbleRect.top - containerRect.top) - 8);
        container.scrollTo({ top: targetTop, behavior: 'smooth' });
      }
      setDeliveredMessageId(null);
    });
    return () => cancelAnimationFrame(rafId);
  }, [thread.messages]);

  const scrollToDeliveredReply = useCallback(() => {
    const targetId = deliveredMessageId;
    setDeliveredMessageId(null);
    if (!targetId) return;
    const container = messagesContainerRef.current;
    const bubbleEl = container?.querySelector(
      `[data-assistant-bubble="${CSS.escape(targetId)}"]`
    ) as HTMLElement | null;
    if (container && bubbleEl) {
      const containerRect = container.getBoundingClientRect();
      const bubbleRect = bubbleEl.getBoundingClientRect();
      const targetTop = Math.max(0, container.scrollTop + (bubbleRect.top - containerRect.top) - 8);
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [deliveredMessageId]);

  useEffect(() => {
    return () => {
      if (replySelDebounceRef.current !== null) window.clearTimeout(replySelDebounceRef.current);
    };
  }, []);

  // Scoped selection listener strictly for assistant reply bubbles inside this chat panel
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

    const rawRelX = rangeRect.left - popupRect.left + rangeRect.width / 2 - btnWidth / 2;
    const buttonX = Math.max(10, Math.min(popupRect.width - btnWidth - 10, rawRelX));
    const relTop = rangeRect.top - popupRect.top;
    const relBottom = rangeRect.bottom - popupRect.top;
    const preferAbove = relTop > 84;
    const rawRelY = preferAbove ? relTop - btnHeight - 8 : relBottom + 8;
    const buttonY = Math.max(44, Math.min(popupRect.height - 130, rawRelY));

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
      }, 120);
    };
    const onPointerUp = () => {
      window.setTimeout(evaluateReplySelection, 24);
    };

    const msgContainer = messagesContainerRef.current;
    document.addEventListener('selectionchange', onSelectionChange);
    msgContainer?.addEventListener('mouseup', onPointerUp);
    msgContainer?.addEventListener('touchend', onPointerUp, { passive: true });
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
      composerRef.current?.focus();
    }, 20);
  }, []);

  const dismissReplySelection = useCallback(() => {
    interactingWithQuoteRef.current = false;
    updateReplySelection(null);
    window.getSelection()?.removeAllRanges();
  }, [updateReplySelection]);

  useEffect(() => {
    return () => {
      if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
    };
  }, []);

  const clearAllFilters = useCallback(() => {
    setSelectedModeFilters([]);
    setSelectedModelFilters([]);
    setPinnedAfterTimestamp(null);
  }, []);

  const toggleModeFilter = useCallback((modeKey: string) => {
    setPinnedAfterTimestamp(null);
    setSelectedModeFilters((prev) =>
      prev.includes(modeKey) ? prev.filter((k) => k !== modeKey) : [...prev, modeKey]
    );
  }, []);

  const toggleModelFilter = useCallback((modelKey: string) => {
    setPinnedAfterTimestamp(null);
    setSelectedModelFilters((prev) =>
      prev.includes(modelKey) ? prev.filter((k) => k !== modelKey) : [...prev, modelKey]
    );
  }, []);

  const jumpToMessage = useCallback(
    (messageId: string, clearFiltersFirst = false) => {
      setIsChatLogOpen(false);
      if (clearFiltersFirst) {
        setSelectedModeFilters([]);
        setSelectedModelFilters([]);
        setPinnedAfterTimestamp(null);
      }
      const performScroll = () => {
        const container = messagesContainerRef.current;
        const targetEl = container?.querySelector(
          `[data-message-id="${CSS.escape(messageId)}"]`
        ) as HTMLElement | null;
        if (container && targetEl) {
          const containerRect = container.getBoundingClientRect();
          const targetRect = targetEl.getBoundingClientRect();
          const nextTop = Math.max(
            0,
            container.scrollTop + (targetRect.top - containerRect.top) - 10
          );
          container.scrollTo({ top: nextTop, behavior: 'smooth' });
        }
        setJumpHighlightId(messageId);
        if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
        jumpTimerRef.current = window.setTimeout(() => {
          setJumpHighlightId((cur) => (cur === messageId ? null : cur));
        }, 1700);
      };

      if (clearFiltersFirst) {
        requestAnimationFrame(() => requestAnimationFrame(performScroll));
      } else {
        requestAnimationFrame(performScroll);
      }
    },
    []
  );

  // Dragging handlers for opt-in desktop floating popup
  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isSlideOverDrawer || isDocked) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore synthetic events
    }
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
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    dragRef.current = null;
  };

  // Drag-to-resize left edge handle for docked right sidebar
  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDocked || isSlideOverDrawer) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    resizeRef.current = {
      startX: e.clientX,
      origWidth: clampSidebarWidth(sidebarWidth),
    };
    setIsResizing(true);
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    const deltaX = resizeRef.current.startX - e.clientX;
    onChangeSidebarWidth(clampSidebarWidth(resizeRef.current.origWidth + deltaX));
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    resizeRef.current = null;
    setIsResizing(false);
  };

  const handleSubmitFromComposer = useCallback(
    (promptText: string, webSearchFlag: boolean, options?: SendMessageOptions) => {
      setQuotedText(null);
      updateReplySelection(null);
      if (isFiltering) {
        setPinnedAfterTimestamp((prev) => prev ?? Date.now() - 1000);
      }
      onSendMessage(thread.id, promptText, webSearchFlag, {
        ...options,
        briefMode: options?.briefMode ?? settings.briefMode,
      });
    },
    [thread.id, onSendMessage, updateReplySelection, isFiltering, settings.briefMode]
  );

  const handleQuickSimpler = useCallback(
    (msgText: string) => {
      if (isSending) return;
      const plainSnippet = msgText.replace(/[#*_`>]+/g, '').replace(/\s+/g, ' ').trim();
      const compactQuote =
        plainSnippet.length > 140 ? `${plainSnippet.slice(0, 140).trim()}…` : plainSnippet;
      setQuotedText(null);
      updateReplySelection(null);
      if (isFiltering) {
        setPinnedAfterTimestamp((prev) => prev ?? Date.now() - 1000);
      }
      onSendMessage(thread.id, 'Re-explain this in simpler, plain English.', false, {
        presets: ['simplify'],
        quotedText: compactQuote || undefined,
        briefMode: settings.briefMode,
      });
    },
    [isSending, thread.id, onSendMessage, updateReplySelection, isFiltering, settings.briefMode]
  );

  const handleRetryDiagram = useCallback(() => {
    if (isSending) return;
    if (isFiltering) {
      setPinnedAfterTimestamp((prev) => prev ?? Date.now() - 1000);
    }
    onSendMessage(
      thread.id,
      'Regenerate the visual diagram using clean, valid Mermaid syntax (or a simple self-contained SVG with explicit viewBox) with zero LaTeX or unescaped special characters.',
      false,
      { presets: ['diagram'] }
    );
  }, [isSending, thread.id, onSendMessage, isFiltering]);

  const handleDeleteSingleMessage = useCallback(
    (messageId: string) => {
      if (deliveredMessageId === messageId) {
        setDeliveredMessageId(null);
      }
      onDeleteMessage(thread.id, messageId);
    },
    [deliveredMessageId, onDeleteMessage, thread.id]
  );

  const handleClearQuote = useCallback(() => {
    setQuotedText(null);
  }, []);

  const effectiveSidebarWidth = clampSidebarWidth(sidebarWidth);
  const wideThreshold =
    typeof window !== 'undefined' ? Math.max(540, Math.round(window.innerWidth * 0.5)) : 640;
  const isWideMode = effectiveSidebarWidth >= wideThreshold - 24;

  const handleToggleWide = () => {
    if (isWideMode) {
      onChangeSidebarWidth(DEFAULT_SIDEBAR_WIDTH);
    } else {
      const targetWide =
        typeof window !== 'undefined'
          ? Math.round(Math.min(window.innerWidth * 0.56, 780))
          : 680;
      onChangeSidebarWidth(clampSidebarWidth(targetWide));
    }
  };

  const popupWidth = Math.min(
    POPUP_WIDTH,
    typeof window !== 'undefined' ? window.innerWidth - VIEWPORT_PAD * 2 : POPUP_WIDTH
  );
  const popupHeight = Math.min(
    POPUP_HEIGHT,
    typeof window !== 'undefined' ? window.innerHeight - TOP_SAFE_PAD - VIEWPORT_PAD : POPUP_HEIGHT
  );

  const layoutMode: 'drawer' | 'sidebar' | 'floating' = isSlideOverDrawer
    ? 'drawer'
    : isDocked
      ? 'sidebar'
      : 'floating';

  const containerClasses =
    layoutMode === 'drawer'
      ? 'fixed inset-y-0 right-0 z-50 flex w-[min(92vw,440px)] flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)] pb-[env(safe-area-inset-bottom,0px)] shadow-xl'
      : layoutMode === 'sidebar'
        ? 'relative flex h-full shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-surface)]'
        : 'animate-popup-in fixed z-50 flex flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl';

  const containerStyle: React.CSSProperties | undefined =
    layoutMode === 'sidebar'
      ? { width: `${effectiveSidebarWidth}px` }
      : layoutMode === 'floating'
        ? {
            left: `${pos.x}px`,
            top: `${pos.y}px`,
            width: `${popupWidth}px`,
            height: `${popupHeight}px`,
          }
        : undefined;

  const activeContext = contextPreview ?? thread.contextSnapshot;

  return (
    <>
      {/* Lightweight backdrop for narrow/portrait slide-over drawer (no expensive backdrop-blur) */}
      {layoutMode === 'drawer' && (
        <div
          className="fixed inset-0 z-40 bg-black/35"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        ref={popupRef}
        id="gemini-chat-popup"
        data-chat-layout={layoutMode}
        aria-label="Gemini Study Chat"
        className={containerClasses}
        style={containerStyle}
      >
        {/* Drag-to-resize left edge handle for docked right sidebar */}
        {layoutMode === 'sidebar' && (
          <div
            id="sidebar-resize-handle"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize study sidebar"
            title="Drag to resize sidebar"
            onPointerDown={handleResizePointerDown}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            className={`absolute inset-y-0 -left-1.5 z-30 w-3 cursor-col-resize touch-none transition-colors ${
              isResizing
                ? 'bg-[var(--accent)]/35'
                : 'hover:bg-[var(--accent)]/20'
            }`}
          />
        )}

        {/* Slim Single-Row Header */}
        <div
          onPointerDown={handleHeaderPointerDown}
          onPointerMove={handleHeaderPointerMove}
          onPointerUp={handleHeaderPointerUp}
          onPointerCancel={handleHeaderPointerUp}
          className={`flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 select-none ${
            layoutMode === 'floating' ? 'cursor-grab active:cursor-grabbing' : ''
          }`}
        >
          <div className="flex min-w-0 items-center gap-1.5">
            {layoutMode === 'floating' && (
              <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            )}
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
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: threadColor.accent }}
              />
              <span>L{threadDepth}</span>
            </span>
            <h2 className="truncate text-xs font-semibold text-[var(--text-primary)]">
              p.{thread.pageNumber} · {thread.type === 'box' ? 'Region' : 'Highlight'}
            </h2>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {/* Summarized Chat Log / Outline toggle */}
            {chatTurns.length > 0 && (
              <button
                type="button"
                id="popup-chat-log-btn"
                aria-expanded={isChatLogOpen}
                onClick={() => {
                  setIsChatLogOpen((v) => !v);
                  setIsFilterOpen(false);
                }}
                title="Chat Log — jump directly to any turn"
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-medium transition-colors ${
                  isChatLogOpen
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/35'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                <List className="h-3.5 w-3.5 shrink-0" />
                <span className="font-mono-code text-[10px]">{chatTurns.length}</span>
              </button>
            )}

            {/* Independent Mode & Model Filter toggle */}
            {turnVisibility.totalReplies > 0 && (
              <button
                type="button"
                id="popup-filter-btn"
                aria-expanded={isFilterOpen}
                onClick={() => {
                  setIsFilterOpen((v) => !v);
                  setIsChatLogOpen(false);
                }}
                title="Filter replies by Mode and/or Model"
                className={`inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-medium transition-colors ${
                  isFilterOpen || isFiltering
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/35'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0" />
                {activeFilterCount > 0 && (
                  <span
                    data-filter-active-count="true"
                    className="rounded-full bg-[#0f766e] px-1.5 font-mono-code text-[9.5px] font-semibold text-white"
                  >
                    {activeFilterCount}
                  </span>
                )}
              </button>
            )}

            {activeContext && (
              <button
                type="button"
                id="popup-context-badge"
                onClick={() => setIsContextOpen((v) => !v)}
                title={`Context: ${activeContext.summaryBadge} (Click to inspect)`}
                className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-medium transition-colors ${
                  isContextOpen
                    ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                }`}
              >
                <Layers className="h-3 w-3 shrink-0" />
                <span className="hidden xl:inline">Context</span>
              </button>
            )}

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
                      ? 'Auto-send on new highlight: Clarify'
                      : 'Auto-send on new highlight: Auto'
                }
                className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-1 text-[10.5px] font-semibold transition-colors ${
                  settings.autoSendOnNewHighlight !== 'off'
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)] ring-1 ring-[var(--accent)]/35'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Zap className="h-3 w-3 shrink-0" />
                {settings.autoSendOnNewHighlight !== 'off' && (
                  <span className="hidden xl:inline">
                    {settings.autoSendOnNewHighlight === 'auto_decide' ? 'Auto' : 'Clarify'}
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
                          id: 'auto_decide',
                          label: 'Auto',
                          desc: 'AI picks the most useful angle(s)',
                          sparkle: true,
                        },
                        {
                          id: 'general_elaboration',
                          label: 'Clarify',
                          desc: 'Unpack phrasing & immediate context',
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

            {/* Individual Persistent Hide / Show Highlight toggle (Level 2) */}
            <button
              type="button"
              id="popup-toggle-hide-highlight-btn"
              aria-pressed={Boolean(thread.isHidden)}
              onClick={() => onToggleHideThread(thread.id)}
              title={
                thread.isHidden
                  ? 'Show highlight on PDF canvas'
                  : 'Hide this highlight on PDF canvas (stays hidden even when Show All is ON)'
              }
              className={`rounded-md p-1.5 transition-colors ${
                thread.isHidden
                  ? 'bg-amber-500/15 text-amber-700 hover:bg-amber-500/25 dark:text-amber-300'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
              }`}
            >
              {thread.isHidden ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Wide / Expand Toggle (when docked as right sidebar) */}
            {layoutMode === 'sidebar' && (
              <button
                type="button"
                id="popup-wide-toggle-btn"
                aria-pressed={isWideMode}
                onClick={handleToggleWide}
                title={isWideMode ? 'Restore standard sidebar width' : 'Expand sidebar wider'}
                className={`rounded-md p-1.5 transition-colors ${
                  isWideMode
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]'
                }`}
              >
                {isWideMode ? (
                  <Minimize2 className="h-3.5 w-3.5" />
                ) : (
                  <Maximize2 className="h-3.5 w-3.5" />
                )}
              </button>
            )}

            {/* Docked Sidebar <-> Opt-in Floating Popup toggle */}
            {!isSlideOverDrawer && (
              <button
                type="button"
                id="popup-dock-toggle-btn"
                onClick={onToggleDock}
                title={isDocked ? 'Switch to floating popup' : 'Dock as right sidebar'}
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
              title="Close sidebar (background replies continue safely)"
              className="rounded-md p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Overlap Switcher Bar (hidden when only 1 highlight; single-line when 2+ overlap) */}
        {orderedOverlapping.length >= 2 && onSwitchThread && (
          <div
            id="popup-overlap-switcher"
            className="flex shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-1"
          >
            <span className="shrink-0 text-[10px] font-semibold text-[var(--text-muted)]">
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
                      className="inline-flex max-w-[165px] shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors"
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
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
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
        {isContextOpen && activeContext && (
          <div
            id="popup-context-inspector"
            className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2 text-[11px]"
          >
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex min-w-0 items-center gap-1.5">
                <span className="font-semibold text-[var(--text-primary)]">Topic:</span>
                <span className="truncate font-medium text-[var(--accent)]">
                  {activeContext.topic}
                </span>
                <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
                  {activeContext.topicSource === 'pinned'
                    ? 'Pinned'
                    : activeContext.topicSource === 'outline'
                      ? 'TOC'
                      : activeContext.topicSource === 'heading'
                        ? 'Heading'
                        : 'PDF'}
                </span>
              </div>
              <span className="font-mono-code text-[10px] text-[var(--text-muted)]">
                {activeContext.pageRangeLabel}
              </span>
            </div>

            {activeContext.usedFullPageFallback && (
              <p className="mt-1.5 rounded-md bg-amber-50 px-2 py-1 text-[10.5px] font-medium text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                Sparse/scanned page detected (&lt;150 chars) — downscaled full-page JPEG attached.
              </p>
            )}

            <div className="mt-1.5">
              <p className="mb-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                Immediate Surrounding Context
              </p>
              {activeContext.surroundingContext ? (
                <div className="max-h-24 overflow-y-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 leading-relaxed whitespace-pre-wrap text-[var(--text-secondary)]">
                  {activeContext.surroundingContext}
                </div>
              ) : (
                <p className="italic text-[var(--text-muted)]">
                  No selectable text around this selection; Gemini uses the full-page/region image
                  and adjacent pages.
                </p>
              )}
            </div>
          </div>
        )}

        {/* Inline Delete Confirmation Bar */}
        {confirmDelete && (
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-200">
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

        {/* Collapsible Highlight / Cropped Region Preview (collapsed by default for generous chat height) */}
        <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
          <button
            type="button"
            id="popup-preview-toggle"
            aria-expanded={isPreviewExpanded}
            onClick={() => setIsPreviewExpanded((v) => !v)}
            className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              {thread.type === 'box' ? (
                <ImageIcon
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: threadColor.accent }}
                />
              ) : (
                <Quote className="h-3.5 w-3.5 shrink-0" style={{ color: threadColor.accent }} />
              )}
              <span className="shrink-0">
                {thread.type === 'box' ? 'Captured Region' : 'Excerpt'}
              </span>
              {!isPreviewExpanded && thread.selectedText && (
                <span className="truncate font-normal text-[var(--text-muted)]">
                  — “{thread.selectedText}”
                </span>
              )}
            </span>
            {isPreviewExpanded ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>

          {isPreviewExpanded && (
            <div className="px-3 pb-2">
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

        {/* Summarized Chat Log / Jump-to-Message Outline Panel */}
        {isChatLogOpen && chatTurns.length > 0 && (
          <div
            id="chat-log-panel"
            role="region"
            aria-label="Chat Log Outline"
            className="animate-popup-in shrink-0 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2"
          >
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                Chat Log ({chatTurns.length} {chatTurns.length === 1 ? 'turn' : 'turns'})
              </span>
              <button
                type="button"
                onClick={() => setIsChatLogOpen(false)}
                aria-label="Close Chat Log"
                className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="max-h-52 space-y-1 overflow-y-auto pr-0.5">
              {chatTurns.map((turn) => {
                const matchesFilter = turnVisibility.matchesByAnchor.get(turn.anchorMessageId) ?? true;
                const isFilteredOut = isFiltering && !matchesFilter;
                const replyModel = turn.modelMsg
                  ? turn.modelMsg.modelUsed || turn.modelMsg.model
                  : undefined;
                const replyMode = turn.modelMsg?.modeName;
                const replyBrief = Boolean(turn.modelMsg?.briefMode);

                return (
                  <button
                    key={turn.anchorMessageId}
                    type="button"
                    data-chat-log-item={turn.anchorMessageId}
                    data-log-filtered-out={isFilteredOut ? 'true' : undefined}
                    onClick={() => jumpToMessage(turn.anchorMessageId, isFilteredOut)}
                    className={`flex w-full items-start gap-2 rounded-lg border px-2.5 py-1.5 text-left transition-colors ${
                      isFilteredOut
                        ? 'border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 opacity-55 hover:border-[var(--accent)] hover:opacity-100'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--accent)]'
                    }`}
                  >
                    <span className="mt-0.5 inline-flex h-4 min-w-[18px] shrink-0 items-center justify-center rounded bg-[var(--bg-subtle)] px-1 font-mono-code text-[10px] font-semibold text-[var(--text-secondary)]">
                      {turn.index}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1">
                        {turn.hasQuote && (
                          <Quote className="h-2.5 w-2.5 shrink-0 text-[var(--accent)]" />
                        )}
                        <span className="truncate text-[11.5px] font-medium text-[var(--text-primary)]">
                          {turn.summaryText}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[9.5px] text-[var(--text-muted)]">
                        {replyMode && (
                          <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.2 font-medium text-[var(--text-secondary)]">
                            {replyMode}
                          </span>
                        )}
                        {replyModel && (
                          <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.2 font-mono-code">
                            {replyModel}
                          </span>
                        )}
                        {replyBrief && (
                          <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.2 font-semibold text-[var(--accent)]">
                            Brief
                          </span>
                        )}
                        {isFilteredOut && (
                          <span className="italic text-amber-600 dark:text-amber-400">
                            Filtered out · tap to clear &amp; jump
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Independent Mode & Model Filter Panel */}
        {isFilterOpen && turnVisibility.totalReplies > 0 && (
          <div
            id="chat-filter-panel"
            role="region"
            aria-label="Filter Chat Replies"
            className="animate-popup-in shrink-0 space-y-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[11px]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10.5px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                Filter Replies (Independent Mode &amp; Model)
              </span>
              <div className="flex items-center gap-2">
                {isFiltering && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="text-[10.5px] font-semibold text-[var(--accent)] hover:underline"
                  >
                    Reset all
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsFilterOpen(false)}
                  aria-label="Close Filters"
                  className="rounded p-0.5 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Group 1: Filter by Mode */}
            {modeFilterOptions.length > 0 && (
              <div data-filter-group="mode" className="space-y-1">
                <p className="text-[10px] font-semibold text-[var(--text-muted)]">Mode</p>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    data-filter-mode-chip="all"
                    aria-pressed={activeModeFilters.length === 0}
                    onClick={() => {
                      setPinnedAfterTimestamp(null);
                      setSelectedModeFilters([]);
                    }}
                    className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      activeModeFilters.length === 0
                        ? 'border-[#0f766e] bg-[#0f766e] text-white'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)]'
                    }`}
                  >
                    All Modes
                  </button>
                  {modeFilterOptions.map((opt) => {
                    const selected = activeModeFilters.includes(opt.key);
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        data-filter-mode-chip={opt.key}
                        aria-pressed={selected}
                        onClick={() => toggleModeFilter(opt.key)}
                        className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                          selected
                            ? 'border-[#0f766e] bg-[#0f766e] text-white'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Group 2: Filter by Model */}
            {modelFilterOptions.length > 0 && (
              <div data-filter-group="model" className="space-y-1">
                <p className="text-[10px] font-semibold text-[var(--text-muted)]">Model</p>
                <div className="flex flex-wrap gap-1">
                  <button
                    type="button"
                    data-filter-model-chip="all"
                    aria-pressed={activeModelFilters.length === 0}
                    onClick={() => {
                      setPinnedAfterTimestamp(null);
                      setSelectedModelFilters([]);
                    }}
                    className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      activeModelFilters.length === 0
                        ? 'border-[#0f766e] bg-[#0f766e] text-white'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)]'
                    }`}
                  >
                    All Models
                  </button>
                  {modelFilterOptions.map((modelName) => {
                    const selected = activeModelFilters.includes(modelName);
                    return (
                      <button
                        key={modelName}
                        type="button"
                        data-filter-model-chip={modelName}
                        aria-pressed={selected}
                        onClick={() => toggleModelFilter(modelName)}
                        className={`rounded-full border px-2 py-0.5 font-mono-code text-[10.5px] font-medium transition-colors ${
                          selected
                            ? 'border-[#0f766e] bg-[#0f766e] text-white'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)]'
                        }`}
                      >
                        {modelName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Active Filter Banner inside the chat pane */}
        {isFiltering && (
          <div
            id="chat-active-filter-banner"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3 py-1.5 text-[11px]"
          >
            <div className="min-w-0 flex-1 text-[var(--text-primary)]">
              <span className="font-semibold text-[var(--accent)]">Filtered:</span>{' '}
              <span className="font-medium">{activeFilterSummaryLabel}</span>{' '}
              <span className="text-[var(--text-muted)]">
                ({turnVisibility.matchingReplies} of {turnVisibility.totalReplies}{' '}
                {turnVisibility.totalReplies === 1 ? 'reply' : 'replies'})
              </span>
              {turnVisibility.hasPinnedNewTurn && (
                <span className="ml-1.5 text-[10px] text-[var(--accent)]">
                  · showing new reply
                </span>
              )}
            </div>
            <button
              type="button"
              id="chat-clear-filters-btn"
              onClick={clearAllFilters}
              className="shrink-0 rounded-full bg-[var(--bg-surface)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] ring-1 ring-[var(--accent)]/35 transition-colors hover:bg-[var(--accent)] hover:text-white"
            >
              Clear filters
            </button>
          </div>
        )}

        {/* Scrollable Conversation Messages Area (~70%+ of sidebar height) + Floating Delivery Pill */}
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div
            ref={messagesContainerRef}
            id="chat-messages-scroll"
            onScroll={() => {
              const el = messagesContainerRef.current;
              if (el) {
                const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                isNearBottomRef.current = distanceFromBottom <= 80;

                // Auto-dismiss "Reply delivered ↓" pill once user manually scrolls down to the new reply
                if (deliveredMessageId) {
                  const targetEl = el.querySelector(
                    `[data-assistant-bubble="${CSS.escape(deliveredMessageId)}"]`
                  ) as HTMLElement | null;
                  if (targetEl) {
                    const containerRect = el.getBoundingClientRect();
                    const targetRect = targetEl.getBoundingClientRect();
                    if (targetRect.top <= containerRect.bottom - 28) {
                      setDeliveredMessageId(null);
                    }
                  } else if (isNearBottomRef.current) {
                    setDeliveredMessageId(null);
                  }
                }
              }
              if (!isTouchDevice && replySelectionRef.current) {
                updateReplySelection(null);
              }
            }}
            className="min-h-0 flex-1 overflow-y-auto"
          >
            <div className="space-y-3 px-3.5 py-3">
              {thread.messages.length === 0 ? (
                <div className="flex flex-col items-start gap-2 py-2">
                  {thread.cropDataUrl && !isPreviewExpanded && (
                    <div className="mb-1 w-full overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white">
                      <img
                        src={thread.cropDataUrl}
                        alt="Cropped PDF region"
                        className="max-h-36 w-full cursor-zoom-in object-contain"
                        onClick={() => setLightboxOpen(true)}
                      />
                    </div>
                  )}
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                    Ask anything about this{' '}
                    {thread.type === 'box' ? 'diagram/region' : 'passage'}. Gemini receives this
                    selection, its surrounding context, and{' '}
                    {activeContext?.pageRangeLabel ?? `Page ${thread.pageNumber}`} lesson context.
                  </p>
                  <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                    Pick <strong>Auto</strong>, toggle up to 3 presets (including{' '}
                    <strong>Diagram</strong> or <strong>Summary figure</strong>), or type your own
                    question below.
                  </p>
                </div>
              ) : turnVisibility.visibleMessages.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-8 text-center">
                  <p className="text-xs font-medium text-[var(--text-secondary)]">
                    No replies match the active Mode &amp; Model filters.
                  </p>
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="mt-2 rounded-full bg-[#0f766e] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#0d645d]"
                  >
                    Clear filters
                  </button>
                </div>
              ) : (
                turnVisibility.visibleMessages.map((msg, idx) => {
                  let previousUserMsg: ChatMessage | undefined;
                  if (msg.role === 'model') {
                    for (let j = idx - 1; j >= 0; j--) {
                      if (turnVisibility.visibleMessages[j].role === 'user') {
                        previousUserMsg = turnVisibility.visibleMessages[j];
                        break;
                      }
                    }
                  }
                  return (
                    <ChatMessageBubble
                      key={msg.id}
                      msg={msg}
                      previousUserMsg={previousUserMsg}
                      activeModel={activeModel}
                      theme={settings.theme}
                      isSending={isSending}
                      isJumpHighlighted={jumpHighlightId === msg.id}
                      onQuickSimpler={handleQuickSimpler}
                      onRetryDiagram={handleRetryDiagram}
                      onDeleteMessage={handleDeleteSingleMessage}
                    />
                  );
                })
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
          </div>

          {/* Subtle floating delivery notification when a reply arrives while user is scrolled up */}
          {deliveredMessageId && (
            <div className="pointer-events-none absolute inset-x-0 bottom-2.5 z-20 flex justify-center">
              <button
                type="button"
                id="reply-delivered-pill"
                onClick={scrollToDeliveredReply}
                className="animate-popup-in pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-[#0f766e] px-3.5 py-1.5 text-xs font-semibold text-white shadow-md ring-1 ring-white/20 transition-colors hover:bg-[#0d645d] active:scale-[0.98]"
              >
                <span>Reply delivered</span>
                <ArrowDown className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* Desktop (fine pointer): Floating "Ask about this" pill clamped inside panel bounds */}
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
            className="animate-popup-in absolute z-40 inline-flex items-center gap-1.5 rounded-full bg-[#0f766e] px-3 py-1.5 text-[11.5px] font-semibold text-white shadow-md ring-1 ring-white/20 transition-colors hover:bg-[#0d645d]"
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
            className="animate-popup-in flex shrink-0 items-center gap-2 border-t border-[var(--accent)]/35 bg-[var(--accent-soft)] px-3 py-2"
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
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-[11.5px] font-semibold text-white hover:bg-[#0d645d]"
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

        {/* Inline Error / Rate-Limit Banner */}
        {errorState && (
          <div
            id="popup-error-banner"
            role="alert"
            className="mx-3 mb-2 shrink-0 rounded-lg border border-amber-300/80 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/50 dark:text-amber-100"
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
                      handleSubmitFromComposer(
                        composerRef.current?.getDraftText().trim() || errorState.promptText,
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

        {/* Isolated Composer Component (typing never re-renders chat history or PDF viewer) */}
        <ChatComposer
          ref={composerRef}
          hasMessages={thread.messages.length > 0}
          isSending={isSending}
          usedPresetIds={usedPresetIds}
          quotedText={quotedText}
          modes={modes}
          activeMode={activeMode}
          availableModels={settings.availableModels}
          activeModel={activeModel}
          briefMode={settings.briefMode}
          onSelectMode={onSelectMode}
          onSelectModel={onQuickSwitchModel}
          onOpenModesManager={onOpenModesManager}
          onToggleBriefMode={onToggleBriefMode}
          onClearQuote={handleClearQuote}
          onSubmit={handleSubmitFromComposer}
        />
      </aside>

      {/* Optional Lightbox for Cropped Region Image */}
      {lightboxOpen && thread.cropDataUrl && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4"
          onClick={() => setLightboxOpen(false)}
        >
          <div
            className="relative max-h-[90vh] max-w-[90vw] overflow-hidden rounded-xl bg-white p-2 shadow-xl"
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
