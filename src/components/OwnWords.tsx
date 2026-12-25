import React, { useLayoutEffect, useMemo, useRef } from 'react';
import { applyPlainMarks, unwrapInlineHighlights } from '../lib/inlineHighlights';
import { marksIn, type OwnText } from '../lib/plainHighlights';
import { usePlainHighlights } from './plainHighlightContext';

/**
 * Words in a chat that are not an AI answer (a note, the excerpt, a question of the reader), which can be highlighted too.
 * Give it a `key` that changes with the words, so the marks never meet other text than they were put in.
 */
export const OwnWords: React.FC<{
  id: string;
  kind: OwnText;
  text: string;
  className?: string;
  /** A tap beside the marks */
  onTap?: () => void;
}> = ({ id, kind, text, className = '', onTap }) => {
  const root = useRef<HTMLDivElement | null>(null);
  /** The tap that only ends a selection does nothing else */
  const hadSelection = useRef(false);
  const { marks, open } = usePlainHighlights();
  const mine = useMemo(() => marksIn(marks, id), [marks, id]);
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || mine.length === 0) return;
    applyPlainMarks(el, mine);
    return () => unwrapInlineHighlights(el);
  }, [mine]);
  return (
    <div
      ref={root}
      data-own-text={id}
      data-own-kind={kind}
      onPointerDown={() => {
        hadSelection.current = window.getSelection()?.isCollapsed === false;
      }}
      onClick={(e) => {
        if (hadSelection.current || window.getSelection()?.isCollapsed === false) return;
        const mark = e.target instanceof Element ? e.target.closest('mark[data-plain]') : null;
        const markId = mark?.getAttribute('data-side-highlight-id');
        if (markId) open(markId);
        else onTap?.();
      }}
      className={`whitespace-pre-wrap select-text ${className}`}
    >
      {text}
    </div>
  );
};
