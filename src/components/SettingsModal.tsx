import React, { Suspense } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, SlidersHorizontal, X } from 'lucide-react';
import type { PreferencesHubProps } from './PreferencesHub';

// Lazy-load the heavy Preferences Hub, Preset Manager, Limits Dashboard, and Providers Manager
// strictly on demand so initial PDF open & first interaction stay fast.
const LazyPreferencesHub = React.lazy(() => import('./PreferencesHub'));

interface SettingsModalProps extends PreferencesHubProps {
  isOpen: boolean;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  ...hubProps
}) => {
  if (!isOpen) return null;

  return createPortal(
    <div
      data-app-modal="true"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-2 backdrop-blur-[2px] sm:p-4"
      onClick={onClose}
    >
      <div
        id="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="animate-popup-in flex h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        {/* Modal Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <SlidersHorizontal className="h-4 w-4" />
            </span>
            <div>
              <h2
                id="settings-modal-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                MarginMD Preferences &amp; Settings
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Local-first IndexedDB storage · Optional Supabase sync across devices
              </p>
            </div>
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

        {/* Lazy-loaded Preferences Hub */}
        <Suspense
          fallback={
            <div className="flex flex-1 items-center justify-center gap-2 text-xs text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
              <span>Loading Preferences…</span>
            </div>
          }
        >
          <LazyPreferencesHub {...hubProps} />
        </Suspense>

        {/* Modal Footer */}
        <div className="flex shrink-0 items-center justify-end border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-3">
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
