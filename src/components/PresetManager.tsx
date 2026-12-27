import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Eye,
  EyeOff,
  Pencil,
  Plus,
  RotateCcw,
  Sliders,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  presetInstruction,
  PRESET_GROUPS,
  getPresetGroup,
  isBuiltInPresetModified,
  isStandardPresetOrder,
  toStandardPresetOrder,
  type QuestionPreset,
} from '../lib/presets';
import { PresetIcon } from './PresetIcon';
import type {
  PresetOverrideTriState,
  PresetThinkingOverride,
  StoredPresetConfig,
  UnifiedAgentOption,
} from '../types';

export interface PresetManagerPanelProps {
  presets: QuestionPreset[];
  agentOptions: UnifiedAgentOption[];
  onSavePreset: (preset: StoredPresetConfig) => Promise<void>;
  onReorderPresets: (ordered: QuestionPreset[]) => Promise<void>;
  onDeleteCustomPreset: (preset: QuestionPreset) => Promise<void>;
  onResetBuiltInPreset: (presetId: string) => Promise<void>;
  onResetAllBuiltInPresets: () => Promise<void>;
}

interface PresetDraft {
  id?: string;
  label: string;
  heading: string;
  highlightInstruction: string;
  quoteInstruction: string;
  isBuiltIn: boolean;
  isDiagram?: boolean;
  hidden: boolean;
  order: number;
  overrideAgentId: string;
  overrideThinking: PresetThinkingOverride;
  overrideBrief: PresetOverrideTriState;
  overrideWebSearch: PresetOverrideTriState;
}

export const PresetManagerPanel: React.FC<PresetManagerPanelProps> = ({
  presets,
  agentOptions,
  onSavePreset,
  onReorderPresets,
  onDeleteCustomPreset,
  onResetBuiltInPreset,
  onResetAllBuiltInPresets,
}) => {
  const [search, setSearch] = useState('');
  const [draft, setDraft] = useState<PresetDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [confirmResetAll, setConfirmResetAll] = useState(false);

  const anyBuiltInModified = presets.some((p) => p.isBuiltIn && isBuiltInPresetModified(p));

  const filteredPresets = presets.filter((p) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      p.label.toLowerCase().includes(q) ||
      p.highlightInstruction.toLowerCase().includes(q) ||
      p.id.toLowerCase().includes(q)
    );
  });

  const openCreate = () => {
    setFormError(null);
    setDraft({
      label: '',
      heading: '',
      highlightInstruction: '',
      quoteInstruction: '',
      isBuiltIn: false,
      hidden: false,
      order: presets.length,
      overrideAgentId: '',
      overrideThinking: 'follow',
      overrideBrief: 'current',
      overrideWebSearch: 'current',
    });
  };

  const openEdit = (preset: QuestionPreset) => {
    setFormError(null);
    setDraft({
      id: preset.id,
      label: preset.label,
      heading: preset.heading || preset.label,
      highlightInstruction: preset.highlightInstruction,
      quoteInstruction: preset.quoteInstruction,
      isBuiltIn: Boolean(preset.isBuiltIn),
      isDiagram: preset.isDiagram,
      hidden: Boolean(preset.hidden),
      order: preset.order ?? presets.findIndex((p) => p.id === preset.id),
      overrideAgentId: preset.overrideAgentId || '',
      overrideThinking: preset.overrideThinking ?? 'follow',
      overrideBrief: preset.overrideBrief ?? 'current',
      overrideWebSearch: preset.overrideWebSearch ?? 'current',
    });
  };

  const handleDuplicate = async (source: QuestionPreset) => {
    const newId = `custom_preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    await onSavePreset({
      id: newId,
      label: `${source.label} (Copy)`,
      heading: `${source.heading || source.label} (Copy)`,
      highlightInstruction: source.highlightInstruction,
      quoteInstruction: source.quoteInstruction,
      isBuiltIn: false,
      isDiagram: source.isDiagram,
      hidden: false,
      order: presets.length,
      overrideAgentId: source.overrideAgentId ?? null,
      overrideThinking: source.overrideThinking ?? 'follow',
      overrideBrief: source.overrideBrief ?? 'current',
      overrideWebSearch: source.overrideWebSearch ?? 'current',
      updatedAt: Date.now(),
      deletedAt: null,
    });
  };

  const handleToggleHidden = async (preset: QuestionPreset, index: number) => {
    await onSavePreset({
      id: preset.id,
      label: preset.label,
      heading: preset.heading || preset.label,
      highlightInstruction: preset.highlightInstruction,
      quoteInstruction: preset.quoteInstruction,
      isBuiltIn: Boolean(preset.isBuiltIn),
      isAuto: preset.isAuto,
      isDiagram: preset.isDiagram,
      hidden: !preset.hidden,
      order: preset.order ?? index,
      overrideAgentId: preset.overrideAgentId ?? null,
      overrideThinking: preset.overrideThinking ?? 'follow',
      overrideBrief: preset.overrideBrief ?? 'current',
      overrideWebSearch: preset.overrideWebSearch ?? 'current',
      updatedAt: Date.now(),
      deletedAt: null,
    });
  };

  /** Swaps a preset with its nearest neighbour in the same group, since groups are shown separately. */
  const handleMove = async (from: QuestionPreset, to: QuestionPreset) => {
    await onReorderPresets(presets.map((p) => (p.id === from.id ? to : p.id === to.id ? from : p)));
  };

  const handleSubmitDraft = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const label = draft.label.trim();
    const instr = draft.highlightInstruction.trim();
    if (!label) {
      setFormError('Please enter a chip label.');
      return;
    }
    if (!instr) {
      setFormError('Please enter prompt instructions.');
      return;
    }
    setIsSaving(true);
    setFormError(null);
    try {
      const id =
        draft.id ||
        `custom_preset_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      await onSavePreset({
        id,
        label,
        heading: draft.heading.trim() || label,
        highlightInstruction: instr,
        quoteInstruction:
          draft.quoteInstruction.trim() ||
          `Apply this instruction specifically to the quoted excerpt from your previous reply:\n${instr}`,
        isBuiltIn: draft.isBuiltIn,
        isDiagram: draft.isDiagram,
        hidden: draft.hidden,
        order: draft.order,
        overrideAgentId: draft.overrideAgentId || null,
        overrideThinking: draft.overrideThinking,
        overrideBrief: draft.overrideBrief,
        overrideWebSearch: draft.overrideWebSearch,
        updatedAt: Date.now(),
        deletedAt: null,
      });
      setDraft(null);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div data-preset-manager="true" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          Inspect or edit all built-in presets, add custom presets, reorder, hide, or pin optional
          per-preset overrides (Agent, Brief, Web Search). Presets stay global &amp; independent of Modes.
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          {anyBuiltInModified &&
            (confirmResetAll ? (
              <div className="flex items-center gap-1 rounded-lg border border-amber-400 bg-amber-50 px-2 py-1 text-[11px] dark:border-amber-700 dark:bg-amber-950/40">
                <span>Reset all built-ins?</span>
                <button
                  type="button"
                  onClick={() => setConfirmResetAll(false)}
                  className="text-[var(--text-secondary)] hover:underline"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setConfirmResetAll(false);
                    void onResetAllBuiltInPresets();
                  }}
                  className="font-semibold text-amber-700 hover:underline dark:text-amber-300"
                >
                  Confirm
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmResetAll(true)}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-amber-500 hover:text-amber-600"
              >
                <RotateCcw className="h-3 w-3" />
                Reset built-ins
              </button>
            ))}

          {!isStandardPresetOrder(presets) && (
            <button
              type="button"
              onClick={() => void onReorderPresets(toStandardPresetOrder(presets))}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)]"
            >
              <RotateCcw className="h-3 w-3" />
              Use standard order
            </button>
          )}

          {!draft && (
            <button
              type="button"
              data-preset-create-btn="true"
              onClick={openCreate}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0d645d]"
            >
              <Plus className="h-3.5 w-3.5" />
              New preset
            </button>
          )}
        </div>
      </div>

      {/* Create / Edit Preset Form */}
      {draft && (
        <form
          onSubmit={(e) => void handleSubmitDraft(e)}
          className="space-y-2.5 rounded-xl border border-[var(--accent)]/50 bg-[var(--bg-subtle)] p-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-[var(--text-primary)]">
              {draft.id ? `Edit Preset: ${draft.label}` : 'Create Custom Preset'}
            </h4>
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              aria-label="Close preset editor"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                Name on the button
              </label>
              <input
                type="text"
                value={draft.label}
                onChange={(e) => setDraft({ ...draft, label: e.target.value })}
                placeholder="e.g. Drug Interactions"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                Section Heading (when stacking 2–3 presets)
              </label>
              <input
                type="text"
                value={draft.heading}
                onChange={(e) => setDraft({ ...draft, heading: e.target.value })}
                placeholder="Defaults to chip label"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
              Prompt Instructions (for PDF highlights)
            </label>
            <textarea
              rows={4}
              value={draft.highlightInstruction}
              onChange={(e) => setDraft({ ...draft, highlightInstruction: e.target.value })}
              placeholder="Exact instructions sent to the AI when this preset is selected…"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2 text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
              Quote Follow-up Instructions (optional — when quoting an AI reply)
            </label>
            <textarea
              rows={2}
              value={draft.quoteInstruction}
              onChange={(e) => setDraft({ ...draft, quoteInstruction: e.target.value })}
              placeholder="Leave blank to auto-adapt the highlight instructions above…"
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2 text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          {/* Optional Per-Preset Overrides */}
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5">
            <p className="mb-2 flex items-center gap-1 text-[10.5px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
              <Sliders className="h-3 w-3" />
              Optional Per-Preset Overrides (default: Follow Chat Bar / Auto)
            </p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <label className="space-y-1 text-[11px]">
                <span className="block font-medium text-[var(--text-secondary)]">Agent / Model</span>
                <select
                  value={draft.overrideAgentId}
                  onChange={(e) => setDraft({ ...draft, overrideAgentId: e.target.value })}
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
                >
                  <option value="">Follow Chat Bar / Auto</option>
                  {agentOptions.map((opt) => (
                    <option key={opt.agentId} value={opt.agentId}>
                      {opt.providerLabel} · {opt.displayName}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-[11px]">
                <span className="block font-medium text-[var(--text-secondary)]">Thinking Level</span>
                <select
                  value={draft.overrideThinking}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      overrideThinking: e.target.value as PresetThinkingOverride,
                    })
                  }
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
                >
                  <option value="follow">Follow Chat Bar / Auto</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  {draft.overrideAgentId !== 'relay:gemini_web' && (
                    <option value="xhigh">xHigh (Direct API only)</option>
                  )}
                </select>
              </label>

              <label className="space-y-1 text-[11px]">
                <span className="block font-medium text-[var(--text-secondary)]">Brief Mode</span>
                <select
                  value={draft.overrideBrief}
                  onChange={(e) =>
                    setDraft({ ...draft, overrideBrief: e.target.value as PresetOverrideTriState })
                  }
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
                >
                  <option value="current">Use current</option>
                  <option value="on">Force Brief ON</option>
                  <option value="off">Force Brief OFF</option>
                </select>
              </label>

              <label className="space-y-1 text-[11px]">
                <span className="block font-medium text-[var(--text-secondary)]">Web Search</span>
                <select
                  value={draft.overrideWebSearch}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      overrideWebSearch: e.target.value as PresetOverrideTriState,
                    })
                  }
                  className="w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-primary)]"
                >
                  <option value="current">Use current</option>
                  <option value="on">Force Web Search ON</option>
                  <option value="off">Force Web Search OFF</option>
                </select>
              </label>
            </div>
          </div>

          {formError && (
            <p className="text-[11px] font-medium text-red-600 dark:text-red-400">{formError}</p>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setDraft(null)}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0d645d] disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" />
              {draft.id ? 'Save Preset' : 'Create Preset'}
            </button>
          </div>
        </form>
      )}

      {/* Filter Search */}
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Filter presets by name or prompt keyword…"
        className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
      />

      {/* Preset List */}
      {PRESET_GROUPS.map((group) => {
        const groupPresets = filteredPresets.filter((p) => getPresetGroup(p) === group.id);
        if (groupPresets.length === 0) return null;
        return (
      <section key={group.id} aria-label={group.label} className="space-y-1.5">
        <h3 className="pt-1 text-xs font-semibold text-[var(--text-secondary)]">{group.label}</h3>
        {groupPresets.map((preset, groupIdx) => {
          const previous = groupPresets[groupIdx - 1];
          const next = groupPresets[groupIdx + 1];
          const fullIdx = presets.findIndex((p) => p.id === preset.id);
          const modified = Boolean(preset.isBuiltIn && isBuiltInPresetModified(preset));
          const hasOverride =
            Boolean(preset.overrideAgentId) ||
            Boolean(preset.overrideThinking && preset.overrideThinking !== 'follow') ||
            (preset.overrideBrief && preset.overrideBrief !== 'current') ||
            (preset.overrideWebSearch && preset.overrideWebSearch !== 'current');

          return (
            <div
              key={preset.id}
              data-preset-card={preset.id}
              className={`rounded-xl border p-2.5 transition-colors ${
                preset.hidden
                  ? 'border-dashed border-[var(--border-subtle)] bg-[var(--bg-subtle)]/50 opacity-65'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]'
              }`}
            >
              <div className="flex flex-col items-start justify-between gap-2 sm:flex-row">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <PresetIcon id={preset.id} className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {preset.label}
                    </span>
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
                      {preset.isBuiltIn ? (modified ? 'Built-in · Edited' : 'Built-in') : 'Custom'}
                    </span>
                    {preset.hidden && (
                      <span className="rounded bg-neutral-500/15 px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)]">
                        Hidden
                      </span>
                    )}
                    {hasOverride && (
                      <span className="rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[9.5px] font-semibold text-[var(--accent)]">
                        Pinned override
                      </span>
                    )}
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[var(--text-secondary)]">
                    {presetInstruction(preset, false)}
                  </p>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  {!search.trim() && (
                    <>
                      <button
                        type="button"
                        disabled={!previous}
                        onClick={() => void handleMove(preset, previous)}
                        title="Move up"
                    aria-label={`Move up: ${preset.label}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={!next}
                        onClick={() => void handleMove(preset, next)}
                        title="Move down"
                    aria-label={`Move down: ${preset.label}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleToggleHidden(preset, fullIdx)}
                    title={preset.hidden ? 'Show in preset drawer' : 'Hide from preset drawer'}
                    aria-label={`${preset.hidden ? 'Show' : 'Hide'}: ${preset.label}`}
                    className="inline-flex h-9 w-9 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)]"
                  >
                    {preset.hidden ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(preset)}
                    title="Inspect / Edit preset"
                    aria-label={`Inspect / Edit preset: ${preset.label}`}
                    className="inline-flex h-9 w-9 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDuplicate(preset)}
                    title="Duplicate as custom preset"
                    aria-label={`Duplicate as custom preset: ${preset.label}`}
                    className="inline-flex h-9 w-9 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  {modified && (
                    <button
                      type="button"
                      onClick={() => void onResetBuiltInPreset(preset.id)}
                      title="Reset to built-in default"
                      className="inline-flex h-9 items-center gap-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-amber-700 hover:border-amber-500 dark:text-amber-300"
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      Reset
                    </button>
                  )}
                  {!preset.isBuiltIn && (
                    <button
                      type="button"
                      onClick={() => void onDeleteCustomPreset(preset)}
                      title="Delete custom preset"
                    aria-label={`Delete custom preset: ${preset.label}`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-red-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </section>
        );
      })}
    </div>
  );
};

interface PresetManagerModalProps extends PresetManagerPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PresetManagerModal: React.FC<PresetManagerModalProps> = ({
  isOpen,
  onClose,
  ...panelProps
}) => {
  if (!isOpen) return null;
  return createPortal(
    <div
      data-app-modal="true"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        id="preset-manager-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="preset-manager-title"
        onClick={(e) => e.stopPropagation()}
        className="animate-popup-in flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <h2
                id="preset-manager-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                Preset Manager
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Customize built-in prompts, add custom presets, reorder &amp; set optional overrides
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Preset Manager"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <PresetManagerPanel {...panelProps} />
        </div>

        <div className="flex items-center justify-end border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#0f766e] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#0d645d]"
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
