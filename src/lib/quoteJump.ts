/**
 * Click-to-Jump Quote Anchoring & CSS Custom Highlight API flash utility.
 * - Captures short prefix/suffix context around selected text inside AI replies.
 * - Re-anchors quoted text inside any rendered assistant bubble and briefly flashes
 *   the exact text span using `CSS.highlights` (`::highlight(marginmd-quote-jump)`),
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
  try {
    const fullText = (bubbleEl.textContent || '').replace(/\s+/g, ' ');
    const cleanSel = selectedText.replace(/\s+/g, ' ').trim();
    if (!fullText || !cleanSel) return {};

    // Measure text length from bubble start to range start
    const preRange = document.createRange();
    preRange.selectNodeContents(bubbleEl);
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
 * Builds a normalized (whitespace-collapsed lowercase) text map over all text nodes inside `root`
 * so we can locate an exact DOM Range even across bold/italic/code element boundaries.
 */
function findTextRangeInElement(
  root: HTMLElement,
  needle: string,
  prefix?: string,
  suffix?: string
): Range | null {
  const cleanNeedle = needle.replace(/\s+/g, ' ').trim().toLowerCase();
  if (cleanNeedle.length < 2) return null;

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const segments: Array<{ node: Text; raw: string }> = [];
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const t = node as Text;
    if (t.parentElement?.closest('[data-addressing-header],[data-assistant-footer]')) {
      continue;
    }
    const val = t.nodeValue ?? '';
    if (val.length > 0) {
      segments.push({ node: t, raw: val });
    }
  }
  if (segments.length === 0) return null;

  const normChars: string[] = [];
  const nodeRefs: Text[] = [];
  const offsets: number[] = [];
  let prevSpace = false;

  for (const seg of segments) {
    for (let i = 0; i < seg.raw.length; i++) {
      const ch = seg.raw[i];
      if (/\s/.test(ch)) {
        if (!prevSpace && normChars.length > 0) {
          normChars.push(' ');
          nodeRefs.push(seg.node);
          offsets.push(i);
          prevSpace = true;
        }
      } else {
        normChars.push(ch.toLowerCase());
        nodeRefs.push(seg.node);
        offsets.push(i);
        prevSpace = false;
      }
    }
  }

  const normText = normChars.join('');
  const cleanPrefix = prefix?.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';
  const cleanSuffix = suffix?.replace(/\s+/g, ' ').trim().toLowerCase() ?? '';

  // Find all candidate occurrences and pick best match using prefix/suffix context
  const candidates: number[] = [];
  let searchFrom = 0;
  while (searchFrom < normText.length) {
    const idx = normText.indexOf(cleanNeedle, searchFrom);
    if (idx === -1) break;
    candidates.push(idx);
    searchFrom = idx + 1;
    if (candidates.length >= 20) break;
  }

  // Fallback to first 48 chars if quote was truncated with ellipsis
  let matchLen = cleanNeedle.length;
  if (candidates.length === 0 && cleanNeedle.length > 36) {
    const shortNeedle = cleanNeedle.replace(/…$/, '').slice(0, 48).trim();
    const idx = normText.indexOf(shortNeedle);
    if (idx !== -1) {
      candidates.push(idx);
      matchLen = shortNeedle.length;
    }
  }

  if (candidates.length === 0) return null;

  let bestIdx = candidates[0];
  if (candidates.length > 1 && (cleanPrefix || cleanSuffix)) {
    let bestScore = -1;
    for (const idx of candidates) {
      let score = 0;
      if (cleanPrefix) {
        const before = normText.slice(Math.max(0, idx - cleanPrefix.length - 4), idx);
        if (before.includes(cleanPrefix.slice(-14))) score += 2;
      }
      if (cleanSuffix) {
        const after = normText.slice(idx + matchLen, idx + matchLen + cleanSuffix.length + 4);
        if (after.includes(cleanSuffix.slice(0, 14))) score += 2;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    }
  }

  const endCharIdx = Math.min(normText.length - 1, bestIdx + matchLen - 1);
  const startNode = nodeRefs[bestIdx];
  const startOffset = offsets[bestIdx];
  const endNode = nodeRefs[endCharIdx];
  const endOffset = Math.min(endNode.length, offsets[endCharIdx] + 1);

  try {
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset);
    return range;
  } catch {
    return null;
  }
}

/**
 * Scrolls to the exact quoted span inside `messageEl` (if found) and flashes it using the
 * CSS Custom Highlight API. Returns `true` if exact span highlight succeeded, `false` otherwise.
 */
export function flashQuotedSpanInMessage(
  messageEl: HTMLElement,
  quotedText: string,
  options?: { prefix?: string; suffix?: string; durationMs?: number }
): boolean {
  const range = findTextRangeInElement(
    messageEl,
    quotedText,
    options?.prefix,
    options?.suffix
  );
  if (!range) return false;

  // Scroll the exact span gently into view if off-screen
  try {
    const spanRect = range.getBoundingClientRect();
    if (spanRect.height > 0 && spanRect.width > 0) {
      const scrollParent = messageEl.closest('#chat-messages-scroll') as HTMLElement | null;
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
