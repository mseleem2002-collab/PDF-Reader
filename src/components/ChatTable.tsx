import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { MoveHorizontal, Shrink } from 'lucide-react';
import { useSwitches } from '../lib/deviceSwitches';

/** Letter sizes tried one after the other, in rem, until the table fits. The first is the normal one. */
const SIZES = [0.84, 0.8, 0.76, 0.72, 0.68] as const;

/**
 * A table in an answer. One that is too wide scrolls sideways or is fitted to the chat, as the reader likes.
 * The button has no text of its own: the words in here are counted to find highlights again.
 */
export const ChatTable: React.FC<React.ComponentProps<'table'>> = ({ children, ...rest }) => {
  const { fitTables } = useSwitches();
  /** This table alone, until the chat is closed */
  const [own, setOwn] = useState<boolean | null>(null);
  const [isWide, setIsWide] = useState(false);
  const isFitted = own ?? fitTables;
  const scrollRef = useRef<HTMLDivElement>(null);

  const layOut = useCallback(() => {
    const box = scrollRef.current;
    const table = box?.querySelector('table');
    if (!box || !table || box.clientWidth === 0) return;
    const isTooWide = () => table.scrollWidth > box.clientWidth + 1;
    delete box.dataset.fit;
    table.style.fontSize = '';
    const wide = isTooWide();
    setIsWide(wide);
    if (!wide || !isFitted) return;
    box.dataset.fit = 'words';
    for (const size of SIZES) {
      table.style.fontSize = `${size}rem`;
      if (!isTooWide()) return;
    }
    // Whole words do not fit even when small, so long ones may be divided
    box.dataset.fit = 'any';
  }, [isFitted]);

  // Also after every new piece of an answer that is still being written
  useLayoutEffect(layOut, [layOut, children]);

  useLayoutEffect(() => {
    const box = scrollRef.current;
    if (!box) return;
    let width = box.clientWidth;
    const observer = new ResizeObserver(() => {
      if (box.clientWidth === width) return;
      width = box.clientWidth;
      layOut();
    });
    observer.observe(box);
    return () => observer.disconnect();
  }, [layOut]);

  const label = isFitted ? 'Show this table at full size' : 'Fit this table without scrolling';
  return (
    <div className="chat-table">
      {isWide && (
        <button type="button" className="chat-table-fit" aria-label={label} title={label}
          data-label={isFitted ? 'Full size' : 'Fit table'} onClick={() => setOwn(!isFitted)}>
          {isFitted ? <MoveHorizontal aria-hidden="true" /> : <Shrink aria-hidden="true" />}
        </button>
      )}
      <div ref={scrollRef} className="chat-table-scroll" role="region" aria-label="Comparison table">
        <table {...rest}>{children}</table>
      </div>
    </div>
  );
};
