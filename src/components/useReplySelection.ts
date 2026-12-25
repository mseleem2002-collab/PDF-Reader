import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ChatMessage, SideQuestionAnchor } from '../types';
import { buildMarkdownTextIndex, captureSideQuestionAnchor } from '../lib/inlineHighlights';
import { captureQuoteAnchorContext, surroundingReplyExcerpt } from '../lib/quoteJump';
import type { OwnText, ReplyPassage } from '../lib/plainHighlights';
import { getActiveMessageVersion } from '../lib/smartRouter';

/** What a plain highlight needs to find these words again. */
export function toPassage(snap: ReplyTextSelection, threadId: string, sideQuestionId?: string): ReplyPassage {
  return {
    text: snap.text,
    replyAnchor: {
      threadId,
      ...(sideQuestionId ? { sideQuestionId } : {}),
      ...(snap.own === 'note' ? { isNote: true } : snap.own ? { own: snap.own } : {}),
      anchor: snap.anchor ?? {
        messageId: snap.messageId,
        exact: snap.text,
        prefix: snap.quotedPrefix,
        suffix: snap.quotedSuffix,
        startOffset: 0,
        endOffset: snap.text.length,
      },
      excerpt: snap.parentReplyExcerpt,
    },
  };
}

export interface ReplyTextSelection {
  text: string;
  messageId: string;
  /** Not an AI answer, so it can be highlighted but not asked about */
  own?: OwnText;
  quotedPrefix?: string;
  quotedSuffix?: string;
  anchor?: SideQuestionAnchor;
  parentReplyExcerpt: string;
  buttonX: number;
  buttonY: number;
}

/** Text in this panel that can be selected and highlighted */
const SELECTABLE = '[data-assistant-bubble], [data-own-text]';

export function useReplySelection(
  popupRef: RefObject<HTMLElement | null>,
  messagesContainerRef: RefObject<HTMLElement | null>,
  messages: ChatMessage[],
  action: 'both' | 'quote' | 'side'
) {
  const [replySelection, setReplySelection] = useState<ReplyTextSelection | null>(null);
  const replySelectionRef = useRef<ReplyTextSelection | null>(null);
  const interactingWithQuoteRef = useRef(false);
  const replySelDebounceRef = useRef<number | null>(null);
  const updateReplySelection = useCallback((next: ReplyTextSelection | null) => {
    replySelectionRef.current = next;
    setReplySelection(next);
  }, []);

  // Scoped selection listener strictly for assistant reply bubbles inside this panel
  const evaluateReplySelection = useCallback(() => {
    if (interactingWithQuoteRef.current) return;
    const msgContainer = messagesContainerRef.current;
    const popupEl = popupRef.current;
    if (!msgContainer || !popupEl) return;

    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
      updateReplySelection(null);
      return;
    }

    const rawText = sel.toString().replace(/\s+/g, ' ').trim();
    if (!rawText) {
      updateReplySelection(null);
      return;
    }

    const range = sel.getRangeAt(0);
    const toEl = (node: Node): HTMLElement | null =>
      node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;

    const startEl = toEl(range.startContainer);
    const endEl = toEl(range.endContainer);
    if (!startEl || !endEl) {
      updateReplySelection(null);
      return;
    }

    const startBubble = startEl.closest(SELECTABLE) as HTMLElement | null;
    const endBubble = endEl.closest(SELECTABLE) as HTMLElement | null;
    if (
      !startBubble ||
      !endBubble ||
      startBubble !== endBubble ||
      !popupEl.contains(startBubble) ||
      // A side chat inside this chat looks after its own words
      startBubble.closest('[data-side-question-panel]') !== popupEl.closest('[data-side-question-panel]')
    ) {
      updateReplySelection(null);
      return;
    }

    const ownId = startBubble.getAttribute('data-own-text');
    const messageId = ownId ?? startBubble.getAttribute('data-assistant-bubble') ?? '';
    const targetMsg = messages.find((m) => m.id === messageId && m.role === 'model');
    if (!targetMsg && !ownId) {
      updateReplySelection(null);
      return;
    }

    const rangeRect = range.getBoundingClientRect();
    const popupRect = popupEl.getBoundingClientRect();
    const btnWidth = ownId ? 100 : action === 'both' ? 350 : 240;
    const btnHeight = 34;

    const rawRelX = rangeRect.left - popupRect.left + rangeRect.width / 2 - btnWidth / 2;
    const buttonX = Math.max(8, Math.min(popupRect.width - btnWidth - 8, rawRelX));
    const relTop = rangeRect.top - popupRect.top;
    const relBottom = rangeRect.bottom - popupRect.top;
    const preferAbove = relTop > 84;
    const rawRelY = preferAbove ? relTop - btnHeight - 8 : relBottom + 8;
    const buttonY = Math.max(44, Math.min(popupRect.height - 130, rawRelY));

    const cappedText = rawText.length > 600 ? `${rawText.slice(0, 600).trim()}…` : rawText;
    const markdownRoot =
      (startBubble.querySelector('.chat-markdown') as HTMLElement | null) ?? startBubble;
    const index = buildMarkdownTextIndex(markdownRoot);
    const capturedAnchor =
      captureSideQuestionAnchor(markdownRoot, range, messageId, targetMsg && getActiveMessageVersion(targetMsg).id, index) ?? undefined;
    const fallbackCtx = capturedAnchor
      ? { quotedPrefix: capturedAnchor.prefix, quotedSuffix: capturedAnchor.suffix }
      : captureQuoteAnchorContext(startBubble, cappedText, range);

    updateReplySelection({
      text: cappedText,
      parentReplyExcerpt: surroundingReplyExcerpt(
        index.normOrig || targetMsg?.text || rawText,
        capturedAnchor?.exact ?? rawText,
        capturedAnchor?.startOffset
      ),
      messageId,
      own: (startBubble.getAttribute('data-own-kind') as OwnText | null) ?? undefined,
      quotedPrefix: fallbackCtx.quotedPrefix,
      quotedSuffix: fallbackCtx.quotedSuffix,
      anchor: capturedAnchor,
      buttonX,
      buttonY,
    });
  }, [updateReplySelection, action, messages, popupRef, messagesContainerRef]);

  useEffect(() => {
    const onSelectionChange = () => {
      if (interactingWithQuoteRef.current) return;
      if (replySelDebounceRef.current !== null) {
        window.clearTimeout(replySelDebounceRef.current);
      }
      replySelDebounceRef.current = window.setTimeout(() => {
        replySelDebounceRef.current = null;
        evaluateReplySelection();
      }, 120);
    };
    const onPointerUp = () => {
      window.setTimeout(evaluateReplySelection, 24);
    };

    const msgContainer = messagesContainerRef.current;
    document.addEventListener('selectionchange', onSelectionChange);
    msgContainer?.addEventListener('mouseup', onPointerUp);
    msgContainer?.addEventListener('touchend', onPointerUp, { passive: true });
    return () => {
      if (replySelDebounceRef.current !== null) {
        window.clearTimeout(replySelDebounceRef.current);
        replySelDebounceRef.current = null;
      }
      document.removeEventListener('selectionchange', onSelectionChange);
      msgContainer?.removeEventListener('mouseup', onPointerUp);
      msgContainer?.removeEventListener('touchend', onPointerUp);
    };
  }, [evaluateReplySelection, messagesContainerRef]);

  return { replySelection, replySelectionRef, interactingWithQuoteRef, updateReplySelection };
}
