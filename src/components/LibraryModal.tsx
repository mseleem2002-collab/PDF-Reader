import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookMarked,
  Clock,
  Cloud,
  FileText,
  FileUp,
  HardDrive,
  Loader2,
  MessageSquare,
  Trash2,
  X,
} from 'lucide-react';
import type { CloudSyncStatus } from '../lib/cloudSync';
import type { SavedPdfSummary } from '../types';

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(mb >= 100 ? 0 : 1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function formatLastOpened(ts: number): string {
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  try {
    return new Date(ts).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

interface SavedPdfListProps {
  pdfs: SavedPdfSummary[];
  activeFingerprint: string | null;
  isLoadingPdf: boolean;
  onOpenSavedPdf: (fingerprint: string) => void;
  onDeleteSavedPdf: (fingerprint: string, deleteThreads: boolean) => Promise<void>;
}

export const SavedPdfList: React.FC<SavedPdfListProps> = ({
  pdfs,
  activeFingerprint,
  isLoadingPdf,
  onOpenSavedPdf,
  onDeleteSavedPdf,
}) => {
  const [confirmingFp, setConfirmingFp] = useState<string | null>(null);
  const [alsoDeleteThreads, setAlsoDeleteThreads] = useState(false);
  const [deletingFp, setDeletingFp] = useState<string | null>(null);

  if (pdfs.length === 0) {
    return (
      <div className="rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-6 text-center">
        <p className="text-xs font-medium text-[var(--text-secondary)]">
          No cached PDFs in your browser library yet
        </p>
        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
          PDFs you open are saved automatically in IndexedDB so they reopen right where you left
          off.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2" data-saved-pdf-list>
      {pdfs.map((pdf) => {
        const isCurrent = pdf.pdfFingerprint === activeFingerprint;
        const isConfirming = confirmingFp === pdf.pdfFingerprint;
        const isDeleting = deletingFp === pdf.pdfFingerprint;

        return (
          <div
            key={pdf.pdfFingerprint}
            data-library-pdf={pdf.pdfFingerprint}
            className={`rounded-xl border transition-colors ${
              isCurrent
                ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                : 'border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-strong)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2 p-3">
              <button
                type="button"
                disabled={isLoadingPdf || isDeleting}
                onClick={() => onOpenSavedPdf(pdf.pdfFingerprint)}
                className="flex min-w-0 flex-1 items-start gap-2.5 text-left disabled:opacity-60"
              >
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--bg-surface)] text-[var(--accent)] ring-1 ring-[var(--border-subtle)]">
                  <FileText className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {pdf.name}
                    </span>
                    {isCurrent && (
                      <span className="shrink-0 rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                        Open
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[var(--text-muted)]">
                    <span className="font-mono-code">{formatFileSize(pdf.size)}</span>
                    <span>·</span>
                    <span>p. {pdf.lastPage}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {formatLastOpened(pdf.lastOpenedAt)}
                    </span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                      <MessageSquare className="h-3 w-3 text-[var(--accent)]" />
                      {pdf.threadCount} {pdf.threadCount === 1 ? 'thread' : 'threads'}
                    </span>
                  </div>
                </div>
              </button>

              <button
                type="button"
                data-library-delete-btn={pdf.pdfFingerprint}
                disabled={isDeleting}
                onClick={() => {
                  if (isConfirming) {
                    setConfirmingFp(null);
                  } else {
                    setConfirmingFp(pdf.pdfFingerprint);
                    setAlsoDeleteThreads(false);
                  }
                }}
                title="Remove cached PDF from browser storage"
                className="shrink-0 rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-red-500/10 hover:text-red-600 dark:hover:text-red-400"
                aria-label={`Delete ${pdf.name} from library`}
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {isConfirming && (
              <div className="border-t border-red-200/80 bg-red-50/80 px-3 py-2.5 text-xs text-red-950 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-100">
                <p className="leading-snug font-medium">
                  Remove cached PDF file ({formatFileSize(pdf.size)}) to free browser storage?
                </p>
                <p className="mt-0.5 text-[11px] opacity-80">
                  Your saved highlights and chats stay intact (and JSON-exportable) unless you check
                  below.
                </p>

                {pdf.threadCount > 0 && (
                  <label className="mt-2 flex cursor-pointer items-center gap-2 text-[11px]">
                    <input
                      type="checkbox"
                      checked={alsoDeleteThreads}
                      onChange={(e) => setAlsoDeleteThreads(e.target.checked)}
                      className="rounded border-red-400 text-red-600 focus:ring-red-500"
                    />
                    <span>
                      Also delete {pdf.threadCount} saved highlight{' '}
                      {pdf.threadCount === 1 ? 'thread' : 'threads'} and all drawings for this PDF
                    </span>
                  </label>
                )}

                <div className="mt-2.5 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmingFp(null)}
                    className="rounded-md px-2.5 py-1 text-[11px] font-medium hover:bg-black/5 dark:hover:bg-white/10"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    data-library-confirm-delete={pdf.pdfFingerprint}
                    disabled={isDeleting}
                    onClick={async () => {
                      setDeletingFp(pdf.pdfFingerprint);
                      try {
                        await onDeleteSavedPdf(pdf.pdfFingerprint, alsoDeleteThreads);
                      } finally {
                        setDeletingFp(null);
                        setConfirmingFp(null);
                      }
                    }}
                    className="rounded-md bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {isDeleting ? 'Removing…' : 'Remove PDF'}
                  </button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
};

interface LibraryModalProps {
  isOpen: boolean;
  pdfs: SavedPdfSummary[];
  activeFingerprint: string | null;
  isLoadingPdf: boolean;
  cloudUserEmail: string | null;
  cloudSyncStatus: CloudSyncStatus;
  onOpenCloudSync: () => void;
  onClose: () => void;
  onOpenSavedPdf: (fingerprint: string) => void;
  onDeleteSavedPdf: (fingerprint: string, deleteThreads: boolean) => Promise<void>;
  onUploadNewPdf: () => void;
}

export const LibraryModal: React.FC<LibraryModalProps> = ({
  isOpen,
  pdfs,
  activeFingerprint,
  isLoadingPdf,
  cloudUserEmail,
  cloudSyncStatus,
  onOpenCloudSync,
  onClose,
  onOpenSavedPdf,
  onDeleteSavedPdf,
  onUploadNewPdf,
}) => {
  if (!isOpen) return null;

  const totalBytes = pdfs.reduce((sum, p) => sum + (p.size || 0), 0);

  return createPortal(
    <div
      data-app-modal="true"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        id="library-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="library-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="animate-popup-in flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent)]">
              <BookMarked className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2
                id="library-modal-title"
                className="truncate text-base font-semibold text-[var(--text-primary)]"
              >
                Saved PDF Library
              </h2>
              <p className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                <HardDrive className="h-3 w-3 shrink-0" />
                <span className="truncate">
                  {pdfs.length} {pdfs.length === 1 ? 'PDF' : 'PDFs'} · {formatFileSize(totalBytes)}{' '}
                  cached in IndexedDB
                </span>
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              id="library-cloud-sync-btn"
              onClick={() => {
                onClose();
                onOpenCloudSync();
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                cloudUserEmail
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/15 dark:text-emerald-300'
                  : 'border-[var(--border-strong)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)] hover:text-[var(--accent)]'
              }`}
            >
              {cloudSyncStatus === 'syncing' ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Cloud className="h-3.5 w-3.5" />
              )}
              <span>{cloudUserEmail ? 'Cloud Sync' : 'Cloud Sync'}</span>
              {cloudUserEmail && (
                <span
                  className="h-1.5 w-1.5 rounded-full bg-emerald-500"
                  aria-label="Signed in"
                />
              )}
            </button>
            <button
              type="button"
              id="library-close-btn"
              onClick={onClose}
              aria-label="Close library"
              className="rounded-lg p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <SavedPdfList
            pdfs={pdfs}
            activeFingerprint={activeFingerprint}
            isLoadingPdf={isLoadingPdf}
            onOpenSavedPdf={(fp) => {
              onClose();
              onOpenSavedPdf(fp);
            }}
            onDeleteSavedPdf={onDeleteSavedPdf}
          />
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-5 py-3">
          <button
            type="button"
            id="library-upload-new-btn"
            onClick={() => {
              onClose();
              onUploadNewPdf();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <FileUp className="h-3.5 w-3.5" />
            Open Another PDF
          </button>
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
