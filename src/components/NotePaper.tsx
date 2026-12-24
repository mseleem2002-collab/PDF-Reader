import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { INK_UNITS, boxAround, type InkBox, type InkInput } from '../lib/ink';
import { notePaperStyle } from '../lib/boards';
import type { BoardPaper } from '../lib/bookNotes';
import { BOARD_PAGE, usePageInk } from '../lib/inkStore';
import type { WordGeometry } from '../lib/pdfWordGeometry';
import { TEXT_SCALE } from '../lib/inkText';
import { InkLayer } from './InkLayer';

/** The words of the note, so tape can fit them */
function wordsIn(paper: HTMLElement): WordGeometry[] {
  const box = paper.getBoundingClientRect();
  const words: WordGeometry[] = [];
  const range = document.createRange();
  for (const block of paper.querySelectorAll('[data-note-block]')) {
    const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const node = walker.currentNode;
      for (const match of (node.nodeValue ?? '').matchAll(/\S+/g)) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        for (const r of range.getClientRects()) {
          words.push({
            text: match[0],
            normRect: {
              x: (r.left - box.left) / box.width, y: (r.top - box.top) / box.height,
              width: r.width / box.width, height: r.height / box.height,
            },
            lineIndex: 0, blockIndex: 0, visualOrder: words.length,
          });
        }
      }
    }
  }
  return words;
}

const noHighlight = () => false;

/**
 * The scrolling sheet of a note: its words, and ink that can go anywhere over them. Once there is ink or a picture, the words keep
 * the width they had (`inkWidth`) and are scaled to fit, so both stay on their words in a wider or narrower window.
 */
export const NotePaper: React.FC<{
  /** Anything but null means drawing, not writing */
  input: InkInput | null;
  inkWidth?: number;
  /** Holds the words. The pictures lie over it, measured by its width. */
  page: React.RefObject<HTMLDivElement | null>;
  pictures: (width: number, natural: number) => React.ReactNode;
  /** Where the note's own drawing may not go */
  avoid?: readonly InkBox[];
  inverted: boolean;
  /** How wide the sheet is now. Kept up to date for the first stroke. */
  widthRef: React.RefObject<number>;
  /** Dots, lines or squares behind the words */
  backdrop?: BoardPaper;
  onNotify: (message: string) => void;
  children: React.ReactNode;
}> = ({ input, inkWidth, page: words, pictures, avoid, inverted, widthRef, backdrop, onNotify, children }) => {
  const scroller = useRef<HTMLDivElement | null>(null);
  const paper = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, view: 0, words: 0 });
  const ink = usePageInk(BOARD_PAGE);

  useLayoutEffect(() => {
    const measure = () => {
      const next = { width: scroller.current!.clientWidth, view: scroller.current!.clientHeight, words: words.current!.offsetHeight };
      widthRef.current = next.width;
      setSize((now) => (now.width === next.width && now.view === next.view && now.words === next.words ? now : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(scroller.current!);
    observer.observe(words.current!);
    return () => observer.disconnect();
  }, [widthRef, words]);

  const boardInput = useMemo(() => input && { ...input, textSize: input.textSize * TEXT_SCALE }, [input]);
  const scale = inkWidth && size.width ? size.width / inkWidth : 1;
  const inkBottom = ink.length > 0 ? (boxAround(ink).bottom * size.width) / INK_UNITS : 0;
  // While drawing there is always more empty paper below
  const spare = input ? size.view * 0.6 : 0;
  const height = Math.max(size.view, size.words * scale + spare, inkBottom + Math.max(spare, 24));

  return (
    <div ref={scroller} data-note-scroll className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
      <div
        ref={paper}
        data-note-paper
        className={`relative isolate overflow-hidden ${input ? '' : 'cursor-text'}`}
        style={{ height, ...notePaperStyle(backdrop, scale) }}
        onClick={(e) => {
          if (input || e.target !== e.currentTarget && e.target !== words.current) return;
          // Below the writing: go on from its end
          const fields = e.currentTarget.querySelectorAll<HTMLElement>('[data-note-block]');
          const last = fields[fields.length - 1];
          if (!last) return;
          last.focus({ preventScroll: true });
          window.getSelection()?.selectAllChildren(last);
          window.getSelection()?.collapseToEnd();
        }}
      >
        <div
          ref={words}
          data-note-page
          // It contains the space kept free for pictures
          className="relative flow-root px-4 py-3"
          style={inkWidth ? { width: inkWidth, transform: `scale(${scale})`, transformOrigin: '0 0' } : undefined}
        >
          {children}
        </div>
        {size.width > 0 && pictures(size.width, inkWidth ?? size.width)}
        {size.width > 0 && (
          <InkLayer
            pageNumber={BOARD_PAGE}
            aspect={height / size.width}
            pageWidth={size.width}
            visible
            input={boardInput}
            inverted={inverted}
            onTapHighlight={noHighlight}
            onNotify={onNotify}
            avoid={avoid}
            getWords={() => (paper.current ? wordsIn(paper.current) : [])}
          />
        )}
      </div>
    </div>
  );
};
