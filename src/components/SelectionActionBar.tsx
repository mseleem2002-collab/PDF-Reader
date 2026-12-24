import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Highlighter, Sparkles, X } from 'lucide-react';
import { detectTouchDevice } from '../lib/device';
import { measureRange } from '../lib/glyphWidths';
import { normalizeAndMergeClientRects } from '../lib/pdf';
import { normalizeMedicalSelectionSpaces } from '../lib/wordBoxes';
import type { HighlighterKind } from '../lib/plainHighlights';
import type { NormalizedRect, SelectionMode } from '../types';
import type { AnchorBox } from './PdfPage';

interface LightSelectionPreview {
  pageNumber: number;
  previewText: string;
  buttonX: number;
  buttonY: number;
}

interface StoredSelectionRange {
  range: Range;
  pageContainer: HTMLDivElement;
  pageNumber: number;
  selectedText: string;
}

interface SelectionActionBarProps {
  selectionMode: SelectionMode;
  textPencilLocked?: boolean;
  isAppendMode?: boolean;
  normalizeSpaces?: boolean;
  stabilizeTextSelection?: boolean;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onCreateTextThread: (
    pageNumber: number,
    selectedText: string,
    rects: NormalizedRect[],
    anchor: AnchorBox,
    kind?: HighlighterKind
  ) => void;
}

/**
 * Isolated child component owning the Text-mode "Ask AI" / "Add area" action trigger (desktop floating pill
 * or iPadOS/touch fixed bottom bar).
 * - Supports both native PDF.js `.textLayer` AND invisible `.ocr-text-layer` selections.
 * - Normalizes missing whitespace across punctuation/span boundaries when enabled.
 * - Prevents premature selection clearing on touch/lift in Text mode on iPad Safari.
 * - When `textPencilLocked` is ON, ignores finger-originated touch selections while always allowing Apple Pencil & mouse.
 */
export const SelectionActionBar: React.FC<SelectionActionBarProps> = React.memo(
  ({
    selectionMode,
    textPencilLocked = false,
    isAppendMode = false,
    normalizeSpaces = true,
    stabilizeTextSelection = true,
    scrollContainerRef,
    onCreateTextThread,
  }) => {
    const [preview, setPreview] = useState<LightSelectionPreview | null>(null);
    const [isTouchDevice, setIsTouchDevice] = useState<boolean>(() => detectTouchDevice());
    const [keyboardOffset, setKeyboardOffset] = useState<number>(() => {
      if (typeof window === 'undefined' || !window.visualViewport) return 0;
      const vv = window.visualViewport;
      return Math.round(Math.max(0, window.innerHeight - (vv.offsetTop + vv.height)));
    });

    const storedRangeRef = useRef<StoredSelectionRange | null>(null);
    const interactingRef = useRef(false);
    const isTouchRef = useRef(isTouchDevice);
    const lastInputKindRef = useRef<'mouse' | 'pen' | 'touch'>('mouse');
    const debounceTimerRef = useRef<number | null>(null);
    const lastValidSelectionAtRef = useRef<number>(0);

    useEffect(() => {
      isTouchRef.current = isTouchDevice;
    }, [isTouchDevice]);

    const clearSelectionState = useCallback(() => {
      storedRangeRef.current = null;
      setPreview((prev) => (prev === null ? prev : null));
    }, []);

    useEffect(() => {
      const mq =
        typeof window.matchMedia === 'function' ? window.matchMedia('(pointer: coarse)') : null;
      const syncTouch = () => {
        const detected = detectTouchDevice();
        isTouchRef.current = detected;
        setIsTouchDevice(detected);
      };
      const onFirstTouch = () => {
        isTouchRef.current = true;
        setIsTouchDevice(true);
      };
      mq?.addEventListener('change', syncTouch);
      window.addEventListener('touchstart', onFirstTouch, { passive: true, once: true });
      return () => {
        mq?.removeEventListener('change', syncTouch);
        window.removeEventListener('touchstart', onFirstTouch);
      };
    }, []);

    useEffect(() => {
      const vv = window.visualViewport;
      if (!vv) return;
      const updateOffset = () => {
        const bottomGap = Math.max(0, window.innerHeight - (vv.offsetTop + vv.height));
        setKeyboardOffset(Math.round(bottomGap));
      };
      vv.addEventListener('resize', updateOffset);
      vv.addEventListener('scroll', updateOffset);
      return () => {
        vv.removeEventListener('resize', updateOffset);
        vv.removeEventListener('scroll', updateOffset);
      };
    }, []);

    // Track initiating input source inside the PDF scroll container for Text-mode Pencil Lock
    useEffect(() => {
      if (selectionMode !== 'text') return;
      const container = scrollContainerRef.current;
      if (!container) return;

      const onPointerDownCapture = (e: PointerEvent) => {
        if (e.pointerType === 'pen') lastInputKindRef.current = 'pen';
        else if (e.pointerType === 'mouse') lastInputKindRef.current = 'mouse';
        else if (e.pointerType === 'touch') lastInputKindRef.current = 'touch';
      };

      const onTouchStartCapture = (e: TouchEvent) => {
        let isStylus = false;
        for (let i = 0; i < e.touches.length; i++) {
          const t = e.touches[i] as Touch & { touchType?: string };
          if (t.touchType === 'stylus') {
            isStylus = true;
            break;
          }
        }
        lastInputKindRef.current = isStylus ? 'pen' : 'touch';
      };

      container.addEventListener('pointerdown', onPointerDownCapture, { capture: true, passive: true });
      container.addEventListener('touchstart', onTouchStartCapture, { capture: true, passive: true });
      return () => {
        container.removeEventListener('pointerdown', onPointerDownCapture, { capture: true });
        container.removeEventListener('touchstart', onTouchStartCapture, { capture: true });
      };
    }, [selectionMode, scrollContainerRef]);

    const evaluateLightSelection = useCallback(() => {
      if (selectionMode !== 'text') return;
      if (interactingRef.current) return;

      if (textPencilLocked && lastInputKindRef.current === 'touch') {
        clearSelectionState();
        return;
      }

      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
        // iPad Safari guard: don't prematurely clear the bottom action bar during brief touch-lift ticks
        if (
          isTouchRef.current &&
          storedRangeRef.current &&
          performance.now() - lastValidSelectionAtRef.current < 480
        ) {
          return;
        }
        clearSelectionState();
        return;
      }

      const rawText = sel.toString().replace(/\s+/g, ' ').trim();
      const selectedText = normalizeSpaces ? normalizeMedicalSelectionSpaces(rawText) : rawText;
      if (!selectedText) {
        clearSelectionState();
        return;
      }

      const range = sel.getRangeAt(0);
      const toElement = (node: Node): HTMLElement | null =>
        node.nodeType === Node.ELEMENT_NODE ? (node as HTMLElement) : node.parentElement;

      const startEl = toElement(range.startContainer);
      const endEl = toElement(range.endContainer);

      if (
        !startEl ||
        !endEl ||
        startEl.closest('#gemini-chat-popup') ||
        endEl.closest('#gemini-chat-popup') ||
        startEl.closest('[data-side-question-panel]') ||
        endEl.closest('[data-side-question-panel]')
      ) {
        clearSelectionState();
        return;
      }

      const startTextLayer = startEl.closest('.textLayer, .ocr-text-layer');
      const endTextLayer = endEl.closest('.textLayer, .ocr-text-layer');
      const pageContainer = startEl.closest('.pdf-page-container') as HTMLDivElement | null;
      const endPageContainer = endEl.closest('.pdf-page-container') as HTMLDivElement | null;
      if (
        !startTextLayer ||
        !endTextLayer ||
        !pageContainer ||
        pageContainer !== endPageContainer
      ) {
        clearSelectionState();
        return;
      }

      const pageNumberAttr = pageContainer.getAttribute('data-page-number');
      const pageNumber = pageNumberAttr ? parseInt(pageNumberAttr, 10) : NaN;
      if (!Number.isFinite(pageNumber)) {
        clearSelectionState();
        return;
      }

      lastValidSelectionAtRef.current = performance.now();
      storedRangeRef.current = {
        range: range.cloneRange(),
        pageContainer,
        pageNumber,
        selectedText,
      };

      let buttonX = 0;
      let buttonY = 0;
      if (!isTouchRef.current) {
        const rangeRect = range.getBoundingClientRect();
        if (rangeRect.width === 0 && rangeRect.height === 0) {
          clearSelectionState();
          return;
        }
        const btnWidth = isAppendMode ? 116 : 212;
        const btnHeight = 44;
        const rawX = rangeRect.left + rangeRect.width / 2 - btnWidth / 2;
        buttonX = Math.max(12, Math.min(window.innerWidth - btnWidth - 12, rawX));
        const preferAbove = rangeRect.top > 72;
        buttonY = preferAbove
          ? Math.max(12, rangeRect.top - btnHeight - 10)
          : Math.min(window.innerHeight - btnHeight - 12, rangeRect.bottom + 10);
      }

      const previewText =
        selectedText.length > 140 ? `${selectedText.slice(0, 140).trim()}…` : selectedText;

      setPreview((prev) => {
        if (
          prev &&
          prev.pageNumber === pageNumber &&
          prev.previewText === previewText &&
          Math.abs(prev.buttonX - buttonX) < 1 &&
          Math.abs(prev.buttonY - buttonY) < 1
        ) {
          return prev;
        }
        return { pageNumber, previewText, buttonX, buttonY };
      });
    }, [selectionMode, textPencilLocked, normalizeSpaces, isAppendMode, clearSelectionState]);

    useEffect(() => {
      if (selectionMode !== 'text') {
        storedRangeRef.current = null;
        return;
      }

      const container = scrollContainerRef.current;

      const onSelectionChange = () => {
        if (interactingRef.current) return;
        if (debounceTimerRef.current !== null) {
          window.clearTimeout(debounceTimerRef.current);
        }
        const delay = isTouchRef.current ? 210 : 140;
        debounceTimerRef.current = window.setTimeout(() => {
          debounceTimerRef.current = null;
          evaluateLightSelection();
        }, delay);
      };

      const onPointerUp = () => {
        if (debounceTimerRef.current !== null) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        window.setTimeout(evaluateLightSelection, isTouchRef.current ? 75 : 24);
      };

      const onScroll = () => {
        if (!isTouchRef.current) {
          clearSelectionState();
        }
      };

      const onMouseDown = (e: MouseEvent) => {
        const target = e.target as HTMLElement | null;
        if (
          target &&
          !target.closest('#selection-floating-actions') &&
          !target.closest('#ask-gemini-touch-bar')
        ) {
          clearSelectionState();
        }
      };

      const onKeyUp = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          clearSelectionState();
        } else if (e.shiftKey) {
          evaluateLightSelection();
        }
      };

      document.addEventListener('selectionchange', onSelectionChange);
      container?.addEventListener('mouseup', onPointerUp);
      container?.addEventListener('touchend', onPointerUp, { passive: true });
      container?.addEventListener('scroll', onScroll, { passive: true });
      container?.addEventListener('mousedown', onMouseDown);
      window.addEventListener('keyup', onKeyUp);

      return () => {
        if (debounceTimerRef.current !== null) {
          window.clearTimeout(debounceTimerRef.current);
          debounceTimerRef.current = null;
        }
        document.removeEventListener('selectionchange', onSelectionChange);
        container?.removeEventListener('mouseup', onPointerUp);
        container?.removeEventListener('touchend', onPointerUp);
        container?.removeEventListener('scroll', onScroll);
        container?.removeEventListener('mousedown', onMouseDown);
        window.removeEventListener('keyup', onKeyUp);
      };
    }, [selectionMode, scrollContainerRef, evaluateLightSelection, clearSelectionState]);

    const createFromSelection = useCallback((kind: HighlighterKind) => {
      const stored = storedRangeRef.current;
      if (!stored) return;
      storedRangeRef.current = null;
      setPreview(null);
      interactingRef.current = false;

      const { range, pageContainer, pageNumber, selectedText } = stored;
      const pageRect = pageContainer.getBoundingClientRect();
      const normalizedRects = normalizeAndMergeClientRects(measureRange(range), pageRect);
      const rangeRect = range.getBoundingClientRect();

      window.getSelection()?.removeAllRanges();

      if (normalizedRects.length === 0) return;

      const anchor: AnchorBox = {
        left: rangeRect.left,
        top: rangeRect.top,
        right: rangeRect.right,
        bottom: rangeRect.bottom,
        width: rangeRect.width,
        height: rangeRect.height,
      };
      onCreateTextThread(pageNumber, selectedText, normalizedRects, anchor, kind);
    }, [onCreateTextThread]);

    const handleDismiss = useCallback(() => {
      interactingRef.current = false;
      clearSelectionState();
      window.getSelection()?.removeAllRanges();
    }, [clearSelectionState]);

    if (selectionMode !== 'text' || !preview) {
      return null;
    }

    if (!isTouchDevice) {
      return (
        <div
          id="selection-floating-actions"
          onPointerDown={(e) => {
            if (stabilizeTextSelection) e.preventDefault();
            interactingRef.current = true;
          }}
          onMouseDown={(e) => {
            e.preventDefault();
            interactingRef.current = true;
          }}
          onMouseUp={() => {
            window.setTimeout(() => {
              interactingRef.current = false;
            }, 150);
          }}
          className="animate-popup-in fixed z-30 flex items-center gap-1 rounded-full bg-[#171b20] p-1 text-xs font-semibold text-white shadow-[0_10px_28px_rgba(15,23,42,0.28)] ring-1 ring-white/20"
          style={{ left: `${preview.buttonX}px`, top: `${preview.buttonY}px` }}
        >
          {!isAppendMode && (
            <button
              id="plain-highlight-floating-btn"
              type="button"
              onClick={() => createFromSelection('plain')}
              className="flex h-9 items-center gap-1.5 rounded-full px-3 hover:bg-white/15"
            >
              <Highlighter className="h-3.5 w-3.5" />
              <span>Highlight</span>
            </button>
          )}
          <button
            id="ask-gemini-floating-btn"
            type="button"
            onClick={() => createFromSelection('ai')}
            className="flex h-9 items-center gap-1.5 rounded-full bg-[#0f766e] px-3.5 hover:bg-[#0d645d] active:scale-[0.98]"
          >
            <Sparkles className="h-3.5 w-3.5" />
            <span>{isAppendMode ? 'Add area' : 'Ask AI'}</span>
          </button>
        </div>
      );
    }

    return (
      <div
        id="ask-gemini-touch-bar"
        role="region"
        aria-label="Selection action bar"
        onPointerDown={(e) => {
          if (stabilizeTextSelection) e.preventDefault();
          e.stopPropagation();
          interactingRef.current = true;
        }}
        onPointerUp={() => {
          window.setTimeout(() => {
            interactingRef.current = false;
          }, 180);
        }}
        onPointerCancel={() => {
          interactingRef.current = false;
        }}
        className="animate-sheet-in fixed inset-x-3 z-30 mx-auto flex max-w-lg items-center gap-2.5 rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2 shadow-lg"
        style={{
          bottom: `calc(16px + env(safe-area-inset-bottom, 0px) + ${keyboardOffset}px)`,
        }}
      >
        <div className="min-w-0 flex-1">
          <p
            id="ask-gemini-touch-preview"
            className="truncate text-xs font-medium text-[var(--text-primary)]"
          >
            “{preview.previewText}”
          </p>
          <p className="text-[10px] text-[var(--text-muted)]">
            Page {preview.pageNumber} · {isAppendMode ? 'Ready to append to highlight' : 'Selection ready'}
          </p>
        </div>

        {!isAppendMode && (
          <button
            id="plain-highlight-touch-btn"
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              createFromSelection('plain');
            }}
            onClick={() => createFromSelection('plain')}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border-strong)] px-3 py-2.5 text-xs font-semibold text-[var(--text-primary)]"
          >
            <Highlighter className="h-3.5 w-3.5" />
            <span>Highlight</span>
          </button>
        )}

        <button
          id="ask-gemini-touch-btn"
          type="button"
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            interactingRef.current = true;
            createFromSelection('ai');
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            createFromSelection('ai');
          }}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#0f766e] px-3.5 py-2.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#0d645d] active:scale-[0.98]"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>{isAppendMode ? 'Add area' : 'Ask AI'}</span>
        </button>

        <button
          id="ask-gemini-touch-dismiss"
          type="button"
          aria-label="Dismiss selection"
          onPointerDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handleDismiss();
          }}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            handleDismiss();
          }}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }
);

SelectionActionBar.displayName = 'SelectionActionBar';
