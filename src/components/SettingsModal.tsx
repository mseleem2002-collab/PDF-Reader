import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  Download,
  Eye,
  EyeOff,
  Highlighter,
  KeyRound,
  Loader2,
  PenTool,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { fetchAvailableModels, GeminiApiError } from '../lib/gemini';
import { DEFAULT_SYSTEM_PROMPT, sanitizeApiKey } from '../lib/settings';
import type { AppSettings, AutoSendMode, ImportSummary, SwipeInputMode } from '../types';
import { CloudSyncPanel, type CloudSyncPanelProps } from './CloudSyncModal';

interface SettingsModalProps {
  isOpen: boolean;
  settings: AppSettings;
  cloudSync: Omit<CloudSyncPanelProps, 'idPrefix'>;
  onUpdateSettings: (next: AppSettings) => void;
  onClose: () => void;
  onExportBackup: () => Promise<void>;
  onImportBackup: (file: File) => Promise<ImportSummary>;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  settings,
  cloudSync,
  onUpdateSettings,
  onClose,
  onExportBackup,
  onImportBackup,
}) => {
  const [showKey, setShowKey] = useState(false);
  const [isFetchingModels, setIsFetchingModels] = useState(false);
  const [fetchStatus, setFetchStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [backupStatus, setBackupStatus] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const importInputRef = useRef<HTMLInputElement | null>(null);

  if (!isOpen) return null;

  const handleFetchModels = async () => {
    setIsFetchingModels(true);
    setFetchStatus(null);
    try {
      const models = await fetchAvailableModels(settings.apiKey);
      if (models.length === 0) {
        setFetchStatus({
          type: 'err',
          text: 'No generateContent models were returned for this API key.',
        });
      } else {
        const preferred =
          models.find((m) => m.id === settings.selectedModel)?.id ||
          models.find((m) => m.id.includes('2.5-flash'))?.id ||
          models.find((m) => m.id.includes('flash'))?.id ||
          models[0].id;
        onUpdateSettings({
          ...settings,
          availableModels: models,
          selectedModel: preferred,
        });
        setFetchStatus({
          type: 'ok',
          text: `Loaded ${models.length} Gemini models from Google API.`,
        });
      }
    } catch (err) {
      const message =
        err instanceof GeminiApiError
          ? err.message
          : 'Could not fetch models. Verify your API key and network.';
      setFetchStatus({ type: 'err', text: message });
    } finally {
      setIsFetchingModels(false);
    }
  };

  const handleExport = async () => {
    setBackupStatus(null);
    try {
      await onExportBackup();
      setBackupStatus({
        type: 'ok',
        text: 'Exported all saved highlight threads to a JSON backup file.',
      });
    } catch (err) {
      setBackupStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Export failed.',
      });
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBackupStatus(null);
    try {
      const summary = await onImportBackup(file);
      setBackupStatus({
        type: 'ok',
        text: `Merged ${summary.totalImported} thread(s): ${summary.added} new, ${summary.merged} updated, ${summary.unchanged} unchanged.`,
      });
    } catch (err) {
      setBackupStatus({
        type: 'err',
        text: err instanceof Error ? err.message : 'Failed to import backup file.',
      });
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        id="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="animate-popup-in flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div>
            <h2
              id="settings-modal-title"
              className="text-base font-semibold text-[var(--text-primary)]"
            >
              Gemini &amp; Study Settings
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Stored locally in your browser. Zero backend servers.
            </p>
          </div>
          <button
            type="button"
            id="settings-close-btn"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            aria-label="Close settings"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* Cloud Sync / Account (Always visible, including build-time env diagnostics) */}
          <section id="settings-cloud-sync-section" className="space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <Cloud className="h-3.5 w-3.5 text-[var(--accent)]" />
              <h3>Cloud Sync / Account</h3>
            </div>
            <CloudSyncPanel {...cloudSync} idPrefix="settings-cloud" />
          </section>

          {/* API Key */}
          <section className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
            <label
              htmlFor="gemini-api-key-input"
              className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]"
            >
              <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>Gemini API Key</span>
            </label>
            <div className="relative">
              <input
                id="gemini-api-key-input"
                type={showKey ? 'text' : 'password'}
                value={settings.apiKey}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, apiKey: sanitizeApiKey(e.target.value) })
                }
                onBlur={(e) =>
                  onUpdateSettings({ ...settings, apiKey: sanitizeApiKey(e.target.value) })
                }
                placeholder="AIzaSy…"
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] py-2 pr-10 pl-3 font-mono-code text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
              >
                {showKey ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
              Saved only in <code>localStorage</code> and sent directly to Google&apos;s{' '}
              <code>generativelanguage.googleapis.com</code> endpoint.
            </p>
          </section>

          {/* Model Discovery & Manual Override */}
          <section className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label
                htmlFor="gemini-model-select"
                className="text-xs font-semibold text-[var(--text-primary)]"
              >
                Model Selection
              </label>
              <button
                type="button"
                id="fetch-models-btn"
                disabled={isFetchingModels}
                onClick={() => void handleFetchModels()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
              >
                {isFetchingModels ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
                <span>Fetch Available Models</span>
              </button>
            </div>

            <select
              id="gemini-model-select"
              value={settings.selectedModel}
              onChange={(e) =>
                onUpdateSettings({ ...settings, selectedModel: e.target.value })
              }
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-2 font-mono-code text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              {settings.availableModels.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.displayName} ({m.id})
                </option>
              ))}
            </select>

            {fetchStatus && (
              <p
                className={`text-[11px] ${
                  fetchStatus.type === 'ok'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-red-600 dark:text-red-400'
                }`}
              >
                {fetchStatus.text}
              </p>
            )}

            <div className="space-y-1 pt-1">
              <label
                htmlFor="manual-model-override"
                className="block text-[11px] font-medium text-[var(--text-secondary)]"
              >
                Manual Model ID Override (optional — takes precedence if filled)
              </label>
              <input
                id="manual-model-override"
                type="text"
                value={settings.manualModelOverride}
                onChange={(e) =>
                  onUpdateSettings({ ...settings, manualModelOverride: e.target.value })
                }
                placeholder="e.g. gemini-2.5-flash-lite"
                className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-1.5 font-mono-code text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </section>

          {/* Auto-send on New Highlight */}
          <section className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
            <div className="flex items-center gap-1.5">
              <Zap className="h-3.5 w-3.5 text-[var(--accent)]" />
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Auto-send on New Highlight
              </h3>
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
              Optionally trigger Gemini immediately in the background when you create a brand-new
              highlight or box crop (never triggers when reopening existing threads).
            </p>
            <div
              role="radiogroup"
              aria-label="Auto-send on new highlight"
              className="grid grid-cols-1 gap-1.5 sm:grid-cols-3"
            >
              {(
                [
                  { id: 'off', label: 'Off', desc: 'Wait for Send' },
                  {
                    id: 'auto_decide',
                    label: 'Auto (AI decides)',
                    desc: 'AI picks 2–3 angles',
                    sparkle: true,
                  },
                  {
                    id: 'general_elaboration',
                    label: 'General elaboration',
                    desc: 'Full plain-English explain',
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
                    role="radio"
                    aria-checked={active}
                    data-settings-autosend={opt.id}
                    onClick={() =>
                      onUpdateSettings({ ...settings, autoSendOnNewHighlight: opt.id })
                    }
                    className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1 text-xs font-semibold">
                      {opt.sparkle && <Sparkles className="h-3 w-3 shrink-0" />}
                      <span>{opt.label}</span>
                    </span>
                    <span className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Swipe Mode Preferences */}
          <section className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
            <div className="flex items-center gap-1.5">
              <Highlighter className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Swipe Mode Input
              </h3>
            </div>
            <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
              Choose whether Swipe highlight mode responds to both finger and Apple Pencil or
              exclusively Apple Pencil (keeping 1-finger scrolling and 2-finger pinch-zoom native).
            </p>
            <div
              role="radiogroup"
              aria-label="Swipe mode input"
              className="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
            >
              {(
                [
                  {
                    id: 'touch-and-pen',
                    label: 'Finger + Pencil',
                    desc: 'Drag directly across words with finger, Pencil, or mouse',
                  },
                  {
                    id: 'pen-only',
                    label: 'Pencil only',
                    desc: 'Apple Pencil highlights; finger scrolls & zooms natively',
                    penIcon: true,
                  },
                ] as Array<{
                  id: SwipeInputMode;
                  label: string;
                  desc: string;
                  penIcon?: boolean;
                }>
              ).map((opt) => {
                const active = settings.swipeInputMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-settings-swipe-input={opt.id}
                    onClick={() => onUpdateSettings({ ...settings, swipeInputMode: opt.id })}
                    className={`flex flex-col items-start rounded-lg border px-2.5 py-2 text-left transition-colors ${
                      active
                        ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]'
                        : 'border-[var(--border-subtle)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1 text-xs font-semibold">
                      {opt.penIcon && <PenTool className="h-3 w-3 shrink-0" />}
                      <span>{opt.label}</span>
                    </span>
                    <span className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                      {opt.desc}
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Editable Tutor System Prompt */}
          <section className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
            <div className="flex items-center justify-between">
              <label
                htmlFor="tutor-system-prompt"
                className="text-xs font-semibold text-[var(--text-primary)]"
              >
                Tutor System Prompt
              </label>
              <button
                type="button"
                onClick={() =>
                  onUpdateSettings({ ...settings, systemPrompt: DEFAULT_SYSTEM_PROMPT })
                }
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)]"
              >
                <RotateCcw className="h-3 w-3" />
                Reset to Default
              </button>
            </div>
            <textarea
              id="tutor-system-prompt"
              rows={5}
              value={settings.systemPrompt}
              onChange={(e) =>
                onUpdateSettings({ ...settings, systemPrompt: e.target.value })
              }
              className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] p-2.5 text-xs leading-relaxed text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </section>

          {/* Backup & Multi-Device Portability */}
          <section className="space-y-2.5 border-t border-[var(--border-subtle)] pt-4">
            <div>
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                Backup &amp; Multi-Device Portability
              </h3>
              <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                Export all highlight threads across every PDF as JSON, or merge a backup from
                another device without overwriting existing threads.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                id="settings-export-json-btn"
                onClick={() => void handleExport()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <Download className="h-3.5 w-3.5" />
                Export All Threads (.json)
              </button>

              <button
                type="button"
                id="settings-import-json-btn"
                onClick={() => importInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <Upload className="h-3.5 w-3.5" />
                Import / Merge (.json)
              </button>
              <input
                ref={importInputRef}
                id="settings-import-file-input"
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={(e) => void handleImportFile(e)}
              />
            </div>

            {backupStatus && (
              <div
                id="settings-backup-status"
                className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs ${
                  backupStatus.type === 'ok'
                    ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                    : 'bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200'
                }`}
              >
                {backupStatus.type === 'ok' && (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span>{backupStatus.text}</span>
              </div>
            )}
          </section>
        </div>

        {/* Modal Footer */}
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
    </div>
  );
};
