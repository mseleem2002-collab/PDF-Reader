import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cloud,
  CloudOff,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogIn,
  LogOut,
  RefreshCw,
  UserPlus,
  X,
} from 'lucide-react';
import type { CloudSyncStatus, CloudSyncSummary } from '../lib/cloudSync';
import type { SupabaseConfigStatus } from '../lib/supabase';

export interface CloudSyncPanelProps {
  configStatus: SupabaseConfigStatus;
  userEmail: string | null;
  isAuthLoading: boolean;
  syncStatus: CloudSyncStatus;
  lastSyncSummary: CloudSyncSummary | null;
  syncError: string | null;
  idPrefix?: string;
  onSignIn: (email: string, password: string) => Promise<{ error: string | null }>;
  onSignUp: (
    email: string,
    password: string
  ) => Promise<{ needsConfirmation: boolean; error: string | null }>;
  onSignOut: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onUpdatePassword: (newPassword: string) => Promise<{ error: string | null }>;
}

function formatSyncTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return 'just now';
  }
}

export const CloudSyncPanel: React.FC<CloudSyncPanelProps> = ({
  configStatus,
  userEmail,
  isAuthLoading,
  syncStatus,
  lastSyncSummary,
  syncError,
  idPrefix = 'cloud-sync',
  onSignIn,
  onSignUp,
  onSignOut,
  onSyncNow,
  onUpdatePassword,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submittingMode, setSubmittingMode] = useState<'signin' | 'signup' | null>(null);
  const [authFeedback, setAuthFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  // Collapsible Change Password state (shown when signed in)
  const [isChangePasswordOpen, setIsChangePasswordOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  const handleUpdatePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (newPassword.length < 6) {
      setPasswordFeedback({
        type: 'err',
        text: 'New password must be at least 6 characters long.',
      });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({
        type: 'err',
        text: 'Passwords do not match. Please confirm your new password.',
      });
      return;
    }

    setIsUpdatingPassword(true);
    try {
      const res = await onUpdatePassword(newPassword);
      if (res.error) {
        setPasswordFeedback({ type: 'err', text: res.error });
      } else {
        setNewPassword('');
        setConfirmPassword('');
        setShowNewPassword(false);
        setPasswordFeedback({ type: 'ok', text: 'Password updated' });
      }
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setAuthFeedback({ type: 'err', text: 'Enter both your email address and password.' });
      return;
    }
    setSubmittingMode('signin');
    setAuthFeedback(null);
    try {
      const res = await onSignIn(email.trim(), password);
      if (res.error) {
        setAuthFeedback({ type: 'err', text: res.error });
      } else {
        setPassword('');
        setAuthFeedback({ type: 'ok', text: 'Signed in. Syncing your study library…' });
      }
    } finally {
      setSubmittingMode(null);
    }
  };

  const handleSignUpClick = async () => {
    if (!email.trim() || password.length < 6) {
      setAuthFeedback({
        type: 'err',
        text: 'Enter a valid email address and a password of at least 6 characters.',
      });
      return;
    }
    setSubmittingMode('signup');
    setAuthFeedback(null);
    try {
      const res = await onSignUp(email.trim(), password);
      if (res.error) {
        setAuthFeedback({ type: 'err', text: res.error });
      } else if (res.needsConfirmation) {
        setPassword('');
        setAuthFeedback({
          type: 'ok',
          text: 'Account created! Check your email inbox to confirm your address, then Sign In.',
        });
      } else {
        setPassword('');
        setAuthFeedback({ type: 'ok', text: 'Account created and signed in.' });
      }
    } finally {
      setSubmittingMode(null);
    }
  };

  // 1. Missing one or both build-time Supabase env vars -> always show plain diagnostic status
  if (!configStatus.isConfigured) {
    return (
      <div
        data-cloud-env-status="incomplete"
        className="space-y-3 rounded-xl border border-amber-300/80 bg-amber-50/75 p-3.5 text-xs text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/35 dark:text-amber-100"
      >
        <div className="flex items-start gap-2">
          <CloudOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <div className="space-y-1">
            <p className="font-semibold">Cloud Sync is not configured in this build</p>
            <p className="text-[11px] leading-relaxed opacity-90">
              Your notes and PDFs still save locally in IndexedDB. To enable Supabase Cloud Sync,
              make sure both Vite environment variables are set and redeploy:
            </p>
          </div>
        </div>

        <div
          data-cloud-env-line
          className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-amber-300/70 bg-white/80 px-3 py-2 font-mono-code text-[11px] dark:border-amber-700/50 dark:bg-black/25"
        >
          <span>
            URL:{' '}
            <strong
              data-cloud-env-url={configStatus.hasUrl ? 'loaded' : 'missing'}
              className={
                configStatus.hasUrl
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }
            >
              {configStatus.hasUrl ? 'loaded' : 'missing'}
            </strong>
          </span>
          <span>
            Key:{' '}
            <strong
              data-cloud-env-key={configStatus.hasAnonKey ? 'loaded' : 'missing'}
              className={
                configStatus.hasAnonKey
                  ? 'text-emerald-700 dark:text-emerald-400'
                  : 'text-red-600 dark:text-red-400'
              }
            >
              {configStatus.hasAnonKey ? 'loaded' : 'missing'}
            </strong>
          </span>
        </div>

        <p className="text-[11px] leading-relaxed opacity-80">
          Required env names: <code>VITE_SUPABASE_URL</code> and{' '}
          <code>VITE_SUPABASE_ANON_KEY</code> (baked in at build time).
        </p>
      </div>
    );
  }

  // 2. Auth session hydrating
  if (isAuthLoading) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-4 text-xs text-[var(--text-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin text-[var(--accent)]" />
        <span>Checking Cloud Sync session…</span>
      </div>
    );
  }

  // 3. Signed in -> Email, sync status, Sync Now, Sign Out
  if (userEmail) {
    return (
      <div
        data-cloud-auth-state="signed-in"
        className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5"
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span data-cloud-user-email className="truncate">
                {userEmail}
              </span>
            </div>
            <p data-cloud-sync-status className="text-[11px] text-[var(--text-muted)]">
              {syncStatus === 'syncing'
                ? 'Syncing highlights, chats, and PDFs…'
                : syncStatus === 'error'
                  ? 'Last sync encountered an error'
                  : lastSyncSummary
                    ? `Synced at ${formatSyncTime(lastSyncSummary.syncedAt)} · ${
                        lastSyncSummary.pushedThreads + lastSyncSummary.pulledThreads
                      } thread update(s), ${
                        lastSyncSummary.pushedPdfs + lastSyncSummary.pulledPdfs
                      } PDF update(s)`
                    : 'Connected to Supabase Cloud Sync'}
            </p>
          </div>
          <span
            data-cloud-env-line
            className="shrink-0 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 font-mono-code text-[10px] text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]"
          >
            URL: loaded · Key: loaded
          </span>
        </div>

        {syncError && (
          <div
            data-cloud-sync-error
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-800 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
          >
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="break-words">{syncError}</span>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            id={`${idPrefix}-sync-now-btn`}
            data-cloud-sync-now-btn
            disabled={syncStatus === 'syncing'}
            onClick={() => void onSyncNow()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0d645d] disabled:opacity-60"
          >
            {syncStatus === 'syncing' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            <span>{syncStatus === 'syncing' ? 'Syncing…' : 'Sync Now'}</span>
          </button>

          <button
            type="button"
            id={`${idPrefix}-signout-btn`}
            data-cloud-signout-btn
            disabled={syncStatus === 'syncing'}
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-red-400 hover:text-red-600 disabled:opacity-50 dark:hover:text-red-400"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Sign Out</span>
          </button>
        </div>

        {/* Collapsible Change Password Section (Supabase Auth) */}
        <div className="border-t border-[var(--border-subtle)] pt-2.5">
          <button
            type="button"
            id={`${idPrefix}-change-password-toggle`}
            data-cloud-change-password-toggle
            aria-expanded={isChangePasswordOpen}
            onClick={() => {
              setIsChangePasswordOpen((v) => !v);
              setPasswordFeedback(null);
            }}
            className="flex w-full items-center justify-between rounded-lg px-1 py-1 text-left text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
          >
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5 text-[var(--accent)]" />
              <span>Change password</span>
            </span>
            {isChangePasswordOpen ? (
              <ChevronDown className="h-3.5 w-3.5 opacity-70" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 opacity-70" />
            )}
          </button>

          {isChangePasswordOpen && (
            <form
              noValidate
              onSubmit={(e) => void handleUpdatePasswordSubmit(e)}
              data-cloud-change-password-form
              className="mt-2 space-y-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
            >
              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-new-password-input`}
                  className="block text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  New password
                </label>
                <div className="relative">
                  <input
                    id={`${idPrefix}-new-password-input`}
                    data-cloud-new-password
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (passwordFeedback) setPasswordFeedback(null);
                    }}
                    placeholder="At least 6 characters"
                    className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] py-1.5 pr-9 pl-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    data-cloud-toggle-new-password
                    onClick={() => setShowNewPassword((v) => !v)}
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                    className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {showNewPassword ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1">
                <label
                  htmlFor={`${idPrefix}-confirm-password-input`}
                  className="block text-[11px] font-medium text-[var(--text-secondary)]"
                >
                  Confirm new password
                </label>
                <input
                  id={`${idPrefix}-confirm-password-input`}
                  data-cloud-confirm-password
                  type={showNewPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (passwordFeedback) setPasswordFeedback(null);
                  }}
                  placeholder="Re-enter new password"
                  className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              {passwordFeedback && (
                <div
                  data-cloud-password-feedback={passwordFeedback.type}
                  className={`flex items-start gap-2 rounded-lg px-2.5 py-2 text-[11px] ${
                    passwordFeedback.type === 'ok'
                      ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
                      : 'bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200'
                  }`}
                >
                  {passwordFeedback.type === 'ok' ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{passwordFeedback.text}</span>
                </div>
              )}

              <div className="flex items-center justify-end pt-0.5">
                <button
                  type="submit"
                  id={`${idPrefix}-update-password-btn`}
                  data-cloud-update-password-btn
                  disabled={isUpdatingPassword || (!newPassword && !confirmPassword)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0d645d] disabled:opacity-55"
                >
                  {isUpdatingPassword && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>{isUpdatingPassword ? 'Updating…' : 'Update password'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    );
  }

  // 4. Both env vars loaded & signed out -> Clean Email + Password Sign In / Sign Up form
  return (
    <form
      onSubmit={(e) => void handleSignInSubmit(e)}
      data-cloud-auth-state="signed-out"
      className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs font-medium text-[var(--text-primary)]">
          Sign in to sync highlights, chats &amp; PDFs across devices
        </p>
        <span
          data-cloud-env-line
          className="shrink-0 rounded-full bg-[var(--bg-surface)] px-2 py-0.5 font-mono-code text-[10px] text-emerald-700 ring-1 ring-emerald-500/30 dark:text-emerald-400"
        >
          URL: loaded · Key: loaded
        </span>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <div className="space-y-1">
          <label
            htmlFor={`${idPrefix}-email-input`}
            className="block text-[11px] font-medium text-[var(--text-secondary)]"
          >
            Email
          </label>
          <input
            id={`${idPrefix}-email-input`}
            data-cloud-email-input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>
        <div className="space-y-1">
          <label
            htmlFor={`${idPrefix}-password-input`}
            className="block text-[11px] font-medium text-[var(--text-secondary)]"
          >
            Password
          </label>
          <input
            id={`${idPrefix}-password-input`}
            data-cloud-password-input
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            className="w-full rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>
      </div>

      {authFeedback && (
        <div
          data-cloud-auth-feedback
          className={`flex items-start gap-2 rounded-lg px-2.5 py-2 text-[11px] ${
            authFeedback.type === 'ok'
              ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'
              : 'bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200'
          }`}
        >
          {authFeedback.type === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          ) : (
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          )}
          <span>{authFeedback.text}</span>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="submit"
          id={`${idPrefix}-signin-btn`}
          data-cloud-signin-btn
          disabled={submittingMode !== null}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0d645d] disabled:opacity-60"
        >
          {submittingMode === 'signin' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <LogIn className="h-3.5 w-3.5" />
          )}
          <span>Sign In</span>
        </button>

        <button
          type="button"
          id={`${idPrefix}-signup-btn`}
          data-cloud-signup-btn
          disabled={submittingMode !== null}
          onClick={() => void handleSignUpClick()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-60"
        >
          {submittingMode === 'signup' ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <UserPlus className="h-3.5 w-3.5" />
          )}
          <span>Sign Up</span>
        </button>
      </div>
    </form>
  );
};

interface CloudSyncModalProps extends Omit<CloudSyncPanelProps, 'idPrefix'> {
  isOpen: boolean;
  onClose: () => void;
}

export const CloudSyncModal: React.FC<CloudSyncModalProps> = ({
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
        id="cloud-sync-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-sync-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="animate-popup-in flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <Cloud className="h-4 w-4" />
            </span>
            <div>
              <h2
                id="cloud-sync-modal-title"
                className="text-base font-semibold text-[var(--text-primary)]"
              >
                Cloud Sync
              </h2>
              <p className="text-xs text-[var(--text-muted)]">
                Optional Supabase sync across iPad &amp; desktop (IndexedDB stays local-first)
              </p>
            </div>
          </div>
          <button
            type="button"
            id="cloud-sync-close-btn"
            onClick={onClose}
            aria-label="Close Cloud Sync"
            className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4">
          <CloudSyncPanel {...panelProps} idPrefix="cloud-modal" />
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
