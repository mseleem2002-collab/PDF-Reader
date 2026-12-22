import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Copy,
  Layers,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { isBuiltInModeModified } from '../lib/modes';
import type { StudyMode } from '../types';

export interface ModesManagerPanelProps {
  modes: StudyMode[];
  activeModeId: string;
  onSelectMode: (modeId: string) => void;
  onSaveMode: (mode: {
    id?: string;
    name: string;
    description: string;
    prompt: string;
    isBuiltIn?: boolean;
  }) => Promise<StudyMode | void>;
  onDuplicateMode: (mode: StudyMode) => Promise<void>;
  onDeleteMode: (modeId: string) => Promise<void>;
  onResetBuiltInMode: (modeId: string) => Promise<void>;
}

export const ModesManagerPanel: React.FC<ModesManagerPanelProps> = ({
  modes,
  activeModeId,
  onSelectMode,
  onSaveMode,
  onDuplicateMode,
  onDeleteMode,
  onResetBuiltInMode,
}) => {
  const [editingMode, setEditingMode] = useState<{
    id?: string;
    name: string;
    description: string;
    prompt: string;
    isBuiltIn?: boolean;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const openCreateForm = () => {
    setFormError(null);
    setConfirmDeleteId(null);
    setEditingMode({
      name: '',
      description: '',
      prompt: '',
      isBuiltIn: false,
    });
  };

  const openEditForm = (mode: StudyMode) => {
    setFormError(null);
    setConfirmDeleteId(null);
    setEditingMode({
      id: mode.id,
      name: mode.name,
      description: mode.description,
      prompt: mode.prompt,
      isBuiltIn: mode.isBuiltIn,
    });
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMode) return;
    const cleanName = editingMode.name.trim();
    const cleanPrompt = editingMode.prompt.trim();
    if (!cleanName) {
      setFormError('Please give this Mode a short name.');
      return;
    }
    if (!cleanPrompt) {
      setFormError('Please enter the instructions for this Mode.');
      return;
    }

    setIsSaving(true);
    setFormError(null);
    try {
      await onSaveMode({
        id: editingMode.id,
        name: cleanName,
        description: editingMode.description.trim(),
        prompt: cleanPrompt,
        isBuiltIn: editingMode.isBuiltIn,
      });
      setEditingMode(null);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div data-modes-manager="true" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          Modes control the tutor&apos;s domain lens and writing style while keeping all 22 presets
          unbiased and available. Each PDF remembers its own Mode automatically.
        </p>
        {!editingMode && (
          <button
            type="button"
            data-modes-create-btn="true"
            onClick={openCreateForm}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#0f766e] px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0d645d]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>New Mode</span>
          </button>
        )}
      </div>

      {/* Create / Edit Inline Form */}
      {editingMode && (
        <form
          onSubmit={(e) => void handleSaveSubmit(e)}
          data-mode-editor-form="true"
          className="space-y-2.5 rounded-xl border border-[var(--accent)]/45 bg-[var(--bg-subtle)] p-3"
        >
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-semibold text-[var(--text-primary)]">
              {editingMode.id ? `Edit Mode: ${editingMode.name || 'Mode'}` : 'Create Custom Mode'}
            </h4>
            <button
              type="button"
              onClick={() => {
                setEditingMode(null);
                setFormError(null);
              }}
              aria-label="Cancel editing mode"
              className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                Mode Name
              </label>
              <input
                type="text"
                data-mode-name-input="true"
                value={editingMode.name}
                onChange={(e) => setEditingMode({ ...editingMode, name: e.target.value })}
                placeholder="e.g. USMLE Step 2, Cardiology Deep-Dive"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
                Short Description (optional)
              </label>
              <input
                type="text"
                data-mode-desc-input="true"
                value={editingMode.description}
                onChange={(e) => setEditingMode({ ...editingMode, description: e.target.value })}
                placeholder="One-line summary of tone & domain"
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-medium text-[var(--text-secondary)]">
              Mode Instructions (Base System Prompt)
            </label>
            <textarea
              rows={5}
              data-mode-prompt-input="true"
              value={editingMode.prompt}
              onChange={(e) => setEditingMode({ ...editingMode, prompt: e.target.value })}
              placeholder="Describe the domain lens, tone, and answering manner for this Mode…"
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] p-2.5 text-xs leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          {formError && (
            <p className="text-[11px] font-medium text-red-600 dark:text-red-400">{formError}</p>
          )}

          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingMode(null);
                setFormError(null);
              }}
              className="rounded-lg px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              data-mode-save-btn="true"
              disabled={isSaving}
              className="inline-flex items-center gap-1 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0d645d] disabled:opacity-60"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{editingMode.id ? 'Save Changes' : 'Create Mode'}</span>
            </button>
          </div>
        </form>
      )}

      {/* List of Built-in & Custom Modes */}
      <div className="space-y-2">
        {modes.map((mode) => {
          const isActive = mode.id === activeModeId;
          const isModifiedBuiltIn = Boolean(mode.isBuiltIn && isBuiltInModeModified(mode));
          const isConfirmingDel = confirmDeleteId === mode.id;

          return (
            <div
              key={mode.id}
              data-mode-card={mode.id}
              className={`rounded-xl border p-3 transition-colors ${
                isActive
                  ? 'border-[var(--accent)] bg-[var(--accent-soft)]/50'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)]'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {mode.name}
                    </span>
                    <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
                      {mode.isBuiltIn ? (isModifiedBuiltIn ? 'Built-in · Edited' : 'Built-in') : 'Custom'}
                    </span>
                    {isActive && (
                      <span className="inline-flex items-center gap-0.5 rounded-full bg-[#0f766e] px-2 py-0.5 text-[10px] font-semibold text-white">
                        <Check className="h-2.5 w-2.5" />
                        Active
                      </span>
                    )}
                  </div>
                  {mode.description && (
                    <p className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
                      {mode.description}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1">
                  {!isActive && (
                    <button
                      type="button"
                      data-mode-activate-btn={mode.id}
                      onClick={() => onSelectMode(mode.id)}
                      className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      Use
                    </button>
                  )}
                  <button
                    type="button"
                    data-mode-edit-btn={mode.id}
                    onClick={() => openEditForm(mode)}
                    title={`Edit ${mode.name}`}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    data-mode-duplicate-btn={mode.id}
                    onClick={() => void onDuplicateMode(mode)}
                    title={`Duplicate ${mode.name}`}
                    className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  {isModifiedBuiltIn && (
                    <button
                      type="button"
                      data-mode-reset-btn={mode.id}
                      onClick={() => void onResetBuiltInMode(mode.id)}
                      title={`Reset ${mode.name} to default`}
                      className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 text-[10.5px] font-medium text-[var(--text-secondary)] hover:border-amber-500 hover:text-amber-600 dark:hover:text-amber-400"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Reset</span>
                    </button>
                  )}
                  {!mode.isBuiltIn &&
                    (isConfirmingDel ? (
                      <div className="flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2 py-1 text-[10.5px] dark:border-red-800 dark:bg-red-950/40">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-[var(--text-secondary)] hover:underline"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          data-mode-confirm-delete-btn={mode.id}
                          onClick={() => {
                            setConfirmDeleteId(null);
                            void onDeleteMode(mode.id);
                          }}
                          className="font-semibold text-red-600 hover:underline dark:text-red-400"
                        >
                          Delete
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        data-mode-delete-btn={mode.id}
                        onClick={() => setConfirmDeleteId(mode.id)}
                        title={`Delete ${mode.name}`}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-red-400 hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

interface ModesManagerModalProps extends ModesManagerPanelProps {
  isOpen: boolean;
  onClose: () => void;
}

export const ModesManagerModal: React.FC<ModesManagerModalProps> = ({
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
        id="modes-manager-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modes-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="animate-popup-in flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <Layers className="h-4 w-4" />
            </span>
            <div>
              <h2
                id="modes-modal-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                Manage Modes
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Create, edit, duplicate, or reset tutor Modes (synced via IndexedDB &amp; Cloud Sync)
              </p>
            </div>
          </div>
          <button
            type="button"
            id="modes-modal-close-btn"
            onClick={onClose}
            aria-label="Close Manage Modes"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <ModesManagerPanel {...panelProps} />
        </div>

        <div className="flex items-center justify-end border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg bg-[#0f766e] px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0d645d]"
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
