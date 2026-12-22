import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import 'katex/dist/katex.min.css';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import {
  CornerDownRight,
  Download,
  ExternalLink,
  Globe,
  Maximize2,
  MessageSquarePlus,
  Quote,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  applySideQuestionHighlights,
  unwrapInlineHighlights,
} from '../lib/inlineHighlights';
import { sanitizeMedicalMarkdown } from '../lib/markdownSanitizer';
import {
  getPresetById,
  getPresetLabels,
  sortPresetsChronologically,
  type QuestionPreset,
} from '../lib/presets';
import { rehypeSafeLineBreaks, remarkSafeLineBreaks } from '../lib/rehypeSafeBreaks';
import { getActiveMessageVersion, getActiveVersionIndex } from '../lib/smartRouter';
import type {
  ChatMessage,
  PreferencesConfig,
  SideQuestionThread,
  ThemeMode,
  UnifiedAgentOption,
  UpgradeLadderRung,
} from '../types';
import { MessageVersionControls, type ManualJumpChoice } from './MessageVersionControls';
import { MermaidDiagram } from './MermaidDiagram';
import { SvgDiagram } from './SvgDiagram';

export interface QuoteJumpPayload {
  messageId?: string;
  quotedText: string;
  prefix?: string;
  suffix?: string;
  sideHighlightId?: string;
  startOffset?: number;
  endOffset?: number;
}

interface ChatMessageBubbleProps {
  msg: ChatMessage;
  previousUserMsg?: ChatMessage;
  activeModel: string;
  theme: ThemeMode;
  isSending: boolean;
  isStreaming?: boolean;
  isJumpHighlighted?: boolean;
  presets?: readonly QuestionPreset[];
  sideQuestions?: SideQuestionThread[];
  activeSideQuestionId?: string | null;
  displayPrefs?: Pick<
    PreferencesConfig,
    | 'showStickyAddressingHeaders'
    | 'footerShowMode'
    | 'footerShowModel'
    | 'footerShowTimestamp'
    | 'footerShowBrief'
  >;
  onQuickSimpler: (msgText: string) => void;
  onRetryDiagram: () => void;
  onDeleteMessage: (messageId: string) => void;
  onJumpToQuote?: (payload: QuoteJumpPayload) => void;
  onOpenSideQuestion?: (sq: SideQuestionThread) => void;
  onRetryOriginalAgent?: (msg: ChatMessage, previousUserMsg?: ChatMessage) => void;
  upgradeLadder?: readonly UpgradeLadderRung[];
  upgradeLadderEnabled?: boolean;
  relayEnabled?: boolean;
  agentOptions?: readonly UnifiedAgentOption[];
  onSwitchVersion?: (messageId: string, index: number) => void;
  onKeepOnlyVersion?: (messageId: string) => void;
  onUpgrade?: (msg: ChatMessage, previousUserMsg: ChatMessage | undefined, rung: UpgradeLadderRung) => void;
  onManualJump?: (
    msg: ChatMessage,
    previousUserMsg: ChatMessage | undefined,
    jump: ManualJumpChoice
  ) => void;
}

const REMARK_PLUGINS = [remarkGfm, remarkMath, remarkSafeLineBreaks];
const REHYPE_PLUGINS = [rehypeKatex, rehypeSafeLineBreaks];

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

const SESSION_LABELS = {
  reused: 'Reused',
  handoff_new_chat: 'New chat',
  fresh_stateless: 'New chat',
  upgraded_in_place: 'Upgraded in place',
};

const SESSION_REASONS = {
  reused: '',
  no_saved_session: 'no saved session',
  id_mismatch: 'different reply',
  thread_changed: 'thread changed',
  tab_missing: 'tab unavailable',
  no_dom_turns: 'no visible reply',
  turn_cap: 'turn limit',
  provider_switched: 'provider changed',
  stateless_mode: 'fresh mode',
  missing_metadata: 'missing session data',
};

function allowMarkdownUrl(url: string, key: string): string {
  const u = url.trim();
  if (key === 'src') {
    return /^(?:https:\/\/[^\s]+|data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+/]+=*)$/i.test(u)
      ? u : '';
  }
  return /^(?:https?:|mailto:|tel:|[#/.?]|[^:]*$)/i.test(u) ? u : '';
}

/**
 * Checks whether the final fenced code block in streaming markdown is still open so
 * Mermaid / SVG compilation is cleanly deferred until the closing ``` fence arrives.
 */
function hasUnclosedFence(text: string): boolean {
  const fences = text.match(/```/g);
  return Boolean(fences && fences.length % 2 === 1);
}

/**
 * Self-contained inline Markdown image with responsive sizing, dark-mode readable light backing,
 * graceful error fallback, and portal-rendered tap-to-zoom fullscreen lightbox (touch/iPad friendly).
 */
const MarkdownInlineImage: React.FC<{ src?: string; alt?: string }> = React.memo(({ src, alt }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  if (!src) return null;

  const cleanAlt = (alt || '').trim();
  const displayAlt =
    cleanAlt &&
    cleanAlt.toLowerCase() !== 'gemini image' &&
    cleanAlt.toLowerCase() !== 'gemini visual' &&
    cleanAlt.toLowerCase() !== 'gemini diagram'
      ? cleanAlt
      : '';

  if (loadFailed) {
    return (
      <span className="my-2 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
        <span>Image unavailable{displayAlt ? `: ${displayAlt}` : ''}</span>
        {/^https?:\/\//i.test(src) && (
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-[var(--accent)] underline"
          >
            Open source image
          </a>
        )}
      </span>
    );
  }

  return (
    <>
      <span className="chat-inline-image-wrap my-2 block">
        <button
          type="button"
          onClick={() => {
            setZoom(1);
            setIsOpen(true);
          }}
          title="Tap to zoom image"
          aria-label={displayAlt ? `Zoom image: ${displayAlt}` : 'Zoom image'}
          className="group/img relative my-2 block max-w-full overflow-hidden rounded-lg border border-black/10 bg-white/95 p-1 text-left transition-colors hover:border-[var(--accent)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] dark:border-white/10"
        >
          <img
            src={src}
            alt={cleanAlt || 'Gemini visual'}
            loading="lazy"
            decoding="async"
            onError={() => setLoadFailed(true)}
            className="block h-auto max-h-[380px] max-w-full cursor-zoom-in rounded-lg object-contain"
          />
          <span className="pointer-events-none absolute right-2 bottom-2 inline-flex items-center gap-1 rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-medium text-white opacity-85 backdrop-blur-xs transition-opacity group-hover/img:opacity-100">
            <Maximize2 className="h-2.5 w-2.5" />
            <span>Tap to zoom</span>
          </span>
        </button>
        {displayAlt && (
          <span className="mt-1 block text-[11px] leading-snug text-[var(--text-muted)]">
            {displayAlt}
          </span>
        )}
      </span>

      {isOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            data-image-lightbox="true"
            role="dialog"
            aria-modal="true"
            aria-label={cleanAlt || 'Expanded image'}
            className="fixed inset-0 z-[90] flex flex-col bg-black/85 backdrop-blur-xs"
            onClick={() => setIsOpen(false)}
          >
            <div
              className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-black/50 px-4 py-2.5 text-white"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="min-w-0 flex-1 truncate text-xs font-medium text-white/90">
                {cleanAlt || 'Image Preview'}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(0.5, Number((z - 0.25).toFixed(2))))}
                  aria-label="Zoom out"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(1)}
                  className="rounded-lg bg-white/10 px-2 py-1 font-mono-code text-[11px] text-white hover:bg-white/20"
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(4, Number((z + 0.25).toFixed(2))))}
                  aria-label="Zoom in"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                <a
                  href={src}
                  download={cleanAlt ? `${cleanAlt.slice(0, 40).replace(/[^a-z0-9_-]+/gi, '_')}.webp` : 'relay-image.webp'}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Download or open image"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 text-white hover:bg-white/20"
                >
                  <Download className="h-4 w-4" />
                </a>
                <button
                  type="button"
                  data-image-lightbox-close="true"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close image preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 text-white hover:bg-white/25"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div
              className="flex flex-1 items-center justify-center overflow-auto p-4"
              onClick={() => setIsOpen(false)}
            >
              <img
                src={src}
                alt={cleanAlt || 'Expanded image'}
                onClick={(e) => {
                  e.stopPropagation();
                  setZoom((z) => (z > 1.05 ? 1 : 2));
                }}
                style={{ transform: `scale(${zoom})`, transformOrigin: 'center center' }}
                className={`max-h-[82vh] max-w-[92vw] rounded-lg bg-white/95 p-1 object-contain shadow-2xl transition-transform duration-150 ${
                  zoom > 1.05 ? 'cursor-zoom-out' : 'cursor-zoom-in'
                }`}
              />
            </div>
          </div>,
          document.body
        )}
    </>
  );
});

MarkdownInlineImage.displayName = 'MarkdownInlineImage';

interface MemoizedMarkdownBodyProps {
  sanitizedText: string;
  theme: ThemeMode;
  deferDiagrams: boolean;
  onRetryDiagram: () => void;
}

/**
 * Strictly memoized Markdown body so updating side-question state, hover state, or jump-highlight
 * rings never causes ReactMarkdown to re-reconcile text nodes underneath active `<mark>` spans.
 */
const MemoizedMarkdownBody: React.FC<MemoizedMarkdownBodyProps> = React.memo(
  ({ sanitizedText, theme, deferDiagrams, onRetryDiagram }) => {
    const hasMermaid = useMemo(
      () => /```mermaid\b/i.test(sanitizedText),
      [sanitizedText]
    );
    const effectiveDiagramTheme = hasMermaid ? theme : 'light';

    // Parent panels pass inline callbacks. Keep the Markdown component types
    // stable so unrelated panel updates never restart an in-flight diagram.
    const retryRef = useRef(onRetryDiagram);
    useLayoutEffect(() => {
      retryRef.current = onRetryDiagram;
    }, [onRetryDiagram]);
    const retryDiagram = useCallback(() => retryRef.current(), []);

    const markdownComponents = useMemo<Components>(
      () => ({
        img({ src, alt }) {
          return <MarkdownInlineImage key={src} src={src} alt={alt} />;
        },
        a({ href, children, ...rest }) {
          return (
            <a href={href} target="_blank" rel="noopener noreferrer" {...rest}>
              {children}
            </a>
          );
        },
        table({ children, ...rest }) {
          return (
            <div className="chat-table-scroll" role="region" aria-label="Comparison table">
              <table {...rest}>{children}</table>
            </div>
          );
        },
        pre({ children }) {
          const onlyChild = React.Children.only(children) as React.ReactElement<{
            className?: string;
            children?: React.ReactNode;
          }> | null;
          if (onlyChild && React.isValidElement(onlyChild)) {
            const cls = onlyChild.props?.className || '';
            if (/\blanguage-mermaid\b/i.test(cls)) {
              const codeText = String(onlyChild.props?.children ?? '').replace(/\n$/, '');
              if (deferDiagrams) {
                return (
                  <pre className="text-[11px] opacity-75">
                    <code>{codeText}</code>
                  </pre>
                );
              }
              return (
                <MermaidDiagram
                  code={codeText}
                  theme={effectiveDiagramTheme}
                  onRetryDiagram={retryDiagram}
                />
              );
            }
            if (/\blanguage-svg\b/i.test(cls)) {
              const svgText = String(onlyChild.props?.children ?? '').replace(/\n$/, '');
              if (deferDiagrams) {
                return (
                  <pre className="text-[11px] opacity-75">
                    <code>{svgText}</code>
                  </pre>
                );
              }
              return <SvgDiagram code={svgText} onRetryDiagram={retryDiagram} />;
            }
          }
          return <pre>{children}</pre>;
        },
        code({ className, children, ...rest }) {
          if (/\blanguage-mermaid\b/i.test(className || '')) {
            const codeText = String(children ?? '').replace(/\n$/, '');
            if (deferDiagrams) {
              return <code className={className}>{codeText}</code>;
            }
            return (
              <MermaidDiagram
                code={codeText}
                theme={effectiveDiagramTheme}
                onRetryDiagram={retryDiagram}
              />
            );
          }
          if (/\blanguage-svg\b/i.test(className || '')) {
            const svgText = String(children ?? '').replace(/\n$/, '');
            if (deferDiagrams) {
              return <code className={className}>{svgText}</code>;
            }
            return <SvgDiagram code={svgText} onRetryDiagram={retryDiagram} />;
          }
          return (
            <code className={className} {...rest}>
              {children}
            </code>
          );
        },
      }),
      [effectiveDiagramTheme, retryDiagram, deferDiagrams]
    );

    return (
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={markdownComponents}
        urlTransform={allowMarkdownUrl}
      >
        {sanitizedText}
      </ReactMarkdown>
    );
  }
);

MemoizedMarkdownBody.displayName = 'MemoizedMarkdownBody';

/**
 * Memoized single chat message bubble.
 * - Uses `contain: layout style` so streaming updates never trigger layout recalculation in earlier messages.
 * - Supports clickable quote jumps, inline side-question `<mark>` anchors across Markdown/table/list boundaries,
 *   side-question pills, fallback badges with 1-tap retry-original, configurable sticky headers & footer metadata,
 *   and deferred Mermaid/SVG compilation during streaming.
 */
export const ChatMessageBubble: React.FC<ChatMessageBubbleProps> = React.memo(
  ({
    msg,
    previousUserMsg,
    activeModel,
    theme,
    isSending,
    isStreaming = false,
    isJumpHighlighted = false,
    presets,
    sideQuestions: allSideQuestions,
    activeSideQuestionId = null,
    displayPrefs,
    onQuickSimpler,
    onRetryDiagram,
    onDeleteMessage,
    onJumpToQuote,
    onOpenSideQuestion,
    onRetryOriginalAgent,
    upgradeLadder,
    upgradeLadderEnabled,
    relayEnabled,
    agentOptions,
    onSwitchVersion,
    onKeepOnlyVersion,
    onUpgrade,
    onManualJump,
  }) => {
    const activeVersionId = msg.role === 'model' ? getActiveMessageVersion(msg).id : undefined;
    const activeVersionIdx = msg.role === 'model' ? getActiveVersionIndex(msg) : 0;
    const sideQuestions = useMemo(
      () =>
        allSideQuestions?.filter((sq) => {
          const vid = sq.anchor?.versionId;
          return !vid || vid === activeVersionId || (activeVersionIdx === 0 && !vid);
        }),
      [allSideQuestions, activeVersionId, activeVersionIdx]
    );
    const [isAddressExpanded, setIsAddressExpanded] = useState(false);
    const markdownRef = useRef<HTMLDivElement | null>(null);
    const hoveredMarkIdRef = useRef<string | null>(null);

    const showSticky = displayPrefs?.showStickyAddressingHeaders ?? true;
    const showMode = displayPrefs?.footerShowMode ?? true;
    const showModel = displayPrefs?.footerShowModel ?? true;
    const showTimestamp = displayPrefs?.footerShowTimestamp ?? true;
    const showBrief = displayPrefs?.footerShowBrief ?? true;

    const sanitizedText = useMemo(
      () => (msg.role === 'model' ? sanitizeMedicalMarkdown(msg.text) : msg.text),
      [msg.role, msg.text]
    );

    const deferDiagrams = isStreaming && hasUnclosedFence(sanitizedText);

    const sideQuestionsById = useMemo(() => {
      const map = new Map<string, SideQuestionThread>();
      if (sideQuestions) {
        for (const sq of sideQuestions) {
          map.set(sq.id, sq);
        }
      }
      return map;
    }, [sideQuestions]);

    // Apply & re-hydrate inline <mark data-side-highlight-id="..."> anchors cleanly over rendered Markdown
    useLayoutEffect(() => {
      if (msg.role !== 'model' || isStreaming) return;
      const root = markdownRef.current;
      if (!root) return;

      if (!sideQuestions || sideQuestions.length === 0) {
        unwrapInlineHighlights(root);
        return;
      }

      applySideQuestionHighlights(root, sideQuestions, {
        messageId: msg.id,
        versionId: activeVersionId ?? msg.versionId,
        activeSideQuestionId,
      });

      return () => {
        unwrapInlineHighlights(root);
      };
    }, [msg.role, msg.id, activeVersionId, msg.versionId, sanitizedText, isStreaming, sideQuestions, activeSideQuestionId]);

    const setHoverGroupState = useCallback((markId: string | null) => {
      const root = markdownRef.current;
      if (!root) return;
      const prevId = hoveredMarkIdRef.current;
      if (prevId === markId) return;
      if (prevId) {
        root
          .querySelectorAll(`mark[data-side-highlight-id="${CSS.escape(prevId)}"]`)
          .forEach((el) => el.removeAttribute('data-side-highlight-hover'));
      }
      hoveredMarkIdRef.current = markId;
      if (markId) {
        root
          .querySelectorAll(`mark[data-side-highlight-id="${CSS.escape(markId)}"]`)
          .forEach((el) => el.setAttribute('data-side-highlight-hover', 'true'));
      }
    }, []);

    const handleMarkdownClick = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        if (!onOpenSideQuestion) return;
        const target = e.target as HTMLElement | null;
        const markEl = target?.closest('mark[data-side-highlight-id]') as HTMLElement | null;
        if (!markEl) return;

        // Ignore clicks that were actually drag-selections across existing inline highlights
        const sel = window.getSelection();
        if (sel && !sel.isCollapsed && sel.toString().trim().length > 0) {
          return;
        }

        const sqId = markEl.getAttribute('data-side-highlight-id');
        if (!sqId) return;
        const sq = sideQuestionsById.get(sqId);
        if (!sq) return;

        e.stopPropagation();
        onOpenSideQuestion(sq);
      },
      [onOpenSideQuestion, sideQuestionsById]
    );

    const handleMarkdownKeyDown = useCallback(
      (e: React.KeyboardEvent<HTMLDivElement>) => {
        if (!onOpenSideQuestion) return;
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const target = e.target as HTMLElement | null;
        const markEl = target?.closest('mark[data-side-highlight-id]') as HTMLElement | null;
        if (!markEl) return;
        const sqId = markEl.getAttribute('data-side-highlight-id');
        if (!sqId) return;
        const sq = sideQuestionsById.get(sqId);
        if (!sq) return;

        e.preventDefault();
        e.stopPropagation();
        onOpenSideQuestion(sq);
      },
      [onOpenSideQuestion, sideQuestionsById]
    );

    const handleMarkdownMouseOver = useCallback(
      (e: React.MouseEvent<HTMLDivElement>) => {
        const target = e.target as HTMLElement | null;
        const markEl = target?.closest('mark[data-side-highlight-id]') as HTMLElement | null;
        setHoverGroupState(markEl?.getAttribute('data-side-highlight-id') ?? null);
      },
      [setHoverGroupState]
    );

    const handleMarkdownMouseLeave = useCallback(() => {
      setHoverGroupState(null);
    }, [setHoverGroupState]);

    const addressingInfo = useMemo(() => {
      if (msg.role !== 'model' || !showSticky) return null;

      const rawPresets =
        msg.presetsUsed && msg.presetsUsed.length > 0
          ? msg.presetsUsed
          : previousUserMsg?.presets && previousUserMsg.presets.length > 0
            ? previousUserMsg.presets
            : [];
      const presetLabels = getPresetLabels(rawPresets, presets);

      const customQuestion = (
        msg.addressedLabel && presetLabels.length === 0
          ? msg.addressedLabel
          : previousUserMsg?.text?.trim() || ''
      ).trim();

      const explicitLabel = msg.addressedLabel?.trim() || '';
      const quotedExcerpt = (msg.quotedExcerpt || previousUserMsg?.quotedText || '').trim();
      const quotedMessageId = msg.quotedMessageId || previousUserMsg?.quotedMessageId;
      const quotedPrefix = msg.quotedPrefix || previousUserMsg?.quotedPrefix;
      const quotedSuffix = msg.quotedSuffix || previousUserMsg?.quotedSuffix;

      const joinedPresets = presetLabels.join(' · ');
      const distinctQuestion =
        customQuestion && customQuestion !== joinedPresets
          ? customQuestion
          : explicitLabel && explicitLabel !== joinedPresets
            ? explicitLabel
            : '';

      const fallbackLabel =
        !joinedPresets && !distinctQuestion && !quotedExcerpt ? 'Highlight question' : '';

      return {
        joinedPresets,
        distinctQuestion,
        quotedExcerpt,
        quotedMessageId,
        quotedPrefix,
        quotedSuffix,
        fallbackLabel,
      };
    }, [
      msg.role,
      showSticky,
      msg.addressedLabel,
      msg.presetsUsed,
      msg.quotedExcerpt,
      msg.quotedMessageId,
      msg.quotedPrefix,
      msg.quotedSuffix,
      previousUserMsg,
      presets,
    ]);

    if (msg.role === 'user') {
      const orderedPresets = msg.presets ? sortPresetsChronologically(msg.presets, presets) : [];
      return (
        <div
          data-message-role="user"
          data-message-id={msg.id}
          data-jump-highlighted={isJumpHighlighted ? 'true' : undefined}
          className={`chat-card-contain group flex items-start justify-end gap-1 rounded-2xl transition-shadow ${
            isJumpHighlighted
              ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg-surface)]'
              : ''
          }`}
        >
          <button
            type="button"
            data-delete-msg-btn={msg.id}
            onClick={() => onDeleteMessage(msg.id)}
            title="Delete this message"
            aria-label="Delete message"
            className="mt-0.5 inline-flex h-8 w-8 min-h-[32px] min-w-[32px] shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] opacity-70 transition-colors hover:bg-red-500/10 hover:text-red-600 hover:opacity-100 active:bg-red-500/15 dark:hover:text-red-400"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>

          <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-[#0f766e] px-3.5 py-2 text-[13.5px] leading-relaxed text-white">
            {msg.quotedText && (
              <button
                type="button"
                data-user-quote="true"
                onClick={() =>
                  onJumpToQuote?.({
                    messageId: msg.quotedMessageId,
                    quotedText: msg.quotedText!,
                    prefix: msg.quotedPrefix,
                    suffix: msg.quotedSuffix,
                  })
                }
                title="Click to jump to the quoted segment"
                className="mb-1.5 flex w-full items-start gap-1.5 rounded-lg bg-black/20 px-2.5 py-1.5 text-left text-[11.5px] leading-snug text-white/90 transition-colors hover:bg-black/30"
              >
                <CornerDownRight className="mt-0.5 h-3 w-3 shrink-0 opacity-80" />
                <span className="line-clamp-3 italic">“{msg.quotedText}”</span>
              </button>
            )}
            {orderedPresets.length > 0 && (
              <div className="mb-1 flex flex-wrap gap-1">
                {orderedPresets.map((presetId) => {
                  const preset = getPresetById(presetId, presets);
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
        </div>
      );
    }

    const canExpandQuestion =
      Boolean(addressingInfo?.distinctQuestion) &&
      (addressingInfo?.distinctQuestion.length ?? 0) > 68;
    const rawModelLabel = msg.modelUsed || msg.model || activeModel;
    const isRelayMsg =
      msg.providerId === 'pc_relay' ||
      msg.agentId === 'relay:gemini_web' ||
      msg.costTier === 'relay';
    const baseModelLabel = isRelayMsg
      ? `PC Relay · ${rawModelLabel.replace(/^PC Relay\s*·\s*/i, '').trim() || 'Unknown'}`
      : msg.providerLabel && !rawModelLabel.startsWith(msg.providerLabel)
        ? `${msg.providerLabel} / ${rawModelLabel}`
        : rawModelLabel;
    const rawThinking = msg.resolvedThinking?.trim() || '';
    const cleanThinking =
      rawThinking && !/^managed by gemini$/i.test(rawThinking) ? rawThinking : '';
    const thinkingSuffix =
      cleanThinking && !baseModelLabel.toLowerCase().includes(`(${cleanThinking.toLowerCase()})`)
        ? ` (${cleanThinking.toLowerCase() === 'xhigh' ? 'xHigh' : cleanThinking.charAt(0).toUpperCase() + cleanThinking.slice(1)})`
        : '';
    const displayProviderModel = msg.sourceLabel
      ? msg.sourceLabel
      : `${baseModelLabel}${thinkingSuffix}`;

    return (
      <div
        data-message-role="model"
        data-message-id={msg.id}
        data-jump-highlighted={isJumpHighlighted ? 'true' : undefined}
        className="chat-card-contain flex flex-col items-start"
      >
        <div
          data-assistant-bubble={msg.id}
          className={`group relative w-full rounded-xl border bg-[var(--bg-subtle)] px-3.5 pt-0 pb-2 select-text transition-shadow ${
            isJumpHighlighted
              ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/60'
              : 'border-[var(--border-subtle)]'
          }`}
        >
          {/* Sticky "Addressing" Header (pinned flush at top while scrolling long replies) */}
          {addressingInfo && (
            <div
              data-addressing-header={msg.id}
              className="sticky top-0 z-[5] -mx-3.5 mb-2.5 flex items-start justify-between gap-2 rounded-t-[11px] border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3.5 py-1.5 text-[11px] select-none"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                  <span className="shrink-0 font-semibold text-[var(--accent)]">Addressing:</span>
                  {addressingInfo.joinedPresets && (
                    <span
                      data-addressing-presets="true"
                      className="font-semibold text-[var(--text-primary)]"
                    >
                      {addressingInfo.joinedPresets}
                    </span>
                  )}
                  {addressingInfo.distinctQuestion && (
                    <button
                      type="button"
                      data-addressing-question="true"
                      onClick={() => {
                        if (canExpandQuestion) setIsAddressExpanded((v) => !v);
                      }}
                      title={
                        canExpandQuestion
                          ? isAddressExpanded
                            ? 'Click to collapse question'
                            : 'Click to expand full question'
                          : undefined
                      }
                      className={`min-w-0 text-left text-[var(--text-secondary)] ${
                        canExpandQuestion
                          ? 'cursor-pointer hover:text-[var(--text-primary)]'
                          : 'cursor-default'
                      } ${isAddressExpanded ? '' : 'line-clamp-2'}`}
                    >
                      {addressingInfo.joinedPresets ? '— ' : ''}
                      {addressingInfo.distinctQuestion}
                    </button>
                  )}
                  {addressingInfo.fallbackLabel && (
                    <span className="text-[var(--text-secondary)]">
                      {addressingInfo.fallbackLabel}
                    </span>
                  )}
                </div>

                {addressingInfo.quotedExcerpt && (
                  <button
                    type="button"
                    data-addressing-quote="true"
                    onClick={() =>
                      onJumpToQuote?.({
                        messageId: addressingInfo.quotedMessageId,
                        quotedText: addressingInfo.quotedExcerpt,
                        prefix: addressingInfo.quotedPrefix,
                        suffix: addressingInfo.quotedSuffix,
                      })
                    }
                    title="Jump to quoted segment in earlier reply"
                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] text-[var(--text-muted)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Quote className="h-2.5 w-2.5 shrink-0 text-[var(--accent)]" />
                    <span className="truncate italic">“{addressingInfo.quotedExcerpt}”</span>
                  </button>
                )}
              </div>
            </div>
          )}

          <div
            ref={markdownRef}
            onClick={handleMarkdownClick}
            onKeyDown={handleMarkdownKeyDown}
            onMouseOver={handleMarkdownMouseOver}
            onMouseLeave={handleMarkdownMouseLeave}
            className={`chat-markdown ${addressingInfo ? '' : 'pt-2.5'}`}
          >
            <MemoizedMarkdownBody
              sanitizedText={sanitizedText}
              theme={theme}
              deferDiagrams={deferDiagrams}
              onRetryDiagram={onRetryDiagram}
            />
          </div>

          {/* Grounding Sources (when Web Search returned links) */}
          {msg.groundingSources && msg.groundingSources.length > 0 && (
            <div className="mt-2.5 border-t border-[var(--border-subtle)] pt-2">
              <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                <Globe className="h-3 w-3" />
                <span>Web Sources</span>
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

          {/* Linked Side-Question Pills (compact reopen handles isolated from main chat) */}
          {sideQuestions && sideQuestions.length > 0 && onOpenSideQuestion && (
            <div
              data-side-question-pills="true"
              className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)]/60 pt-2 select-none"
            >
              <span className="text-[10px] font-semibold text-[var(--text-muted)]">
                Side questions:
              </span>
              {sideQuestions.map((sq) => {
                const isSqActive = activeSideQuestionId === sq.id;
                return (
                  <button
                    key={sq.id}
                    type="button"
                    data-side-question-pill={sq.id}
                    data-side-question-active={isSqActive ? 'true' : undefined}
                    onClick={() => onOpenSideQuestion(sq)}
                    title={`Open side-question: "${sq.quotedText}" (${sq.messages.length} msg)`}
                    className={`inline-flex max-w-[210px] items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                      isSqActive
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-white shadow-xs'
                        : 'border-[var(--accent)]/40 bg-[var(--accent-soft)] text-[var(--accent)] hover:border-[var(--accent)]'
                    }`}
                  >
                    <MessageSquarePlus className="h-2.5 w-2.5 shrink-0" />
                    <span className="truncate">“{sq.quotedText}”</span>
                    {sq.messages.length > 0 && (
                      <span className="shrink-0 font-mono-code text-[9.5px] opacity-80">
                        ·{sq.messages.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}

          {!isStreaming && msg.role === 'model' && (
            <MessageVersionControls
              msg={msg}
              isSending={isSending}
              upgradeLadder={upgradeLadder}
              upgradeLadderEnabled={upgradeLadderEnabled}
              relayEnabled={relayEnabled}
              agentOptions={agentOptions}
              onSwitchVersion={onSwitchVersion}
              onKeepOnlyVersion={onKeepOnlyVersion}
              onUpgrade={onUpgrade ? (m, rung) => onUpgrade(m, previousUserMsg, rung) : undefined}
              onManualJump={onManualJump ? (m, jump) => onManualJump(m, previousUserMsg, jump) : undefined}
            />
          )}

          {/* Assistant Footer: Mode · Provider/Model · Timestamp (+ Brief / Fallback pills) */}
          {!isStreaming && (
            <div
              data-assistant-footer={msg.id}
              className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)]/60 pt-1.5 text-[10.5px] text-[var(--text-muted)] select-none"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
                {showMode && msg.modeName && (
                  <>
                    <span
                      data-msg-mode-name="true"
                      className="truncate font-semibold text-[var(--text-secondary)]"
                    >
                      {msg.modeName}
                    </span>
                    {(showModel || showTimestamp) && <span aria-hidden="true">·</span>}
                  </>
                )}
                {showModel && (
                  <span data-msg-model-name="true" className="truncate font-mono-code">
                    {displayProviderModel}
                  </span>
                )}
                {isRelayMsg && msg.relaySession && (
                  <span data-session-reason={msg.relaySession.sessionReason} className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10px]" data-relay-session={msg.relaySession.sessionAction}>
                    {SESSION_LABELS[msg.relaySession.sessionAction]}
                    {msg.relaySession.sessionReason && msg.relaySession.sessionReason !== 'reused' &&
                      ` · ${SESSION_REASONS[msg.relaySession.sessionReason]}`}
                  </span>
                )}
                {showModel && showTimestamp && <span aria-hidden="true">·</span>}
                {showTimestamp && <span className="shrink-0">{formatTime(msg.timestamp)}</span>}
                {showBrief && msg.briefMode && (
                  <span
                    data-msg-brief-badge="true"
                    className="inline-flex shrink-0 items-center rounded-full bg-[var(--accent-soft)] px-1.5 py-0.2 text-[9.5px] font-semibold text-[var(--accent)]"
                  >
                    Brief
                  </span>
                )}
                {msg.fallbackTriggered && (
                  <span
                    data-msg-fallback-badge="true"
                    title={`Answered via fallback (${msg.fallbackReason || 'Primary unavailable'})`}
                    className="inline-flex shrink-0 items-center rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[9.5px] font-semibold text-amber-700 dark:text-amber-300"
                  >
                    Fallback{msg.fallbackReason ? ` · ${msg.fallbackReason}` : ''}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {msg.fallbackTriggered && msg.originalAgentId && onRetryOriginalAgent && (
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => onRetryOriginalAgent(msg, previousUserMsg)}
                    title={`Retry with original agent (${msg.originalAgentLabel || msg.originalAgentId})`}
                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-amber-400/70 bg-amber-50 px-2 text-[10px] font-medium text-amber-900 transition-colors hover:bg-amber-100 disabled:opacity-45 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    <RefreshCw className="h-2.5 w-2.5" />
                    <span>Retry original</span>
                  </button>
                )}

                <button
                  type="button"
                  data-simpler-btn={msg.id}
                  disabled={isSending}
                  onClick={() => onQuickSimpler(msg.text)}
                  title="Re-explain this reply in simpler plain English"
                  className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[10px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-45"
                >
                  <Sparkles className="h-2.5 w-2.5" />
                  <span>Simpler</span>
                </button>

                <button
                  type="button"
                  data-delete-msg-btn={msg.id}
                  onClick={() => onDeleteMessage(msg.id)}
                  title="Delete this reply"
                  aria-label="Delete reply"
                  className="inline-flex h-8 w-8 min-h-[32px] min-w-[32px] shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] opacity-70 transition-colors hover:bg-red-500/10 hover:text-red-600 hover:opacity-100 active:bg-red-500/15 dark:hover:text-red-400"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }
);

ChatMessageBubble.displayName = 'ChatMessageBubble';
