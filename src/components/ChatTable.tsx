import React, { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useSwitches } from '../lib/deviceSwitches';

/** Letter sizes tried one after the other, in rem, until the table fits. The first is the normal one. */
const SIZES = [0.84, 0.8, 0.76, 0.72, 0.68] as const;

type Look = 'full' | 'zoom' | 'fit';

const LOOKS: ReadonlyArray<readonly [look: Look, name: string, help: string]> = [
  ['full', 'Full size', 'Full size, scrolls sideways'],
  ['zoom', 'Zoom out', 'The whole table, smaller'],
  ['fit', 'Fit columns', 'Narrower columns, letters stay readable'],
];

/**
 * A table in an answer. One that is too wide scrolls sideways, is zoomed out as a whole, or gets
 * narrower columns, as the reader likes. The buttons have no text of their own: the words in here are counted to find highlights again.
 */
export const ChatTable: React.FC<React.ComponentProps<'table'>> = ({ children, ...rest }) => {
  const { fitTables, zoomTables } = useSwitches();
  /** This table alone, until the chat is closed */
  const [own, setOwn] = useState<Look | null>(null);
  const [isWide, setIsWide] = useState(false);
  const look: Look = own ?? (zoomTables ? 'zoom' : fitTables ? 'fit' : 'full');
  const scrollRef = useRef<HTMLDivElement>(null);

  const layOut = useCallback(() => {
    const box = scrollRef.current;
    const table = box?.querySelector('table');
    if (!box || !table || box.clientWidth === 0) return;
    const isTooWide = () => table.scrollWidth > box.clientWidth + 1;
    delete box.dataset.fit;
    table.style.fontSize = '';
    table.style.removeProperty('--zoom');
    const wide = isTooWide();
    setIsWide(wide);
    if (!wide || look === 'full') return;
    if (look === 'zoom') {
      // Letters, room and widths shrink alike, so every line breaks where it did. Rounding can need a second, smaller step.
      let zoom = 1;
      for (let i = 0; i < 6 && table.scrollWidth > box.clientWidth; i++) {
        zoom *= Math.min(0.99, box.clientWidth / table.scrollWidth);
        table.style.setProperty('--zoom', zoom.toFixed(4));
      }
      return;
    }
    box.dataset.fit = 'words';
    for (const size of SIZES) {
      table.style.fontSize = `${size}rem`;
      if (!isTooWide()) return;
    }
    // Whole words do not fit even when small, so long ones may be divided
    box.dataset.fit = 'any';
  }, [look]);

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

  return (
    <div className="chat-table">
      {isWide && (
        <div role="group" aria-label="Size of this table" className="chat-table-looks">
          {LOOKS.map(([id, name, help]) => (
            <button key={id} type="button" aria-label={name} title={help} aria-pressed={look === id} data-label={name}
              onClick={() => setOwn(id)} />
          ))}
        </div>
      )}
      <div ref={scrollRef} className="chat-table-scroll" role="region" aria-label="Comparison table">
        <table {...rest}>{children}</table>
      </div>
    </div>
  );
};
