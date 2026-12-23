import React, { useEffect, useRef, useState } from 'react';
import { eraseWordsFromThreads, highlightedWords, type ThreadErase } from '../lib/eraseHighlight';
import { pointHitsThread } from '../lib/hierarchy';
import { hitTestWordGeometry, mergeWordGeometryRects, type WordGeometry } from '../lib/pdfWordGeometry';
import type { HighlightThread, NormalizedRect, SwipeSnapSensitivity } from '../types';

interface EraseLayerProps {
  pageNumber: number;
  threads: readonly HighlightThread[];
  /** Highlights nobody has asked about yet. The others are never changed. */
  erasableIds: ReadonlySet<string>;
  penOnly: boolean;
  sensitivity: SwipeSnapSensitivity;
  normalizeSpaces: boolean;
  getWords: () => WordGeometry[];
  onErase: (edits: ThreadErase[]) => void;
  onNotify?: (message: string) => void;
}

interface Stroke {
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  startWord: number;
  endWord: number;
  moved: boolean;
}

/** Eraser surface: swipe or tap words to take them out of a highlight that has no question yet. */
export const EraseLayer: React.FC<EraseLayerProps> = ({
  pageNumber,
  threads,
  erasableIds,
  penOnly,
  sensitivity,
  normalizeSpaces,
  getWords,
  onErase,
  onNotify,
}) => {
  const layerRef = useRef<HTMLDivElement | null>(null);
  const strokeRef = useRef<Stroke | null>(null);
  const [preview, setPreview] = useState<NormalizedRect[]>([]);
  const erasable = threads.filter((t) => erasableIds.has(t.id));

  const cancel = () => {
    strokeRef.current = null;
    setPreview([]);
  };

  // Safari pans with the Pencil unless the touch itself is cancelled. Fingers keep scrolling and pinching.
  useEffect(() => {
    const el = layerRef.current;
    if (!el) return;
    const onTouch = (e: TouchEvent) => {
      const stylus = Array.from(e.changedTouches).some(
        (t) => (t as Touch & { touchType?: string }).touchType === 'stylus'
      );
      const oneFinger = !penOnly && e.type === 'touchmove' && e.touches.length === 1;
      if ((stylus || oneFinger) && e.cancelable) e.preventDefault();
    };
    el.addEventListener('touchstart', onTouch, { passive: false });
    el.addEventListener('touchmove', onTouch, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouch);
      el.removeEventListener('touchmove', onTouch);
    };
  }, [penOnly]);

  const wordAt = (e: React.PointerEvent, nearest: boolean) => {
    const box = e.currentTarget.getBoundingClientRect();
    return hitTestWordGeometry(
      getWords(),
      (e.clientX - box.left) / box.width,
      (e.clientY - box.top) / box.height,
      box.width,
      box.height,
      { allowNearestFallback: nearest, sensitivity }
    );
  };

  const wordsUnder = (stroke: Stroke) => {
    if (stroke.startWord < 0 || stroke.endWord < 0) return [];
    const from = Math.min(stroke.startWord, stroke.endWord);
    const to = Math.max(stroke.startWord, stroke.endWord);
    return Array.from({ length: to - from + 1 }, (_, i) => from + i);
  };

  const track = (e: React.PointerEvent, stroke: Stroke) => {
    if (Math.hypot(e.clientX - stroke.startX, e.clientY - stroke.startY) >= 6) stroke.moved = true;
    if (!stroke.moved) return;
    const word = wordAt(e, true);
    if (word < 0) return;
    if (stroke.startWord < 0) stroke.startWord = word;
    stroke.endWord = word;
  };

  const handleDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (penOnly && e.pointerType === 'touch') return;
    const current = strokeRef.current;
    if (current) {
      // A second finger is a pinch or scroll. The Pencil can take over from a resting finger.
      if (current.pointerType !== 'touch') return;
      cancel();
      if (e.pointerType === 'touch') return;
    }
    const word = wordAt(e, false);
    strokeRef.current = {
      pointerId: e.pointerId,
      pointerType: e.pointerType,
      startX: e.clientX,
      startY: e.clientY,
      startWord: word,
      endWord: word,
      moved: false,
    };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Erasing inside the page still works without capture
    }
  };

  const handleMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const stroke = strokeRef.current;
    if (!stroke || stroke.pointerId !== e.pointerId) return;
    track(e, stroke);
    if (!stroke.moved) return;
    const words = getWords();
    // One at a time, so a gap between two highlights is not painted
    setPreview(
      highlightedWords(erasable, pageNumber, words, wordsUnder(stroke)).flatMap((i) => mergeWordGeometryRects([words[i]]))
    );
  };

  const handleUp = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const stroke = strokeRef.current;
    if (!stroke || stroke.pointerId !== e.pointerId) return;
    track(e, stroke);
    cancel();

    const edits = eraseWordsFromThreads(erasable, pageNumber, getWords(), new Set(wordsUnder(stroke)), normalizeSpaces);
    if (edits.length > 0) {
      onErase(edits);
      return;
    }
    const box = e.currentTarget.getBoundingClientRect();
    const hits = threads.filter((t) =>
      [stroke, { startX: e.clientX, startY: e.clientY }].some((p) =>
        pointHitsThread(t, (p.startX - box.left) / box.width, (p.startY - box.top) / box.height, 0, 0, pageNumber)
      )
    );
    if (hits.length === 0) return;
    onNotify?.(
      hits.some((t) => erasableIds.has(t.id))
        ? 'A box cannot be part-erased. Delete it from its chat.'
        : 'Kept: this highlight already has a chat or pictures.'
    );
  };

  return (
    <div
      ref={layerRef}
      data-erase-layer={pageNumber}
      onPointerDown={handleDown}
      onPointerMove={handleMove}
      onPointerUp={handleUp}
      onPointerCancel={(e) => {
        e.stopPropagation();
        if (strokeRef.current?.pointerId === e.pointerId) cancel();
      }}
      onClick={(e) => e.stopPropagation()}
      className="swipe-capture-overlay absolute inset-0 z-[25] cursor-crosshair select-none"
      style={{ touchAction: penOnly ? 'pan-x pan-y pinch-zoom' : 'pinch-zoom' }}
    >
      {preview.map((r, i) => (
        <div
          key={i}
          data-erase-preview
          className="pointer-events-none absolute rounded-[2px] border-b-2 border-red-600 bg-red-500/35"
          style={{
            left: `${r.x * 100}%`,
            top: `${r.y * 100}%`,
            width: `${r.width * 100}%`,
            height: `${r.height * 100}%`,
          }}
        />
      ))}
    </div>
  );
};
