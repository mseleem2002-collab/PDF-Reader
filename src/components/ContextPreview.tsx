import { ImageViewer } from './ImageViewer';
import { useLayoutEffect, useRef, useState } from 'react';
import { Layers } from 'lucide-react';
import { formatContextBudgetReadout } from '../lib/context';
import { blurActiveInput } from '../lib/device';
import { PAGE_CHAT } from '../lib/pageChats';
import { getEffectiveThreadExcerpt } from '../lib/pdfTextOrganizer';
import { useThreadCropUrl } from '../lib/useThreadCropUrl';
import type { SideQuestionContext } from '../lib/sideQuestionContext';
import type { HighlightThread, ThreadContextSnapshot } from '../types';

export function ContextToggle({
  open,
  onToggle,
  side = false,
}: {
  open: boolean;
  onToggle: () => void;
  side?: boolean;
}) {
  return (
    <button
      type="button"
      id={side ? 'side-ai-context-toggle' : 'excerpt-ai-context-toggle'}
      aria-pressed={open}
      aria-expanded={open}
      aria-controls={side ? 'side-context-inspector' : 'popup-context-inspector'}
      aria-label="AI Context"
      title={side ? 'Toggle AI Context' : 'Toggle AI Context preview and PDF shading'}
      onPointerDown={blurActiveInput}
      onClick={onToggle}
      className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] font-medium transition-colors ${
        open
          ? 'border-blue-500/60 bg-blue-500/15 text-blue-700 dark:border-blue-400/60 dark:text-blue-200'
          : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-blue-500/50 hover:text-blue-600 dark:hover:text-blue-300'
      }`}
    >
      <Layers className="h-3 w-3" />
      <span className={side ? '' : 'hidden sm:inline'}>AI Context</span>
    </button>
  );
}

function ReplyExcerpt({ context }: { context: SideQuestionContext }) {
  const { quotedText, parentReplyExcerpt, quoteOffset } = context;
  const end = quoteOffset + quotedText.replace(/…$/, '').trim().length;
  return (
    <>
      <h4 className="font-semibold text-[var(--text-primary)]">Parent AI reply</h4>
      <p className="whitespace-pre-wrap">
        {quoteOffset < 0 ? (
          <>
            <mark>{quotedText}</mark>
            {parentReplyExcerpt && `\n${parentReplyExcerpt}`}
          </>
        ) : (
          <>
            {parentReplyExcerpt.slice(0, quoteOffset)}
            <mark>{parentReplyExcerpt.slice(quoteOffset, end)}</mark>
            {parentReplyExcerpt.slice(end)}
          </>
        )}
      </p>
      {context.ancestorQuotes.length > 0 && (
        <>
          <h4 className="mt-2 font-semibold text-[var(--text-primary)]">Ancestor excerpts</h4>
          {context.ancestorQuotes.map((quote, index) => (
            <p key={index}>L{index + 1} · {quote}</p>
          ))}
        </>
      )}
    </>
  );
}

function RootHighlight({ thread }: { thread: HighlightThread }) {
  const cropUrl = useThreadCropUrl(thread);
  const [expanded, setExpanded] = useState(false);
  const activeExcerpt = getEffectiveThreadExcerpt(thread).trim();
  return (
    <>
      <h4 className="mt-2 font-semibold text-[var(--text-primary)]">
        {thread.spot ? PAGE_CHAT : 'Root PDF highlight'} · p.{thread.pageNumber}
      </h4>
      {cropUrl && <>
        <button type="button" className="my-1 cursor-zoom-in" onClick={() => setExpanded(true)}>
          <img src={cropUrl} alt="Captured PDF region" className="max-h-36 max-w-full" />
        </button>
        {expanded && <ImageViewer title="Captured PDF region" close={() => setExpanded(false)}>
          <img src={cropUrl} alt="Captured PDF region" />
        </ImageViewer>}
      </>}
      <p className="whitespace-pre-wrap">{activeExcerpt || (!cropUrl && (thread.spot ? 'About this page, without a highlight' : 'Captured region'))}</p>
    </>
  );
}

export function ContextPreview({
  thread,
  snapshot,
  side,
  failed,
}: {
  thread: HighlightThread;
  snapshot: ThreadContextSnapshot | null;
  side?: SideQuestionContext;
  failed: boolean;
}) {
  const drawer = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const panel = drawer.current;
    const mark = panel?.querySelector('mark');
    // Reveal the selected sentence without scrolling the chat or PDF behind it.
    if (panel && mark) panel.scrollTop = Math.max(0, mark.offsetTop - panel.clientHeight / 3);
  }, [side?.quoteOffset, side?.quotedText]);

  return (
    <section
      ref={drawer}
      id={side ? 'side-context-inspector' : 'popup-context-inspector'}
      aria-label="AI Context preview"
      className="relative max-h-[min(28dvh,35%)] shrink-0 overflow-y-auto overscroll-contain border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3.5 py-2 text-xs leading-relaxed wrap-anywhere text-[var(--text-secondary)] select-text"
    >
      {side && (
        <>
          <ReplyExcerpt context={side} />
          <RootHighlight thread={thread} />
        </>
      )}
      <h4 className={`font-semibold text-[var(--text-primary)] ${side ? 'mt-2' : ''}`}>
        PDF context {snapshot && `· ${snapshot.pageRangeLabel}`}
      </h4>
      {snapshot && (
        <div className="mb-1 text-[11px] text-[var(--text-muted)]">
          {snapshot.topic}
          {typeof snapshot.contextChars === 'number' && ` · ${formatContextBudgetReadout(snapshot.contextChars)}`}
        </div>
      )}
      <p className="whitespace-pre-wrap">
        {snapshot?.surroundingContext || (failed
          ? 'Unable to read this page. Reopen AI Context to retry.'
          : !snapshot
            ? 'Reading PDF context…'
            : snapshot.contextRadius === 'highlight_only'
              ? 'Highlight only — no surrounding PDF text included.'
              : 'No surrounding PDF text found on this page.')}
      </p>
    </section>
  );
}
