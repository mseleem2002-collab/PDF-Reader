import { useEffect, useRef, useState, type FC } from 'react';
import { Loader2, Undo2, WandSparkles } from 'lucide-react';
import type { FixedText } from '../lib/textFixer';
import type { HighlightThread } from '../types';

export type FixExcerpt = (
  thread: HighlightThread,
  signal: AbortSignal,
  onStatus: (message: string) => void
) => Promise<FixedText>;

type Patch = { selectedText?: string; useRawExcerpt?: boolean };

/**
 * "Fix with AI" for the words of a highlight that were read badly from a scan. The answer becomes
 * the Organized text. Raw always keeps the words as they were first marked.
 */
export const ExcerptFixer: FC<{
  thread: HighlightThread;
  onFix: FixExcerpt;
  onChange: (patch: Patch) => void;
}> = ({ thread, onFix, onChange }) => {
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<(FixedText & { before: Patch }) | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const start = async () => {
    const stop = new AbortController();
    running.current = stop;
    setError(null);
    setDone(null);
    setStatus('Starting…');
    try {
      const fixed = await onFix(thread, stop.signal, (message) => {
        if (!stop.signal.aborted) setStatus(message || 'Working…');
      });
      if (stop.signal.aborted) return;
      setDone({ ...fixed, before: { selectedText: thread.selectedText, useRawExcerpt: Boolean(thread.useRawExcerpt) } });
      onChange({ selectedText: fixed.text, useRawExcerpt: false });
    } catch (err) {
      if (!stop.signal.aborted) setError(err instanceof Error ? err.message : 'The AI could not correct this.');
    } finally {
      if (running.current === stop) {
        running.current = null;
        setStatus(null);
      }
    }
  };

  const button =
    'inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--accent)]';

  return (
    <div className="space-y-1.5 text-[11px]">
      <div className="flex flex-wrap items-center gap-1.5">
        {status ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent)]" />
            <span role="status" className="min-w-0 flex-1 text-[var(--text-secondary)]">{status}</span>
            <button
              type="button"
              className={button}
              onClick={() => {
                running.current?.abort();
                running.current = null;
                setStatus(null);
              }}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            id="excerpt-fix-btn"
            className={button}
            onClick={() => void start()}
            title="Corrects misread letters and tidies the layout. The wording stays the author's."
          >
            <WandSparkles className="h-3.5 w-3.5" />
            {done ? 'Fix again' : 'Fix with AI'}
          </button>
        )}
        {done && !status && (
          <button
            type="button"
            className={button}
            onClick={() => {
              onChange(done.before);
              setDone(null);
            }}
          >
            <Undo2 className="h-3.5 w-3.5" />
            Undo
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}
      {done && !status && (
        <p className="text-[var(--text-muted)]">
          Corrected{done.engine ? ` by ${done.engine}` : ''}.{' '}
          {done.numbers.length > 0 ? (
            <strong className="text-amber-700 dark:text-amber-300">
              Check on the page, numbers changed: {done.numbers.slice(0, 8).join(', ')}
            </strong>
          ) : (
            'Raw keeps the words as they were.'
          )}
        </p>
      )}
    </div>
  );
};
