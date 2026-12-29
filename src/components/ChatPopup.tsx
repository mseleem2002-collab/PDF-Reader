import { FullButton, HalfButton } from './FullButton';
import { slidingBookBeside, type SlidingBook } from '../lib/edgeSlide';
import { useFullPanel } from '../lib/fullPanel';
import { ImageViewerLayout } from '../lib/imageViewerLayout';
import { ImageViewer } from './ImageViewer';
import { flushSync } from 'react-dom';
import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUpLeft,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  ClipboardCheck,
  ClipboardCopy,
  Eye,
  EyeOff,
  GripHorizontal,
  Ellipsis,
  FoldVertical,
  UnfoldVertical,
  Layers,
  List,
  Loader2,
  MapPin,
  MoveHorizontal,
  Highlighter,
  MessageSquarePlus,
  Minus,
  PanelRight,
  Pencil,
  PictureInPicture2,
  Plus,
  Quote,
  RefreshCw,
  RotateCcw,
  ScanText,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  CONTEXT_EXTENT_STOPS,
  clampContextMaxChars,
  formatContextBudgetReadout,
  getContextExtentMeta,
  stepContextExtent,
} from '../lib/context';
import { blurActiveInput, detectTouchDevice, isNarrowOrPortraitViewport } from '../lib/device';
import {
  cleanPastedExternalReply,
  copyTextToClipboard,
  isLikelySelfPaste,
  readTextFromClipboard,
} from '../lib/externalBridge';
import {
  getDepthColorToken,
  sortOverlappingThreadsForSwitcher,
  type HighlightHierarchyNode,
} from '../lib/hierarchy';
import {
  getEffectiveThreadExcerpt,
  organizeRawExcerptFallback,
} from '../lib/pdfTextOrganizer';
import { hasAnswerBefore, MAIN_CHAT } from '../lib/sameChat';
import { excerptId } from '../lib/plainHighlights';
import { OwnWords } from './OwnWords';
import { usePlainHighlights } from './plainHighlightContext';
import { toPassage, useReplySelection, type ReplyTextSelection } from './useReplySelection';
import {
  formatUserMessagePreview,
  resolveCanonicalPresetId,
  type QuestionPreset,
} from '../lib/presets';
import { liveNotes } from '../lib/notes';
import { flashQuotedSpanInMessage } from '../lib/quoteJump';
import {
  resolveExtraAreaCropDisplayUrl,
  threadHasBoxCropImage,
} from '../lib/storageManager';
import { PAGE_CHAT, threadTitle } from '../lib/pageChats';
import { cleanPdfExcerptPreview } from '../lib/textCleanup';
import { useThreadCropUrl } from '../lib/useThreadCropUrl';
import { getActiveAgentId, getActiveModelId } from '../lib/settings';
import { formatMoment } from '../lib/time';
import type {
  AppSettings,
  AutoSendMode,
  ChatMessage,
  ContextRadiusOption,
  HighlightExtraArea,
  HighlightThread,
  RelayPick,
  NativeRelayThinking,
  RelayPresenceStatus,
  SendMessageOptions,
  SideQuestionAnchor,
  SideQuestionLayoutPref,
  SideQuestionThread,
  StudyMode,
  ThinkingSelection,
  ThreadContextSnapshot,
  ThreadNote,
  ThreadRequestState,
  LiveRunInfo,
  UnifiedAgentOption,
  UpgradeLadderRung,
} from '../types';
import { ChatParts } from './SeparateChatBox';
import { useChatChoice } from './useChatChoice';
import { ChatComposer, type ChatComposerHandle } from './ChatComposer';
import { ChatMessageBubble, type QuoteJumpPayload } from './ChatMessageBubble';
import type { ManualJumpChoice } from './AnswerFooter';
import { reworkRequest } from '../lib/answerReport';
import { useSwitches } from '../lib/deviceSwitches';
import { revealMessage, showBeginning, useReworks, type Rework } from '../lib/reworks';
import type { AnchorBox } from './PdfPage';
import { useBoards } from '../lib/bookNoteStore';
import { useLinkedItems } from './linkContext';
import { LinkButton, LinkedChips } from './LinkedThings';
import { NewBoardButton, ThreadBoards } from './ThreadBoards';
import { ExcerptFixer, type FixExcerpt } from './ExcerptFixer';
import { ThreadImages, toolButton } from './ThreadImages';
import { AddNoteButton, NewNoteBar, NoteCard, NotesChip, ThreadViewBar, type ThreadView } from './ThreadNotes';
import type { UpdateImages } from '../lib/imageSearch';
import { ContextPreview, ContextToggle } from './ContextPreview';
import { SideQuestionPanel } from './SideQuestionPanel';

const POPUP_WIDTH = 440;
const POPUP_HEIGHT = 600;
const VIEWPORT_PAD = 12;
const TOP_SAFE_PAD = 64;
const MIN_SIDEBAR_WIDTH = 340;
const DEFAULT_SIDEBAR_WIDTH = 460;
const moreItem = 'flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]';
const LEGACY_MODE_FILTER_KEY = '__legacy_unspecified__';

const ExtraAreaBoxThumbnail: React.FC<{
  area: HighlightExtraArea;
  onClickImage?: (url: string) => void;
}> = ({ area, onClickImage }) => {
  const [url, setUrl] = useState<string | null>(area.imageDataUrl ?? null);
  useEffect(() => {
    let active = true;
    void resolveExtraAreaCropDisplayUrl(area).then((resolved) => {
      if (active) setUrl(resolved);
    });
    return () => {
      active = false;
    };
  }, [area]);

  if (!url) return null;
  return (
    <div className="relative overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white">
      <img
        src={url}
        alt={`Appended boxed region on page ${area.page}`}
        className="max-h-28 w-full cursor-zoom-in object-contain"
        onClick={() => onClickImage?.(url)}
      />
      <span className="pointer-events-none absolute right-1.5 bottom-1 rounded bg-black/65 px-1.5 py-0.5 font-mono-code text-[9px] font-medium text-white">
        p.{area.page} · Box
      </span>
    </div>
  );
};

interface ActiveQuoteDraft {
  text: string;
  messageId?: string;
  prefix?: string;
  suffix?: string;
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
  if (msg.sourceLabel?.trim()) return msg.sourceLabel.trim();
  const base = (msg.modelUsed || msg.model || '').trim();
  if (msg.providerLabel && base && !base.startsWith(msg.providerLabel)) {
    return `${msg.providerLabel} / ${base}`;
  }
  return base;
}

function buildChatTurns(messages: ChatMessage[], presets?: readonly QuestionPreset[]): ChatTurn[] {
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
          summaryText: formatUserMessagePreview(cur, presets),
          hasQuote: Boolean(cur.quotedText?.trim() || next.quotedExcerpt?.trim()),
        });
        i += 2;
        continue;
      }
      turns.push({
        index: turns.length + 1,
        userMsg: cur,
        anchorMessageId: cur.id,
        summaryText: formatUserMessagePreview(cur, presets),
        hasQuote: Boolean(cur.quotedText?.trim()),
      });
      i += 1;
      continue;
    }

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
  liveRun?: LiveRunInfo | null;
  contextPreview: ThreadContextSnapshot | null;
  contextOverride?: ContextRadiusOption | null;
  onChangeContextOverride?: (next: ContextRadiusOption | null) => void;
  showAiContextOnPage?: boolean;
  onSetAiContextOnPage: (show: boolean) => void;
  onRequestContext: () => void;
  contextFailed: boolean;
  isAppendTarget?: boolean;
  onStartAppendArea?: (threadId: string) => void;
  onCancelAppendArea?: () => void;
  onRemoveExtraArea?: (threadId: string, areaId: string) => void;
  onJumpToPage?: (pageNumber: number) => void;
  anchor: AnchorBox | null;
  settings: AppSettings;
  modes: StudyMode[];
  activeMode: StudyMode;
  presets: readonly QuestionPreset[];
  agentOptions: UnifiedAgentOption[];
  onUpdateImages: UpdateImages;
  relayPresence: RelayPresenceStatus;
  sideQuestions: SideQuestionThread[];
  sideQuestionRequestStates: Record<string, ThreadRequestState>;
  isRunningBoxVisionOcr?: boolean;
  focusMessageRequest?: {
    threadId: string;
    /** Left out to only open the side question */
    messageId?: string;
    isNote?: boolean;
    sideQuestionId?: string;
    mark?: { id: string; exact: string; prefix?: string; suffix?: string };
    query?: string;
    nonce: number;
  } | null;
  isDocked: boolean;
  sidebarWidth: number;
  /** Gives the chat and the book the same width, less `extra` for a side chat that stands beside the chat */
  onHalf: (extra?: number) => void;
  onChangeSidebarWidth: (width: number) => void;
  onToggleDock: () => void;
  onSwitchThread?: (threadId: string) => void;
  onJumpToPdfHighlight?: (thread: HighlightThread) => void;
  onClose: () => void;
  onDeleteThread: (threadId: string) => void;
  onToggleHideThread: (threadId: string) => void;
  onDeleteMessage: (threadId: string, messageId: string) => void;
  /** Folds messages to one line each, or unfolds them */
  onCarryChat: (threadId: string, holder: string, on: boolean) => void;
  onFoldMessages: (threadId: string, messageIds: readonly string[], on: boolean) => void;
  /** Turns a highlight with no chat into a plain one */
  onMakePlain: (threadId: string) => void;
  onSaveNote: (threadId: string, note: ThreadNote) => void;
  /** Opens a new note large */
  onNewNote: (threadId: string) => void;
  onDeleteNote: (threadId: string, note: ThreadNote) => void;
  onSwitchMessageVersion?: (threadId: string, messageId: string, index: number) => void;
  onKeepOnlyActiveVersion?: (threadId: string, messageId: string) => void;
  onUpgradeMessage?: (
    threadId: string,
    msg: ChatMessage,
    previousUserMsg: ChatMessage | undefined,
    rung: UpgradeLadderRung
  ) => void;
  onManualJumpMessage?: (
    threadId: string,
    msg: ChatMessage,
    previousUserMsg: ChatMessage | undefined,
    jump: ManualJumpChoice
  ) => void;
  onTryNextInChain?: (threadId: string) => void;
  onSendMessage: (
    threadId: string,
    text: string,
    useWebSearch: boolean,
    options?: SendMessageOptions
  ) => void;
  onCancelRequest: (threadId: string) => void;
  onDismissError: (threadId: string) => void;
  onCompleteExternalPaste: (threadId: string, pastedReply: string) => void;
  onCopyPromptForExternalError: (threadId: string, targetId?: string) => void;
  onRetryViaDirectApi?: (threadId: string) => void;
  onForceBoxVisionOcr?: (thread: HighlightThread) => void;
  onCreateSideQuestion: (params: {
    parentThread: HighlightThread;
    parentSideQuestionId?: string;
    parentMessageId: string;
    quotedText: string;
    quotedPrefix?: string;
    quotedSuffix?: string;
    anchor?: SideQuestionAnchor;
    parentReplyExcerpt: string;
  }) => Promise<SideQuestionThread>;
  onSendSideQuestionMessage: (
    sqId: string,
    text: string,
    useWebSearch: boolean,
    options?: SendMessageOptions
  ) => void;
  onCancelSideQuestionRequest: (sqId: string) => void;
  onDeleteSideQuestionMessage: (sqId: string, messageId: string) => void;
  onUpdateSideQuestionReply: (sqId: string, message: ChatMessage) => void;
  onDeleteSideQuestion: (sqId: string) => void;
  onCopyOrMoveSideQuestionToMain: (sq: SideQuestionThread, move: boolean) => void;
  onUpdateThreadExcerpt?: (
    threadId: string,
    patch: { selectedText?: string; useRawExcerpt?: boolean }
  ) => void;
  onFixExcerpt?: FixExcerpt;
  onUpdateSideQuestionExcerpt?: (
    sqId: string,
    patch: { quotedText?: string; useRawExcerpt?: boolean }
  ) => void;
  onNotify: (
    message: string,
    options?: { actionLabel?: string; onAction?: () => void; durationMs?: number }
  ) => void;
  onChangeAutoSendMode: (mode: AutoSendMode) => void;
  onSelectMode: (modeId: string) => void;
  onOpenModesManager: () => void;
  onOpenPresetManager: () => void;
  onToggleBriefMode: () => void;
  onSelectAgent: (agentId: string) => void;
  onSelectRelayModel?: (model: RelayPick) => void;
  onSelectRelayThinking?: (thinking: NativeRelayThinking) => void;
  onSelectThinking?: (thinking: ThinkingSelection) => void;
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
  const maxW = Math.max(MIN_SIDEBAR_WIDTH, Math.floor(window.innerWidth * 0.62));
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


export const ChatPopup: React.FC<ChatPopupProps> = ({
  thread,
  overlappingThreads,
  hierarchyMap,
  requestState,
  liveRun = null,
  contextPreview,
  contextOverride = null,
  onChangeContextOverride,
  showAiContextOnPage = false,
  onSetAiContextOnPage,
  onRequestContext,
  contextFailed,
  isAppendTarget = false,
  onStartAppendArea,
  onCancelAppendArea,
  onRemoveExtraArea,
  onJumpToPage,
  anchor,
  settings,
  modes,
  activeMode,
  presets,
  agentOptions,
  onUpdateImages,
  relayPresence,
  sideQuestions,
  sideQuestionRequestStates,
  isRunningBoxVisionOcr = false,
  focusMessageRequest = null,
  isDocked,
  sidebarWidth,
  onHalf,
  onChangeSidebarWidth,
  onToggleDock,
  onSwitchThread,
  onJumpToPdfHighlight,
  onClose,
  onDeleteThread,
  onToggleHideThread,
  onDeleteMessage,
  onFoldMessages,
  onCarryChat,
  onMakePlain,
  onSaveNote,
  onNewNote,
  onDeleteNote,
  onSwitchMessageVersion,
  onKeepOnlyActiveVersion,
  onUpgradeMessage,
  onManualJumpMessage,
  onTryNextInChain,
  onSendMessage,
  onCancelRequest,
  onDismissError,
  onCompleteExternalPaste,
  onCopyPromptForExternalError,
  onRetryViaDirectApi,
  onForceBoxVisionOcr,
  onCreateSideQuestion,
  onSendSideQuestionMessage,
  onCancelSideQuestionRequest,
  onDeleteSideQuestionMessage,
  onUpdateSideQuestionReply,
  onDeleteSideQuestion,
  onCopyOrMoveSideQuestionToMain,
  onUpdateThreadExcerpt,
  onFixExcerpt,
  onUpdateSideQuestionExcerpt,
  onNotify,
  onChangeAutoSendMode,
  onSelectMode,
  onOpenModesManager,
  onOpenPresetManager,
  onToggleBriefMode,
  onSelectAgent,
  onSelectRelayModel,
  onSelectRelayThinking,
  onSelectThinking,
  onOpenSettings,
}) => {
  const prefs = settings.preferences;
  const resolvedCropUrl = useThreadCropUrl(thread);
  const hasBoxCrop = threadHasBoxCropImage(thread);
  const sidebarOnLeft = prefs.sidebarPosition === 'left';

  const [isSlideOverDrawer, setIsSlideOverDrawer] = useState(() => isNarrowOrPortraitViewport());
  const [isTouchDevice, setIsTouchDevice] = useState<boolean>(() => detectTouchDevice());
  const [quoteDraft, setQuoteDraft] = useState<ActiveQuoteDraft | null>(null);
  const chatChoice = useChatChoice(thread.messages, quoteDraft?.messageId);
  const [isPreviewExpanded, setIsPreviewExpanded] = useState(false);
  const [editingExcerptThreadId, setEditingExcerptThreadId] = useState<string | null>(null);
  const [excerptDraft, setExcerptDraft] = useState('');
  const excerptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const isEditingExcerpt = editingExcerptThreadId === thread.id;

  const organizedExcerpt = useMemo(
    () =>
      thread.rawSelectedText
        ? thread.selectedText
        : organizeRawExcerptFallback(thread.selectedText) || thread.selectedText,
    [thread.selectedText, thread.rawSelectedText]
  );
  const rawExcerpt = thread.rawSelectedText ?? thread.selectedText;
  const thing = thread.spot ? 'page chat' : 'highlight';
  const isRawExcerptMode = Boolean(thread.useRawExcerpt);
  const effectiveExcerpt = getEffectiveThreadExcerpt({
    ...thread,
    selectedText: organizedExcerpt,
    rawSelectedText: rawExcerpt,
    useRawExcerpt: isRawExcerptMode,
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const isContextOpen = drawerOpen && showAiContextOnPage;
  const toggleContext = () => {
    blurActiveInput();
    if (!isContextOpen) onRequestContext();
    setDrawerOpen(!isContextOpen);
    onSetAiContextOnPage(!isContextOpen);
  };
  const notes = useMemo(() => liveNotes(thread), [thread]);
  const boards = useBoards();
  const myBoards = boards.filter((b) => b.board?.threadId === thread.id);
  const linkEnd = { kind: 'thread', id: thread.id } as const;
  const linkedItems = useLinkedItems(linkEnd);
  const canBePlain =
    myBoards.length === 0 &&
    thread.type === 'text' &&
    !thread.spot &&
    !thread.extraAreas?.length &&
    !thread.imageLibrary?.grids.length &&
    !thread.imageLibrary?.attachments.length &&
    !requestState;
  const [view, setView] = useState<ThreadView>('all');
  const [isChatLogOpen, setIsChatLogOpen] = useState(false);
  const [isFilterOpen, setIsFilterOpen] = useState(false);
  const [isAutoSendMenuOpen, setIsAutoSendMenuOpen] = useState(false);
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [lightboxImageUrl, setLightboxImageUrl] = useState<string | null>(null);
  const [isResizing, setIsResizing] = useState(false);
  const [deliveredMessageId, setDeliveredMessageId] = useState<string | null>(null);
  const [jumpHighlightId, setJumpHighlightId] = useState<string | null>(null);
  const [returnScrollTop, setReturnScrollTop] = useState<number | null>(null);

  // Side-question state (switchable Docked sidebar vs Floating window + optional desktop split)
  const [activeSideQuestionId, setSideId] = useState<string | null>(null);
  const setActiveSideQuestionId = useCallback((id: string | null) => {
    blurActiveInput();
    setSideId(id);
  }, []);
  const [sideQuestionFocusNonce, setSideQuestionFocusNonce] = useState<number>(0);
  const [sideQuestionLayout, setSideQuestionLayout] = useState<SideQuestionLayoutPref>(
    () => prefs.defaultSideQuestionLayout
  );
  const [isSideSplitMode, setIsSideSplitMode] = useState(false);
  const savedMainScrollTopRef = useRef<number>(0);

  // External bridge inline paste sheet fallback (for iPad Safari) & self-paste warning
  const [isPasteSheetOpen, setIsPasteSheetOpen] = useState(false);
  const [manualPasteDraft, setManualPasteDraft] = useState('');
  const [selfPasteWarning, setSelfPasteWarning] = useState(false);

  // Independent Mode & Model/Provider Filters
  const [selectedModeFilters, setSelectedModeFilters] = useState<string[]>([]);
  const [selectedModelFilters, setSelectedModelFilters] = useState<string[]>([]);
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
  const { replySelection, replySelectionRef, interactingWithQuoteRef, updateReplySelection } =
    useReplySelection(popupRef, messagesContainerRef, thread.messages, prefs.replySelectionAction);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );
  const resizeRef = useRef<{ startX: number; origWidth: number; width: number; frame: number; book: (SlidingBook & { width: number }) | null } | null>(null);
  const endSlide = (drag: NonNullable<typeof resizeRef.current>) => {
    cancelAnimationFrame(drag.frame);
    resizeRef.current = null;
    const panel = popupRef.current;
    if (!panel) return;
    panel.classList.remove('chat-sliding');
    panel.style.transform = '';
  };
  // A chat that closes during the drag gives the book its place back
  useEffect(() => () => {
    if (!resizeRef.current) return;
    cancelAnimationFrame(resizeRef.current.frame);
    resizeRef.current.book?.end();
  }, []);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const jumpTimerRef = useRef<number | null>(null);
  const returnTimerRef = useRef<number | null>(null);
  const isNearBottomRef = useRef<boolean>(true);
  const prevMsgSnapshotRef = useRef<{ count: number; lastId: string | null }>({
    count: thread.messages.length,
    lastId: thread.messages[thread.messages.length - 1]?.id ?? null,
  });

  const activeModel = getActiveModelId(settings);
  const activeAgentId = getActiveAgentId(settings);
  const isSending = requestState?.status === 'pending';
  const isWaitingExternal = requestState?.status === 'waiting_external';
  const errorState = requestState?.status === 'error' ? requestState : null;
  const streamingText = requestState?.streamingText || '';

  const threadNode = hierarchyMap.get(thread.id);
  const threadDepth = threadNode?.depth ?? 0;
  const threadColor = threadNode?.color ?? getDepthColorToken(threadDepth);

  const activeSideQuestion = useMemo(
    () => sideQuestions.find((sq) => sq.id === activeSideQuestionId) ?? null,
    [sideQuestions, activeSideQuestionId]
  );

  const detachedQuestions = useMemo(() => {
    const replies = new Map<string, Set<string>>();
    for (const parent of [thread, ...sideQuestions]) {
      replies.set(parent.id, new Set(parent.messages.map((msg) => msg.id)));
    }
    return sideQuestions.filter((sq) =>
      sq.parentThreadId === thread.id &&
      !replies.get(sq.parentSideQuestionId ?? thread.id)?.has(sq.parentMessageId)
    );
  }, [thread, sideQuestions]);

  const sideQuestionsByMessageId = useMemo(() => {
    const map = new Map<string, SideQuestionThread[]>();
    for (const sq of sideQuestions) {
      if (sq.parentSideQuestionId) continue;
      const list = map.get(sq.parentMessageId);
      if (list) list.push(sq);
      else map.set(sq.parentMessageId, [sq]);
    }
    return map;
  }, [sideQuestions]);

  const chatTurns = useMemo(() => buildChatTurns(thread.messages, presets), [thread.messages, presets]);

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
      shownByFilter: visibleMessages,
      totalReplies,
      matchingReplies,
      hasPinnedNewTurn,
    };
  }, [chatTurns, isFiltering, activeModeFilters, activeModelFilters, pinnedAfterTimestamp]);

  // While a filter is on, every message that passes it is shown as it is
  const isTidy = useSwitches().tidyReworks && !isFiltering;
  const tidyChat = useReworks(thread.messages, isSending, isTidy);
  const { shownByFilter } = turnVisibility;
  const visibleMessages = useMemo(() => shownByFilter.filter((m) => !tidyChat.isHidden(m.id)), [shownByFilter, tidyChat]);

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

  useLayoutEffect(() => {
    if (!anchor || isDocked || isSlideOverDrawer) return;
    const w = Math.min(POPUP_WIDTH, window.innerWidth - VIEWPORT_PAD * 2);
    const h = Math.min(POPUP_HEIGHT, window.innerHeight - VIEWPORT_PAD * 2);
    const nextPos = computeAnchoredPosition(anchor, w, h);
    const id = requestAnimationFrame(() => setPos(nextPos));
    return () => cancelAnimationFrame(id);
  }, [anchor, isDocked, isSlideOverDrawer]);

  // Desktop Cmd+V / Ctrl+V instant capture while External Bridge catcher is waiting
  const acceptPastedReply = useCallback(
    (rawText: string, forceAccept = false) => {
      const cleaned = cleanPastedExternalReply(rawText);
      if (!cleaned) {
        onNotify('Clipboard is empty. Copy the AI reply first.');
        return;
      }
      if (
        !forceAccept &&
        isLikelySelfPaste(
          cleaned,
          requestState?.externalPromptHash,
          requestState?.externalCompiledPrompt
        )
      ) {
        setSelfPasteWarning(true);
        setManualPasteDraft(cleaned);
        setIsPasteSheetOpen(true);
        return;
      }
      setSelfPasteWarning(false);
      setIsPasteSheetOpen(false);
      setManualPasteDraft('');
      onCompleteExternalPaste(thread.id, cleaned);
    },
    [requestState, onCompleteExternalPaste, thread.id, onNotify]
  );

  useEffect(() => {
    if (!isWaitingExternal) return;
    const onPaste = (e: ClipboardEvent) => {
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && (activeEl.tagName === 'TEXTAREA' || activeEl.tagName === 'INPUT')) {
        return;
      }
      const text = e.clipboardData?.getData('text/plain') || '';
      if (text.trim()) {
        e.preventDefault();
        acceptPastedReply(text);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [isWaitingExternal, acceptPastedReply]);

  const handleOneTapPasteButton = async () => {
    const res = await readTextFromClipboard();
    if (res.ok && res.text.trim()) {
      acceptPastedReply(res.text);
    } else {
      // iPad Safari programmatic read blocked -> clean inline paste sheet fallback
      setSelfPasteWarning(false);
      setManualPasteDraft('');
      setIsPasteSheetOpen(true);
    }
  };

  // Preserve reading position on new AI replies (strictly never hijacks scroll during streaming!)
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
        const pendingLine = isTidy && lastMsg.rework ? document.getElementById('popup-pending-indicator') : null;
        if (pendingLine) pendingLine.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        else messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      });
      return () => cancelAnimationFrame(rafId);
    }

    const wasNearBottom = isNearBottomRef.current;
    const targetId = lastMsg.id;
    const rafId = requestAnimationFrame(() => {
      const container = messagesContainerRef.current;
      if (container?.dataset.view === 'notes') {
        setDeliveredMessageId(targetId);
        return;
      }
      const bubbleEl = container?.querySelector(
        `[data-assistant-bubble="${CSS.escape(targetId)}"]`
      ) as HTMLElement | null;

      if (isTidy && lastMsg.rework && bubbleEl) {
        // It stands where the first answer was, so it is only announced when that is off the screen
        setDeliveredMessageId(showBeginning(bubbleEl) ? null : targetId);
        return;
      }

      if (!wasNearBottom && prefs.newReplyScrollBehavior !== 'auto_scroll') {
        setDeliveredMessageId(targetId);
        return;
      }

      if (container && bubbleEl) {
        const containerRect = container.getBoundingClientRect();
        const bubbleRect = bubbleEl.getBoundingClientRect();
        const targetTop = Math.max(0, container.scrollTop + (bubbleRect.top - containerRect.top) - 8);
        container.scrollTo({ top: targetTop, behavior: 'smooth' });
      }
      setDeliveredMessageId(null);
    });
    return () => cancelAnimationFrame(rafId);
  }, [thread.messages, prefs.newReplyScrollBehavior, isTidy]);

  const scrollToDeliveredReply = useCallback(() => {
    const targetId = deliveredMessageId;
    setDeliveredMessageId(null);
    if (!targetId) return;
    // The reply is not on screen in the Notes view
    flushSync(() => setView((v) => (v === 'notes' ? 'all' : v)));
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
      if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
      if (returnTimerRef.current !== null) window.clearTimeout(returnTimerRef.current);
    };
  }, []);

  const confirmReplyQuote = useCallback(() => {
    const snap = replySelectionRef.current;
    if (!snap) return;
    updateReplySelection(null);
    interactingWithQuoteRef.current = false;
    setQuoteDraft({
      text: snap.text,
      messageId: snap.messageId,
      prefix: snap.quotedPrefix,
      suffix: snap.quotedSuffix,
    });
    window.getSelection()?.removeAllRanges();
  }, [updateReplySelection, replySelectionRef, interactingWithQuoteRef]);

  const { create: createPlain } = usePlainHighlights();
  const highlightSelection = () => {
    const snap = replySelectionRef.current;
    interactingWithQuoteRef.current = false;
    if (!snap) return;
    updateReplySelection(null);
    window.getSelection()?.removeAllRanges();
    createPlain(toPassage(snap, thread.id));
  };

  const createSideQuestion = async (snap: ReplyTextSelection, parentSideQuestionId?: string) => {
    blurActiveInput();
    if (!parentSideQuestionId && messagesContainerRef.current) {
      savedMainScrollTopRef.current = messagesContainerRef.current.scrollTop;
    }
    const created = await onCreateSideQuestion({
      parentThread: thread,
      parentSideQuestionId,
      parentMessageId: snap.messageId,
      quotedText: snap.text,
      quotedPrefix: snap.quotedPrefix,
      quotedSuffix: snap.quotedSuffix,
      anchor: snap.anchor,
      parentReplyExcerpt: snap.parentReplyExcerpt,
    });
    if (!parentSideQuestionId) setSideQuestionLayout(prefs.defaultSideQuestionLayout);
    setActiveSideQuestionId(created.id);
    setSideQuestionFocusNonce((n) => n + 1);
  };

  const confirmAskInSideView = async () => {
    const snap = replySelectionRef.current;
    if (!snap) return;
    updateReplySelection(null);
    interactingWithQuoteRef.current = false;
    window.getSelection()?.removeAllRanges();
    await createSideQuestion(snap);
  };

  const handleOpenExistingSideQuestion = useCallback(
    (sq: SideQuestionThread) => {
      if (messagesContainerRef.current) {
        savedMainScrollTopRef.current = messagesContainerRef.current.scrollTop;
      }
      setSideQuestionLayout(prefs.defaultSideQuestionLayout);
      setActiveSideQuestionId(sq.id);
      setSideQuestionFocusNonce((n) => n + 1);
    },
    [prefs.defaultSideQuestionLayout, setActiveSideQuestionId, setSideQuestionLayout]
  );

  const handleBackFromDockedSideQuestion = useCallback(() => {
    const restoreTop = savedMainScrollTopRef.current;
    setActiveSideQuestionId(null);
    setIsSideSplitMode(false);
    requestAnimationFrame(() => {
      if (messagesContainerRef.current) {
        messagesContainerRef.current.scrollTop = restoreTop;
      }
    });
  }, [setActiveSideQuestionId, setIsSideSplitMode]);

  const dismissReplySelection = useCallback(() => {
    interactingWithQuoteRef.current = false;
    updateReplySelection(null);
    window.getSelection()?.removeAllRanges();
  }, [updateReplySelection, interactingWithQuoteRef]);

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

  const recordReturnPosition = useCallback((originTop: number, destTop: number) => {
    if (Math.abs(destTop - originTop) > 180) {
      setReturnScrollTop(originTop);
      if (returnTimerRef.current !== null) window.clearTimeout(returnTimerRef.current);
      returnTimerRef.current = window.setTimeout(() => {
        setReturnScrollTop(null);
      }, 9000);
    }
  }, []);

  const jumpToMessage = useCallback(
    (
      messageId: string,
      clearFiltersFirst = false,
      quoteFlash?: {
        text: string;
        prefix?: string;
        suffix?: string;
        sideHighlightId?: string;
        startOffset?: number;
        endOffset?: number;
      }
    ) => {
      setIsChatLogOpen(false);
      const isShown = messagesContainerRef.current?.querySelector(`[data-message-id="${CSS.escape(messageId)}"]`);
      if (!isShown) setView('all');
      messageId = revealMessage(messageId);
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
          const prevTop = container.scrollTop;
          const containerRect = container.getBoundingClientRect();
          const targetRect = targetEl.getBoundingClientRect();
          const nextTop = Math.max(
            0,
            container.scrollTop + (targetRect.top - containerRect.top) - 10
          );
          recordReturnPosition(prevTop, nextTop);
          container.scrollTo({ top: nextTop, behavior: 'smooth' });

          let spanFlashed = false;
          if (quoteFlash?.text || quoteFlash?.sideHighlightId) {
            spanFlashed = flashQuotedSpanInMessage(targetEl, quoteFlash.text, {
              prefix: quoteFlash.prefix,
              suffix: quoteFlash.suffix,
              sideHighlightId: quoteFlash.sideHighlightId,
              startOffset: quoteFlash.startOffset,
              endOffset: quoteFlash.endOffset,
            });
          }
          if (!spanFlashed) {
            setJumpHighlightId(messageId);
            if (jumpTimerRef.current !== null) window.clearTimeout(jumpTimerRef.current);
            jumpTimerRef.current = window.setTimeout(() => {
              setJumpHighlightId((cur) => (cur === messageId ? null : cur));
            }, 1700);
          }
        }
      };

      if (clearFiltersFirst || !isShown) {
        requestAnimationFrame(() => requestAnimationFrame(performScroll));
      } else {
        requestAnimationFrame(performScroll);
      }
    },
    [recordReturnPosition]
  );

  // Jump to a specific message when navigated from Unified Search (Annotations / Both)
  useEffect(() => {
    if (!focusMessageRequest || focusMessageRequest.threadId !== thread.id) return;
    const { messageId, isNote, sideQuestionId, mark, query } = focusMessageRequest;
    let tries = 0;
    const go = () => {
      if (sideQuestionId) {
        if (tries === 0) {
          setSideQuestionLayout(prefs.defaultSideQuestionLayout);
          setActiveSideQuestionId(sideQuestionId);
        }
        if (!messageId) return;
        // The panel appears once its messages have been read from storage
        const bubble = document.querySelector<HTMLElement>(
          `[data-side-question-panel="${CSS.escape(sideQuestionId)}"] [data-message-id="${CSS.escape(revealMessage(messageId))}"]`
        );
        const words = mark?.exact ?? query?.trim() ?? '';
        if (!bubble) {
          if (tries++ < 20) timer = window.setTimeout(go, 100);
        } else if (words.length < 2 || !flashQuotedSpanInMessage(bubble, words, { ...mark, sideHighlightId: mark?.id })) {
          bubble.scrollIntoView({ block: 'center' });
        }
        return;
      }
      if (tries === 0) setActiveSideQuestionId(null);
      if (messageId === excerptId(thread.id)) {
        // The passage itself, above the messages. It is shown first, and then found.
        setIsPreviewExpanded(true);
        const passage = popupRef.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"]`);
        if (passage) flashQuotedSpanInMessage(passage, mark?.exact ?? '', { ...mark, sideHighlightId: mark?.id });
        else if (tries++ < 20) timer = window.setTimeout(go, 100);
        return;
      }
      if (!messageId) {
        setView((v) => (v === 'notes' ? 'all' : v));
        return;
      }
      jumpToMessage(
        messageId,
        true,
        mark
          ? { text: mark.exact, prefix: mark.prefix, suffix: mark.suffix, sideHighlightId: mark.id }
          : query && query.trim().length >= 2
            ? { text: query.trim() }
            : undefined
      );
      // The note on its own, without the conversation around it
      if (isNote) setView('notes');
    };
    let timer = window.setTimeout(go, 60);
    return () => window.clearTimeout(timer);
  }, [focusMessageRequest, thread.id, jumpToMessage, prefs.defaultSideQuestionLayout, setActiveSideQuestionId]);

  // Click-to-Jump handler for any quoted chat segment (user quote block, Addressing chip, or Side-Question header)
  const handleJumpToQuote = useCallback(
    (payload: QuoteJumpPayload) => {
      // Find target message by stored ID first, or fallback text search across assistant replies
      let targetMsg = payload.messageId
        ? thread.messages.find((m) => m.id === payload.messageId)
        : undefined;

      if (!targetMsg && payload.messageId) {
        onNotify('Original message was deleted.');
        return;
      }

      if (!targetMsg && payload.quotedText) {
        const needle = payload.quotedText.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 48);
        targetMsg = thread.messages.find(
          (m) => m.role === 'model' && m.text.replace(/\s+/g, ' ').toLowerCase().includes(needle)
        );
      }

      if (!targetMsg) {
        onNotify('Original message was deleted.');
        return;
      }

      const isHiddenByFilter =
        isFiltering && !shownByFilter.some((m) => m.id === targetMsg!.id);

      if (isHiddenByFilter) {
        onNotify('Quoted message is hidden by active filters.', {
          actionLabel: 'Clear filter & jump',
          durationMs: 5500,
          onAction: () =>
            jumpToMessage(targetMsg!.id, true, {
              text: payload.quotedText,
              prefix: payload.prefix,
              suffix: payload.suffix,
              sideHighlightId: payload.sideHighlightId,
              startOffset: payload.startOffset,
              endOffset: payload.endOffset,
            }),
        });
        return;
      }

      jumpToMessage(targetMsg.id, false, {
        text: payload.quotedText,
        prefix: payload.prefix,
        suffix: payload.suffix,
        sideHighlightId: payload.sideHighlightId,
        startOffset: payload.startOffset,
        endOffset: payload.endOffset,
      });
    },
    [thread.messages, isFiltering, shownByFilter, jumpToMessage, onNotify]
  );

  const jumpToSideSource = () => {
    const sq = activeSideQuestion;
    if (!sq) return;
    const parent = sideQuestions.find((item) => item.id === sq.parentSideQuestionId);
    const quotedText = sq.anchor?.exact ?? sq.quotedText;
    const options = {
      prefix: sq.anchor?.prefix ?? sq.quotedPrefix,
      suffix: sq.anchor?.suffix ?? sq.quotedSuffix,
      sideHighlightId: sq.id,
      startOffset: sq.anchor?.startOffset,
      endOffset: sq.anchor?.endOffset,
    };
    if (!parent) {
      handleBackFromDockedSideQuestion();
      requestAnimationFrame(() => handleJumpToQuote({ messageId: sq.parentMessageId, quotedText, ...options }));
      return;
    }
    setActiveSideQuestionId(parent.id);
    requestAnimationFrame(() => {
      flushSync(() => void revealMessage(sq.parentMessageId));
      const bubble = document.querySelector<HTMLElement>(
        `[data-side-question-panel="${CSS.escape(parent.id)}"] [data-assistant-bubble="${CSS.escape(sq.parentMessageId)}"]`
      );
      if (!bubble) return onNotify('Original message was deleted.');
      if (!flashQuotedSpanInMessage(bubble, quotedText, options)) {
        bubble.scrollIntoView({ block: 'center' });
      }
    });
  };

  // Dragging handlers for opt-in desktop floating popup
  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isSlideOverDrawer || isDocked || isFull) return;
    const target = e.target as HTMLElement;
    if (target.closest('button')) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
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

  // Drag-to-resize edge handle for docked sidebar (supports both right and left sidebar positions)
  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDocked || isSlideOverDrawer) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const panel = popupRef.current;
    const side = sidebarOnLeft ? 'left' : 'right';
    const from = clampSidebarWidth(sidebarWidth);
    const book = panel && slidingBookBeside(panel, side);
    resizeRef.current = {
      startX: e.clientX,
      origWidth: from,
      width: from,
      frame: 0,
      book: book ? { ...book, width: book.begin(side, widthOnScreen(from) - widthOnScreen(0)) } : null,
    };
    if (book) panel.classList.add('chat-sliding');
    setIsResizing(true);
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = resizeRef.current;
    if (!drag) return;
    const deltaX = sidebarOnLeft ? e.clientX - drag.startX : drag.startX - e.clientX;
    drag.width = clampSidebarWidth(drag.origWidth + deltaX);
    // The Pencil and the finger report more often than the screen draws
    drag.frame ||= requestAnimationFrame(() => {
      drag.frame = 0;
      if (!drag.book) {
        onChangeSidebarWidth(drag.width);
        return;
      }
      const wider = widthOnScreen(drag.width) - widthOnScreen(drag.origWidth);
      if (popupRef.current) popupRef.current.style.transform = `translateX(${sidebarOnLeft ? wider : -wider}px)`;
      drag.book.to(drag.book.width - wider);
    });
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = resizeRef.current;
    if (!drag) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    endSlide(drag);
    flushSync(() => {
      onChangeSidebarWidth(drag.width);
      setIsResizing(false);
    });
    drag.book?.end();
  };

  // The same functions every time, so a message is only drawn again when it changes
  const messageActions = useMemo<Pick<React.ComponentProps<typeof ChatMessageBubble>, 'onSwitchVersion' | 'onKeepOnlyVersion' | 'onUpgrade' | 'onManualJump'>>(
    () => ({
      onSwitchVersion: onSwitchMessageVersion && ((mid, idx) => onSwitchMessageVersion(thread.id, mid, idx)),
      onKeepOnlyVersion: onKeepOnlyActiveVersion && ((mid) => onKeepOnlyActiveVersion(thread.id, mid)),
      onUpgrade: onUpgradeMessage && ((m, prev, rung) => onUpgradeMessage(thread.id, m, prev, rung)),
      onManualJump: onManualJumpMessage && ((m, prev, jump) => onManualJumpMessage(thread.id, m, prev, jump)),
    }),
    [thread.id, onSwitchMessageVersion, onKeepOnlyActiveVersion, onUpgradeMessage, onManualJumpMessage]
  );

  const handleSubmitFromComposer = useCallback(
    (promptText: string, webSearchFlag: boolean, options?: SendMessageOptions) => {
      const currentQuote = quoteDraft;
      setQuoteDraft(null);
      updateReplySelection(null);
      if (isFiltering) {
        setPinnedAfterTimestamp((prev) => prev ?? Date.now() - 1000);
      }
      onSendMessage(thread.id, promptText, webSearchFlag, {
        ...options,
        ...(currentQuote && !options?.quotedText
          ? {
              quotedText: currentQuote.text,
              quotedMessageId: currentQuote.messageId,
              quotedPrefix: currentQuote.prefix,
              quotedSuffix: currentQuote.suffix,
            }
          : currentQuote
            ? {
                quotedMessageId: currentQuote.messageId,
                quotedPrefix: currentQuote.prefix,
                quotedSuffix: currentQuote.suffix,
              }
            : {}),
        briefMode: options?.briefMode ?? settings.briefMode,
      });
    },
    [thread.id, onSendMessage, quoteDraft, updateReplySelection, isFiltering, settings.briefMode]
  );

  const handleRework = useCallback(
    (rework: Rework, msg: ChatMessage) => {
      if (isSending) return;
      setQuoteDraft(null);
      updateReplySelection(null);
      if (isFiltering) {
        setPinnedAfterTimestamp((prev) => prev ?? Date.now() - 1000);
      }
      const { text, options } = reworkRequest(rework, msg);
      onSendMessage(thread.id, text, false, options);
    },
    [isSending, thread.id, onSendMessage, updateReplySelection, isFiltering]
  );

  const handleFold = useCallback((id: string, on: boolean) => onFoldMessages(thread.id, [id], on), [onFoldMessages, thread.id]);
  const foldedIds = thread.messages.filter((m) => m.fold?.on).map((m) => m.id);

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

  const handleRetryOriginalAgent = useCallback(
    (msg: ChatMessage, prevUserMsg?: ChatMessage) => {
      if (isSending || !msg.originalAgentId) return;
      onSendMessage(
        thread.id,
        prevUserMsg ? prevUserMsg.text : msg.addressedLabel || 'Please answer again.',
        false,
        {
          presets: prevUserMsg?.presets ?? msg.presetsUsed,
          quotedText: prevUserMsg?.quotedText ?? msg.quotedExcerpt,
          quotedMessageId: prevUserMsg?.quotedMessageId ?? msg.quotedMessageId,
          briefMode: msg.briefMode ?? settings.briefMode,
          modeId: msg.modeId,
          agentId: msg.originalAgentId,
          disableFallback: true,
          // Another answer to the same question, not the question a second time
          targetMessageId: msg.id,
        }
      );
    },
    [isSending, onSendMessage, thread.id, settings.briefMode]
  );

  const handleDeleteSingleMessage = useCallback(
    (messageId: string) => {
      if (deliveredMessageId === messageId) {
        setDeliveredMessageId(null);
      }
      onDeleteMessage(thread.id, messageId);
    },
    [deliveredMessageId, onDeleteMessage, thread.id]
  );

  const startNote = () => {
    if (view === 'chat') setView('all');
    onNewNote(thread.id);
  };

  // Only fills the question box. Nothing goes to the AI until the reader presses Send.
  const putNoteInChat = (note: ThreadNote) => {
    const draft = composerRef.current?.getDraftText().trimEnd();
    composerRef.current?.setDraftText(draft ? `${draft}\n${note.text}` : note.text);
    if (view === 'notes') setView('all');
    onNotify('Note copied into the question box. Press Send when you are ready.');
  };

  const renderNote = (note: ThreadNote) => (
    <NoteCard
      key={note.id}
      thread={thread}
      note={note}
      highlighted={jumpHighlightId === note.id}
      onSave={(text) => onSaveNote(thread.id, { ...note, text, updatedAt: Date.now() })}
      onDelete={() => onDeleteNote(thread.id, note)}
      onUseInChat={() => putNoteInChat(note)}
    />
  );

  // In "All", a note sits by time between questions, but never between a question and its answer
  const notesInChat = view === 'all' && !isFiltering ? notes : [];
  const notesBefore = new Map<string, ThreadNote[]>();
  let placed = 0;
  visibleMessages.forEach((msg, idx, all) => {
    if (msg.role === 'model' && all[idx - 1]?.role === 'user') return;
    const from = placed;
    while (placed < notesInChat.length && notesInChat[placed].createdAt < msg.timestamp) placed++;
    if (placed > from) notesBefore.set(msg.id, notesInChat.slice(from, placed));
  });
  const notesAtEnd = notesInChat.slice(placed);

  const handleClearQuote = useCallback(() => {
    setQuoteDraft(null);
  }, []);

  const canSplitDesktop =
    typeof window !== 'undefined' && window.innerWidth >= 1200 && isDocked && !isSlideOverDrawer;
  const showDockedSideFull = Boolean(
    activeSideQuestion && sideQuestionLayout === 'docked' && !isSideSplitMode
  );
  const showDockedSideSplit = Boolean(
    activeSideQuestion && sideQuestionLayout === 'docked' && isSideSplitMode && canSplitDesktop
  );

  /** With a side chat beside it, the chat is wider than what was chosen */
  const widthOnScreen = (chosen: number) =>
    showDockedSideSplit
      ? Math.min(Math.round(window.innerWidth * 0.68), Math.max(760, clampSidebarWidth(chosen) + 340))
      : clampSidebarWidth(chosen);
  const effectiveSidebarWidth = widthOnScreen(sidebarWidth);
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

  const isFull = useFullPanel() === 'chat';
  const layoutMode: 'drawer' | 'sidebar' | 'floating' = isSlideOverDrawer
    ? 'drawer'
    : isDocked
      ? 'sidebar'
      : 'floating';

  const densityClass =
    prefs.chatDensity === 'compact'
      ? 'chat-density-compact'
      : prefs.chatDensity === 'comfortable'
        ? 'chat-density-comfortable'
        : '';

  const containerClasses =
    layoutMode === 'drawer'
      ? `fixed inset-y-0 ${sidebarOnLeft ? 'left-0 border-r' : 'right-0 border-l'} z-30 flex w-full flex-col border-[var(--border-subtle)] bg-[var(--bg-surface)] sm:w-[min(92vw,440px)] shadow-xl ${densityClass}`
      : layoutMode === 'sidebar'
        ? `relative z-20 flex h-full shrink-0 flex-row ${sidebarOnLeft ? 'border-r' : 'border-l'} border-[var(--border-subtle)] bg-[var(--bg-surface)] ${densityClass}`
        : `animate-popup-in fixed z-30 flex flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-xl ${densityClass}`;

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

  const streamingPreviewMsg: ChatMessage | null =
    isSending && streamingText
      ? {
          id: '__streaming__',
          role: 'model',
          text: streamingText,
          timestamp: requestState?.startedAt ?? 0,
          model: requestState?.model || activeModel,
          providerLabel: requestState?.providerLabel,
          modeName: requestState?.modeName || activeMode.name,
          briefMode: requestState?.briefMode,
        }
      : null;

  // The answer while it is written, and the line that says so. Reworking an answer shows both right below that answer.
  const isLiveInPlace = tidyChat.pendingFor !== undefined;
  const liveReply = (
    <>
      {view !== 'notes' && streamingPreviewMsg && (
        <ChatMessageBubble
          msg={streamingPreviewMsg}
          activeModel={requestState?.model || activeModel}
          theme={settings.theme}
          isSending={true}
          isStreaming={true}
          presets={presets}
          displayPrefs={prefs}
          onRetryDiagram={() => {}}
          onDeleteMessage={() => {}}
        />
      )}

      {isSending && (
        <div
          id="popup-pending-indicator"
          className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]"
        >
          <span className="flex min-w-0 items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
            <span className="truncate">
              {requestState?.statusNotice ||
                `Thinking with ${requestState?.model || activeModel}… (safe to close)`}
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
    </>
  );

  const isTransientApiError =
    errorState &&
    (errorState.errorStatus === 503 ||
      errorState.errorStatus === 429 ||
      errorState.errorCode === 'rate_limit' ||
      errorState.errorCode === 'overload');
  const isRelayError =
    errorState &&
    (errorState.agentId === 'relay:gemini_web' ||
      errorState.errorCode === 'relay_offline' ||
      errorState.errorCode === 'model_unavailable' ||
      errorState.errorCode === 'dom_switch_failed');

  return (
    <ImageViewerLayout value={prefs.imageSearch.viewerLayout}>
      {layoutMode === 'drawer' && (
        <div data-chat-scrim
          className="fixed inset-0 z-[29] bg-black/35"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        ref={popupRef}
        id="gemini-chat-popup"
        data-chat-layout={layoutMode}
        aria-label="MarginMD Study Chat"
        className={`${containerClasses} ${isFull ? 'panel-full' : ''}`}
        style={containerStyle}
      >
        {/* Drag-to-resize edge handle for docked sidebar */}
        {layoutMode === 'sidebar' && !isFull && (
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
            className={`absolute inset-y-0 ${
              sidebarOnLeft ? '-right-1.5' : '-left-1.5'
            } z-20 w-3 cursor-col-resize touch-none transition-colors ${
              isResizing ? 'bg-[var(--accent)]/35' : 'hover:bg-[var(--accent)]/20'
            }`}
          />
        )}

        {/* Docked Side-Question Full Replacement View */}
        {showDockedSideFull && activeSideQuestion ? (
          <div className="flex h-full min-w-0 flex-1 flex-col">
            <SideQuestionPanel
              onUpdateImages={onUpdateImages}
              onUpdateExcerpt={onUpdateSideQuestionExcerpt}
              key={activeSideQuestion.id}
              sideQuestion={activeSideQuestion}
              parentThread={thread}
              contextPreview={contextPreview}
              contextFailed={contextFailed}
              onRequestContext={onRequestContext}
              layout="docked"
              isSplitMode={false}
              canSplitDesktop={canSplitDesktop}
              focusPulseNonce={sideQuestionFocusNonce}
              excerptNonce={focusMessageRequest?.messageId === excerptId(activeSideQuestion.id) ? focusMessageRequest.nonce : 0}
              requestState={sideQuestionRequestStates[activeSideQuestion.id] ?? null}
              settings={settings}
              modes={modes}
              activeMode={activeMode}
              presets={presets}
              agentOptions={agentOptions}
              activeAgentId={activeAgentId}
              relayPresence={relayPresence}
              onToggleLayout={() => {
                setIsSideSplitMode(false);
                setSideQuestionLayout('floating');
              }}
              onToggleSplit={() => setIsSideSplitMode((v) => !v)}
              onHalf={isSlideOverDrawer ? undefined : () => onHalf()}
              onBackToMain={handleBackFromDockedSideQuestion}
              onClose={handleBackFromDockedSideQuestion}
              onJumpToParentQuote={jumpToSideSource}
              sideQuestions={sideQuestions}
              onNavigate={setActiveSideQuestionId}
              onAskNested={createSideQuestion}
              onSendMessage={onSendSideQuestionMessage}
              onCancelRequest={onCancelSideQuestionRequest}
              onDeleteMessage={onDeleteSideQuestionMessage}
              onUpdateReply={onUpdateSideQuestionReply}
              onDeleteSideQuestion={(id) => {
                setActiveSideQuestionId(null);
                onDeleteSideQuestion(id);
              }}
              onCopyOrMoveToMain={(sq, move) => {
                onCopyOrMoveSideQuestionToMain(sq, move);
                if (move) setActiveSideQuestionId(null);
              }}
              onSelectMode={onSelectMode}
              onSelectAgent={onSelectAgent}
              onSelectRelayModel={onSelectRelayModel}
              onSelectRelayThinking={onSelectRelayThinking}
              onSelectThinking={onSelectThinking}
              onOpenModesManager={onOpenModesManager}
              onOpenPresetManager={onOpenPresetManager}
              onToggleBriefMode={onToggleBriefMode}
            />
          </div>
        ) : (
          /* Main Highlight Thread Pane */
          <div className="relative flex h-full min-w-0 flex-1 flex-col overflow-hidden">
            {/* Slim Single-Row Header */}
            <div
              onPointerDown={handleHeaderPointerDown}
              onPointerMove={handleHeaderPointerMove}
              onPointerUp={handleHeaderPointerUp}
              onPointerCancel={handleHeaderPointerUp}
              className={`flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] py-1 pr-1.5 pl-3 select-none ${
                layoutMode === 'floating' ? 'cursor-grab active:cursor-grabbing' : ''
              }`}
            >
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                {layoutMode === 'floating' && (
                  <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                )}
                <span
                  id="popup-level-badge"
                  data-highlight-depth={threadDepth}
                  data-highlight-color={threadColor.name}
                  title={`Highlight Level ${threadDepth} (${threadColor.semanticLabel || threadColor.name})`}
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
                  {threadDepth > 0 && <span>L{threadDepth}</span>}
                </span>
                {/* The highlighted words are the title. A tap shows all of them. */}
                <button
                  type="button"
                  id="popup-preview-toggle"
                  aria-expanded={isPreviewExpanded}
                  onClick={() => setIsPreviewExpanded((v) => !v)}
                  title={isPreviewExpanded ? 'Hide the full excerpt' : 'Show the full excerpt'}
                  className="min-h-9 min-w-0 flex-1 text-left leading-tight hover:text-[var(--accent)]"
                >
                  <span className="flex items-center gap-1 text-xs font-semibold">
                    <span className="truncate">
                      {cleanPdfExcerptPreview(effectiveExcerpt) || threadTitle(thread)}
                    </span>
                    {Array.isArray(thread.extraAreas) && thread.extraAreas.length > 0 && (
                      <span
                        data-excerpt-extra-count="true"
                        className="shrink-0 rounded-full bg-[var(--bg-elevated)] px-1.5 font-mono-code text-[9.5px] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)]"
                      >
                        +{thread.extraAreas.length}
                      </span>
                    )}
                    {isPreviewExpanded ? <ChevronUp className="h-3.5 w-3.5 shrink-0" /> : <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />}
                  </span>
                  <span className="block truncate text-[10px] text-[var(--text-muted)]">
                    p.{thread.pageNumber}
                    {thread.lessonAnchor && ' · 📗 Compare'}
                    {thread.spot && threadTitle(thread) !== PAGE_CHAT && ` · ${PAGE_CHAT}`}
                    {prefs.footerShowTimestamp && (
                      <span data-highlight-time> · {formatMoment(thread.createdAt)}</span>
                    )}
                    {contextOverride && !isPreviewExpanded && (
                      <span data-excerpt-override-pill="true" className="font-semibold text-[var(--accent)]">
                        {' '}· {getContextExtentMeta(contextOverride).shortLabel}
                      </span>
                    )}
                  </span>
                </button>
                <button
                  type="button"
                  id="popup-jump-btn"
                  aria-label={`Go to this ${thing} on the page`}
                  title={`Go to this ${thing} on the page`}
                  onClick={() => onJumpToPdfHighlight?.(thread)}
                  className="grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                >
                  <MapPin className="h-4 w-4" />
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                {(chatTurns.length > 1 || isChatLogOpen) && (
                  <button
                    type="button"
                    id="popup-chat-log-btn"
                    aria-expanded={isChatLogOpen}
                    onClick={() => {
                      setIsChatLogOpen((v) => !v);
                      setIsFilterOpen(false);
                    }}
                    title="List of the questions, to jump to one"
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

                {/* Otherwise it is in the More menu */}
                {turnVisibility.totalReplies > 0 && (isFilterOpen || isFiltering) && (
                  <button
                    type="button"
                    id="popup-filter-btn"
                    aria-expanded={isFilterOpen}
                    onClick={() => {
                      setIsFilterOpen((v) => !v);
                      setIsChatLogOpen(false);
                    }}
                    title="Show only some answers, by Mode or model"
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

                {!isSlideOverDrawer && <HalfButton onHalf={() => onHalf(showDockedSideSplit ? 340 : 0)} />}
                <FullButton panel="chat" className="max-sm:hidden" />

                {/* What is used now and then */}
                <div className="relative">
                  <button
                    type="button"
                    id="popup-more-btn"
                    aria-label="More"
                    title="More"
                    aria-expanded={isMoreOpen}
                    onClick={() => setIsMoreOpen((v) => !v)}
                    className="relative rounded-md p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                  >
                    <Ellipsis className="h-4 w-4" />
                    {thread.isHidden && <span className="absolute top-0.5 right-0.5 h-2 w-2 rounded-full bg-amber-500" />}
                  </button>
                  {isMoreOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setIsMoreOpen(false)} aria-hidden="true" />
                      <div id="popup-more-menu" className="animate-popup-in absolute top-full right-0 z-50 mt-1.5 w-60 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl" onClick={() => setIsMoreOpen(false)}>
                        <button type="button" id="popup-toggle-hide-highlight-btn" aria-pressed={Boolean(thread.isHidden)} onClick={() => onToggleHideThread(thread.id)} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]">
                          {thread.isHidden ? <Eye className="h-4 w-4 text-[var(--accent)]" /> : <EyeOff className="h-4 w-4 text-[var(--accent)]" />}
                          {thread.isHidden ? `Show this ${thing} on the page` : `Hide this ${thing} on the page`}
                        </button>
                        {turnVisibility.totalReplies > 1 && !isFilterOpen && !isFiltering && (
                          <button type="button" id="popup-more-filter-btn" onClick={() => { setIsFilterOpen(true); setIsChatLogOpen(false); }} className={moreItem}>
                            <SlidersHorizontal className="h-4 w-4 text-[var(--accent)]" />
                            Show only some answers
                          </button>
                        )}
                        {foldedIds.length < thread.messages.length && (
                          <button type="button" id="popup-more-fold-btn" onClick={() => onFoldMessages(thread.id, thread.messages.map((m) => m.id), true)} className={moreItem}>
                            <FoldVertical className="h-4 w-4 text-[var(--accent)]" />
                            Hide all messages so far
                          </button>
                        )}
                        {foldedIds.length > 0 && (
                          <button type="button" id="popup-more-unfold-btn" onClick={() => onFoldMessages(thread.id, foldedIds, false)} className={moreItem}>
                            <UnfoldVertical className="h-4 w-4 text-[var(--accent)]" />
                            Show hidden messages ({foldedIds.length})
                          </button>
                        )}
                        {onStartAppendArea && !isAppendTarget && (
                          <button type="button" id="popup-more-area-btn" onClick={() => onStartAppendArea(thread.id)} className={moreItem}>
                            <Plus className="h-4 w-4 text-[var(--accent)]" />
                            Add another area of the page
                          </button>
                        )}
                        <button type="button" id="popup-more-context-btn" aria-pressed={isContextOpen} onClick={toggleContext} className={moreItem}>
                          <Layers className="h-4 w-4 text-[var(--accent)]" />
                          {isContextOpen ? 'Hide what the AI is given' : 'Show what the AI is given'}
                        </button>
                        {layoutMode === 'sidebar' && !isFull && (
                          <button type="button" id="popup-wide-toggle-btn" aria-pressed={isWideMode} onClick={handleToggleWide} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]">
                            <MoveHorizontal className="h-4 w-4 text-[var(--accent)]" />
                            {isWideMode ? 'Make the chat narrower' : 'Make the chat wider'}
                          </button>
                        )}
                        {!isSlideOverDrawer && !isFull && (
                          <button type="button" id="popup-dock-toggle-btn" onClick={onToggleDock} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]">
                            {isDocked ? <PictureInPicture2 className="h-4 w-4 text-[var(--accent)]" /> : <PanelRight className="h-4 w-4 text-[var(--accent)]" />}
                            {isDocked ? 'Move to a floating window' : 'Fix beside the page'}
                          </button>
                        )}
                        <button type="button" id="popup-autosend-btn" data-autosend-mode={settings.autoSendOnNewHighlight} onClick={() => setIsAutoSendMenuOpen(true)} className="flex min-h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]">
                          <Zap className="h-4 w-4 text-[var(--accent)]" />
                          Ask by itself: {presets.find((p) => p.id === settings.autoSendOnNewHighlight)?.label ?? 'off'}
                        </button>
                      </div>
                    </>
                  )}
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
                        className="animate-popup-in absolute top-full right-0 z-50 mt-1.5 max-h-64 w-56 overflow-y-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl"
                      >
                        <p className="px-2 py-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                          For each new highlight, ask by itself
                        </p>
                        {(
                          [
                            { id: 'off', label: 'Off' },
                            ...presets.filter((p) => !p.hidden).map((p) => ({
                              id: p.id,
                              label: p.label,
                            })),
                          ] as Array<{ id: AutoSendMode; label: string }>
                        ).map((opt) => {
                          const active = settings.autoSendOnNewHighlight === opt.id;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => {
                                onChangeAutoSendMode(opt.id);
                                setIsAutoSendMenuOpen(false);
                              }}
                              className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[11.5px] ${
                                active
                                  ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]'
                                  : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                              }`}
                            >
                              <span className="truncate">{opt.label}</span>
                              {active && <Check className="h-3 w-3 shrink-0" />}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  id="popup-delete-btn"
                  aria-label={thread.spot ? 'Delete this page chat' : 'Delete this highlight and chat'}
                  title={thread.spot ? 'Delete this page chat' : 'Delete this highlight and chat'}
                  aria-pressed={confirmDelete}
                  onClick={() => setConfirmDelete((v) => !v)}
                  className="grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                >
                  <Trash2 className="h-4 w-4" />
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

            {/* Overlap Switcher Bar */}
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
                        : threadTitle(item, `Highlight p.${item.pageNumber}`);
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
                          aria-pressed={isCurrent}
                          onClick={() => onSwitchThread(item.id)}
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
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Inline Delete Confirmation */}
            {confirmDelete && (
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-red-200 bg-red-50 px-3 py-1.5 text-xs text-red-900 dark:border-red-900/50 dark:bg-red-950/50 dark:text-red-200">
                <span>{thread.spot ? 'Delete this page chat and its notes?' : 'Delete this highlight, its chat and notes?'}</span>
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

            {/* Collapsible Highlight / Cropped Region Preview (Click PDF quote to jump!) */}
            <div data-chat-excerpt className="flex shrink-0 flex-col *:data-thread-tools:order-last border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
              {/* Shown with the full excerpt, or while one of them is in use */}
              {(isPreviewExpanded || isAppendTarget || isContextOpen) && (
              <div data-excerpt-tools className="flex flex-wrap items-center gap-1.5 px-3 pt-1.5">
                {/* Feature 4: + Add area button */}
                {onStartAppendArea && (
                  <button
                    type="button"
                    id="excerpt-add-area-btn"
                    aria-pressed={isAppendTarget}
                    onClick={() => {
                      if (isAppendTarget) onCancelAppendArea?.();
                      else onStartAppendArea(thread.id);
                    }}
                    title={
                      isAppendTarget
                        ? 'Cancel adding area to this highlight'
                        : 'Append another text selection or box region to this highlight'
                    }
                    className={`inline-flex shrink-0 items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                      isAppendTarget
                        ? 'border-[#0f766e] bg-[#0f766e] text-white shadow-xs'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
                    }`}
                  >
                    <Plus className="h-2.5 w-2.5" />
                    <span>{isAppendTarget ? 'Adding…' : 'Add area'}</span>
                  </button>
                )}

                <ContextToggle open={isContextOpen} onToggle={toggleContext} />

                {/* Manual Force Vision OCR action on Box highlights */}
                {thread.type === 'box' && hasBoxCrop && onForceBoxVisionOcr && (
                  <button
                    type="button"
                    disabled={isRunningBoxVisionOcr}
                    onClick={() => onForceBoxVisionOcr(thread)}
                    title="Force Vision OCR on this boxed region"
                    className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    {isRunningBoxVisionOcr ? (
                      <Loader2 className="h-2.5 w-2.5 animate-spin" />
                    ) : (
                      <ScanText className="h-2.5 w-2.5" />
                    )}
                    <span>Read text</span>
                  </button>
                )}

              </div>
              )}

              <ThreadImages key={thread.id} id={thread.id} excerpt={effectiveExcerpt || thread.contextSnapshot?.topic || ''}
                library={thread.imageLibrary} preferences={prefs} presence={relayPresence} onUpdate={onUpdateImages}
                last={<LinkedChips end={linkEnd} />}
                holdsMore={myBoards.length + linkedItems.length > 0}
                tools={
                  <>
                    <NewBoardButton threadId={thread.id} page={thread.pageNumber} start={prefs.notes.boardPaper} />
                    <AddNoteButton onClick={startNote} />
                    <LinkButton end={linkEnd} className={toolButton} />
                    {notes.length > 0 && <NotesChip count={notes.length} isOn={view === 'notes'} onClick={() => setView(view === 'notes' ? 'all' : 'notes')} />}
                  </>
                }>
                <ThreadBoards boards={myBoards} />
              </ThreadImages>

              {/* The title says how many there are */}
              {(isPreviewExpanded || isAppendTarget) && Array.isArray(thread.extraAreas) && thread.extraAreas.length > 0 && (
                <div
                  data-excerpt-extra-areas="true"
                  className="flex flex-wrap items-center gap-1 border-t border-[var(--border-subtle)]/70 px-3 py-1"
                >
                  <span className="text-[9.5px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                    Added:
                  </span>
                  {thread.extraAreas.map((area) => (
                    <span
                      key={area.id}
                      data-extra-area-chip={area.id}
                      className="inline-flex items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-0.5 pr-1 pl-2 text-[10px] font-medium text-[var(--text-secondary)]"
                    >
                      <button
                        type="button"
                        onClick={() => onJumpToPage?.(area.page)}
                        title={
                          area.text
                            ? `Jump to page ${area.page}: "${area.text.slice(0, 80)}"`
                            : `Jump to page ${area.page}`
                        }
                        className="hover:text-[var(--accent)]"
                      >
                        p.{area.page} · {area.kind === 'box' ? 'Box' : 'Text'}
                      </button>
                      {onRemoveExtraArea && (
                        <button
                          type="button"
                          aria-label={`Remove appended area on page ${area.page}`}
                          title="Remove this appended area"
                          onClick={() => onRemoveExtraArea(thread.id, area.id)}
                          className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-red-500/15 hover:text-red-600"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}

              {isPreviewExpanded && (
                <div className="space-y-2 px-3 pt-1.5 pb-2.5">
                  {resolvedCropUrl && (
                    <div className="group relative overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white">
                      <img
                        src={resolvedCropUrl ?? undefined}
                        alt="Cropped PDF region"
                        className="max-h-36 w-full cursor-zoom-in object-contain"
                        onClick={() => setLightboxImageUrl(resolvedCropUrl)}
                      />
                    </div>
                  )}
                  {Array.isArray(thread.extraAreas) &&
                    thread.extraAreas.some((a) => a.kind === 'box') && (
                      <div className="grid grid-cols-2 gap-1.5">
                        {thread.extraAreas
                          .filter((a) => a.kind === 'box')
                          .map((area) => (
                            <ExtraAreaBoxThumbnail
                              key={area.id}
                              area={area}
                              onClickImage={setLightboxImageUrl}
                            />
                          ))}
                      </div>
                    )}
                  {(effectiveExcerpt || rawExcerpt || isEditingExcerpt) && (
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <div
                          role="group"
                          aria-label="Excerpt format"
                          data-excerpt-mode-toggle="true"
                          className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10px]"
                        >
                          <button
                            type="button"
                            aria-pressed={!isRawExcerptMode}
                            onPointerDown={blurActiveInput}
                            onClick={() => {
                              setEditingExcerptThreadId(null);
                              onUpdateThreadExcerpt?.(thread.id, { useRawExcerpt: false });
                            }}
                            className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                              !isRawExcerptMode
                                ? 'bg-[var(--accent)] text-white'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            Organized
                          </button>
                          <button
                            type="button"
                            aria-pressed={isRawExcerptMode}
                            onPointerDown={blurActiveInput}
                            onClick={() => {
                              setEditingExcerptThreadId(null);
                              onUpdateThreadExcerpt?.(thread.id, { useRawExcerpt: true });
                            }}
                            className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                              isRawExcerptMode
                                ? 'bg-[var(--accent)] text-white'
                                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            Raw
                          </button>
                        </div>

                        {onUpdateThreadExcerpt && !isEditingExcerpt && (
                          <button
                            type="button"
                            id="excerpt-edit-btn"
                            onClick={() => {
                              setExcerptDraft(effectiveExcerpt);
                              setEditingExcerptThreadId(thread.id);
                              window.requestAnimationFrame(() => excerptTextareaRef.current?.focus());
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                          >
                            <Pencil className="h-2.5 w-2.5" />
                            <span>Edit</span>
                          </button>
                        )}
                      </div>

                      {onFixExcerpt && onUpdateThreadExcerpt && !thread.lessonAnchor && !isEditingExcerpt && (
                        <ExcerptFixer
                          key={thread.id}
                          thread={thread}
                          onFix={onFixExcerpt}
                          onChange={(patch) => onUpdateThreadExcerpt(thread.id, patch)}
                        />
                      )}

                      {isEditingExcerpt ? (
                        <div className="space-y-1.5">
                          <textarea
                            ref={excerptTextareaRef}
                            value={excerptDraft}
                            onChange={(e) => setExcerptDraft(e.target.value)}
                            rows={4}
                            aria-label="Edit highlight excerpt"
                            className="w-full resize-y rounded-md border border-[var(--accent)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--text-primary)] focus:outline-none"
                          />
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingExcerptThreadId(null)}
                              className="rounded-md px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              id="excerpt-save-btn"
                              onClick={() => {
                                const trimmed = excerptDraft.trim();
                                if (trimmed) {
                                  onUpdateThreadExcerpt?.(thread.id, {
                                    selectedText: trimmed,
                                    useRawExcerpt: false,
                                  });
                                }
                                setEditingExcerptThreadId(null);
                              }}
                              className="inline-flex items-center gap-1 rounded-md bg-[#0f766e] px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-[#0d645d]"
                            >
                              <Check className="h-3 w-3" />
                              <span>Save</span>
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div
                          data-message-id={excerptId(thread.id)}
                          title="Tap to see it on the page. Select words to highlight them."
                          className="max-h-40 w-full cursor-pointer overflow-y-auto rounded-md border-l-2 bg-[var(--bg-subtle)] px-2.5 py-1.5 text-left text-xs leading-relaxed text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          style={{ borderLeftColor: threadColor.accent }}
                        >
                          <OwnWords key={effectiveExcerpt} id={excerptId(thread.id)} kind="excerpt" text={effectiveExcerpt}
                            onTap={() => onJumpToPdfHighlight?.(thread)} />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Per-Highlight Quick Context-Range Override (temporary; leaves global default unchanged) */}
                  {onChangeContextOverride &&
                    (() => {
                      const globalRadius = prefs.pipeline.contextRadius;
                      const effectiveRadius = contextOverride ?? globalRadius;
                      const meta = getContextExtentMeta(effectiveRadius);
                      const isOverridden =
                        contextOverride !== null && contextOverride !== globalRadius;
                      const readoutChars =
                        typeof activeContext?.contextChars === 'number'
                          ? activeContext.contextChars
                          : isOverridden
                            ? meta.defaultMaxChars
                            : clampContextMaxChars(globalRadius, prefs.pipeline.contextMaxChars);

                      const handleStep = (delta: -1 | 1) => {
                        const next = stepContextExtent(effectiveRadius, delta);
                        onChangeContextOverride(next === globalRadius ? null : next);
                      };

                      return (
                        <div
                          data-excerpt-context-override="true"
                          data-context-radius={effectiveRadius}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[10.5px]"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            <Layers className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                            <span className="font-semibold text-[var(--text-primary)]">
                              Context
                            </span>
                            {isOverridden && (
                              <span className="rounded bg-[var(--accent-soft)] px-1 py-0.2 text-[9px] font-semibold text-[var(--accent)]">
                                Override
                              </span>
                            )}
                            <span
                              data-excerpt-context-readout="true"
                              className="truncate font-mono-code text-[10px] text-[var(--text-muted)]"
                            >
                              {formatContextBudgetReadout(readoutChars)}
                              {activeContext?.pageRangeLabel
                                ? ` · ${activeContext.pageRangeLabel}`
                                : ''}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {isOverridden && (
                              <button
                                type="button"
                                id="excerpt-context-reset-btn"
                                onClick={() => onChangeContextOverride(null)}
                                title={`Reset to global default (${getContextExtentMeta(globalRadius).shortLabel})`}
                                className="inline-flex h-6 items-center gap-0.5 rounded px-1.5 text-[10px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)]"
                              >
                                <RotateCcw className="h-2.5 w-2.5" />
                                <span>Reset</span>
                              </button>
                            )}
                            <button
                              type="button"
                              id="excerpt-context-step-down"
                              disabled={meta.index <= 0}
                              onClick={() => handleStep(-1)}
                              aria-label="Narrow context for this highlight"
                              title="Narrow context for this highlight only"
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <Minus className="h-3 w-3" />
                            </button>
                            <span
                              data-excerpt-context-label="true"
                              className="min-w-[78px] text-center font-semibold text-[var(--text-primary)]"
                            >
                              {meta.shortLabel}
                            </span>
                            <button
                              type="button"
                              id="excerpt-context-step-up"
                              disabled={meta.index >= CONTEXT_EXTENT_STOPS.length - 1}
                              onClick={() => handleStep(1)}
                              aria-label="Widen context for this highlight"
                              title="Widen context for this highlight only"
                              className="inline-flex h-6 w-6 items-center justify-center rounded border border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <Plus className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })()}
                </div>
              )}
            </div>

            {isContextOpen && (
              <ContextPreview thread={thread} snapshot={contextPreview} failed={contextFailed} />
            )}

            {/* Chat Log Outline Panel */}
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
                    const matchesFilter =
                      turnVisibility.matchesByAnchor.get(turn.anchorMessageId) ?? true;
                    const isFilteredOut = isFiltering && !matchesFilter;
                    const replyModel = turn.modelMsg
                      ? getMessageModelFilterKey(turn.modelMsg)
                      : undefined;
                    const replyMode = turn.modelMsg?.modeName;
                    const replyBrief = Boolean(turn.modelMsg?.briefMode);

                    return (
                      <button
                        key={turn.anchorMessageId}
                        type="button"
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
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {view !== 'all' && <ThreadViewBar view={view} noteCount={notes.length} onChangeView={setView} />}

            {/* Independent Mode & Provider/Model Filter Panel */}
            {isFilterOpen && turnVisibility.totalReplies > 0 && (
              <div
                id="chat-filter-panel"
                role="region"
                aria-label="Filter Chat Replies"
                className="animate-popup-in shrink-0 space-y-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-semibold tracking-wide text-[var(--text-secondary)] uppercase">
                    Filter Replies (Mode &amp; Provider / Model)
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

                {modeFilterOptions.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[10px] font-semibold text-[var(--text-muted)]">Mode</p>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setPinnedAfterTimestamp(null);
                          setSelectedModeFilters([]);
                        }}
                        className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                          activeModeFilters.length === 0
                            ? 'border-[#0f766e] bg-[#0f766e] text-white'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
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
                            onClick={() => toggleModeFilter(opt.key)}
                            className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                              selected
                                ? 'border-[#0f766e] bg-[#0f766e] text-white'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {modelFilterOptions.length > 0 && (
                  <div className="space-y-1">
                    <p className="text-[10px] font-semibold text-[var(--text-muted)]">
                      Provider / Model
                    </p>
                    <div className="flex flex-wrap gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setPinnedAfterTimestamp(null);
                          setSelectedModelFilters([]);
                        }}
                        className={`rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${
                          activeModelFilters.length === 0
                            ? 'border-[#0f766e] bg-[#0f766e] text-white'
                            : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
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
                            onClick={() => toggleModelFilter(modelName)}
                            className={`rounded-full border px-2 py-0.5 font-mono-code text-[10.5px] font-medium ${
                              selected
                                ? 'border-[#0f766e] bg-[#0f766e] text-white'
                                : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]'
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

            {/* Active Filter Banner */}
            {isFiltering && (
              <div
                id="chat-active-filter-banner"
                className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--accent)]/30 bg-[var(--accent-soft)] px-3 py-1.5 text-[11px]"
              >
                <div className="min-w-0 flex-1 text-[var(--text-primary)]">
                  <span className="font-semibold text-[var(--accent)]">Filtered:</span>{' '}
                  <span className="font-medium">{activeFilterSummaryLabel}</span>{' '}
                  <span className="text-[var(--text-muted)]">
                    ({turnVisibility.matchingReplies}/{turnVisibility.totalReplies})
                  </span>
                </div>
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="shrink-0 rounded-full bg-[var(--bg-surface)] px-2.5 py-0.5 text-[10.5px] font-semibold text-[var(--accent)] ring-1 ring-[var(--accent)]/35 hover:bg-[var(--accent)] hover:text-white"
                >
                  Clear filters
                </button>
              </div>
            )}

            {/* Scrollable Messages Area + Floating Return & Delivery Pills */}
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div
                ref={messagesContainerRef}
                id="chat-messages-scroll"
                data-view={view}
                onScroll={() => {
                  const el = messagesContainerRef.current;
                  if (el) {
                    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
                    isNearBottomRef.current = distanceFromBottom <= 80;

                    if (deliveredMessageId && view !== 'notes') {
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
                <div className="full-fit space-y-3 px-3.5 py-3">
                  {view === 'notes' && notes.length === 0 && (
                    <p className="py-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                      No notes here yet. The AI never sees your notes unless you tap
                      &ldquo;Use in chat&rdquo;.
                    </p>
                  )}
                  {view === 'notes' && notes.map(renderNote)}
                  {view !== 'notes' && detachedQuestions.length > 0 && (
                    <div className="flex flex-wrap gap-1 text-xs text-[var(--text-muted)]">
                      Side questions with unavailable sources
                      {detachedQuestions.map((sq) => (
                        <button key={sq.id} type="button" onClick={() => handleOpenExistingSideQuestion(sq)}
                          className="max-w-full truncate rounded-lg bg-[var(--accent-soft)] px-2 text-[var(--accent)]">
                          “{sq.quotedText}”
                        </button>
                      ))}
                    </div>
                  )}
                  {view === 'notes' ? null : thread.messages.length === 0 && !streamingPreviewMsg ? (
                    <div className="flex flex-col items-start gap-2 py-2">
                      {resolvedCropUrl && !isPreviewExpanded && (
                        <div className="mb-1 w-full overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white">
                          <img
                            src={resolvedCropUrl ?? undefined}
                            alt="Cropped PDF region"
                            className="max-h-36 w-full cursor-zoom-in object-contain"
                            onClick={() => setLightboxImageUrl(resolvedCropUrl)}
                          />
                        </div>
                      )}
                      <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                        {thread.spot ? (
                          <>Ask anything about this page. The AI gets the text of page {thread.pageNumber}{!thread.spot.whole && ' and sees which part you tapped'}. Drag the round button on the page to move this chat.</>
                        ) : (
                          <>Ask anything about this {thread.type === 'box' ? 'picture' : 'passage'}. The AI also
                          gets the text around it ({activeContext?.pageRangeLabel ?? `page ${thread.pageNumber}`}).</>
                        )}
                      </p>
                      {canBePlain && (
                        <button
                          type="button"
                          data-make-plain
                          onClick={() => onMakePlain(thread.id)}
                          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        >
                          <Highlighter className="h-3.5 w-3.5" />
                          Keep as a plain highlight, without a chat
                        </button>
                      )}
                    </div>
                  ) : visibleMessages.length === 0 && !streamingPreviewMsg ? (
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
                    <ChatParts
                      all={thread.messages}
                      shown={visibleMessages}
                      isSending={isSending}
                      onGoOn={(chat) => {
                        chatChoice.choose(chat);
                        composerRef.current?.focus();
                      }}
                      onCarry={(chat, on) => {
                        onCarryChat(thread.id, chat.holder.id, on);
                        if (on) chatChoice.choose(MAIN_CHAT);
                      }}
                      render={(first, idx) => {
                      const reworked = tidyChat.of(first);
                      const msg = reworked?.msg ?? first;
                      let previousUserMsg = reworked?.question;
                      if (msg.role === 'model' && !previousUserMsg) {
                        for (let j = idx - 1; j >= 0; j--) {
                          if (visibleMessages[j].role === 'user') {
                            previousUserMsg = visibleMessages[j];
                            break;
                          }
                        }
                      }
                      return (
                        <React.Fragment key={first.id}>
                        {notesBefore.get(first.id)?.map(renderNote)}
                        <ChatMessageBubble
                          msg={msg}
                          linkChat="thread"
                          linkChatId={thread.id}
                          previousUserMsg={previousUserMsg}
                          activeModel={activeModel}
                          theme={settings.theme}
                          isSending={isSending}
                          isJumpHighlighted={jumpHighlightId === msg.id}
                          presets={presets}
                          sideQuestions={
                            msg.role === 'model' ? sideQuestionsByMessageId.get(msg.id) : undefined
                          }
                          activeSideQuestionId={activeSideQuestionId}
                          displayPrefs={prefs}
                          reworks={reworked?.reworks}
                          onRework={handleRework}
                          modes={modes}
                          onFold={handleFold}
                          onRetryDiagram={handleRetryDiagram}
                          onDeleteMessage={handleDeleteSingleMessage}
                          onJumpToQuote={handleJumpToQuote}
                          onOpenSideQuestion={handleOpenExistingSideQuestion}
                          onRetryOriginalAgent={handleRetryOriginalAgent}
                          upgradeLadder={prefs.smartRouter?.upgradeLadder}
                          upgradeLadderEnabled={prefs.smartRouter?.upgradeLadderEnabled}
                          relayEnabled={prefs.pcRelay?.enabled}
                          agentOptions={agentOptions}
                          onSwitchVersion={messageActions.onSwitchVersion}
                          onKeepOnlyVersion={messageActions.onKeepOnlyVersion}
                          onUpgrade={messageActions.onUpgrade}
                          onManualJump={messageActions.onManualJump}
                          hasEarlier={hasAnswerBefore(thread.messages, msg)}
                        />
                        {tidyChat.pendingFor === first.id && liveReply}
                        </React.Fragment>
                      );
                      }}
                    />
                  )}

                  {!isLiveInPlace && liveReply}

                  {notesAtEnd.map(renderNote)}

                  <div ref={messagesEndRef} />
                </div>
              </div>

              {/* Temporary ← Return pill after long quote jump */}
              {returnScrollTop !== null && (
                <div className="pointer-events-none absolute top-2.5 right-3 z-20">
                  <button
                    type="button"
                    id="quote-jump-return-pill"
                    onClick={() => {
                      const top = returnScrollTop;
                      setReturnScrollTop(null);
                      messagesContainerRef.current?.scrollTo({ top, behavior: 'smooth' });
                    }}
                    className="animate-popup-in pointer-events-auto inline-flex items-center gap-1 rounded-full bg-[#171b20] px-3 py-1 text-[11px] font-semibold text-white shadow-md dark:bg-[#eaf0f4] dark:text-[#101418]"
                  >
                    <ArrowUpLeft className="h-3 w-3" />
                    <span>Return</span>
                  </button>
                </div>
              )}

              {/* Subtle floating delivery pill */}
              {deliveredMessageId && (
                <div className="pointer-events-none absolute inset-x-0 bottom-2.5 z-20 flex justify-center">
                  <button
                    type="button"
                    id="reply-delivered-pill"
                    onClick={scrollToDeliveredReply}
                    className="animate-popup-in pointer-events-auto inline-flex items-center gap-1.5 rounded-full bg-[#0f766e] px-3.5 py-1.5 text-xs font-semibold text-white shadow-md ring-1 ring-white/20 hover:bg-[#0d645d]"
                  >
                    <span>Reply delivered</span>
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {/* Desktop Dual Selection Popover inside AI Reply */}
            {replySelection && !isTouchDevice && (
              <div
                id="chat-quote-floating-popover"
                style={{ left: `${replySelection.buttonX}px`, top: `${replySelection.buttonY}px` }}
                className="animate-popup-in absolute z-40 flex items-center gap-1 rounded-full bg-[#171b20] p-1 text-white shadow-lg ring-1 ring-white/15"
              >
                <button
                  type="button"
                  data-plain-highlight-btn
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    interactingWithQuoteRef.current = true;
                    highlightSelection();
                  }}
                  onClick={highlightSelection}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/15"
                >
                  <Highlighter className="h-3 w-3" />
                  <span>Highlight</span>
                </button>
                {!replySelection.own && prefs.replySelectionAction !== 'side' && (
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
                    className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-white/15"
                  >
                    <Quote className="h-3 w-3" />
                    <span>Quote in chat</span>
                  </button>
                )}
                {!replySelection.own && prefs.replySelectionAction !== 'quote' && (
                  <button
                    id="chat-side-question-floating-btn"
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      interactingWithQuoteRef.current = true;
                      void confirmAskInSideView();
                    }}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void confirmAskInSideView();
                    }}
                    className="inline-flex items-center gap-1 rounded-full bg-[#0f766e] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#0d645d]"
                  >
                    <MessageSquarePlus className="h-3 w-3" />
                    <span>Ask in side view</span>
                  </button>
                )}
              </div>
            )}

            {/* Touch / iPadOS Dual Action Bar inside AI Reply */}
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
                className="animate-popup-in flex shrink-0 flex-wrap items-center gap-1.5 border-t border-[var(--accent)]/35 bg-[var(--accent-soft)] px-3 py-2"
              >
                <div className="min-w-[120px] flex-1">
                  <p className="truncate text-xs text-[var(--text-primary)]">
                    “{replySelection.text}”
                  </p>
                </div>
                <button
                  type="button"
                  data-plain-highlight-btn
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    highlightSelection();
                  }}
                  onClick={highlightSelection}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)]"
                >
                  <Highlighter className="h-3 w-3" />
                  <span>Highlight</span>
                </button>
                {!replySelection.own && prefs.replySelectionAction !== 'side' && (
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      confirmReplyQuote();
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--accent)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--accent)]"
                  >
                    <Quote className="h-3 w-3" />
                    <span>Quote</span>
                  </button>
                )}
                {!replySelection.own && prefs.replySelectionAction !== 'quote' && (
                  <button
                    type="button"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void confirmAskInSideView();
                    }}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-[11px] font-semibold text-white"
                  >
                    <MessageSquarePlus className="h-3 w-3" />
                    <span>Side view</span>
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Dismiss selection"
                  onPointerDown={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dismissReplySelection();
                  }}
                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-secondary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* External App Bridge Active Catcher Bar */}
            {isWaitingExternal && (
              <div
                id="external-bridge-catcher-bar"
                className="mx-3 mb-2 shrink-0 space-y-2 rounded-xl border border-[var(--accent)]/45 bg-[var(--accent-soft)] p-2.5 text-xs"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-[var(--accent)]">
                      Waiting for reply from {requestState?.externalTargetLabel || 'External AI'}…
                    </p>
                    <p className="text-[10.5px] text-[var(--text-secondary)]">
                      Prompt copied! Paste in the external app, copy its reply, then tap Paste Reply (or press Cmd/Ctrl+V).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onCancelRequest(thread.id)}
                    aria-label="Cancel waiting for external reply"
                    className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    id="external-bridge-paste-btn"
                    onClick={() => void handleOneTapPasteButton()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0d645d]"
                  >
                    <ClipboardCheck className="h-3.5 w-3.5" />
                    <span>Paste Reply</span>
                  </button>

                  {requestState?.externalCompiledPrompt && (
                    <button
                      type="button"
                      onClick={() => {
                        void copyTextToClipboard(requestState.externalCompiledPrompt!).then(() => {
                          onNotify('Prompt copied to clipboard again.');
                        });
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)]"
                    >
                      <ClipboardCopy className="h-3 w-3" />
                      <span>Copy prompt again</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setIsPasteSheetOpen((v) => !v)}
                    className="text-[11px] font-medium text-[var(--accent)] underline underline-offset-2"
                  >
                    Manual paste box
                  </button>
                </div>

                {isPasteSheetOpen && (
                  <div className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2">
                    {selfPasteWarning && (
                      <p className="rounded bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 dark:bg-amber-950/50 dark:text-amber-200">
                        That looks like your own outgoing prompt! Copy the AI&apos;s reply first, or
                        click &ldquo;Accept anyway&rdquo;.
                      </p>
                    )}
                    <textarea
                      rows={4}
                      value={manualPasteDraft}
                      onChange={(e) => {
                        setManualPasteDraft(e.target.value);
                        setSelfPasteWarning(false);
                      }}
                      placeholder="Paste the AI reply here…"
                      className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setIsPasteSheetOpen(false)}
                        className="rounded px-2 py-1 text-[11px] text-[var(--text-secondary)]"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={() => acceptPastedReply(manualPasteDraft, selfPasteWarning)}
                        className="rounded-md bg-[#0f766e] px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        {selfPasteWarning ? 'Accept anyway' : 'Save Reply'}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Inline Error / Rate-Limit / Relay Banner */}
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
                  {onTryNextInChain && errorState.errorCode !== 'missing_key' && (
                    <button
                      type="button"
                      data-try-next-chain="true"
                      onClick={() => onTryNextInChain(thread.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-600 px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:text-amber-100 dark:hover:bg-amber-900/40"
                    >
                      Try Next in Chain
                    </button>
                  )}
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
                          errorState.targetMessageId
                            ? onSendMessage(thread.id, errorState.promptText, errorState.useWebSearch, {
                                ...errorState.options,
                                presets: errorState.presets,
                                briefMode: errorState.briefMode ?? false,
                                modeId: errorState.modeId,
                              })
                            : handleSubmitFromComposer(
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

                      {isRelayError && onRetryViaDirectApi && (
                        <button
                          type="button"
                          onClick={() => onRetryViaDirectApi(thread.id)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#0f766e] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#0d645d]"
                        >
                          <Sparkles className="h-3 w-3" />
                          Retry via API
                        </button>
                      )}

                      {(isTransientApiError || isRelayError) &&
                        prefs.externalBridge.visibility !== 'hide' && (
                          <button
                            type="button"
                            onClick={() => onCopyPromptForExternalError(thread.id, 'gemini_app')}
                            className="inline-flex items-center gap-1 rounded-md border border-amber-500/60 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 dark:bg-neutral-900 dark:text-amber-100"
                          >
                            <ClipboardCopy className="h-3 w-3" />
                            Copy prompt for Gemini App
                          </button>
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

            {view === 'notes' && <NewNoteBar onClick={startNote} />}

            {/* Isolated Composer. Hidden, not removed, while only notes are shown, so a half-typed question is kept. */}
            <div className={view === 'notes' ? 'hidden' : 'contents'}>
            <ChatComposer
              ref={composerRef}
              hasMessages={thread.messages.length > 0}
              chat={chatChoice}
              about={thread.spot ? 'page' : 'highlight'}
              isSending={isSending}
              usedPresetIds={usedPresetIds}
              quotedText={quoteDraft?.text ?? null}
              presets={presets}
              presetDrawerBehavior={prefs.presetDrawerBehavior}
              defaultWebSearch={prefs.defaultWebSearch}
              modes={modes}
              activeMode={activeMode}
              agentOptions={agentOptions}
              activeAgentId={activeAgentId}
              liveRun={
                isSending &&
                liveRun &&
                liveRun.pickAgentId === activeAgentId &&
                liveRun.pickThinking === String(prefs.activeThinking)
                  ? liveRun
                  : null
              }
              smartRouter={prefs.smartRouter}
              fallbackSettings={prefs.fallback}
              pcRelayEnabled={prefs.pcRelay.enabled}
              activeRelayModel={prefs.activeRelayModel}
              activeRelayThinking={prefs.pcRelay.defaultThinkingChoice}
              relayOverrideMode={prefs.pcRelay.overrideMode}
              activeThinking={prefs.activeThinking}
              limitsSettings={prefs.limits}
              relayPresence={relayPresence}
              briefMode={settings.briefMode}
              onSelectMode={onSelectMode}
              onSelectAgent={onSelectAgent}
              onSelectRelayModel={onSelectRelayModel}
              onSelectRelayThinking={onSelectRelayThinking}
              onSelectThinking={onSelectThinking}
              onOpenModesManager={onOpenModesManager}
              onOpenPresetManager={onOpenPresetManager}
              onToggleBriefMode={onToggleBriefMode}
              onClearQuote={handleClearQuote}
              onSubmit={handleSubmitFromComposer}
            />
            </div>
          </div>
        )}

        {/* Optional Desktop Side-by-Side Split Side-Question Pane */}
        {showDockedSideSplit && activeSideQuestion && (
          <div className="flex h-full w-[340px] shrink-0 flex-col border-l border-[var(--border-subtle)]">
            <SideQuestionPanel
              onUpdateImages={onUpdateImages}
              onUpdateExcerpt={onUpdateSideQuestionExcerpt}
              key={activeSideQuestion.id}
              sideQuestion={activeSideQuestion}
              parentThread={thread}
              contextPreview={contextPreview}
              contextFailed={contextFailed}
              onRequestContext={onRequestContext}
              layout="docked"
              isSplitMode={true}
              canSplitDesktop={canSplitDesktop}
              focusPulseNonce={sideQuestionFocusNonce}
              excerptNonce={focusMessageRequest?.messageId === excerptId(activeSideQuestion.id) ? focusMessageRequest.nonce : 0}
              requestState={sideQuestionRequestStates[activeSideQuestion.id] ?? null}
              settings={settings}
              modes={modes}
              activeMode={activeMode}
              presets={presets}
              agentOptions={agentOptions}
              activeAgentId={activeAgentId}
              relayPresence={relayPresence}
              onToggleLayout={() => {
                setIsSideSplitMode(false);
                setSideQuestionLayout('floating');
              }}
              onToggleSplit={() => setIsSideSplitMode(false)}
              onBackToMain={handleBackFromDockedSideQuestion}
              onClose={() => {
                setActiveSideQuestionId(null);
                setIsSideSplitMode(false);
              }}
              onJumpToParentQuote={jumpToSideSource}
              sideQuestions={sideQuestions}
              onNavigate={setActiveSideQuestionId}
              onAskNested={createSideQuestion}
              onSendMessage={onSendSideQuestionMessage}
              onCancelRequest={onCancelSideQuestionRequest}
              onDeleteMessage={onDeleteSideQuestionMessage}
              onUpdateReply={onUpdateSideQuestionReply}
              onDeleteSideQuestion={(id) => {
                setActiveSideQuestionId(null);
                setIsSideSplitMode(false);
                onDeleteSideQuestion(id);
              }}
              onCopyOrMoveToMain={(sq, move) => {
                onCopyOrMoveSideQuestionToMain(sq, move);
                if (move) {
                  setActiveSideQuestionId(null);
                  setIsSideSplitMode(false);
                }
              }}
              onSelectMode={onSelectMode}
              onSelectAgent={onSelectAgent}
              onSelectRelayModel={onSelectRelayModel}
              onSelectRelayThinking={onSelectRelayThinking}
              onSelectThinking={onSelectThinking}
              onOpenModesManager={onOpenModesManager}
              onOpenPresetManager={onOpenPresetManager}
              onToggleBriefMode={onToggleBriefMode}
            />
          </div>
        )}
      </aside>

      {/* Floating Window Side-Question (draggable/resizable on desktop, modal/sheet on iPad) */}
      {activeSideQuestion && sideQuestionLayout === 'floating' && (
        <SideQuestionPanel
          onUpdateImages={onUpdateImages}
          onUpdateExcerpt={onUpdateSideQuestionExcerpt}
          key={activeSideQuestion.id}
          sideQuestion={activeSideQuestion}
          parentThread={thread}
          contextPreview={contextPreview}
          contextFailed={contextFailed}
          onRequestContext={onRequestContext}
          layout="floating"
          focusPulseNonce={sideQuestionFocusNonce}
              excerptNonce={focusMessageRequest?.messageId === excerptId(activeSideQuestion.id) ? focusMessageRequest.nonce : 0}
          requestState={sideQuestionRequestStates[activeSideQuestion.id] ?? null}
          settings={settings}
          modes={modes}
          activeMode={activeMode}
          presets={presets}
          agentOptions={agentOptions}
          activeAgentId={activeAgentId}
          relayPresence={relayPresence}
          onToggleLayout={() => setSideQuestionLayout('docked')}
          onBackToMain={() => setActiveSideQuestionId(null)}
          onClose={() => setActiveSideQuestionId(null)}
          onJumpToParentQuote={jumpToSideSource}
          sideQuestions={sideQuestions}
          onNavigate={setActiveSideQuestionId}
          onAskNested={createSideQuestion}
          onSendMessage={onSendSideQuestionMessage}
          onCancelRequest={onCancelSideQuestionRequest}
          onDeleteMessage={onDeleteSideQuestionMessage}
              onUpdateReply={onUpdateSideQuestionReply}
          onDeleteSideQuestion={(id) => {
            setActiveSideQuestionId(null);
            onDeleteSideQuestion(id);
          }}
          onCopyOrMoveToMain={(sq, move) => {
            onCopyOrMoveSideQuestionToMain(sq, move);
            if (move) setActiveSideQuestionId(null);
          }}
          onSelectMode={onSelectMode}
          onSelectAgent={onSelectAgent}
          onSelectRelayModel={onSelectRelayModel}
          onSelectRelayThinking={onSelectRelayThinking}
          onSelectThinking={onSelectThinking}
          onOpenModesManager={onOpenModesManager}
          onOpenPresetManager={onOpenPresetManager}
          onToggleBriefMode={onToggleBriefMode}
        />
      )}

      {lightboxImageUrl && (
        <ImageViewer title="Cropped PDF region" close={() => setLightboxImageUrl(null)}>
          <img src={lightboxImageUrl} alt="Expanded cropped PDF region" />
        </ImageViewer>
      )}
    </ImageViewerLayout>
  );
};
