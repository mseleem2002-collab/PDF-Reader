import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  CornerDownRight,
  Cpu,
  GitBranch,
  Globe,
  Layers,
  Send,
  Settings2,
  Sparkles,
  X,
  Zap,
} from 'lucide-react';
import {
  MAX_PRESETS_PER_MESSAGE,
  QUESTION_PRESETS,
  sortPresetsChronologically,
  type PresetId,
} from '../lib/presets';
import type { GeminiModelInfo, SendMessageOptions, StudyMode } from '../types';

export interface ChatComposerHandle {
  focus: () => void;
  setDraftText: (text: string) => void;
  getDraftText: () => string;
}

interface ChatComposerProps {
  hasMessages: boolean;
  isSending: boolean;
  usedPresetIds: ReadonlySet<string>;
  quotedText: string | null;
  modes: StudyMode[];
  activeMode: StudyMode;
  availableModels: GeminiModelInfo[];
  activeModel: string;
  briefMode: boolean;
  onSelectMode: (modeId: string) => void;
  onSelectModel: (modelId: string) => void;
  onOpenModesManager: () => void;
  onToggleBriefMode: () => void;
  onClearQuote: () => void;
  onSubmit: (userText: string, useWebSearch: boolean, options?: SendMessageOptions) => void;
}

/**
 * Isolated chat composer + compact collapsible 22-preset chronological drawer
 * + independent mid-chat Mode picker, Model picker, Brief toggle, and Web Search toggle.
 * Owns its own textarea & preset selection state so typing never re-renders the
 * chat message list, Markdown/KaTeX/Mermaid/SVG output, or the PDF viewer.
 */
export const ChatComposer = React.memo(
  React.forwardRef<ChatComposerHandle, ChatComposerProps>(
    (
      {
        hasMessages,
        isSending,
        usedPresetIds,
        quotedText,
        modes,
        activeMode,
        availableModels,
        activeModel,
        briefMode,
        onSelectMode,
        onSelectModel,
        onOpenModesManager,
        onToggleBriefMode,
        onClearQuote,
        onSubmit,
      },
      ref
    ) => {
      const [inputText, setInputText] = useState('');
      const [selectedPresets, setSelectedPresets] = useState<PresetId[]>([]);
      const [presetCapHint, setPresetCapHint] = useState(false);
      const [useWebSearch, setUseWebSearch] = useState(false);
      const [isPresetsExpanded, setIsPresetsExpanded] = useState(false);
      const [isModeMenuOpen, setIsModeMenuOpen] = useState(false);

      const textareaRef = useRef<HTMLTextAreaElement | null>(null);
      const capTimerRef = useRef<number | null>(null);

      useImperativeHandle(
        ref,
        () => ({
          focus: () => {
            textareaRef.current?.focus();
          },
          setDraftText: (text: string) => {
            setInputText(text);
          },
          getDraftText: () => textareaRef.current?.value ?? inputText,
        }),
        [inputText]
      );

      // Auto-grow textarea cleanly while typing (stays slim single-row when empty)
      useEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = 'auto';
        const nextHeight = Math.min(el.scrollHeight, 116);
        el.style.height = `${Math.max(34, nextHeight)}px`;
      }, [inputText]);

      useEffect(() => {
        return () => {
          if (capTimerRef.current) window.clearTimeout(capTimerRef.current);
        };
      }, []);

      const showCapNotice = () => {
        setPresetCapHint(true);
        if (capTimerRef.current) window.clearTimeout(capTimerRef.current);
        capTimerRef.current = window.setTimeout(() => setPresetCapHint(false), 2600);
      };

      const togglePreset = (presetId: PresetId) => {
        if (isSending) return;
        setSelectedPresets((prev) => {
          if (prev.includes(presetId)) {
            setPresetCapHint(false);
            return prev.filter((id) => id !== presetId);
          }
          // Toggling Auto deselects manual chips; tapping any manual chip deselects Auto
          if (presetId === 'auto_decide') {
            setPresetCapHint(false);
            return ['auto_decide'];
          }
          const withoutAuto = prev.filter((id) => id !== 'auto_decide');
          if (withoutAuto.length >= MAX_PRESETS_PER_MESSAGE) {
            showCapNotice();
            return withoutAuto;
          }
          setPresetCapHint(false);
          return sortPresetsChronologically([...withoutAuto, presetId]);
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
          briefMode,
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

      // Include current activeModel in the dropdown even if set via manualModelOverride
      const modelOptions = availableModels.some((m) => m.id === activeModel)
        ? availableModels
        : [{ id: activeModel, displayName: activeModel }, ...availableModels];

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
                    onClick={() => setSelectedPresets([])}
                    className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Clear
                  </button>
                )}
              </div>
            )}

            {hasMessages && !isPresetsExpanded ? (
              /* Active thread: slim single-line drawer toggle + quick 1-tap Auto, Diagram & Summary figure */
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <button
                  type="button"
                  id="presets-drawer-toggle"
                  aria-expanded={false}
                  onClick={() => setIsPresetsExpanded(true)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <span>Presets</span>
                  {selectedPresets.length > 0 && (
                    <span className="rounded-full bg-[#0f766e] px-1.5 text-[9.5px] font-semibold text-white">
                      {selectedPresets.length}
                    </span>
                  )}
                  <ChevronDown className="h-3 w-3 opacity-75" />
                </button>

                <button
                  type="button"
                  id="quick-preset-auto-btn"
                  disabled={isSending}
                  onClick={() => dispatchSend(['auto_decide'])}
                  title="Send Auto right away"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-medium text-[var(--accent)] transition-colors hover:border-[var(--accent)] disabled:opacity-45"
                >
                  <Sparkles className="h-2.5 w-2.5 shrink-0" />
                  <span>Auto</span>
                </button>

                <button
                  type="button"
                  id="quick-preset-diagram-btn"
                  disabled={isSending}
                  onClick={() => dispatchSend(['diagram'])}
                  title="Generate a matching visual diagram right away"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] disabled:opacity-45"
                >
                  <GitBranch className="h-2.5 w-2.5 shrink-0" />
                  <span>Diagram</span>
                </button>

                <button
                  type="button"
                  id="quick-preset-figure-btn"
                  disabled={isSending}
                  onClick={() => dispatchSend(['summary_figure'])}
                  title="Generate a concise summary revision figure right away"
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:bg-[var(--accent-soft)] hover:text-[var(--accent)] disabled:opacity-45"
                >
                  <GitBranch className="h-2.5 w-2.5 shrink-0" />
                  <span>Summary figure</span>
                </button>
              </div>
            ) : !hasMessages && !isPresetsExpanded ? (
              /* Brand-new empty thread: single horizontally scrollable flat strip + All ▾ expander */
              <div className="flex items-center gap-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto pb-0.5">
                  {QUESTION_PRESETS.slice(0, 7).map(renderPresetChip)}
                </div>
                <button
                  type="button"
                  id="presets-drawer-toggle"
                  aria-expanded={false}
                  onClick={() => setIsPresetsExpanded(true)}
                  className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <span>All</span>
                  <ChevronDown className="h-3 w-3" />
                </button>
              </div>
            ) : (
              /* Expanded flat 22-preset list (strictly ungrouped 1 -> 22, identical across all Modes) */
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

          {/* Independent Mid-Chat Mode & Model Pickers */}
          <div className="mb-1.5 flex items-center gap-1.5">
            {/* Independent Mode Picker */}
            <div className="relative min-w-0">
              <button
                type="button"
                id="chat-mode-picker-btn"
                aria-haspopup="menu"
                aria-expanded={isModeMenuOpen}
                onClick={() => setIsModeMenuOpen((v) => !v)}
                title={`Active Mode: ${activeMode.name} (switches Mode independently without changing Model)`}
                className="inline-flex max-w-[165px] items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)]"
              >
                <Layers className="h-3 w-3 shrink-0 text-[var(--accent)]" />
                <span data-active-mode-label="true" className="truncate">
                  {activeMode.name}
                </span>
                <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
              </button>

              {isModeMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-40"
                    onClick={() => setIsModeMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div
                    id="chat-mode-picker-menu"
                    role="menu"
                    aria-label="Select Mode"
                    className="animate-popup-in absolute bottom-full left-0 z-50 mb-1.5 w-64 max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1.5 shadow-xl"
                  >
                    <p className="px-2 py-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                      Mode (per PDF · independent of Model)
                    </p>
                    <div className="max-h-56 space-y-0.5 overflow-y-auto">
                      {modes.map((m) => {
                        const isSelected = m.id === activeMode.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            role="menuitemradio"
                            aria-checked={isSelected}
                            data-chat-mode-option={m.id}
                            onClick={() => {
                              onSelectMode(m.id);
                              setIsModeMenuOpen(false);
                            }}
                            className={`flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                              isSelected
                                ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                                : 'text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
                            }`}
                          >
                            <span className="mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center">
                              {isSelected && <Check className="h-3.5 w-3.5" />}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold">
                                {m.name}
                              </span>
                              {m.description && (
                                <span className="line-clamp-2 block text-[10px] leading-snug text-[var(--text-muted)]">
                                  {m.description}
                                </span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    <div className="mt-1 border-t border-[var(--border-subtle)] pt-1">
                      <button
                        type="button"
                        id="chat-manage-modes-btn"
                        onClick={() => {
                          setIsModeMenuOpen(false);
                          onOpenModesManager();
                        }}
                        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                      >
                        <Settings2 className="h-3.5 w-3.5" />
                        <span>Manage Modes…</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Independent Model Picker */}
            <label
              className="relative flex min-w-0 flex-1 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] focus-within:border-[var(--accent)]"
              title="Switch Gemini Model independently without changing Mode"
            >
              <Cpu className="h-3 w-3 shrink-0 opacity-75" />
              <select
                id="chat-model-select"
                aria-label="Select Gemini model"
                value={activeModel}
                onChange={(e) => onSelectModel(e.target.value)}
                className="min-w-0 flex-1 cursor-pointer truncate bg-transparent font-mono-code text-[11px] text-[var(--text-primary)] focus:outline-none"
              >
                {modelOptions.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id}
                  </option>
                ))}
              </select>
            </label>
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
            <div className="flex items-center justify-between gap-1.5 px-2 pb-1.5">
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {/* Optional Web Search toggle (strictly OFF by default) */}
                <button
                  type="button"
                  id="web-nice-check-toggle"
                  data-web-search-toggle="true"
                  role="switch"
                  aria-checked={useWebSearch}
                  onClick={() => setUseWebSearch((v) => !v)}
                  title="Optional Google Search grounding for live guideline/web verification (OFF by default to protect Free Tier quota)"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    useWebSearch
                      ? 'bg-[var(--accent)] text-white'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Globe className="h-3 w-3" />
                  <span>Web Search</span>
                  <span className="text-[9.5px] opacity-80">{useWebSearch ? 'ON' : 'OFF'}</span>
                </button>

                {/* Persistent Brief Modifier toggle (independent of Mode, Model, and Presets) */}
                <button
                  type="button"
                  id="brief-mode-toggle"
                  role="switch"
                  aria-checked={briefMode}
                  onClick={onToggleBriefMode}
                  title="Brief mode: compress any preset or custom question into 1–3 crisp sentences or 2–5 ultra-short bullets"
                  className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-medium transition-colors ${
                    briefMode
                      ? 'bg-amber-600 text-white dark:bg-amber-500 dark:text-neutral-950'
                      : 'bg-[var(--bg-surface)] text-[var(--text-secondary)] ring-1 ring-[var(--border-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Zap className="h-3 w-3" />
                  <span>Brief</span>
                  <span className="text-[9.5px] opacity-80">{briefMode ? 'ON' : 'OFF'}</span>
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <span className="hidden text-[10px] text-[var(--text-muted)] sm:inline">
                  Enter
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
