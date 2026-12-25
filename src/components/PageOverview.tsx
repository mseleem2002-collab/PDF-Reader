import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bookmark, BookmarkCheck, BookmarkPlus, ChevronDown, ChevronRight, LayoutGrid, List, Search, X } from 'lucide-react';
import type { PDFDocumentProxy } from '../lib/pdf';
import { turnOf, useBookTurns } from '../lib/pageTurns';
import { Thumbnails } from '../lib/thumbnails';
import type { OutlineEntry } from '../types';

type Tab = 'pages' | 'contents' | 'bookmarks';
const TABS = [['pages', 'All pages', LayoutGrid], ['contents', 'Contents', List], ['bookmarks', 'Bookmarks', Bookmark]] as const;
const GAP = 18;
const ROUND = 'grid size-11 shrink-0 place-items-center rounded-full bg-neutral-800 text-white hover:bg-neutral-700';

let lastTab: Tab = 'pages';

const Thumbnail: React.FC<{
  thumbs: Thumbnails;
  page: number;
  label: string;
  turn: number;
  /** Height divided by width */
  aspect: number;
  isCurrent: boolean;
  isMarked: boolean;
  style: React.CSSProperties;
  onOpen: () => void;
  onMark: () => void;
}> = ({ thumbs, page, label, turn, aspect, isCurrent, isMarked, style, onOpen, onMark }) => {
  const [url, setUrl] = useState(() => thumbs.get(page));
  useEffect(() => (thumbs.get(page) ? undefined : thumbs.ask(page, setUrl)), [thumbs, page]);
  return (
    <div className="absolute" style={style}>
      <button type="button" data-overview-page={page} aria-label={label} aria-current={isCurrent ? 'page' : undefined} onClick={onOpen}
        className={`relative block h-full w-full overflow-hidden rounded-xl bg-white outline-offset-3 ${isCurrent ? 'outline-3 outline-[#2dd4bf]' : ''}`}>
        {url && (
          <img src={url} alt="" draggable={false} className="h-full w-full object-contain"
            style={turn ? { transform: `rotate(${turn}deg) scale(${turn % 180 ? 1 / aspect : 1})` } : undefined} />
        )}
        <span className="absolute right-2 bottom-1.5 rounded-md bg-white/85 px-1.5 text-sm font-medium text-neutral-600">{page}</span>
      </button>
      <button type="button" data-overview-mark={page} aria-pressed={isMarked} aria-label={isMarked ? `Remove the bookmark on page ${page}` : `Bookmark page ${page}`}
        onClick={onMark} className="absolute top-0 left-0 grid size-11 place-items-center">
        <Bookmark className={`h-6 w-6 drop-shadow ${isMarked ? 'fill-red-500 text-red-600' : 'fill-white/80 text-neutral-400'}`} />
      </button>
    </div>
  );
};

/** A grid that only holds the pages near the screen, so a book of 1,700 pages opens at once */
const PageGrid: React.FC<{
  thumbs: Thumbnails;
  book: string;
  pages: readonly number[];
  aspect: number;
  currentPage: number;
  marked: ReadonlySet<number>;
  titleOf: (page: number) => string;
  onOpen: (page: number) => void;
  onMark: (page: number, on: boolean) => void;
}> = ({ thumbs, book, pages, aspect, currentPage, marked, titleOf, onOpen, onMark }) => {
  const scroller = useRef<HTMLDivElement | null>(null);
  const [view, setView] = useState({ width: 0, height: 0, top: 0 });
  const turns = useBookTurns(book);
  const padding = view.width < 640 ? 14 : 32;
  const columns = view.width < 640 ? 2 : view.width < 900 ? 3 : view.width < 1500 ? 4 : 6;
  const width = (view.width - padding * 2 - GAP * (columns - 1)) / columns;
  const height = width * aspect;
  const step = height + GAP;

  useLayoutEffect(() => {
    const el = scroller.current!;
    const read = () => setView({ width: el.clientWidth, height: el.clientHeight, top: el.scrollTop });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Opens at the page being read, and stays there when the screen is turned
  const [firstPages] = useState(pages);
  useLayoutEffect(() => {
    if (view.width === 0) return;
    const at = Math.max(0, firstPages.indexOf(currentPage));
    const el = scroller.current!;
    el.scrollTop = Math.max(0, Math.floor(at / columns) * step - (el.clientHeight - height) / 2);
  }, [view.width, columns, step, height, firstPages, currentPage]);

  const from = Math.max(0, Math.floor(view.top / step) - 1) * columns;
  const to = Math.min(pages.length, (Math.ceil((view.top + view.height) / step) + 1) * columns);
  return (
    <div ref={scroller} data-overview-grid className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
      onScroll={(e) => {
        const top = e.currentTarget.scrollTop;
        setView((now) => ({ ...now, top }));
      }}>
      {view.width > 0 && (
        <div className="relative" style={{ height: Math.ceil(pages.length / columns) * step + padding * 2 }}>
          {pages.slice(from, to).map((page, i) => (
            <Thumbnail key={page} thumbs={thumbs} page={page} label={`Page ${page}${titleOf(page) ? `, ${titleOf(page)}` : ''}`} turn={turnOf(turns, page)} aspect={aspect}
              isCurrent={page === currentPage} isMarked={marked.has(page)}
              style={{ left: padding + ((from + i) % columns) * (width + GAP), top: 6 + Math.floor((from + i) / columns) * step, width, height }}
              onOpen={() => onOpen(page)} onMark={() => onMark(page, !marked.has(page))} />
          ))}
        </div>
      )}
    </div>
  );
};

const Contents: React.FC<{ outline: readonly OutlineEntry[]; currentPage: number; onOpen: (page: number) => void }> = ({ outline, currentPage, onOpen }) => {
  const [query, setQuery] = useState('');
  /** For each entry: the one it belongs to, and whether it has any of its own */
  const tree = useMemo(() => {
    const path: number[] = [];
    const parents = outline.map((entry, i) => {
      while (path.length > 0 && outline[path[path.length - 1]].level >= entry.level) path.pop();
      const parent = path.at(-1) ?? -1;
      path.push(i);
      return parent;
    });
    return { parents, holders: new Set(parents) };
  }, [outline]);
  const current = outline.findLastIndex((entry) => entry.pageNumber <= currentPage);
  const [open, setOpen] = useState<ReadonlySet<number>>(() => {
    const path = new Set<number>();
    for (let i = current; i >= 0; i = tree.parents[i]) path.add(i);
    return path;
  });
  const here = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    here.current?.scrollIntoView({ block: 'center' });
  }, []);

  if (outline.length === 0) {
    return <p className="m-auto max-w-sm p-8 text-center text-sm text-neutral-300">This PDF has no contents list of its own. Bookmark the pages you need instead: tap the ribbon on a page.</p>;
  }
  const words = query.trim().toLowerCase();
  const isShown = (i: number): boolean => tree.parents[i] === -1 || (open.has(tree.parents[i]) && isShown(tree.parents[i]));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <label className="relative mx-auto mb-2 block w-full max-w-2xl px-4">
        <Search className="pointer-events-none absolute top-1/2 left-7 h-4 w-4 -translate-y-1/2 text-neutral-400" />
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a chapter" aria-label="Find a chapter"
          className="h-11 w-full rounded-xl bg-neutral-800 pr-3 pl-10 text-base text-white placeholder:text-neutral-400" />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-8">
        <div className="mx-auto w-full max-w-2xl px-4">
          {outline.map((entry, i) => {
            if (words ? !entry.title.toLowerCase().includes(words) : !isShown(i)) return null;
            const isOpen = open.has(i);
            return (
              <div key={i} ref={i === current ? here : undefined} className={`flex items-center border-b border-white/10 ${i === current ? 'text-[#5eead4]' : 'text-white'}`}
                style={{ paddingLeft: words ? 0 : Math.min(entry.level, 5) * 20 }}>
                {!words && tree.holders.has(i) ? (
                  <button type="button" aria-expanded={isOpen} aria-label={isOpen ? 'Close this chapter' : 'Open this chapter'}
                    onClick={() => setOpen((now) => {
                      const next = new Set(now);
                      if (!next.delete(i)) next.add(i);
                      return next;
                    })}
                    className="grid size-11 shrink-0 place-items-center text-neutral-400">
                    {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                  </button>
                ) : <span className={words ? 'w-2' : 'w-11 shrink-0'} />}
                <button type="button" data-overview-entry onClick={() => onOpen(entry.pageNumber)} className="flex min-h-11 min-w-0 flex-1 items-center gap-3 py-2 text-left text-sm">
                  <span className={`min-w-0 flex-1 ${entry.level === 0 ? 'font-semibold' : ''}`}>{entry.title}</span>
                  <span className="shrink-0 text-neutral-400">{entry.pageNumber}</span>
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

/** All pages as small pictures, the contents, and the bookmarks, over the whole screen */
export const PageOverview: React.FC<{
  doc: PDFDocumentProxy;
  book: string;
  name: string;
  pageSize: { width: number; height: number };
  outline: readonly OutlineEntry[];
  currentPage: number;
  bookmarks: readonly number[];
  onBookmark: (page: number, on: boolean) => void;
  onOpenPage: (page: number) => void;
  onClose: () => void;
}> = ({ doc, book, name, pageSize, outline, currentPage, bookmarks, onBookmark, onOpenPage, onClose }) => {
  const [tab, setTab] = useState<Tab>(lastTab);
  const [thumbs] = useState(() => new Thumbnails(doc, Math.min(560, 280 * Math.min(2, window.devicePixelRatio || 1)), currentPage));
  const root = useRef<HTMLDivElement | null>(null);
  const marked = useMemo(() => new Set(bookmarks), [bookmarks]);
  const allPages = useMemo(() => Array.from({ length: doc.numPages }, (_, i) => i + 1), [doc]);
  useEffect(() => () => thumbs.close(), [thumbs]);

  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    root.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  const titleOf = (page: number) => outline.findLast((entry) => entry.pageNumber <= page)?.title ?? '';
  const isMarked = marked.has(currentPage);
  return createPortal(
    <div ref={root} id="page-overview" role="dialog" aria-modal="true" aria-label="Pages of the book" tabIndex={-1}
      className="fixed inset-0 z-[70] flex flex-col bg-black pt-[var(--safe-top,0px)] text-white outline-none">
      <div className="flex shrink-0 items-center gap-3 px-4 py-3">
        <div role="tablist" aria-label="Show" className="flex shrink-0 rounded-full bg-neutral-800 p-1">
          {TABS.map(([id, label, Icon]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} aria-label={label} title={label} data-overview-tab={id}
              onClick={() => {
                lastTab = id;
                setTab(id);
              }}
              className={`grid h-9 w-12 place-items-center rounded-full ${tab === id ? 'bg-neutral-600' : 'text-neutral-300 hover:text-white'}`}>
              <Icon className="h-5 w-5" />
            </button>
          ))}
        </div>
        <h2 className="min-w-0 flex-1 truncate text-center text-base font-semibold">{name.replace(/\.pdf$/i, '')}</h2>
        <button type="button" data-overview-bookmark aria-pressed={isMarked} onClick={() => onBookmark(currentPage, !isMarked)}
          title={isMarked ? `Remove the bookmark on page ${currentPage}` : `Bookmark page ${currentPage}`}
          aria-label={isMarked ? `Remove the bookmark on page ${currentPage}` : `Bookmark page ${currentPage}`} className={ROUND}>
          {isMarked ? <BookmarkCheck className="h-5 w-5 text-red-400" /> : <BookmarkPlus className="h-5 w-5" />}
        </button>
        <button type="button" onClick={onClose} aria-label="Close" className={ROUND}><X className="h-5 w-5" /></button>
      </div>
      {tab === 'contents' && <Contents outline={outline} currentPage={currentPage} onOpen={onOpenPage} />}
      {tab === 'bookmarks' && bookmarks.length === 0 && (
        <p className="m-auto max-w-sm p-8 text-center text-sm text-neutral-300">No bookmarks yet. Tap the ribbon on any page, or the ribbon at the top for the page you are reading.</p>
      )}
      {(tab === 'pages' || (tab === 'bookmarks' && bookmarks.length > 0)) && (
        <PageGrid key={tab} thumbs={thumbs} book={book} pages={tab === 'pages' ? allPages : bookmarks} aspect={pageSize.height / pageSize.width} currentPage={currentPage}
          marked={marked} titleOf={titleOf} onOpen={onOpenPage} onMark={onBookmark} />
      )}
    </div>,
    document.body
  );
};
