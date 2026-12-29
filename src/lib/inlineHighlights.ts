import type { HighlightThread, SideQuestionAnchor, SideQuestionThread } from '../types';

const FORBIDDEN_MARK_PARENTS = new Set([
  'TABLE',
  'THEAD',
  'TBODY',
  'TFOOT',
  'TR',
  'COLGROUP',
  'UL',
  'OL',
  'DL',
  'SELECT',
]);

const BLOCK_BOUNDARY_TAGS = new Set([
  'P',
  'DIV',
  'LI',
  'TD',
  'TH',
  'TR',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'BLOCKQUOTE',
  'PRE',
  'DT',
  'DD',
  'HR',
  'CAPTION',
  'FIGCAPTION',
  'SECTION',
  'ARTICLE',
]);

export interface IndexedCharRef {
  node: Text;
  offset: number;
}

export interface MarkdownTextIndex {
  /** Normalized original-case text (single spaces, virtual spaces at block/cell boundaries) */
  normOrig: string;
  /** Lowercased normalized text for case-insensitive matching */
  normLower: string;
  /** Parallel map from normalized character index to DOM Text node + UTF-16 offset (null = virtual boundary space) */
  charMap: Array<IndexedCharRef | null>;
}

export interface ResolvedAnchorSpan {
  startOffset: number;
  endOffset: number;
  index: MarkdownTextIndex;
}

function getNearestBlockContainer(node: Node, root: HTMLElement): HTMLElement | null {
  let cur: HTMLElement | null =
    node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;
  while (cur && cur !== root) {
    if (BLOCK_BOUNDARY_TAGS.has(cur.tagName)) {
      return cur;
    }
    cur = cur.parentElement;
  }
  return root;
}

function hasBrBetween(prevNode: Text, nextNode: Text, root: HTMLElement): boolean {
  // Fast common case: siblings under same parent
  if (prevNode.parentNode === nextNode.parentNode) {
    let cur: Node | null = prevNode.nextSibling;
    while (cur && cur !== nextNode) {
      if (cur.nodeType === Node.ELEMENT_NODE && (cur as HTMLElement).tagName === 'BR') {
        return true;
      }
      cur = cur.nextSibling;
    }
    return false;
  }
  // Check if a <br> sits right after prevNode's inline ancestor
  let cur: Node | null = prevNode;
  while (cur && cur !== root) {
    let sib = cur.nextSibling;
    while (sib) {
      if (sib.nodeType === Node.ELEMENT_NODE) {
        const el = sib as HTMLElement;
        if (el.tagName === 'BR') return true;
        if (el.contains(nextNode)) return false;
      }
      sib = sib.nextSibling;
    }
    cur = cur.parentNode;
  }
  return false;
}

function shouldSkipTextNode(textNode: Text): boolean {
  const parent = textNode.parentElement;
  if (!parent) return true;
  if (
    parent.closest(
      '[data-addressing-header],[data-assistant-footer],[data-side-question-pills],[data-diagram-wrapper],.katex-mathml,script,style,noscript,svg'
    )
  ) {
    return true;
  }
  const val = textNode.nodeValue ?? '';
  if (val.length === 0) return true;
  // Never index pure formatting whitespace inside structural containers (e.g., <tr>\n  <td>)
  if (FORBIDDEN_MARK_PARENTS.has(parent.tagName) && /^\s+$/.test(val)) {
    return true;
  }
  return false;
}

/**
 * Builds a canonical normalized text index over all visible text nodes inside `root` (`.chat-markdown`).
 * Inserts a virtual space between distinct block / table-cell / list-item boundaries and across `<br>`
 * so selections crossing bold, italic, inline code, lists, and table cells normalize identically to
 * `Selection.toString()` across reloads and devices.
 */
export function buildMarkdownTextIndex(root: HTMLElement): MarkdownTextIndex {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const normOrigChars: string[] = [];
  const normLowerChars: string[] = [];
  const charMap: Array<IndexedCharRef | null> = [];

  let prevSpace = false;
  let prevBlock: HTMLElement | null = null;
  let prevTextNode: Text | null = null;

  let current: Node | null;
  while ((current = walker.nextNode())) {
    const textNode = current as Text;
    if (shouldSkipTextNode(textNode)) continue;

    const raw = textNode.nodeValue ?? '';
    const block = getNearestBlockContainer(textNode, root);

    // Insert a virtual space when crossing block/table-cell/list-item or <br> boundaries
    if (
      prevTextNode !== null &&
      normOrigChars.length > 0 &&
      !prevSpace &&
      (block !== prevBlock || hasBrBetween(prevTextNode, textNode, root))
    ) {
      if (!/^\s/.test(raw)) {
        normOrigChars.push(' ');
        normLowerChars.push(' ');
        charMap.push(null);
        prevSpace = true;
      }
    }

    for (let i = 0; i < raw.length; i++) {
      const ch = raw[i];
      if (/\s/.test(ch)) {
        if (!prevSpace && normOrigChars.length > 0) {
          normOrigChars.push(' ');
          normLowerChars.push(' ');
          charMap.push({ node: textNode, offset: i });
          prevSpace = true;
        }
      } else {
        normOrigChars.push(ch);
        normLowerChars.push(ch.toLowerCase());
        charMap.push({ node: textNode, offset: i });
        prevSpace = false;
      }
    }

    prevBlock = block;
    prevTextNode = textNode;
  }

  // Trim any trailing space from the normalized index
  while (normOrigChars.length > 0 && normOrigChars[normOrigChars.length - 1] === ' ') {
    normOrigChars.pop();
    normLowerChars.pop();
    charMap.pop();
  }

  return {
    normOrig: normOrigChars.join(''),
    normLower: normLowerChars.join(''),
    charMap,
  };
}

/**
 * Normalizes any raw selected string to match `MarkdownTextIndex.normOrig`.
 */
export function normalizeAnchorText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Captures a resilient `SideQuestionAnchor` directly from a live DOM `Range` inside `markdownRoot`.
 * Handles selections starting/ending inside Element containers, bold/italic/code spans, lists, and table cells.
 */
export function captureSideQuestionAnchor(
  markdownRoot: HTMLElement,
  range: Range,
  messageId: string,
  versionId?: string,
  textIndex?: MarkdownTextIndex
): SideQuestionAnchor | null {
  try {
    const index = textIndex ?? buildMarkdownTextIndex(markdownRoot);
    if (!index.normOrig) return null;

    // Cache node-level comparePoint results to avoid redundant DOM calls
    const nodeInsideCache = new Map<Text, 'before' | 'after' | 'full' | 'partial'>();
    const classifyNode = (node: Text): 'before' | 'after' | 'full' | 'partial' => {
      const cached = nodeInsideCache.get(node);
      if (cached) return cached;
      const len = node.length;
      if (len === 0) {
        nodeInsideCache.set(node, 'before');
        return 'before';
      }
      const startCmp = range.comparePoint(node, 0);
      const endCmp = range.comparePoint(node, len);
      let res: 'before' | 'after' | 'full' | 'partial';
      if (endCmp < 0) {
        res = 'before';
      } else if (startCmp > 0) {
        res = 'after';
      } else if (startCmp === 0 && endCmp === 0) {
        // Verify edge case where range is collapsed at offset 0 or len
        if (
          (range.endContainer === node && range.endOffset === 0) ||
          (range.startContainer === node && range.startOffset === len)
        ) {
          res = 'partial';
        } else {
          res = 'full';
        }
      } else {
        res = 'partial';
      }
      nodeInsideCache.set(node, res);
      return res;
    };

    let firstIdx = -1;
    let lastIdx = -1;

    for (let i = 0; i < index.charMap.length; i++) {
      const ref = index.charMap[i];
      if (!ref) continue;
      const cls = classifyNode(ref.node);
      if (cls === 'before') continue;
      if (cls === 'after') break;

      let selected = false;
      if (cls === 'full') {
        selected = true;
      } else {
        const cStart = range.comparePoint(ref.node, ref.offset);
        const cEnd = range.comparePoint(ref.node, ref.offset + 1);
        selected = cStart === 0 && cEnd === 0;
      }

      if (selected) {
        if (firstIdx === -1) firstIdx = i;
        lastIdx = i;
      }
    }

    if (firstIdx === -1 || lastIdx < firstIdx) {
      return null;
    }

    // Trim leading/trailing spaces from the anchored bounds
    let startOffset = firstIdx;
    let endOffset = lastIdx + 1;
    while (startOffset < endOffset && index.normOrig[startOffset] === ' ') {
      startOffset++;
    }
    while (endOffset > startOffset && index.normOrig[endOffset - 1] === ' ') {
      endOffset--;
    }

    const exact = index.normOrig.slice(startOffset, endOffset);
    if (!exact) return null;

    const prefix = index.normOrig.slice(Math.max(0, startOffset - 48), startOffset).trim() || undefined;
    const suffix =
      index.normOrig.slice(endOffset, Math.min(index.normOrig.length, endOffset + 48)).trim() ||
      undefined;

    return {
      messageId,
      ...(versionId ? { versionId } : {}),
      exact,
      prefix,
      suffix,
      startOffset,
      endOffset,
    };
  } catch {
    return null;
  }
}

function commonSuffixLength(a: string, b: string): number {
  let count = 0;
  let ia = a.length - 1;
  let ib = b.length - 1;
  while (ia >= 0 && ib >= 0 && a[ia] === b[ib]) {
    count++;
    ia--;
    ib--;
  }
  return count;
}

function commonPrefixLength(a: string, b: string): number {
  let count = 0;
  const max = Math.min(a.length, b.length);
  while (count < max && a[count] === b[count]) {
    count++;
  }
  return count;
}

function buildCompactAlphaNumMap(normLower: string): { compact: string; toNormIdx: number[] } {
  const chars: string[] = [];
  const toNormIdx: number[] = [];
  for (let i = 0; i < normLower.length; i++) {
    const ch = normLower[i];
    if (!/\s/.test(ch)) {
      chars.push(ch);
      toNormIdx.push(i);
    }
  }
  return { compact: chars.join(''), toNormIdx };
}

/**
 * Resolves a persisted `SideQuestionAnchor` (or legacy quote metadata) back to exact character offsets
 * inside `markdownRoot`'s canonical normalized text index.
 */
export function resolveAnchorInElement(
  markdownRoot: HTMLElement,
  selector: {
    exact: string;
    prefix?: string;
    suffix?: string;
    startOffset?: number;
    endOffset?: number;
  },
  existingIndex?: MarkdownTextIndex
): ResolvedAnchorSpan | null {
  const index = existingIndex ?? buildMarkdownTextIndex(markdownRoot);
  const { normLower } = index;
  if (!normLower) return null;

  const cleanExact = normalizeAnchorText(selector.exact).toLowerCase();
  if (cleanExact.length < 1) return null;

  const cleanPrefix = selector.prefix ? normalizeAnchorText(selector.prefix).toLowerCase() : '';
  const cleanSuffix = selector.suffix ? normalizeAnchorText(selector.suffix).toLowerCase() : '';
  const expectedStart = typeof selector.startOffset === 'number' ? selector.startOffset : undefined;

  const scoreCandidate = (idx: number, len: number): number => {
    let score = 0;
    if (cleanPrefix) {
      const before = normLower.slice(Math.max(0, idx - cleanPrefix.length - 6), idx).trimEnd();
      score += commonSuffixLength(before, cleanPrefix) * 3;
      if (cleanPrefix.length >= 6 && before.endsWith(cleanPrefix.slice(-Math.min(18, cleanPrefix.length)))) {
        score += 40;
      }
    }
    if (cleanSuffix) {
      const after = normLower
        .slice(idx + len, Math.min(normLower.length, idx + len + cleanSuffix.length + 6))
        .trimStart();
      score += commonPrefixLength(after, cleanSuffix) * 3;
      if (cleanSuffix.length >= 6 && after.startsWith(cleanSuffix.slice(0, Math.min(18, cleanSuffix.length)))) {
        score += 40;
      }
    }
    if (expectedStart !== undefined) {
      const dist = Math.abs(idx - expectedStart);
      if (dist === 0) score += 60;
      else score += Math.max(0, 30 - dist * 0.25);
    }
    return score;
  };

  // Strategy 1: Exact normalized match (handles 99%+ of cases, including cross-bold/italic/lists/tables)
  const candidates: number[] = [];
  let searchFrom = 0;
  while (searchFrom < normLower.length) {
    const found = normLower.indexOf(cleanExact, searchFrom);
    if (found === -1) break;
    candidates.push(found);
    searchFrom = found + 1;
    if (candidates.length >= 30) break;
  }

  if (candidates.length > 0) {
    let bestIdx = candidates[0];
    if (candidates.length > 1) {
      let bestScore = -Infinity;
      for (const c of candidates) {
        const sc = scoreCandidate(c, cleanExact.length);
        if (sc > bestScore) {
          bestScore = sc;
          bestIdx = c;
        }
      }
    }
    return {
      startOffset: bestIdx,
      endOffset: bestIdx + cleanExact.length,
      index,
    };
  }

  // Strategy 2: Whitespace-agnostic match (handles legacy selections captured without cell/block spaces)
  const compactNeedle = cleanExact.replace(/\s+/g, '');
  if (compactNeedle.length >= 2) {
    const { compact, toNormIdx } = buildCompactAlphaNumMap(normLower);
    const compactCandidates: number[] = [];
    let pos = 0;
    while (pos < compact.length) {
      const found = compact.indexOf(compactNeedle, pos);
      if (found === -1) break;
      compactCandidates.push(found);
      pos = found + 1;
      if (compactCandidates.length >= 20) break;
    }
    if (compactCandidates.length > 0) {
      let bestStart = toNormIdx[compactCandidates[0]];
      let bestEnd = toNormIdx[compactCandidates[0] + compactNeedle.length - 1] + 1;
      if (compactCandidates.length > 1) {
        let bestScore = -Infinity;
        for (const cc of compactCandidates) {
          const s = toNormIdx[cc];
          const e = toNormIdx[cc + compactNeedle.length - 1] + 1;
          const sc = scoreCandidate(s, e - s);
          if (sc > bestScore) {
            bestScore = sc;
            bestStart = s;
            bestEnd = e;
          }
        }
      }
      return { startOffset: bestStart, endOffset: bestEnd, index };
    }
  }

  // Strategy 3: Truncated legacy quote (ending with "…") or head+tail probe
  const withoutEllipsis = cleanExact.replace(/…+$/, '').trim();
  if (withoutEllipsis.length >= 16) {
    const headLen = Math.min(40, Math.floor(withoutEllipsis.length * 0.45));
    const head = withoutEllipsis.slice(0, headLen).trim();
    const headIdx = normLower.indexOf(head);
    if (headIdx !== -1) {
      const tailLen = Math.min(32, Math.floor(withoutEllipsis.length * 0.35));
      const tail = withoutEllipsis.slice(-tailLen).trim();
      const tailSearchEnd = Math.min(normLower.length, headIdx + withoutEllipsis.length + 120);
      const tailIdx =
        tail.length >= 8
          ? normLower.indexOf(tail, headIdx + Math.max(1, head.length - 4))
          : -1;
      if (tailIdx !== -1 && tailIdx + tail.length <= tailSearchEnd) {
        return {
          startOffset: headIdx,
          endOffset: tailIdx + tail.length,
          index,
        };
      }
      return {
        startOffset: headIdx,
        endOffset: Math.min(normLower.length, headIdx + withoutEllipsis.length),
        index,
      };
    }
  }

  // Strategy 4: Fallback to stored character offsets if still in-bounds and text resembles exact
  if (
    expectedStart !== undefined &&
    typeof selector.endOffset === 'number' &&
    expectedStart >= 0 &&
    selector.endOffset > expectedStart &&
    selector.endOffset <= normLower.length
  ) {
    const slice = normLower.slice(expectedStart, selector.endOffset);
    const words = cleanExact.split(' ').filter((w) => w.length >= 3);
    if (words.length === 0 || words.some((w) => slice.includes(w))) {
      return {
        startOffset: expectedStart,
        endOffset: selector.endOffset,
        index,
      };
    }
  }

  return null;
}

/**
 * Converts a resolved anchor span into a standard DOM `Range` (useful for CSS Highlight flash / scroll).
 */
export function resolvedSpanToDomRange(resolved: ResolvedAnchorSpan): Range | null {
  const { startOffset, endOffset, index } = resolved;
  let firstRef: IndexedCharRef | null = null;
  let lastRef: IndexedCharRef | null = null;

  for (let i = startOffset; i < endOffset && i < index.charMap.length; i++) {
    const ref = index.charMap[i];
    if (!ref) continue;
    if (!firstRef) firstRef = ref;
    lastRef = ref;
  }
  if (!firstRef || !lastRef) return null;

  try {
    const range = document.createRange();
    range.setStart(firstRef.node, firstRef.offset);
    range.setEnd(lastRef.node, Math.min(lastRef.node.length, lastRef.offset + 1));
    return range;
  } catch {
    return null;
  }
}

/**
 * Wraps every intersected Text node slice for a resolved anchor span in clickable `<mark>` elements
 * sharing the same `data-side-highlight-id`. Only splits/wraps `Text` nodes, so bold/italic/code/list/table
 * DOM structures remain 100% intact and valid.
 */
function wrapResolvedSpanWithMarks(
  sideHighlightId: string,
  resolved: ResolvedAnchorSpan,
  options?: { isActive?: boolean; title?: string; messageCount?: number; plainColor?: string }
): HTMLElement[] {
  const { startOffset, endOffset, index } = resolved;

  // Group matched UTF-16 offsets per Text node (preserving document order)
  const slices: Array<{ node: Text; start: number; end: number }> = [];
  const sliceByNode = new Map<Text, { node: Text; start: number; end: number }>();

  for (let i = startOffset; i < endOffset && i < index.charMap.length; i++) {
    const ref = index.charMap[i];
    if (!ref) continue;
    const parent = ref.node.parentElement;
    if (!parent || FORBIDDEN_MARK_PARENTS.has(parent.tagName)) continue;

    const existing = sliceByNode.get(ref.node);
    if (existing) {
      if (ref.offset < existing.start) existing.start = ref.offset;
      if (ref.offset + 1 > existing.end) existing.end = ref.offset + 1;
    } else {
      const entry = { node: ref.node, start: ref.offset, end: ref.offset + 1 };
      sliceByNode.set(ref.node, entry);
      slices.push(entry);
    }
  }

  if (slices.length === 0) return [];

  const createdMarks: HTMLElement[] = [];

  // Process in reverse document order so splitText never shifts earlier Text nodes
  for (let i = slices.length - 1; i >= 0; i--) {
    const { node, start, end } = slices[i];
    const parent = node.parentNode;
    if (!parent || !node.isConnected) continue;

    const clampedStart = Math.max(0, Math.min(node.length, start));
    const clampedEnd = Math.max(clampedStart, Math.min(node.length, end));
    if (clampedEnd <= clampedStart) continue;

    try {
      let targetNode: Text = node;
      if (clampedEnd < targetNode.length) {
        targetNode.splitText(clampedEnd);
      }
      if (clampedStart > 0) {
        targetNode = targetNode.splitText(clampedStart);
      }

      const mark = document.createElement('mark');
      mark.className = 'ai-inline-highlight';
      mark.setAttribute('data-side-highlight-id', sideHighlightId);
      mark.setAttribute('role', 'button');
      mark.setAttribute('tabindex', '0');
      if (options?.plainColor) {
        mark.setAttribute('data-plain', '');
        mark.style.setProperty('--mark', options.plainColor);
      }
      if (options?.isActive) {
        mark.setAttribute('data-side-highlight-active', 'true');
      }
      if (options?.title) {
        mark.title = options.title;
      }
      if (typeof options?.messageCount === 'number') {
        mark.setAttribute('data-side-highlight-count', String(options.messageCount));
      }

      parent.insertBefore(mark, targetNode);
      mark.appendChild(targetNode);
      createdMarks.push(mark);
    } catch {
      // Skip individual node wrap error without affecting remaining segments
    }
  }

  createdMarks.reverse();
  if (options?.isActive) {
    // The frame is closed only at both ends, not between the pieces
    createdMarks[0]?.setAttribute('data-first', '');
    createdMarks.at(-1)?.setAttribute('data-last', '');
  }
  return createdMarks;
}

/**
 * Cleanly removes all `<mark data-side-highlight-id>` wrappers inside `markdownRoot`
 * and normalizes affected parent nodes so original Text nodes are fully restored.
 */
export function unwrapInlineHighlights(markdownRoot: HTMLElement): void {
  const marks = Array.from(markdownRoot.querySelectorAll('mark[data-side-highlight-id]'));
  if (marks.length === 0) return;

  const parentsToNormalize = new Set<Node>();

  // Unwrap innermost marks first (reverse DOM order)
  for (let i = marks.length - 1; i >= 0; i--) {
    const mark = marks[i];
    const parent = mark.parentNode;
    if (!parent) continue;
    while (mark.firstChild) {
      parent.insertBefore(mark.firstChild, mark);
    }
    parent.removeChild(mark);
    parentsToNormalize.add(parent);
  }

  for (const parent of parentsToNormalize) {
    if (parent.isConnected) {
      parent.normalize();
    }
  }
}

/**
 * Re-hydrates all side-question inline `<mark>` highlights inside a rendered `.chat-markdown` container.
 * Safe to invoke immediately on side-question creation, on page reload, or after cloud sync.
 */
export function applySideQuestionHighlights(
  markdownRoot: HTMLElement,
  sideQuestions: readonly SideQuestionThread[],
  options: {
    messageId: string;
    versionId?: string;
    activeSideQuestionId?: string | null;
  }
): Map<string, HTMLElement[]> {
  unwrapInlineHighlights(markdownRoot);

  const applied = new Map<string, HTMLElement[]>();
  if (!sideQuestions || sideQuestions.length === 0) return applied;

  // Scope strictly to messageId (and future versionId if both are set)
  const scoped = sideQuestions.filter((sq) => {
    if (sq.deletedAt) return false;
    const anchorMsgId = sq.anchor?.messageId || sq.parentMessageId;
    if (anchorMsgId !== options.messageId) return false;
    if (options.versionId && sq.anchor?.versionId && sq.anchor.versionId !== options.versionId) {
      return false;
    }
    return Boolean((sq.anchor?.exact || sq.quotedText || '').trim());
  });

  if (scoped.length === 0) return applied;

  // Render longer/outer highlights first so nested shorter spans wrap cleanly inside them
  const ordered = [...scoped].sort((a, b) => {
    const lenA = (a.anchor?.exact || a.quotedText || '').length;
    const lenB = (b.anchor?.exact || b.quotedText || '').length;
    if (lenB !== lenA) return lenB - lenA;
    return a.createdAt - b.createdAt;
  });

  for (const sq of ordered) {
    const selector = sq.anchor
      ? {
          exact: sq.anchor.exact,
          prefix: sq.anchor.prefix ?? sq.quotedPrefix,
          suffix: sq.anchor.suffix ?? sq.quotedSuffix,
          startOffset: sq.anchor.startOffset,
          endOffset: sq.anchor.endOffset,
        }
      : {
          exact: sq.quotedText,
          prefix: sq.quotedPrefix,
          suffix: sq.quotedSuffix,
        };

    const resolved = resolveAnchorInElement(markdownRoot, selector);
    if (!resolved) continue;

    const msgCount = sq.messages.length;
    const title = `Open side-question (${msgCount} ${msgCount === 1 ? 'message' : 'messages'}): "${sq.quotedText.slice(0, 80)}"`;
    const marks = wrapResolvedSpanWithMarks(sq.id, resolved, {
      isActive: options.activeSideQuestionId === sq.id,
      title,
      messageCount: msgCount,
    });
    if (marks.length > 0) {
      applied.set(sq.id, marks);
    }
  }

  return applied;
}

/** Marks the PassMedicine Compare highlights found in `root`. Text missing from this view is left unmarked. */
export function applyLessonHighlights(
  root: HTMLElement,
  threads: readonly HighlightThread[],
  activeThreadId: string | null
): void {
  unwrapInlineHighlights(root);
  const ordered = [...threads].sort(
    (a, b) => (b.lessonAnchor?.exact.length ?? 0) - (a.lessonAnchor?.exact.length ?? 0) || a.createdAt - b.createdAt
  );
  for (const thread of ordered) {
    if (!thread.lessonAnchor) continue;
    // No stored offsets: they differ between the full note and "Extras only".
    const { exact, prefix, suffix } = thread.lessonAnchor;
    const resolved = resolveAnchorInElement(root, { exact, prefix, suffix });
    if (!resolved) continue;
    wrapResolvedSpanWithMarks(thread.id, resolved, {
      isActive: thread.id === activeThreadId,
      title: 'Open this highlight',
      messageCount: thread.messages.length,
      plainColor: thread.plain?.color,
    });
  }
}

/** Adds the plain highlights of one answer or note, on top of any marks already there. */
export function applyPlainMarks(root: HTMLElement, threads: readonly HighlightThread[]): void {
  const ordered = [...threads].sort(
    (a, b) => b.selectedText.length - a.selectedText.length || a.createdAt - b.createdAt
  );
  for (const thread of ordered) {
    if (!thread.replyAnchor || !thread.plain) continue;
    const resolved = resolveAnchorInElement(root, thread.replyAnchor.anchor);
    if (!resolved) continue;
    wrapResolvedSpanWithMarks(thread.id, resolved, { title: 'Open this highlight', plainColor: thread.plain.color });
  }
}

const activeMarkPulseTimers = new Map<string, number>();

/**
 * Scrolls to the inline `<mark data-side-highlight-id>` elements inside `messageEl` and triggers
 * a crisp highlight pulse animation on all connected segments of that side-question.
 */
export function flashInlineHighlightMarks(
  messageEl: HTMLElement,
  sideHighlightId: string,
  durationMs = 1900
): boolean {
  const marks = Array.from(
    messageEl.querySelectorAll<HTMLElement>(
      `mark[data-side-highlight-id="${CSS.escape(sideHighlightId)}"]`
    )
  );
  if (marks.length === 0) return false;

  try {
    const firstRect = marks[0].getBoundingClientRect();
    const scrollParent = messageEl.closest('#chat-messages-scroll') as HTMLElement | null;
    if (scrollParent && firstRect.height > 0 && firstRect.width > 0) {
      const parentRect = scrollParent.getBoundingClientRect();
      const targetTop = Math.max(
        0,
        scrollParent.scrollTop + (firstRect.top - parentRect.top) - parentRect.height * 0.3
      );
      scrollParent.scrollTo({ top: targetTop, behavior: 'smooth' });
    } else {
      marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  } catch {
    // ignore scroll errors
  }

  const prevTimer = activeMarkPulseTimers.get(sideHighlightId);
  if (prevTimer !== undefined) {
    window.clearTimeout(prevTimer);
  }

  for (const m of marks) {
    m.classList.remove('ai-inline-highlight-pulse');
    // Force reflow so consecutive jumps re-trigger the animation cleanly
    void m.offsetWidth;
    m.classList.add('ai-inline-highlight-pulse');
  }

  const timer = window.setTimeout(() => {
    for (const m of marks) {
      m.classList.remove('ai-inline-highlight-pulse');
    }
    activeMarkPulseTimers.delete(sideHighlightId);
  }, durationMs);
  activeMarkPulseTimers.set(sideHighlightId, timer);

  return true;
}
