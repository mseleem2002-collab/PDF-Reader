import { useCallback, useLayoutEffect, useRef, type ReactNode } from 'react';

/** One line that scrolls sideways: by finger, or with the wheel of a mouse. It fades where there is more. */
export function SideScroll({ children, className = '' }: { children: ReactNode; className?: string }) {
  const row = useRef<HTMLDivElement>(null);
  const mark = useCallback(() => {
    const el = row.current;
    if (!el) return;
    el.toggleAttribute('data-more-left', el.scrollLeft > 2);
    el.toggleAttribute('data-more-right', el.scrollLeft + el.clientWidth < el.scrollWidth - 2);
  }, []);
  const before = useRef<ReadonlySet<Element> | null>(null);
  // Whatever is added or removed changes what there is to scroll to. Something new is brought into sight.
  useLayoutEffect(() => {
    const el = row.current!;
    const now = new Set(el.children);
    const added = before.current && [...now].find((child) => !before.current!.has(child));
    before.current = now;
    if (added) el.scrollLeft += added.getBoundingClientRect().left - el.getBoundingClientRect().left - 28;
    mark();
  });
  useLayoutEffect(() => {
    const el = row.current!;
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY) || el.scrollWidth <= el.clientWidth) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY * (e.deltaMode ? 16 : 1);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    const observer = new ResizeObserver(mark);
    observer.observe(el);
    return () => {
      el.removeEventListener('wheel', wheel);
      observer.disconnect();
    };
  }, [mark]);
  return <div ref={row} data-side-scroll onScroll={mark} className={`side-scroll ${className}`}>{children}</div>;
}
