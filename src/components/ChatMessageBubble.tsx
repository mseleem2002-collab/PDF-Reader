import React, { useMemo, useState } from 'react';
import 'katex/dist/katex.min.css';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import {
  CornerDownRight,
  ExternalLink,
  Globe,
  Quote,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { sanitizeMedicalMarkdown } from '../lib/markdownSanitizer';
import { getPresetById, getPresetLabels, sortPresetsChronologically } from '../lib/presets';
import { rehypeSafeLineBreaks, remarkSafeLineBreaks } from '../lib/rehypeSafeBreaks';
import type { ChatMessage, ThemeMode } from '../types';
import { MermaidDiagram } from './MermaidDiagram';
import { SvgDiagram } from './SvgDiagram';

interface ChatMessageBubbleProps {
  msg: ChatMessage;
  previousUserMsg?: ChatMessage;
  activeModel: string;
  theme: ThemeMode;
  isSending: boolean;
  isJumpHighlighted?: boolean;
  onQuickSimpler: (msgText: string) => void;
  onRetryDiagram: () => void;
  onDeleteMessage: (messageId: string) => void;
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

/**
 * Memoized single chat message bubble.
 * - Pre-sanitizes raw `$` LaTeX gene/Greek/arrow/ion tokens before Markdown + KaTeX rendering.
 * - Safely converts literal `<br>` tags into actual `<br />` elements (no raw HTML execution).
 * - Wraps every `<table>` in `.chat-table-scroll` for clean horizontal scrolling & zero column crushing.
 * - Renders Mermaid diagrams (`mindmap`, `timeline`, `stateDiagram-v2`, `sequenceDiagram`, `flowchart`)
 *   and strictly sanitized inline ```svg schematics cleanly.
 * - Renders a sticky "Addressing" header on assistant replies, an extended Mode · Model · Time (+ Brief)
 *   footer, and always-reachable 32×32px per-message delete controls on both desktop & touch.
 */
export const ChatMessageBubble: React.FC<ChatMessageBubbleProps> = React.memo(
  ({
    msg,
    previousUserMsg,
    activeModel,
    theme,
    isSending,
    isJumpHighlighted = false,
    onQuickSimpler,
    onRetryDiagram,
    onDeleteMessage,
  }) => {
    const [isAddressExpanded, setIsAddressExpanded] = useState(false);

    const sanitizedText = useMemo(
      () => (msg.role === 'model' ? sanitizeMedicalMarkdown(msg.text) : msg.text),
      [msg.role, msg.text]
    );

    const addressingInfo = useMemo(() => {
      if (msg.role !== 'model') return null;

      const rawPresets =
        msg.presetsUsed && msg.presetsUsed.length > 0
          ? msg.presetsUsed
          : previousUserMsg?.presets && previousUserMsg.presets.length > 0
            ? previousUserMsg.presets
            : [];
      const presetLabels = getPresetLabels(rawPresets);

      const customQuestion = (
        msg.addressedLabel && presetLabels.length === 0
          ? msg.addressedLabel
          : previousUserMsg?.text?.trim() || ''
      ).trim();

      const explicitLabel = msg.addressedLabel?.trim() || '';
      const quotedExcerpt = (msg.quotedExcerpt || previousUserMsg?.quotedText || '').trim();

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
        fallbackLabel,
      };
    }, [msg.role, msg.addressedLabel, msg.presetsUsed, msg.quotedExcerpt, previousUserMsg]);

    const markdownComponents = useMemo<Components>(
      () => ({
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
              return (
                <MermaidDiagram
                  code={codeText}
                  theme={theme}
                  onRetryDiagram={onRetryDiagram}
                />
              );
            }
            if (/\blanguage-svg\b/i.test(cls)) {
              const svgText = String(onlyChild.props?.children ?? '').replace(/\n$/, '');
              return <SvgDiagram code={svgText} onRetryDiagram={onRetryDiagram} />;
            }
          }
          return <pre>{children}</pre>;
        },
        code({ className, children, ...rest }) {
          if (/\blanguage-mermaid\b/i.test(className || '')) {
            const codeText = String(children ?? '').replace(/\n$/, '');
            return (
              <MermaidDiagram
                code={codeText}
                theme={theme}
                onRetryDiagram={onRetryDiagram}
              />
            );
          }
          if (/\blanguage-svg\b/i.test(className || '')) {
            const svgText = String(children ?? '').replace(/\n$/, '');
            return <SvgDiagram code={svgText} onRetryDiagram={onRetryDiagram} />;
          }
          return (
            <code className={className} {...rest}>
              {children}
            </code>
          );
        },
      }),
      [theme, onRetryDiagram]
    );

    if (msg.role === 'user') {
      const orderedPresets = msg.presets ? sortPresetsChronologically(msg.presets) : [];
      return (
        <div
          data-message-role="user"
          data-message-id={msg.id}
          data-jump-highlighted={isJumpHighlighted ? 'true' : undefined}
          className={`group flex items-start justify-end gap-1 rounded-2xl transition-shadow ${
            isJumpHighlighted ? 'ring-2 ring-[var(--accent)] ring-offset-2 ring-offset-[var(--bg-surface)]' : ''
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
              <div
                data-user-quote="true"
                className="mb-1.5 flex items-start gap-1.5 rounded-lg bg-black/20 px-2.5 py-1.5 text-[11.5px] leading-snug text-white/90"
              >
                <CornerDownRight className="mt-0.5 h-3 w-3 shrink-0 opacity-80" />
                <span className="line-clamp-3 italic">“{msg.quotedText}”</span>
              </div>
            )}
            {orderedPresets.length > 0 && (
              <div className="mb-1 flex flex-wrap gap-1">
                {orderedPresets.map((presetId) => {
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
        </div>
      );
    }

    const canExpandQuestion =
      Boolean(addressingInfo?.distinctQuestion) &&
      (addressingInfo?.distinctQuestion.length ?? 0) > 68;
    const displayModel = msg.modelUsed || msg.model || activeModel;

    return (
      <div
        data-message-role="model"
        data-message-id={msg.id}
        data-jump-highlighted={isJumpHighlighted ? 'true' : undefined}
        className="flex flex-col items-start"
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
                  <div
                    data-addressing-quote="true"
                    className="inline-flex max-w-full items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] text-[var(--text-muted)]"
                  >
                    <Quote className="h-2.5 w-2.5 shrink-0 text-[var(--accent)]" />
                    <span className="truncate italic">“{addressingInfo.quotedExcerpt}”</span>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className={`chat-markdown ${addressingInfo ? '' : 'pt-2.5'}`}>
            <ReactMarkdown
              remarkPlugins={REMARK_PLUGINS}
              rehypePlugins={REHYPE_PLUGINS}
              components={markdownComponents}
            >
              {sanitizedText}
            </ReactMarkdown>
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

          {/* Assistant Footer: Mode · Model · Timestamp (+ Brief pill) & Always-Reachable Actions */}
          <div
            data-assistant-footer={msg.id}
            className="mt-2 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]/60 pt-1.5 text-[10.5px] text-[var(--text-muted)] select-none"
          >
            <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5">
              {msg.modeName && (
                <>
                  <span
                    data-msg-mode-name="true"
                    className="truncate font-semibold text-[var(--text-secondary)]"
                  >
                    {msg.modeName}
                  </span>
                  <span aria-hidden="true">·</span>
                </>
              )}
              <span data-msg-model-name="true" className="truncate font-mono-code">
                {displayModel}
              </span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0">{formatTime(msg.timestamp)}</span>
              {msg.briefMode && (
                <span
                  data-msg-brief-badge="true"
                  className="inline-flex shrink-0 items-center rounded-full bg-[var(--accent-soft)] px-1.5 py-0.2 text-[9.5px] font-semibold text-[var(--accent)]"
                >
                  Brief
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1">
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
        </div>
      </div>
    );
  }
);

ChatMessageBubble.displayName = 'ChatMessageBubble';
