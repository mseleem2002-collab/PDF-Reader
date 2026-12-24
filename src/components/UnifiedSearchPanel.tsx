import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  MessageSquareText,
  Search,
  X,
} from 'lucide-react';
import type {
  AnnotationMatchSource,
  AnnotationSearchMatch,
  NoteSearchMatch,
  PdfSearchMatch,
  SearchScope,
  UnifiedSearchResult,
} from '../lib/pdfSearch';

export interface UnifiedSearchPanelProps {
  isOpen: boolean;
  query: string;
  scope: SearchScope;
  inputRef: React.RefObject<HTMLInputElement | null>;
  pdfMatches: PdfSearchMatch[];
  annotationMatches: (AnnotationSearchMatch | NoteSearchMatch)[];
  activeResultId: string | null;
  isScanningPdf: boolean;
  scannedPages: number;
  totalPages: number;
  pdfTruncated: boolean;
  onQueryChange: (next: string) => void;
  onScopeChange: (next: SearchScope) => void;
  onSelectResult: (result: UnifiedSearchResult) => void;
  onStepResult: (delta: -1 | 1) => void;
  onClose: () => void;
}

const SOURCE_LABELS: Record<AnnotationMatchSource, string> = {
  excerpt: 'Excerpt',
  topic: 'Topic',
  user: 'You',
  model: 'AI',
  note: 'Note',
};

function renderHighlightedSnippet(
  snippet: string,
  matchOffset: number,
  matchLength: number
): React.ReactNode {
  if (matchOffset < 0 || matchLength <= 0 || matchOffset >= snippet.length) {
    return snippet;
  }
  const before = snippet.slice(0, matchOffset);
  const match = snippet.slice(matchOffset, matchOffset + matchLength);
  const after = snippet.slice(matchOffset + matchLength);
  return (
    <>
      {before}
      <mark className="rounded-[2px] bg-amber-300/75 px-0.5 text-[var(--text-primary)] dark:bg-amber-400/35 dark:text-amber-100">
        {match}
      </mark>
      {after}
    </>
  );
}

export const UnifiedSearchPanel: React.FC<UnifiedSearchPanelProps> = ({
  isOpen,
  query,
  scope,
  inputRef,
  pdfMatches,
  annotationMatches,
  activeResultId,
  isScanningPdf,
  scannedPages,
  totalPages,
  pdfTruncated,
  onQueryChange,
  onScopeChange,
  onSelectResult,
  onStepResult,
  onClose,
}) => {
  const [isResultsExpanded, setIsResultsExpanded] = useState(true);
  const listContainerRef = useRef<HTMLDivElement | null>(null);

  const combinedResults = useMemo<UnifiedSearchResult[]>(() => {
    if (scope === 'pdf') return pdfMatches;
    if (scope === 'annotations') return annotationMatches;
    return [...annotationMatches, ...pdfMatches];
  }, [scope, pdfMatches, annotationMatches]);

  const activeIndex = useMemo(() => {
    if (!activeResultId) return -1;
    return combinedResults.findIndex((r) => r.id === activeResultId);
  }, [combinedResults, activeResultId]);

  useEffect(() => {
    if (!isOpen) return;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
  }, [isOpen, inputRef]);

  useEffect(() => {
    if (!activeResultId || !isResultsExpanded) return;
    const container = listContainerRef.current;
    if (!container) return;
    const activeEl = container.querySelector(
      `[data-search-result-id="${CSS.escape(activeResultId)}"]`
    ) as HTMLElement | null;
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeResultId, isResultsExpanded]);

  if (!isOpen) return null;

  const trimmedQuery = query.trim();
  const totalCount = combinedResults.length;
  const showPdfSection = scope === 'pdf' || scope === 'both';
  const showAnnotationSection = scope === 'annotations' || scope === 'both';
  const scanPct =
    totalPages > 0 ? Math.min(100, Math.round((scannedPages / totalPages) * 100)) : 0;

  const renderResultRow = (result: UnifiedSearchResult) => {
    const isActive = result.id === activeResultId;
    const isAnn = result.kind === 'annotation';

    return (
      <button
        key={result.id}
        type="button"
        data-search-result-id={result.id}
        onClick={() => onSelectResult(result)}
        className={`flex w-full flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors ${
          isActive
            ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
            : 'border-transparent bg-[var(--bg-subtle)]/75 hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 font-mono-code text-[10px] font-semibold ${
                isAnn
                  ? 'bg-teal-600/12 text-teal-800 dark:bg-teal-400/15 dark:text-teal-200'
                  : 'bg-amber-500/15 text-amber-800 dark:bg-amber-400/15 dark:text-amber-200'
              }`}
            >
              {isAnn ? (
                <MessageSquareText className="h-2.5 w-2.5 shrink-0" />
              ) : (
                <FileText className="h-2.5 w-2.5 shrink-0" />
              )}
              <span>
                p.{result.pageNumber} ·{' '}
                {result.kind === 'note' ? 'My note' : isAnn ? (result.sideQuestionId ? 'Side chat' : 'Thread') : 'PDF'}
              </span>
            </span>
            {isAnn && (
              <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-muted)] ring-1 ring-[var(--border-subtle)]">
                {SOURCE_LABELS[result.source]}
              </span>
            )}
          </div>
          {isActive && (
            <span className="shrink-0 text-[9.5px] font-semibold text-[var(--accent)]">
              Active
            </span>
          )}
        </div>
        <p className="line-clamp-2 text-[11.5px] leading-snug text-[var(--text-primary)]">
          {renderHighlightedSnippet(
            result.snippet,
            result.matchOffsetInSnippet,
            result.matchLength
          )}
        </p>
      </button>
    );
  };

  return (
    <section
      id="unified-search-panel"
      aria-label="Search PDF and annotations"
      className="animate-popup-in absolute top-3 right-3 z-30 flex w-[min(420px,calc(100%-24px))] flex-col overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)]/98 shadow-xl backdrop-blur-md"
    >
      {/* Search Input Row */}
      <div className="flex items-center gap-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
        <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
        <input
          ref={inputRef}
          id="unified-search-input"
          type="text"
          value={query}
          onChange={(e) => {
            onQueryChange(e.target.value);
            if (!isResultsExpanded) setIsResultsExpanded(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            } else if (e.key === 'Enter' && totalCount > 0) {
              e.preventDefault();
              onStepResult(e.shiftKey ? -1 : 1);
            }
          }}
          placeholder={
            scope === 'pdf'
              ? 'Search PDF pages…'
              : scope === 'annotations'
                ? 'Search highlights, topics & chats…'
                : 'Search PDF & annotations…'
          }
          className="min-w-0 flex-1 bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
        />

        {query && (
          <button
            type="button"
            onClick={() => {
              onQueryChange('');
              inputRef.current?.focus();
            }}
            aria-label="Clear search"
            className="rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        )}

        {trimmedQuery && (
          <span
            id="unified-search-count"
            className="shrink-0 font-mono-code text-[10.5px] font-medium text-[var(--text-muted)]"
          >
            {totalCount === 0
              ? isScanningPdf && showPdfSection
                ? '…'
                : '0'
              : `${activeIndex >= 0 ? activeIndex + 1 : 1}/${totalCount}${pdfTruncated && showPdfSection ? '+' : ''}`}
          </span>
        )}

        <div className="flex shrink-0 items-center gap-0.5 border-l border-[var(--border-subtle)] pl-1">
          <button
            type="button"
            id="unified-search-prev-btn"
            disabled={totalCount === 0}
            onClick={() => onStepResult(-1)}
            title="Previous match (Shift+Enter)"
            aria-label="Previous match"
            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-35"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            id="unified-search-next-btn"
            disabled={totalCount === 0}
            onClick={() => onStepResult(1)}
            title="Next match (Enter)"
            aria-label="Next match"
            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-35"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            id="unified-search-close-btn"
            onClick={onClose}
            title="Close search (Esc)"
            aria-label="Close search"
            className="rounded p-1 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 3-Way Scope Toggle + Collapse Toggle */}
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 py-1.5">
        <div
          role="group"
          aria-label="Search scope"
          className="grid grid-cols-3 rounded-lg bg-[var(--bg-subtle)] p-0.5 text-[11px]"
        >
          {(
            [
              { id: 'pdf', label: 'PDF' },
              { id: 'annotations', label: 'Annotations' },
              { id: 'both', label: 'Both' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              id={`unified-search-scope-${opt.id}`}
              aria-pressed={scope === opt.id}
              onClick={() => onScopeChange(opt.id)}
              className={`rounded-md px-2 py-0.5 font-medium transition-colors ${
                scope === opt.id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        {trimmedQuery && (
          <button
            type="button"
            onClick={() => setIsResultsExpanded((v) => !v)}
            className="inline-flex shrink-0 items-center gap-0.5 text-[10.5px] font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <span>{isResultsExpanded ? 'Hide list' : 'Show list'}</span>
            {isResultsExpanded ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        )}
      </div>

      {/* Progressive PDF Scan Status Bar */}
      {trimmedQuery && showPdfSection && isScanningPdf && (
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)]/70 px-2.5 py-1.5">
          <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
              <span className="font-mono-code">
                Scanning {scannedPages} / {totalPages}…
              </span>
            </span>
            <span className="font-mono-code text-[10px] text-[var(--text-muted)]">{scanPct}%</span>
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
            <div
              className="h-full rounded-full bg-[var(--accent)] transition-[width] duration-150"
              style={{ width: `${scanPct}%` }}
            />
          </div>
        </div>
      )}

      {/* Scrollable Results List */}
      {trimmedQuery && isResultsExpanded && (
        <div
          ref={listContainerRef}
          className="max-h-[min(360px,52vh)] space-y-2.5 overflow-y-auto p-2"
        >
          {totalCount === 0 ? (
            <p className="py-5 text-center text-xs text-[var(--text-muted)]">
              {isScanningPdf && showPdfSection
                ? 'Searching pages…'
                : `No matches found for “${trimmedQuery}”.`}
            </p>
          ) : (
            <>
              {showAnnotationSection && annotationMatches.length > 0 && (
                <div className="space-y-1">
                  {scope === 'both' && (
                    <div className="flex items-center justify-between px-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                      <span>Annotations &amp; Chats</span>
                      <span className="font-mono-code">{annotationMatches.length}</span>
                    </div>
                  )}
                  {annotationMatches.map(renderResultRow)}
                </div>
              )}

              {showPdfSection && pdfMatches.length > 0 && (
                <div className="space-y-1">
                  {scope === 'both' && (
                    <div className="flex items-center justify-between px-1 text-[10px] font-semibold tracking-wide text-[var(--text-muted)] uppercase">
                      <span>PDF Pages</span>
                      <span className="font-mono-code">
                        {pdfMatches.length}
                        {pdfTruncated ? '+' : ''}
                      </span>
                    </div>
                  )}
                  {pdfMatches.map(renderResultRow)}
                </div>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
};
