import { FullButton, HalfButton } from './FullButton';
import { formatMoment } from '../lib/time';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  GripHorizontal,
  Highlighter,
  Loader2,
  MoreVertical,
  PanelRight,
  Pencil,
  PictureInPicture2,
  Quote,
  Square,
  Trash2,
  RefreshCw,
  X,
} from 'lucide-react';
import { useLinkedItems } from './linkContext';
import { LinkButton, LinkedChips } from './LinkedThings';
import { ThreadImages, toolButton } from './ThreadImages';
import type { UpdateImages } from '../lib/imageSearch';
import { ContextPreview, ContextToggle } from './ContextPreview';
import {
  getEffectiveSideQuestionExcerpt,
  organizeRawExcerptFallback,
} from '../lib/pdfTextOrganizer';
import { buildSideQuestionContext, sideQuestionTrail } from '../lib/sideQuestionContext';
import { blurActiveInput, detectTouchDevice } from '../lib/device';
import type { QuestionPreset } from '../lib/presets';
import { resolveCanonicalPresetId } from '../lib/presets';
import {
  getActiveMessageVersion,
  getActiveVersionIndex,
  getMessageVersions,
  materializeMessageActiveVersion,
  normalizeNativeRelayThinking,
} from '../lib/smartRouter';
import type {
  AppSettings,
  ChatMessage,
  HighlightThread,
  RelayPick,
  NativeRelayModel,
  NativeRelayThinking,
  RelayPresenceStatus,
  SendMessageOptions,
  SideQuestionLayoutPref,
  SideQuestionThread,
  StudyMode,
  ThinkingLevel,
  ThinkingSelection,
  ThreadContextSnapshot,
  ThreadRequestState,
  UnifiedAgentOption,
} from '../types';
import { ChatParts } from './SeparateChatBox';
import { useChatChoice } from './useChatChoice';
import { ChatComposer, type ChatComposerHandle } from './ChatComposer';
import { hasAnswerBefore, MAIN_CHAT } from '../lib/sameChat';
import { excerptId } from '../lib/plainHighlights';
import { OwnWords } from './OwnWords';
import { usePlainHighlights } from './plainHighlightContext';
import { toPassage, useReplySelection, type ReplyTextSelection } from './useReplySelection';
import { ChatMessageBubble } from './ChatMessageBubble';
import { reworkRequest } from '../lib/answerReport';
import { useSwitches } from '../lib/deviceSwitches';
import { useReworks } from '../lib/reworks';
import type { ManualJumpChoice } from './AnswerFooter';

interface SideQuestionPanelProps {
  sideQuestion: SideQuestionThread;
  sideQuestions: SideQuestionThread[];
  onNavigate: (id: string) => void;
  onAskNested: (selection: ReplyTextSelection, parentId: string) => Promise<void>;
  parentThread: HighlightThread;
  contextPreview: ThreadContextSnapshot | null;
  contextFailed: boolean;
  onRequestContext: () => void;
  layout: SideQuestionLayoutPref;
  isSplitMode?: boolean;
  canSplitDesktop?: boolean;
  focusPulseNonce?: number;
  /** Changes when a highlight in the excerpt is to be shown, which opens the excerpt */
  excerptNonce?: number;
  requestState: ThreadRequestState | null;
  settings: AppSettings;
  modes: StudyMode[];
  activeMode: StudyMode;
  presets: readonly QuestionPreset[];
  agentOptions: UnifiedAgentOption[];
  activeAgentId: string;
  onUpdateImages: UpdateImages;
  onUpdateExcerpt?: (
    sqId: string,
    patch: { quotedText?: string; useRawExcerpt?: boolean }
  ) => void;
  relayPresence: RelayPresenceStatus;
  onToggleLayout: () => void;
  onToggleSplit?: () => void;
  onHalf?: () => void;
  onBackToMain: () => void;
  onClose: () => void;
  onJumpToParentQuote: () => void;
  onSendMessage: (
    sqId: string,
    text: string,
    useWebSearch: boolean,
    options?: SendMessageOptions
  ) => void;
  onCancelRequest: (sqId: string) => void;
  onDeleteMessage: (sqId: string, messageId: string) => void;
  onUpdateReply: (sqId: string, message: ChatMessage) => void;
  onDeleteSideQuestion: (sqId: string) => void;
  onCopyOrMoveToMain: (sq: SideQuestionThread, move: boolean) => void;
  onSelectMode: (modeId: string) => void;
  onSelectAgent: (agentId: string) => void;
  onSelectRelayModel?: (model: RelayPick) => void;
  onSelectRelayThinking?: (thinking: NativeRelayThinking) => void;
  onSelectThinking?: (thinking: ThinkingSelection) => void;
  onOpenModesManager: () => void;
  onOpenPresetManager: () => void;
  onToggleBriefMode: () => void;
}

export const SideQuestionPanel: React.FC<SideQuestionPanelProps> = ({
  sideQuestion,
  sideQuestions,
  onNavigate,
  onAskNested,
  parentThread,
  contextPreview,
  contextFailed,
  onRequestContext,
  layout,
  isSplitMode = false,
  canSplitDesktop = false,
  focusPulseNonce = 0,
  excerptNonce = 0,
  requestState,
  settings,
  modes,
  activeMode,
  presets,
  agentOptions,
  activeAgentId,
  onUpdateImages,
  onUpdateExcerpt,
  relayPresence,
  onToggleLayout,
  onToggleSplit,
  onHalf,
  onBackToMain,
  onClose,
  onJumpToParentQuote,
  onSendMessage,
  onCancelRequest,
  onDeleteMessage,
  onUpdateReply,
  onDeleteSideQuestion,
  onCopyOrMoveToMain,
  onSelectMode,
  onSelectAgent,
  onSelectRelayModel,
  onSelectRelayThinking,
  onSelectThinking,
  onOpenModesManager,
  onOpenPresetManager,
  onToggleBriefMode,
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [isTouchDevice] = useState(() => detectTouchDevice());
  const [floatingBounds, setFloatingBounds] = useState(() => ({
    x: typeof window !== 'undefined' ? Math.max(24, window.innerWidth - 520) : 240,
    y: 74,
    width: 440,
    height: typeof window !== 'undefined' ? Math.min(580, window.innerHeight - 110) : 540,
  }));

  const panelRef = useRef<HTMLDivElement | null>(null);
  const messagesRef = useRef<HTMLDivElement | null>(null);
  const { replySelection, replySelectionRef, updateReplySelection } =
    useReplySelection(panelRef, messagesRef, sideQuestion.messages, 'side');
  const [expandTrail, setExpandTrail] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [isExcerptExpanded, setIsExcerptExpanded] = useState(excerptNonce > 0);
  const [seenExcerptNonce, setSeenExcerptNonce] = useState(excerptNonce);
  if (excerptNonce !== seenExcerptNonce) {
    setSeenExcerptNonce(excerptNonce);
    if (excerptNonce > 0) setIsExcerptExpanded(true);
  }
  const [isEditingExcerpt, setIsEditingExcerpt] = useState(false);
  const [excerptDraft, setExcerptDraft] = useState('');
  const excerptTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const trail = useMemo(
    () => sideQuestionTrail(sideQuestion, sideQuestions),
    [sideQuestion, sideQuestions]
  );
  const parent = trail.at(-2);
  const organizedQuote = useMemo(
    () =>
      sideQuestion.rawQuotedText
        ? sideQuestion.quotedText
        : organizeRawExcerptFallback(sideQuestion.quotedText) || sideQuestion.quotedText,
    [sideQuestion.quotedText, sideQuestion.rawQuotedText]
  );
  const rawQuote = sideQuestion.rawQuotedText ?? sideQuestion.quotedText;
  const isRawMode = Boolean(sideQuestion.useRawExcerpt);
  const linkEnd = { kind: 'side', id: sideQuestion.id } as const;
  const linkedItems = useLinkedItems(linkEnd);
  const effectiveQuote = getEffectiveSideQuestionExcerpt({
    quotedText: organizedQuote,
    rawQuotedText: rawQuote,
    useRawExcerpt: isRawMode,
  });
  const childrenByMessage = useMemo(() => {
    const groups = new Map<string, SideQuestionThread[]>();
    for (const child of sideQuestions) {
      if (child.parentSideQuestionId !== sideQuestion.id) continue;
      const group = groups.get(child.parentMessageId) ?? [];
      group.push(child);
      groups.set(child.parentMessageId, group);
    }
    return groups;
  }, [sideQuestions, sideQuestion.id]);

  const { create: createPlain } = usePlainHighlights();
  const finishSelection = (action: 'ask' | 'highlight' | null) => {
    const snap = replySelectionRef.current;
    updateReplySelection(null);
    window.getSelection()?.removeAllRanges();
    if (!snap) return;
    if (action === 'ask') void onAskNested(snap, sideQuestion.id);
    if (action === 'highlight') createPlain(toPassage(snap, sideQuestion.parentThreadId, sideQuestion.id));
  };

  const composerRef = useRef<ChatComposerHandle | null>(null);
  const chatChoice = useChatChoice(sideQuestion.messages);
  const [openedEmpty] = useState(() => sideQuestion.messages.length === 0);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (requestState?.status === 'error') messagesEndRef.current?.scrollIntoView({ block: 'end' });
  }, [requestState?.status]);
  const dragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(
    null
  );
  const resizeRef = useRef<{ startX: number; startY: number; origW: number; origH: number } | null>(
    null
  );

  const isSending = requestState?.status === 'pending';
  const tidyChat = useReworks(sideQuestion.messages, isSending, useSwitches().tidyReworks);
  const visibleMessages = useMemo(() => sideQuestion.messages.filter((m) => !tidyChat.isHidden(m.id)), [sideQuestion.messages, tidyChat]);
  const streamingText = requestState?.streamingText || '';

  const usedPresetIds = useMemo(() => {
    const used = new Set<string>();
    for (const m of sideQuestion.messages) {
      if (m.role === 'user' && m.presets) {
        for (const p of m.presets) used.add(resolveCanonicalPresetId(p) ?? p);
      }
    }
    return used;
  }, [sideQuestion.messages]);

  useEffect(() => {
    if (!isTouchDevice && openedEmpty) composerRef.current?.focus();
    const el = panelRef.current;
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    if (el && focusPulseNonce > 0) {
      el.setAttribute('data-side-question-focused', 'true');
      el.classList.add('ring-2', 'ring-[var(--accent)]', 'ring-inset');
      const timer = window.setTimeout(() => {
        el.removeAttribute('data-side-question-focused');
        el.classList.remove('ring-2', 'ring-[var(--accent)]', 'ring-inset');
      }, 1100);
      return () => {
        window.clearTimeout(timer);
        el.removeAttribute('data-side-question-focused');
        el.classList.remove('ring-2', 'ring-[var(--accent)]', 'ring-inset');
      };
    }
  }, [sideQuestion.id, focusPulseNonce, isTouchDevice, openedEmpty]);

  const handleDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (layout !== 'floating' || isTouchDevice) return;
    if ((e.target as HTMLElement).closest('button')) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: floatingBounds.x,
      origY: floatingBounds.y,
    };
  };

  const handleDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    setFloatingBounds((prev) => ({
      ...prev,
      x: Math.max(8, Math.min(window.innerWidth - prev.width - 8, dragRef.current!.origX + dx)),
      y: Math.max(56, Math.min(window.innerHeight - 120, dragRef.current!.origY + dy)),
    }));
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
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

  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (layout !== 'floating' || isTouchDevice) return;
    e.stopPropagation();
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    resizeRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origW: floatingBounds.width,
      origH: floatingBounds.height,
    };
  };

  const handleResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    const dx = e.clientX - resizeRef.current.startX;
    const dy = e.clientY - resizeRef.current.startY;
    setFloatingBounds((prev) => ({
      ...prev,
      width: Math.max(340, Math.min(window.innerWidth - prev.x - 12, resizeRef.current!.origW + dx)),
      height: Math.max(360, Math.min(window.innerHeight - prev.y - 12, resizeRef.current!.origH + dy)),
    }));
  };

  const handleResizeEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!resizeRef.current) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    resizeRef.current = null;
  };

  const prefs = settings.preferences;
  const densityClass =
    prefs.chatDensity === 'compact'
      ? 'chat-density-compact'
      : prefs.chatDensity === 'comfortable'
        ? 'chat-density-comfortable'
        : '';

  const streamingPreviewMsg: ChatMessage | null =
    isSending && streamingText
      ? {
          id: '__streaming_sq__',
          role: 'model',
          text: streamingText,
          timestamp: requestState?.startedAt ?? 0,
          model: requestState?.model,
          providerLabel: requestState?.providerLabel,
          modeName: requestState?.modeName,
          briefMode: requestState?.briefMode,
        }
      : null;
  const liveReply = (
    <>
      {streamingPreviewMsg && (
        <ChatMessageBubble
          msg={streamingPreviewMsg}
          activeModel={requestState?.model || settings.selectedModel}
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
        <div className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-secondary)]">
          <span className="flex min-w-0 items-center gap-2">
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent)]" />
            <span className="truncate">
              {requestState?.statusNotice || `Thinking with ${requestState?.model || 'AI'}…`}
            </span>
          </span>
          <button
            type="button"
            onClick={() => onCancelRequest(sideQuestion.id)}
            className="flex shrink-0 items-center gap-1 rounded px-2 py-0.5 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
          >
            <Square className="h-2.5 w-2.5 fill-current" />
            Stop
          </button>
        </div>
      )}
    </>
  );

  const content = (
    <div
      ref={panelRef}
      data-side-question-panel={sideQuestion.id}
      data-side-question-layout={layout}
      className={`flex h-full flex-col overflow-hidden bg-[var(--bg-surface)] transition-shadow ${densityClass}`}
    >
      {/* Header */}
      <div
        onPointerDown={handleDragStart}
        onPointerMove={handleDragMove}
        onPointerUp={handleDragEnd}
        onPointerCancel={handleDragEnd}
        className={`flex shrink-0 items-center justify-between gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 select-none ${
          layout === 'floating' && !isTouchDevice ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        <div className="flex min-w-0 items-center gap-1.5">
          {layout === 'floating' && !isTouchDevice && (
            <GripHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          )}
          <button
            type="button"
            id="side-question-back-btn"
            onClick={() => parent ? onNavigate(parent.id) : onBackToMain()}
            className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back
          </button>
          <span className="truncate text-[11px] text-[var(--text-muted)]">
            Side question · p.{parentThread.pageNumber}
            {prefs.footerShowTimestamp && ` · ${formatMoment(sideQuestion.createdAt)}`}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {layout === 'docked' && canSplitDesktop && onToggleSplit && (
            <button
              type="button"
              onClick={onToggleSplit}
              title={isSplitMode ? 'Full sidebar side-question view' : 'Side-by-side split view'}
              className={`rounded-md p-1.5 transition-colors ${
                isSplitMode
                  ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]'
              }`}
            >
              <Columns2 className="h-3.5 w-3.5" />
            </button>
          )}

          {layout === 'docked' && !isSplitMode && onHalf && <HalfButton onHalf={onHalf} />}
          {layout === 'docked' && !isSplitMode && <FullButton panel="chat" className="max-sm:hidden" />}

          {/* 1-tap Dock to sidebar / Pop out window toggle */}
          <button
            type="button"
            id="side-question-layout-toggle"
            onClick={onToggleLayout}
            title={layout === 'docked' ? 'Pop out floating window' : 'Dock to sidebar'}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            {layout === 'docked' ? (
              <>
                <PictureInPicture2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Pop out</span>
              </>
            ) : (
              <>
                <PanelRight className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Dock</span>
              </>
            )}
          </button>

          {/* Menu: Move / Copy to main chat, Delete */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setIsMenuOpen((v) => !v)}
              aria-label="Side question actions"
              className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
            >
              <MoreVertical className="h-3.5 w-3.5" />
            </button>
            {isMenuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setIsMenuOpen(false)} />
                <div className="animate-popup-in absolute top-full right-0 z-50 mt-1 w-48 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 shadow-xl">
                  <button
                    type="button"
                    disabled={sideQuestion.messages.length === 0}
                    onClick={() => {
                      setIsMenuOpen(false);
                      onCopyOrMoveToMain(sideQuestion, false);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                  >
                    <Copy className="h-3.5 w-3.5 text-[var(--accent)]" />
                    Copy to main chat
                  </button>
                  <button
                    type="button"
                    disabled={sideQuestion.messages.length === 0}
                    onClick={() => {
                      setIsMenuOpen(false);
                      onCopyOrMoveToMain(sideQuestion, true);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-40"
                  >
                    <ArrowUpRight className="h-3.5 w-3.5 text-[var(--accent)]" />
                    Move to main chat
                  </button>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onDeleteSideQuestion(sideQuestion.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-red-600 hover:bg-red-500/10 dark:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Delete side-question
                  </button>
                </div>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close side-question"
            className="rounded-md p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <nav
        aria-label="Side question path"
        className="flex shrink-0 items-center gap-1 overflow-x-auto border-b border-[var(--border-subtle)] px-3 py-1.5 text-[11px] whitespace-nowrap text-[var(--text-muted)]"
      >
        <button type="button" className="shrink-0 text-[var(--accent)]" onClick={onBackToMain}>
          Main
        </button>
        {trail.map((sq, index) => {
          if (!expandTrail && trail.length > 3 && index > 0 && index < trail.length - 1) {
            return index === 1 ? (
              <button key={sq.id} type="button" aria-label="Show full path"
                className="shrink-0 px-1 text-[var(--accent)]" onClick={() => setExpandTrail(true)}>
                › …
              </button>
            ) : null;
          }
          const here = sq.id === sideQuestion.id;
          return (
            <React.Fragment key={sq.id}>
              <span aria-hidden="true">›</span>
              <button
                type="button"
                aria-current={here ? 'page' : undefined}
                title={sq.quotedText}
                onClick={() => onNavigate(sq.id)}
                className={`max-w-32 min-w-10 truncate ${expandTrail ? 'shrink-0' : ''} ${here ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--accent)]'}`}
              >
                “{sq.quotedText}”
              </button>
            </React.Fragment>
          );
        })}
      </nav>

      {/* Pinned Click-to-Jump Quote Header + Expandable Excerpt Drawer */}
      <div className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--accent-soft)]/60">
        <div className="flex items-center pr-3">
          <button
            type="button"
            data-side-question-pinned-quote="true"
            onClick={onJumpToParentQuote}
            title="Click to jump back to this exact segment in the parent AI reply"
            className="flex min-w-0 flex-1 items-start gap-2 px-3.5 py-2 text-left transition-colors hover:bg-[var(--accent-soft)]"
          >
            <Quote className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
            <div className="min-w-0 flex-1">
              <p className="line-clamp-2 text-xs leading-snug italic text-[var(--text-primary)]">
                “{effectiveQuote}”
              </p>
            </div>
          </button>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              id="side-excerpt-toggle"
              aria-expanded={isExcerptExpanded}
              onPointerDown={blurActiveInput}
              onClick={() => {
                blurActiveInput();
                setIsExcerptExpanded((v) => {
                  if (v) setIsEditingExcerpt(false);
                  return !v;
                });
              }}
              title={isExcerptExpanded ? 'Collapse Excerpt drawer' : 'Expand Excerpt (Organized / Raw / Edit)'}
              className={`inline-flex shrink-0 items-center gap-0.5 rounded-md border px-1.5 py-1 text-[10px] font-medium transition-colors ${
                isExcerptExpanded
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
              }`}
            >
              <span>Excerpt</span>
              {isExcerptExpanded ? (
                <ChevronUp className="h-3 w-3" />
              ) : (
                <ChevronDown className="h-3 w-3" />
              )}
            </button>
            <ContextToggle
              side
              open={contextOpen}
              onToggle={() => {
                blurActiveInput();
                if (!contextOpen) onRequestContext();
                setContextOpen(!contextOpen);
              }}
            />
          </div>
        </div>

        {isExcerptExpanded && (
          <div
            data-side-excerpt-drawer="true"
            className="space-y-1.5 border-t border-[var(--border-subtle)]/70 bg-[var(--bg-elevated)] px-3 py-2"
          >
            <div className="flex items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Side excerpt format"
                data-side-excerpt-mode-toggle="true"
                className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 text-[10px]"
              >
                <button
                  type="button"
                  aria-pressed={!isRawMode}
                  onPointerDown={blurActiveInput}
                  onClick={() => {
                    setIsEditingExcerpt(false);
                    onUpdateExcerpt?.(sideQuestion.id, { useRawExcerpt: false });
                  }}
                  className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                    !isRawMode
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Organized
                </button>
                <button
                  type="button"
                  aria-pressed={isRawMode}
                  onPointerDown={blurActiveInput}
                  onClick={() => {
                    setIsEditingExcerpt(false);
                    onUpdateExcerpt?.(sideQuestion.id, { useRawExcerpt: true });
                  }}
                  className={`rounded px-1.5 py-0.5 font-medium transition-colors ${
                    isRawMode
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Raw
                </button>
              </div>

              {onUpdateExcerpt && !isEditingExcerpt && (
                <button
                  type="button"
                  id="side-excerpt-edit-btn"
                  onClick={() => {
                    setExcerptDraft(effectiveQuote);
                    setIsEditingExcerpt(true);
                    window.requestAnimationFrame(() => excerptTextareaRef.current?.focus());
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <Pencil className="h-2.5 w-2.5" />
                  <span>Edit</span>
                </button>
              )}
            </div>

            {isEditingExcerpt ? (
              <div className="space-y-1.5">
                <textarea
                  ref={excerptTextareaRef}
                  value={excerptDraft}
                  onChange={(e) => setExcerptDraft(e.target.value)}
                  rows={4}
                  aria-label="Edit side question excerpt"
                  className="w-full resize-y rounded-md border border-[var(--accent)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--text-primary)] focus:outline-none"
                />
                <div className="flex items-center justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setIsEditingExcerpt(false)}
                    className="rounded-md px-2 py-1 text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = excerptDraft.trim();
                      if (trimmed) {
                        onUpdateExcerpt?.(sideQuestion.id, {
                          quotedText: trimmed,
                          useRawExcerpt: false,
                        });
                      }
                      setIsEditingExcerpt(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-[#0f766e] px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-[#0d645d]"
                  >
                    <Check className="h-3 w-3" />
                    <span>Save</span>
                  </button>
                </div>
              </div>
            ) : (
              <div data-message-id={excerptId(sideQuestion.id)}
                className="max-h-36 overflow-y-auto rounded-md border-l-2 border-[var(--accent)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                <OwnWords key={effectiveQuote} id={excerptId(sideQuestion.id)} kind="excerpt" text={effectiveQuote} />
              </div>
            )}
          </div>
        )}
      </div>
      <ThreadImages side key={sideQuestion.id} id={sideQuestion.id} excerpt={effectiveQuote}
        library={sideQuestion.imageLibrary} preferences={prefs} presence={relayPresence} onUpdate={onUpdateImages}
        tools={<LinkButton end={linkEnd} className={toolButton} />}
        holdsMore={linkedItems.length > 0}
        last={<LinkedChips end={linkEnd} />} />
      {contextOpen && (
        <ContextPreview
          thread={parentThread}
          snapshot={contextPreview}
          failed={contextFailed}
          side={buildSideQuestionContext(parentThread, trail)}
        />
      )}

      {/* Messages Area */}
      <div ref={messagesRef} data-side-messages className="full-fit min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
        <div className="space-y-3">
          {sideQuestion.messages.length === 0 && !streamingPreviewMsg ? (
            <p className="py-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              Ask a quick tangent or clarification about this excerpt. It stays cleanly separated
              from your main highlight thread and carries the parent AI reply + original PDF
              highlight as scoped context.
            </p>
          ) : (
            <ChatParts
              all={sideQuestion.messages}
              shown={visibleMessages}
              isSending={isSending}
              onGoOn={(chat) => {
                chatChoice.choose(chat);
                composerRef.current?.focus();
              }}
              onCarry={(chat, on) => {
                onUpdateReply(sideQuestion.id, { ...chat.holder, carry: { on, at: Date.now() } });
                if (on) chatChoice.choose(MAIN_CHAT);
              }}
              render={(first, idx) => {
              const reworked = tidyChat.of(first);
              const msg = reworked?.msg ?? first;
              let prevUser = reworked?.question;
              if (msg.role === 'model' && !prevUser) {
                for (let j = idx - 1; j >= 0; j--) {
                  if (visibleMessages[j].role === 'user') {
                    prevUser = visibleMessages[j];
                    break;
                  }
                }
              }
              // A preset on its own is no typed question, so its label is not sent as one
              const askedText = prevUser?.presets?.length
                ? prevUser.text
                : prevUser?.text || msg.addressedLabel || 'Please answer again.';
              // The same question again with another model, kept as a version of this reply.
              const rerun = (
                agentId: string,
                thinking: ThinkingLevel,
                relayModel: NativeRelayModel | undefined,
                routingTag: 'upgrade' | 'manual_jump',
                jump?: ManualJumpChoice
              ) => {
                const isRelay = agentId === 'relay:gemini_web';
                onSendMessage(
                  sideQuestion.id,
                  askedText,
                  jump?.webSearch ?? getActiveMessageVersion(msg).origin?.webSearch ?? false,
                  {
                    presets: jump?.presets ?? prevUser?.presets ?? msg.presetsUsed,
                    quotedText: prevUser?.quotedText,
                    briefMode: jump?.briefMode ?? msg.briefMode ?? false,
                    modeId: jump?.modeId ?? msg.modeId,
                    contextRadiusOverride: jump?.reads === 'none' ? undefined : jump?.reads,
                    bare: jump?.reads ? jump.reads === 'none' : undefined,
                    agentId,
                    thinkingLevel: thinking,
                    relayModelChoice: isRelay ? relayModel : undefined,
                    relayThinkingChoice: isRelay ? normalizeNativeRelayThinking(thinking) : undefined,
                    freshStart: jump?.fresh,
                    skipRouter: true,
                    targetMessageId: msg.id,
                    routingTag,
                  }
                );
              };
              return (
                <React.Fragment key={first.id}>
                <ChatMessageBubble
                  linkChat="side"
                  linkChatId={sideQuestion.id}
                  upgradeLadder={prefs.smartRouter?.upgradeLadder}
                  upgradeLadderEnabled={prefs.smartRouter?.upgradeLadderEnabled}
                  relayEnabled={prefs.pcRelay?.enabled}
                  agentOptions={agentOptions}
                  onSwitchVersion={(_id, index) =>
                    onUpdateReply(
                      sideQuestion.id,
                      materializeMessageActiveVersion(msg, getMessageVersions(msg), index)
                    )
                  }
                  onKeepOnlyVersion={() =>
                    onUpdateReply(
                      sideQuestion.id,
                      materializeMessageActiveVersion(
                        getActiveVersionIndex(msg) > 0 ? { ...msg, fallbackTriggered: undefined } : msg,
                        [getActiveMessageVersion(msg)],
                        0
                      )
                    )
                  }
                  onUpgrade={(_msg, _question, rung) =>
                    rung.targetType === 'relay'
                      ? rerun('relay:gemini_web', rung.thinking, rung.relayModel ?? 'neon', 'upgrade')
                      : rerun(rung.agentId, rung.thinking, undefined, 'upgrade')
                  }
                  onManualJump={(_msg, _question, jump) =>
                    rerun(jump.agentId, jump.thinkingLevel, jump.relayModelChoice ?? 'gemini_auto', 'manual_jump', jump)
                  }
                  msg={msg}
                  hasEarlier={hasAnswerBefore(sideQuestion.messages, msg)}
                  sideQuestions={childrenByMessage.get(msg.id)}
                  onOpenSideQuestion={(child) => onNavigate(child.id)}
                  previousUserMsg={prevUser}
                  activeModel={requestState?.model || settings.selectedModel}
                  theme={settings.theme}
                  isSending={isSending}
                  presets={presets}
                  displayPrefs={prefs}
                  modes={modes}
                  onFold={(_id, on) => onUpdateReply(sideQuestion.id, { ...msg, fold: { on, at: Date.now() } })}
                  reworks={reworked?.reworks}
                  onRework={(rework, answer) => {
                    const { text, options } = reworkRequest(rework, answer);
                    onSendMessage(sideQuestion.id, text, false, options);
                  }}
                  onRetryOriginalAgent={(reply, question) =>
                    onSendMessage(
                      sideQuestion.id,
                      askedText,
                      false,
                      {
                        presets: question?.presets ?? reply.presetsUsed,
                        briefMode: reply.briefMode ?? settings.briefMode,
                        modeId: reply.modeId,
                        quotedText: question?.quotedText,
                        agentId: reply.originalAgentId,
                        disableFallback: true,
                        targetMessageId: reply.id,
                      }
                    )
                  }
                  onRetryDiagram={() =>
                    onSendMessage(
                      sideQuestion.id,
                      'Regenerate the visual diagram using clean valid Mermaid syntax.',
                      false,
                      { presets: ['diagram'] }
                    )
                  }
                  onDeleteMessage={(msgId) => onDeleteMessage(sideQuestion.id, msgId)}
                />
                {tidyChat.pendingFor === first.id && liveReply}
                </React.Fragment>
              );
              }}
            />
          )}

          {tidyChat.pendingFor === undefined && liveReply}

          {requestState?.status === 'error' && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-100">
              <p>{requestState.errorMessage}</p>
              {(requestState.promptText || Boolean(requestState.presets?.length)) && (
                <button
                  type="button"
                  data-side-retry
                  onClick={() =>
                    onSendMessage(sideQuestion.id, requestState.promptText, Boolean(requestState.useWebSearch), {
                      ...requestState.options,
                      presets: requestState.presets,
                      briefMode: requestState.briefMode,
                      modeId: requestState.modeId,
                      agentId: requestState.agentId,
                    })
                  }
                  className="mt-2 inline-flex min-h-9 items-center gap-1.5 rounded-md bg-amber-700 px-3 text-xs font-semibold text-white hover:bg-amber-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Send again
                </button>
              )}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>
      </div>

      {replySelection && (
        <div className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--accent-soft)] px-3 py-2 text-xs">
          <span className="min-w-0 flex-1 truncate italic">“{replySelection.text}”</span>
          <button
            type="button"
            data-plain-highlight-btn
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-semibold text-[var(--text-primary)]"
            onPointerDown={(e) => { e.preventDefault(); finishSelection('highlight'); }}
            onClick={() => finishSelection('highlight')}
          >
            <Highlighter className="h-3 w-3" />
            Highlight
          </button>
          {!replySelection.own && (
          <button
            type="button"
            className="shrink-0 rounded-lg bg-[#0f766e] px-2.5 py-1.5 font-semibold text-white"
            onPointerDown={(e) => { e.preventDefault(); finishSelection('ask'); }}
            onClick={() => finishSelection('ask')}
          >
            Ask in side view
          </button>
          )}
          <button type="button" aria-label="Dismiss selection" onClick={() => finishSelection(null)}>
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Full-Parity Composer */}
      <ChatComposer
        ref={composerRef}
        hasMessages={sideQuestion.messages.length > 0}
        chat={chatChoice}
        about="excerpt"
        isSending={isSending}
        usedPresetIds={usedPresetIds}
        quotedText={null}
        presets={presets}
        presetDrawerBehavior={prefs.presetDrawerBehavior}
        defaultWebSearch={prefs.defaultWebSearch}
        modes={modes}
        activeMode={activeMode}
        agentOptions={agentOptions}
        activeAgentId={activeAgentId}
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
        onClearQuote={() => {}}
        onSubmit={(text, webSearch, opts) =>
          onSendMessage(sideQuestion.id, text, webSearch, opts)
        }
      />
    </div>
  );

  if (layout === 'docked') {
    return content;
  }

  // Floating mode: responsive modal/sheet on touch/iPad; draggable & resizable window on desktop
  if (isTouchDevice) {
    return (
      <div
        data-side-sheet
        className="fixed inset-0 z-[44] flex items-end justify-center bg-black/40 p-2 sm:items-center sm:p-6"
        onClick={onClose}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="animate-sheet-in flex h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
        >
          {content}
        </div>
      </div>
    );
  }

  return (
    <div
      style={{
        left: `${floatingBounds.x}px`,
        top: `${floatingBounds.y}px`,
        width: `${floatingBounds.width}px`,
        height: `${floatingBounds.height}px`,
      }}
      className="animate-popup-in fixed z-[43] flex flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-2xl"
    >
      {content}
      {/* Bottom-right resize handle */}
      <div
        onPointerDown={handleResizeStart}
        onPointerMove={handleResizeMove}
        onPointerUp={handleResizeEnd}
        onPointerCancel={handleResizeEnd}
        title="Drag to resize window"
        className="absolute right-0 bottom-0 z-30 h-4 w-4 cursor-nwse-resize"
      />
    </div>
  );
};
