import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  GitBranch,
  Globe,
  Send,
  Sparkles,
  X,
} from 'lucide-react';
import {
  MAX_PRESETS_PER_MESSAGE,
  QUESTION_PRESETS,
  sortPresetsChronologically,
  type PresetId,
} from '../lib/presets';
import type { SendMessageOptions } from '../types';

export interface ChatComposerHandle {
  focusInput: () => void;
  getDraftText: () => string;
}

interface ChatComposerProps {
  threadId: string;
  hasMessages: boolean;
  isSending: boolean;
  isCompactViewport: boolean;
  usedPresetIds: ReadonlySet<string>;
  quotedText: string | null;
  onClearQuote: () => void;
  onSubmit: (
    promptText: string,
    useWebSearch: boolean,
    options?: SendMessageOptions
  ) => void;
}

/**
 * Isolated composer component owning textarea input state, 22-preset chronological
 * multi-select, collapsible preset drawer, and Web/NICE toggle.
 *
 * Keeping input state here ensures typing a follow-up question causes ZERO re-renders
 * of the chat message history (Markdown/KaTeX/Mermaid/SVG) or the PDF viewer.
 */
export const ChatComposer = React.memo(
  React.forwardRef<ChatComposerHandle, ChatComposerProps>(
    (
      {
        threadId,
        hasMessages,
        isSending,
        isCompactViewport,
        usedPresetIds,
        quotedText,
        onClearQuote,
        onSubmit,
      },
      ref
    ) => {
      const [inputText, setInputText] = useState('');
      const [selectedPresets, setSelectedPresets] = useState<PresetId[]>([]);
      const [presetCapHint, setPresetCapHint] = useState(false);
      const [useWebSearch, setUseWebSearch] = useState(false); // Strictly OFF by default
      const [isPresetsExpanded, setIsPresetsExpanded] = useState(false);
      const [prevHasMessages, setPrevHasMessages] = useState(hasMessages);

      // Auto-collapse presets drawer when transitioning from empty thread -> active thread
      if (hasMessages !== prevHasMessages) {
        setPrevHasMessages(hasMessages);
        if (hasMessages) {
          setIsPresetsExpanded(false);
        }
      }

      const textareaRef = useRef<HTMLTextAreaElement | null>(null);
      const capHintTimerRef = useRef<number | null>(null);

      useImperativeHandle(
        ref,
        () => ({
          focusInput() {
            textareaRef.current?.focus();
          },
          getDraftText() {
            return inputText;
          },
        }),
        [inputText]
      );

      // Focus textarea when opening an empty thread on desktop
      useEffect(() => {
        if (!hasMessages && !isCompactViewport) {
          textareaRef.current?.focus();
        }
      }, [threadId, hasMessages, isCompactViewport]);

      // Auto-resize compact textarea only as the user types
      useEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(116, Math.max(36, el.scrollHeight))}px`;
      }, [inputText]);

      useEffect(() => {
        return () => {
          if (capHintTimerRef.current !== null) {
            window.clearTimeout(capHintTimerRef.current);
          }
        };
      }, []);

      const togglePreset = (presetId: PresetId) => {
        setSelectedPresets((prev) => {
          if (prev.includes(presetId)) {
            setPresetCapHint(false);
            return prev.filter((id) => id !== presetId);
          }
          // Auto is mutually exclusive with manual angle chips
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
          // Always keep selected presets sorted strictly by 1 -> 22 chronological order
          return sortPresetsChronologically([...manualOnly, presetId]);
        });
      };

      const dispatchSend = (overridePresets?: PresetId[]) => {
        const trimmed = inputText.trim();
        const presetsToSend = sortPresetsChronologically(overridePresets ?? selectedPresets).slice(
          0,
          MAX_PRESETS_PER_MESSAGE
        );
        if ((!trimmed && presetsToSend.length === 0) || isSending) return;

        setInputText('');
        setSelectedPresets([]);
        setPresetCapHint(false);
        setIsPresetsExpanded(false);

        onSubmit(trimmed, useWebSearch, {
          ...(presetsToSend.length > 0 ? { presets: presetsToSend } : {}),
          ...(quotedText?.trim() ? { quotedText: quotedText.trim() } : {}),
        });
      };

      const canSend = !isSending && (inputText.trim().length > 0 || selectedPresets.length > 0);

      const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          if (canSend) {
            dispatchSend();
          }
        }
      };

      const renderPresetChip = (preset: (typeof QUESTION_PRESETS)[number]) => {
        const isSelected = selectedPresets.includes(preset.id);
        const wasUsed = usedPresetIds.has(preset.id);
        const isAuto = Boolean(preset.isAuto);
        const isDiagram = Boolean(preset.isDiagram);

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
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors disabled:opacity-45 ${
              isSelected
                ? 'border-[#0f766e] bg-[#0f766e] text-white'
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
            ) : isDiagram ? (
              isSelected ? (
                <Check className="h-2.5 w-2.5 shrink-0" />
              ) : (
                <GitBranch className="h-2.5 w-2.5 shrink-0" />
              )
            ) : (
              isSelected && <Check className="h-2.5 w-2.5 shrink-0" />
            )}
            <span>{preset.label}</span>
          </button>
        );
      };

      return (
        <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 pt-1.5 pb-2">
          {/* Pinned Quote Chip (from selecting a part of Gemini's reply) */}
          {quotedText && (
            <div
              id="composer-quote-chip"
              className="mb-1.5 flex items-center gap-2 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent-soft)] px-2.5 py-1 text-[11.5px]"
            >
              <CornerDownRight className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
              <div className="min-w-0 flex-1 truncate text-[var(--text-primary)]">
                <span className="font-semibold text-[var(--accent)]">Asking about:</span>{' '}
                <span className="italic">“{quotedText}”</span>
              </div>
              <button
                type="button"
                id="composer-quote-clear-btn"
                onClick={onClearQuote}
                aria-label="Clear quoted text"
                className="shrink-0 rounded p-0.5 text-[var(--text-secondary)] hover:bg-black/5 hover:text-[var(--text-primary)] dark:hover:bg-white/10"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Compact Collapsible 22-Preset Flat Chronological Drawer */}
          <div id="preset-chips-bar" className="mb-1.5">
            {(selectedPresets.length > 0 || presetCapHint) && (
              <div className="mb-1 flex items-center justify-between gap-2 px-0.5 text-[10.5px]">
                <span
                  id="preset-selected-count"
                  className="font-semibold text-[var(--accent)]"
                >
                  {selectedPresets.includes('auto_decide')
                    ? 'Auto selected'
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

            {/* Active threads collapse presets to a slim 1-line bar (Presets ▾ + Auto + Diagram + Summary figure) */}
            {hasMessages && !isPresetsExpanded ? (
              <div
                id="presets-collapsed-bar"
                className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
              >
                <button
                  type="button"
                  id="presets-drawer-toggle"
                  aria-expanded={false}
                  onClick={() => setIsPresetsExpanded(true)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <span>Presets</span>
                  {selectedPresets.length > 0 && (
                    <span className="rounded-full bg-[var(--accent)] px-1.5 font-mono-code text-[10px] font-semibold text-white">
                      {selectedPresets.length}
                    </span>
                  )}
                  <ChevronDown className="h-3 w-3 opacity-75" />
                </button>

                <button
                  type="button"
                  data-quick-preset="auto_decide"
                  disabled={isSending}
                  onClick={() => dispatchSend(['auto_decide'])}
                  title="Send immediately with Auto"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] transition-colors hover:border-[var(--accent)] disabled:opacity-45"
                >
                  <Sparkles className="h-2.5 w-2.5 shrink-0" />
                  <span>Auto</span>
                </button>

                <button
                  type="button"
                  data-quick-preset="diagram"
                  disabled={isSending}
                  onClick={() => dispatchSend(['diagram'])}
                  title="Generate the best-fitting visual diagram immediately"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] disabled:opacity-45"
                >
                  <GitBranch className="h-2.5 w-2.5 shrink-0" />
                  <span>Diagram</span>
                </button>

                <button
                  type="button"
                  data-quick-preset="summary_figure"
                  disabled={isSending}
                  onClick={() => dispatchSend(['summary_figure'])}
                  title="Generate a concise Summary figure immediately"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] disabled:opacity-45"
                >
                  <GitBranch className="h-2.5 w-2.5 shrink-0" />
                  <span>Summary figure</span>
                </button>
              </div>
            ) : !hasMessages && !isPresetsExpanded ? (
              /* Brand-new empty thread: tidy single scrollable row of all 22 presets + All ▾ expander */
              <div className="flex items-center gap-1">
                <div className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto pb-0.5">
                  {QUESTION_PRESETS.map(renderPresetChip)}
                </div>
                <button
                  type="button"
                  id="presets-drawer-toggle"
                  aria-expanded={false}
                  onClick={() => setIsPresetsExpanded(true)}
                  title="Expand all 22 presets"
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <span>All</span>
                  <ChevronDown className="h-3 w-3" />
                </button>
              </div>
            ) : (
              /* Expanded flat 22-preset list (no category headers/buckets) */
              <div className="space-y-1">
                <div className="flex items-center justify-between px-0.5">
                  <span className="text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                    Presets (up to {MAX_PRESETS_PER_MESSAGE})
                  </span>
                  <button
                    type="button"
                    id="presets-drawer-toggle"
                    aria-expanded={true}
                    onClick={() => setIsPresetsExpanded(false)}
                    className="inline-flex items-center gap-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)]"
                  >
                    <span>Hide</span>
                    <ChevronUp className="h-3 w-3" />
                  </button>
                </div>
                <div className="max-h-36 overflow-y-auto pr-0.5">
                  <div className="flex flex-wrap gap-1">{QUESTION_PRESETS.map(renderPresetChip)}</div>
                </div>
              </div>
            )}
          </div>

          {/* Compact Auto-Growing Input Box */}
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
                  ? 'Ask about this quote, or pick presets above…'
                  : selectedPresets.length > 0
                    ? 'Add an optional custom question, or hit Send…'
                    : hasMessages
                      ? 'Ask a follow-up…'
                      : 'Ask Gemini about this highlight…'
              }
              disabled={isSending}
              className="block max-h-[116px] w-full resize-none bg-transparent px-3 pt-1.5 pb-1 text-[13.5px] leading-snug text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-60"
            />
            <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
              {/* Optional Web / NICE Check toggle (strictly OFF by default) */}
              <button
                type="button"
                id="web-nice-check-toggle"
                role="switch"
                aria-checked={useWebSearch}
                onClick={() => setUseWebSearch((v) => !v)}
                title="Optional Google Search grounding for UK/NICE guideline verification (OFF by default to protect Free Tier quota)"
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                  useWebSearch
                    ? 'bg-[var(--accent)] text-white'
                    : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                }`}
              >
                <Globe className="h-3 w-3" />
                <span>Web / NICE</span>
                <span className="text-[9.5px] opacity-80">{useWebSearch ? 'ON' : 'OFF'}</span>
              </button>

              <div className="flex items-center gap-2">
                <span className="hidden text-[10px] text-[var(--text-muted)] sm:inline">
                  Enter to send
                </span>
                <button
                  type="button"
                  id="chat-send-btn"
                  disabled={!canSend}
                  onClick={() => dispatchSend()}
                  className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#0f766e] text-white transition-colors hover:bg-[#0d645d] disabled:cursor-not-allowed disabled:opacity-40"
                  aria-label="Send message"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }
  )
);

ChatComposer.displayName = 'ChatComposer';
