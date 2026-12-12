import React, { useMemo } from 'react';
import 'katex/dist/katex.min.css';
import ReactMarkdown, { type Components } from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { CornerDownRight, ExternalLink, Globe, Sparkles } from 'lucide-react';
import { sanitizeMedicalMarkdown } from '../lib/markdownSanitizer';
import { getPresetById } from '../lib/presets';
import type { ChatMessage, ThemeMode } from '../types';
import { MermaidDiagram } from './MermaidDiagram';

interface ChatMessageBubbleProps {
  msg: ChatMessage;
  activeModel: string;
  theme: ThemeMode;
  isSending: boolean;
  onQuickSimpler: (msgText: string) => void;
  onRetryDiagram: () => void;
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Memoized single chat message bubble.
 * - Pre-sanitizes raw `$` LaTeX gene/Greek/arrow/ion tokens before Markdown + KaTeX rendering
 *   so BOTH saved chats and new replies display crisp medical typography.
 * - Lazily mounts `<MermaidDiagram />` only for ```mermaid fenced code blocks.
 * - Wrapped in `React.memo` so typing in the isolated composer never re-renders message history.
 */
export const ChatMessageBubble: React.FC<ChatMessageBubbleProps> = React.memo(
  ({ msg, activeModel, theme, isSending, onQuickSimpler, onRetryDiagram }) => {
    const sanitizedText = useMemo(
      () => (msg.role === 'model' ? sanitizeMedicalMarkdown(msg.text) : msg.text),
      [msg.role, msg.text]
    );

    const markdownComponents = useMemo<Components>(
      () => ({
        pre({ children }) {
          const child = Array.isArray(children) ? children[0] : children;
          if (
            React.isValidElement<{ className?: string }>(child) &&
            typeof child.props?.className === 'string' &&
            /\blanguage-mermaid\b/i.test(child.props.className)
          ) {
            return <>{children}</>;
          }
          return <pre>{children}</pre>;
        },
        code({ className, children, ...rest }) {
          const isMermaid = typeof className === 'string' && /\blanguage-mermaid\b/i.test(className);
          if (isMermaid) {
            const rawCode = String(children ?? '').replace(/\n$/, '');
            return (
              <MermaidDiagram code={rawCode} theme={theme} onRetryDiagram={onRetryDiagram} />
            );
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

    return (
      <div
        data-message-role={msg.role}
        className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
      >
        {msg.role === 'user' ? (
          <div className="max-w-[92%] rounded-2xl rounded-br-sm bg-[#0f766e] px-3.5 py-2 text-[13.5px] leading-relaxed text-white">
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
              <ReactMarkdown
                remarkPlugins={REMARK_PLUGINS}
                rehypePlugins={REHYPE_PLUGINS}
                components={markdownComponents}
              >
                {sanitizedText}
              </ReactMarkdown>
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
                <span className="truncate font-mono-code">{msg.model || activeModel}</span>
                <span>·</span>
                <span className="shrink-0">{formatTime(msg.timestamp)}</span>
              </div>
              <button
                type="button"
                data-simpler-btn={msg.id}
                disabled={isSending}
                onClick={() => onQuickSimpler(msg.text)}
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
    );
  }
);

ChatMessageBubble.displayName = 'ChatMessageBubble';
