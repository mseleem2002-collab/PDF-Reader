import React, { useEffect, useState } from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ErrorBoundary] Uncaught React error:', error, info.componentStack);
  }

  render(): React.ReactNode {
    if (this.state.error) {
      return (
        <div
          id="react-error-boundary"
          className="flex min-h-screen items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-primary)]"
        >
          <div className="w-full max-w-lg rounded-2xl border border-red-300 bg-[var(--bg-surface)] p-6 shadow-lg dark:border-red-800/70">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
              <div className="min-w-0 flex-1">
                <h1 className="text-base font-semibold">Something went wrong</h1>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                  The reader hit an unexpected runtime error. Your saved highlights in IndexedDB are
                  unaffected.
                </p>
                <pre className="mt-3 max-h-40 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-2.5 font-mono-code text-[11px] whitespace-pre-wrap text-red-700 dark:text-red-300">
                  {this.state.error.message || String(this.state.error)}
                </pre>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f766e] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0d645d]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Reload App
                  </button>
                  <button
                    type="button"
                    onClick={() => this.setState({ error: null })}
                    className="rounded-lg border border-[var(--border-strong)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    Try to Continue
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

export const RuntimeErrorBanner: React.FC = () => {
  const [runtimeError, setRuntimeError] = useState<string | null>(null);

  useEffect(() => {
    const prevOnError = window.onerror;

    window.onerror = (message, source, lineno, colno, error) => {
      const detail =
        error?.message ||
        (typeof message === 'string' ? message : 'Unexpected runtime error') +
          (source ? ` (${source.split('/').pop()}:${lineno}:${colno})` : '');
      setRuntimeError(detail);
      if (typeof prevOnError === 'function') {
        return prevOnError(message, source, lineno, colno, error);
      }
      return false;
    };

    const handleRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason;
      // What `idb` reports beside the real error of a failed save, which must not be covered by it
      if (reason instanceof DOMException && reason.message === 'AbortError') {
        setRuntimeError((shown) => shown ?? 'The device storage stopped a save. If this keeps appearing, reload the app.');
        return;
      }
      const msg =
        reason instanceof Error
          ? reason.message
          : typeof reason === 'string'
            ? reason
            : 'Unhandled async error';
      setRuntimeError(msg);
    };

    window.addEventListener('unhandledrejection', handleRejection);
    return () => {
      window.onerror = prevOnError;
      window.removeEventListener('unhandledrejection', handleRejection);
    };
  }, []);

  if (!runtimeError) return null;

  return (
    <div
      id="runtime-error-banner"
      role="alert"
      className="fixed inset-x-3 top-3 z-[100] mx-auto flex max-w-xl items-start justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-900 shadow-lg dark:border-red-800 dark:bg-red-950/95 dark:text-red-100"
    >
      <div className="flex min-w-0 items-start gap-2">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600 dark:text-red-400" />
        <div className="min-w-0">
          <p className="font-semibold">Runtime error caught</p>
          <p className="mt-0.5 break-words font-mono-code text-[11px] opacity-90">{runtimeError}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={() => setRuntimeError(null)}
        aria-label="Dismiss runtime error"
        className="shrink-0 rounded p-1 hover:bg-black/10 dark:hover:bg-white/10"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
