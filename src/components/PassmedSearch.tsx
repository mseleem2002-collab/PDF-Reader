import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { loadPassmedTexts, type LessonSummary } from '../lib/passmed';
import { buildSections, searchSections, type PassmedSection, type SectionHit } from '../lib/passmedSearch';
import { readWords } from '../lib/searchWords';
import { Marked } from './Marked';

const BATCH = 40;

/** Searches all of PassMedicine, also what the book has too. Its text is fetched once, when this is first used. */
export const PassmedSearch: React.FC<{
  lessons: readonly LessonSummary[];
  query: string;
  onQuery: (query: string) => void;
  onOpen: (hit: SectionHit) => void;
}> = ({ lessons, query, onQuery, onOpen }) => {
  const [sections, setSections] = useState<PassmedSection[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [most, setMost] = useState({ of: '', count: BATCH });
  const input = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let live = true;
    loadPassmedTexts().then(
      (texts) => {
        if (!live) return;
        setSections(buildSections(lessons, texts));
        setError(null);
      },
      (err) => live && setError(err instanceof Error ? err.message : 'Something went wrong.')
    );
    return () => {
      live = false;
    };
  }, [lessons, attempt]);

  const asked = useDeferredValue(query);
  const hits = useMemo(() => {
    const words = readWords(asked, 'all', false);
    // One letter would list nearly everything
    return sections && words && asked.trim().length > 1 ? searchSections(sections, words) : null;
  }, [sections, asked]);
  const shown = most.of === asked ? most.count : BATCH;

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] pl-2.5">
        <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
        <input ref={input} id="passmed-search-input" type="text" autoComplete="off" autoFocus={!query} value={query} onChange={(e) => onQuery(e.target.value)}
          aria-label="Search all of PassMedicine" placeholder="Search all of PassMedicine…"
          className="h-10 min-w-0 flex-1 bg-transparent px-1 text-sm placeholder:text-[var(--text-muted)] focus:outline-none max-sm:text-base" />
        {query && (
          <button type="button" aria-label="Clear the words" className="grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg text-[var(--text-secondary)]"
            onClick={() => {
              onQuery('');
              input.current?.focus();
            }}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      {error ? (
        <div role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          {error}{' '}
          <button type="button" className="min-h-9 font-semibold underline" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      ) : !sections ? (
        <p role="status" className="flex items-center gap-2 text-xs text-[var(--text-secondary)]"><Loader2 className="h-4 w-4 animate-spin" />Getting the text of PassMedicine…</p>
      ) : (
        <p role="status" className="px-1 text-xs text-[var(--text-secondary)]">
          {!hits ? 'Searches everything in PassMedicine, also what your book has too.' : hits.length === 0 ? 'Nothing found.' : `${hits.length} ${hits.length === 1 ? 'topic' : 'topics'}`}
        </p>
      )}
      {hits?.slice(0, shown).map((hit) => (
        <button key={hit.section.id} type="button" data-passmed-hit onClick={() => onOpen(hit)}
          className="block w-full touch-manipulation rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-left hover:border-[var(--border-strong)]">
          <span className="block text-sm font-medium">{hit.section.title}</span>
          <span className="mt-0.5 line-clamp-3 text-[12.5px] leading-snug break-words text-[var(--text-secondary)]"><Marked snippet={hit.snippet} /></span>
          <span className="mt-0.5 block truncate text-[11px] text-[var(--text-muted)]">
            Beside {hit.section.lesson.title} (📘 p. {hit.section.lesson.page}){hit.count > 1 && ` · ${hit.count} places`}
          </span>
        </button>
      ))}
      {hits && hits.length > shown && (
        <button type="button" onClick={() => setMost({ of: asked, count: shown + BATCH })} className="min-h-10 w-full rounded-lg text-xs font-semibold text-[var(--accent)] hover:bg-[var(--bg-subtle)]">
          Show more ({hits.length - shown})
        </button>
      )}
    </div>
  );
};
