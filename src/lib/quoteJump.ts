import {
  captureSideQuestionAnchor,
  flashInlineHighlightMarks,
  resolveAnchorInElement,
  resolvedSpanToDomRange,
} from './inlineHighlights';

/**
 * Click-to-Jump Quote Anchoring & CSS Custom Highlight API flash utility.
 * - Captures short prefix/suffix context around selected text inside AI replies.
 * - Re-anchors quoted text inside any rendered assistant bubble (including across bold/italic/lists/tables)
 *   and briefly flashes the exact text span using `<mark>` pulse or `CSS.highlights` (`::highlight(marginmd-quote-jump)`),
 *   returning `true` when anchored or `false` so callers can trigger a clean card-pulse fallback.
 */

const HIGHLIGHT_NAME = 'marginmd-quote-jump';
let activeFlashTimer: number | null = null;

interface HighlightRegistryLike {
  set(name: string, highlight: unknown): void;
  delete(name: string): boolean;
}

function getCssHighlights(): HighlightRegistryLike | null {
  if (typeof CSS === 'undefined') return null;
  const cssObj = CSS as unknown as { highlights?: HighlightRegistryLike };
  return cssObj.highlights ?? null;
}

function createCssHighlight(range: Range): unknown | null {
  const HighlightCtor = (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown })
    .Highlight;
  if (typeof HighlightCtor !== 'function') return null;
  try {
    return new HighlightCtor(range);
  } catch {
    return null;
  }
}

/**
 * Extracts short prefix & suffix text context around a DOM selection Range inside `bubbleEl`
 * so repeated phrases can be re-anchored accurately later.
 */
export function captureQuoteAnchorContext(
  bubbleEl: HTMLElement,
  selectedText: string,
  range: Range
): { quotedPrefix?: string; quotedSuffix?: string } {
  const markdownRoot = (bubbleEl.querySelector('.chat-markdown') as HTMLElement | null) ?? bubbleEl;
  const messageId = bubbleEl.getAttribute('data-assistant-bubble') ?? '';
  const anchor = captureSideQuestionAnchor(markdownRoot, range, messageId);
  if (anchor) {
    return {
      quotedPrefix: anchor.prefix,
      quotedSuffix: anchor.suffix,
    };
  }

  try {
    const fullText = (markdownRoot.textContent || '').replace(/\s+/g, ' ');
    const cleanSel = selectedText.replace(/\s+/g, ' ').trim();
    if (!fullText || !cleanSel) return {};

    const preRange = document.createRange();
    preRange.selectNodeContents(markdownRoot);
    preRange.setEnd(range.startContainer, range.startOffset);
    const beforeText = preRange.toString().replace(/\s+/g, ' ');
    const startIdx = beforeText.length;

    const quotedPrefix = beforeText.slice(Math.max(0, startIdx - 32)).trim() || undefined;
    const afterStart = Math.min(fullText.length, startIdx + cleanSel.length);
    const quotedSuffix = fullText.slice(afterStart, afterStart + 32).trim() || undefined;
    return { quotedPrefix, quotedSuffix };
  } catch {
    return {};
  }
}

/**
 * Scrolls to the exact quoted span inside `messageEl` (if found) and flashes it using either
 * its persisted `<mark data-side-highlight-id>` spans or the CSS Custom Highlight API.
 * Returns `true` if exact span highlight succeeded, `false` otherwise.
 */
export function flashQuotedSpanInMessage(
  messageEl: HTMLElement,
  quotedText: string,
  options?: {
    prefix?: string;
    suffix?: string;
    durationMs?: number;
    sideHighlightId?: string;
    startOffset?: number;
    endOffset?: number;
  }
): boolean {
  // Prefer pulsing the persisted inline <mark> spans directly when jumping back from a side-question
  if (
    options?.sideHighlightId &&
    flashInlineHighlightMarks(messageEl, options.sideHighlightId, options.durationMs ?? 1900)
  ) {
    return true;
  }

  const markdownRoot =
    (messageEl.querySelector('.chat-markdown') as HTMLElement | null) ?? messageEl;
  const resolved = resolveAnchorInElement(markdownRoot, {
    exact: quotedText,
    prefix: options?.prefix,
    suffix: options?.suffix,
    startOffset: options?.startOffset,
    endOffset: options?.endOffset,
  });
  if (!resolved) return false;

  const range = resolvedSpanToDomRange(resolved);
  if (!range) return false;

  // Scroll the exact span gently into view if off-screen
  try {
    const spanRect = range.getBoundingClientRect();
    if (spanRect.height > 0 && spanRect.width > 0) {
      const scrollParent = messageEl.closest('#chat-messages-scroll, [data-side-messages]') as HTMLElement | null;
      if (scrollParent) {
        const parentRect = scrollParent.getBoundingClientRect();
        const targetTop = Math.max(
          0,
          scrollParent.scrollTop + (spanRect.top - parentRect.top) - parentRect.height * 0.3
        );
        scrollParent.scrollTo({ top: targetTop, behavior: 'smooth' });
      }
    }
  } catch {
    // ignore scroll calculation errors
  }

  const registry = getCssHighlights();
  if (!registry) return false;
  const highlight = createCssHighlight(range);
  if (!highlight) return false;

  if (activeFlashTimer !== null) {
    window.clearTimeout(activeFlashTimer);
  }
  registry.set(HIGHLIGHT_NAME, highlight);
  activeFlashTimer = window.setTimeout(() => {
    registry.delete(HIGHLIGHT_NAME);
    activeFlashTimer = null;
  }, options?.durationMs ?? 2000);

  return true;
}

/** Center the prompt on the selected occurrence, even near the end of a long reply. */
export function surroundingReplyExcerpt(reply: string, quote: string, offset?: number): string {
  const limit = 2200;
  if (reply.length <= limit) return reply;
  const start = offset ?? Math.max(0, reply.indexOf(quote.replace(/…$/, '')));
  const margin = Math.max(0, Math.floor((limit - quote.length) / 2));
  const left = Math.max(0, Math.min(reply.length - limit, start - margin));
  return reply.slice(left, left + limit).trim();
}
