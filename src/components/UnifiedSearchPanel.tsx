import { useScreenSign } from '../lib/screenSigns';
import { FullButton } from './FullButton';
import { useFullPanel } from '../lib/fullPanel';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookPlus, Bookmark, ChevronDown, ChevronUp, FileText, Heading, Highlighter, Image as ImageIcon, Loader2, MessageSquare, MessageSquareText, NotebookPen, PenLine,
  Search, SlidersHorizontal, SquarePen, X, type LucideIcon,
} from 'lucide-react';
import { NOTE_MARKS } from '../lib/bookNotes';
import { FIND_HAS, FIND_KINDS, filtersOn, NO_FILTERS, sectionsAt, type FindHit, type FindItem, type FindKind } from '../lib/findAll';
import { useNoteLook } from '../lib/noteLook';
import type { PdfSearchMatch } from '../lib/pdfSearch';
import { colorName } from '../lib/plainHighlights';
import { formatMoment } from '../lib/time';
import type { OutlineEntry } from '../types';
import { BoardPreview } from './BoardPreview';
import { Marked } from './Marked';
import { SideScroll } from './SideScroll';
import { PreviewImage } from './ThreadImages';
import type { BookSearch } from './useBookSearch';

const BATCH = 60;

const KIND: Record<FindItem['kind'], readonly [label: string, icon: LucideIcon]> = {
  heading: ['Heading', Heading],
  highlight: ['Highlight', Highlighter],
  question: ['My question', MessageSquare],
  answer: ['AI answer', MessageSquareText],
  note: ['Note', NotebookPen],
  board: ['Whiteboard', SquarePen],
  picture: ['Picture', ImageIcon],
  ink: ['Drawing', PenLine],
  passmed: ['PassMedicine', BookPlus],
};

/** Words of a note that lie under tape are not given away by the search */
const NoteSnippet: React.FC<{ hit: FindHit }> = ({ hit }) => {
  const { strokes, isCovered } = useNoteLook(hit.note);
  if (!strokes || isCovered) return <>{hit.note!.title || (strokes ? 'Some words are covered with tape' : '')}</>;
  return <Marked snippet={hit.snippet} />;
};

const rowClass = (isActive: boolean) =>
  `flex w-full touch-manipulation items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left ${
    isActive ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-transparent bg-[var(--bg-subtle)]/75 hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)]'
  }`;

const HitRow: React.FC<{ hit: FindHit; isActive: boolean; onSelect: () => void }> = ({ hit, isActive, onSelect }) => {
  const [label, KindIcon] = KIND[hit.kind];
  const Icon = hit.id.startsWith('bookmark-') ? Bookmark : hit.shows ? ImageIcon : KindIcon;
  const color = hit.kind === 'highlight' && hit.color !== 'ai' ? hit.color : undefined;
  return (
    <button type="button" data-search-result-id={hit.id} data-search-kind={hit.kind} onClick={onSelect} className={rowClass(isActive)}>
      {hit.picture || hit.kind === 'board' ? (
        <span className="grid h-12 w-16 shrink-0 place-items-center overflow-hidden rounded-md border border-[var(--border-subtle)] bg-white">
          {hit.picture ? <PreviewImage image={hit.picture} /> : <BoardPreview id={hit.note!.id} width={62} height={46} />}
        </span>
      ) : hit.shows?.src ? (
        <span className="grid h-12 w-16 shrink-0 place-items-center overflow-hidden rounded-md border border-[var(--border-subtle)] bg-white">
          <img data-answer-picture src={hit.shows.src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer" className="h-full w-full object-contain" />
        </span>
      ) : color ? (
        <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full" style={{ backgroundColor: color }} />
      ) : (
        <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${hit.kind === 'note' ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--accent)]'}`} />
      )}
      <span className="min-w-0 flex-1">
        <span className="line-clamp-3 text-[12.5px] leading-snug break-words text-[var(--text-primary)]">
          {hit.kind === 'note' && hit.note ? <NoteSnippet hit={hit} /> : <Marked snippet={hit.snippet} />}
        </span>
        <span className="mt-0.5 block truncate text-[11px] text-[var(--text-secondary)]">
          {hit.lesson && '📘 '}p. {hit.page} · {label}{hit.inSide && ' · side chat'}{hit.at ? ` · ${formatMoment(hit.at)}` : ''}
        </span>
        {hit.about && <span className="block truncate text-[11px] text-[var(--text-muted)]">{hit.kind === 'highlight' ? 'Topic' : hit.lesson ? 'Beside' : 'About'}: {hit.about}</span>}
      </span>
    </button>
  );
};

const PageRow: React.FC<{ match: PdfSearchMatch; isActive: boolean; onSelect: () => void }> = ({ match, isActive, onSelect }) => (
  <button type="button" data-search-result-id={match.id} data-search-kind="book" onClick={onSelect} className={rowClass(isActive)}>
    <FileText className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-300" />
    <span className="min-w-0 flex-1">
      <span className="line-clamp-3 text-[12.5px] leading-snug break-words text-[var(--text-primary)]"><Marked snippet={match.snippet} /></span>
      <span className="mt-0.5 block text-[11px] text-[var(--text-secondary)]">p. {match.pageNumber} · Book text</span>
    </span>
  </button>
);

const Chip: React.FC<{ isOn: boolean; onClick: () => void; id: string; children: React.ReactNode }> = ({ isOn, onClick, id, children }) => (
  <button type="button" data-search-filter={id} aria-pressed={isOn} onClick={onClick}
    className={`inline-flex min-h-9 max-w-full shrink-0 touch-manipulation items-center gap-1.5 rounded-full border px-3 text-xs font-medium whitespace-nowrap ${
      isOn ? 'border-[#0f766e] bg-[#0f766e] text-white' : 'border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-strong)]'
    }`}>
    {children}
  </button>
);

const Row: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <div role="group" aria-label={title}>
    <p className="mb-1 text-[11px] font-semibold text-[var(--text-secondary)]">{title}</p>
    <div className="flex flex-wrap items-center gap-1.5">{children}</div>
  </div>
);

const toggled = <T,>(list: readonly T[], value: T): T[] => (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);

const PageBox: React.FC<{ label: string; value: number | null; most: number; onChange: (page: number | null) => void }> = ({ label, value, most, onChange }) => (
  <label className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
    {label}
    <input type="text" inputMode="numeric" data-search-page={label} value={value ?? ''} placeholder={label === 'From' ? '1' : String(most)}
      onChange={(e) => {
        const page = parseInt(e.target.value.replace(/\D/g, ''), 10);
        onChange(page >= 1 ? Math.min(most, page) : null);
      }}
      className="h-9 w-16 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] text-center text-xs text-[var(--text-primary)] max-sm:text-base" />
  </label>
);

const TIMES = [[0, 'Any time'], [1, 'Last 24 hours'], [7, 'Last 7 days'], [30, 'Last 30 days']] as const;
const MATCHES = [['phrase', 'Exactly as typed'], ['all', 'All the words'], ['any', 'Any of the words']] as const;

const Filters: React.FC<{ search: BookSearch; currentPage: number; totalPages: number; outline: readonly OutlineEntry[]; colorNames: Record<string, string> }> = ({
  search: { filters, setFilters, choices }, currentPage, totalPages, outline, colorNames,
}) => {
  const sections = useMemo(() => sectionsAt(outline, currentPage, totalPages), [outline, currentPage, totalPages]);
  const isRange = (from: number | null, to: number | null) => filters.from === from && filters.to === to;
  const range = (from: number, to: number) => setFilters(isRange(from, to) ? { from: null, to: null } : { from, to });
  // One that was chosen stays in sight, so it can be switched off
  const has = FIND_HAS.filter(([id]) => choices.has.has(id) || filters.has.includes(id));
  return (
    <div id="search-filters" className="full-fit max-h-[36vh] shrink-0 space-y-3 overflow-y-auto overscroll-contain border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5">
      <Row title="Find the words">
        {MATCHES.map(([id, label]) => <Chip key={id} id={`match-${id}`} isOn={filters.match === id} onClick={() => setFilters({ match: id })}>{label}</Chip>)}
        <Chip id="whole" isOn={filters.whole} onClick={() => setFilters({ whole: !filters.whole })}>Whole words only</Chip>
      </Row>
      <Row title="Pages">
        <Chip id="this-page" isOn={isRange(currentPage, currentPage)} onClick={() => range(currentPage, currentPage)}>This page</Chip>
        {sections.map(({ title, from, to }) => (
          <Chip key={`${title}-${from}`} id="section" isOn={isRange(from, to)} onClick={() => range(from, to)}>
            <span className="truncate">{title}</span>
            <span className="shrink-0 opacity-75">{from}–{to}</span>
          </Chip>
        ))}
        <PageBox label="From" value={filters.from} most={totalPages} onChange={(from) => setFilters({ from })} />
        <PageBox label="to" value={filters.to} most={totalPages} onChange={(to) => setFilters({ to })} />
      </Row>
      {has.length > 0 && (
        <Row title="It must have">
          {has.map(([id, label]) => <Chip key={id} id={`has-${id}`} isOn={filters.has.includes(id)} onClick={() => setFilters({ has: toggled(filters.has, id) })}>{label}</Chip>)}
        </Row>
      )}
      {(choices.colors.length > 1 || filters.colors.length > 0) && (
        <Row title="On a highlight that is">
          {choices.colors.map((color) => (
            <Chip key={color} id={`color-${color}`} isOn={filters.colors.includes(color)} onClick={() => setFilters({ colors: toggled(filters.colors, color) })}>
              {color !== 'ai' && <span className="h-3 w-3 rounded-full ring-1 ring-black/15" style={{ backgroundColor: color }} />}
              {color === 'ai' ? 'AI chat' : colorName(color, colorNames)}
            </Chip>
          ))}
        </Row>
      )}
      {choices.marks.length > 0 && (
        <Row title="Type of note">
          {NOTE_MARKS.filter(({ id }) => choices.marks.includes(id)).map(({ id, label }) => (
            <Chip key={id} id={`mark-${id}`} isOn={filters.marks.includes(id)} onClick={() => setFilters({ marks: toggled(filters.marks, id) })}>{label}</Chip>
          ))}
        </Row>
      )}
      <Row title="Changed">
        {TIMES.map(([days, label]) => <Chip key={days} id={`days-${days}`} isOn={filters.days === days} onClick={() => setFilters({ days })}>{label}</Chip>)}
      </Row>
      {(choices.models.length > 1 || filters.models.length > 0) && (
        <Row title="Answered by">
          {choices.models.map((model) => (
            <Chip key={model} id="model" isOn={filters.models.includes(model)} onClick={() => setFilters({ models: toggled(filters.models, model) })}><span className="truncate">{model}</span></Chip>
          ))}
        </Row>
      )}
      {(choices.modes.length > 1 || filters.modes.length > 0) && (
        <Row title="Answered in Mode">
          {choices.modes.map((mode) => (
            <Chip key={mode} id="mode" isOn={filters.modes.includes(mode)} onClick={() => setFilters({ modes: toggled(filters.modes, mode) })}><span className="truncate">{mode}</span></Chip>
          ))}
        </Row>
      )}
      <Row title="Order">
        <Chip id="by-page" isOn={!filters.newestFirst} onClick={() => setFilters({ newestFirst: false })}>By page</Chip>
        <Chip id="newest" isOn={filters.newestFirst} onClick={() => setFilters({ newestFirst: true })}>Newest first</Chip>
      </Row>
    </div>
  );
};

/** Searches the book and everything made in it: highlights, chats, notes, whiteboards, pictures and drawings */
export const UnifiedSearchPanel: React.FC<{
  search: BookSearch;
  inputRef: React.RefObject<HTMLInputElement | null>;
  currentPage: number;
  totalPages: number;
  outline: readonly OutlineEntry[];
  colorNames: Record<string, string>;
  /** Searches all of PassMedicine for the same words, in its own panel */
  onSearchPassmed: (query: string) => void;
  onClose: () => void;
}> = ({ search, inputRef, currentPage, totalPages, outline, colorNames, onSearchPassmed, onClose }) => {
  const { query, setQuery, filters, setFilters, isAsking, hits, extras, pdfMatches, activeId, activeIndex, total, isScanning, isTruncated } = search;
  const isFull = useFullPanel() === 'search';
  useScreenSign('book-full', isFull);
  const [isListShown, setIsListOpen] = useState(true);
  const isListOpen = isListShown || isFull;
  const [isFiltering, setIsFiltering] = useState(false);
  const [most, setMost] = useState({ of: '', hits: BATCH, extras: BATCH, pages: BATCH });
  const list = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [inputRef]);

  // A new search starts with a short list again. The arrows can go beyond what is listed.
  const asked = `${query}\n${JSON.stringify(filters)}`;
  const limits = most.of === asked ? most : { of: asked, hits: BATCH, extras: BATCH, pages: BATCH };
  const shownHits = Math.max(limits.hits, activeIndex < hits.length ? activeIndex + 1 : 0);
  const extraIndex = activeIndex - hits.length;
  const shownExtras = Math.max(limits.extras, extraIndex < extras.length ? extraIndex + 1 : 0);
  const shownPages = Math.max(limits.pages, extraIndex - extras.length + 1);

  useEffect(() => {
    if (!activeId || !isListOpen) return;
    list.current?.querySelector(`[data-search-result-id="${CSS.escape(activeId)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeId, isListOpen]);

  const select = (id: string) => {
    // On a phone the list would lie over what was just opened
    if (window.innerWidth < 768) {
      inputRef.current?.blur();
      setIsListOpen(false);
    }
    setIsFiltering(false);
    search.select(id);
  };

  /** Set while a single page is searched. It stays that page when the book scrolls on. */
  const onePage = filters.from !== null && filters.from === filters.to ? filters.from : null;
  const pageButton = (isOn: boolean) => `inline-flex min-h-9 shrink-0 touch-manipulation items-center gap-1 rounded-lg px-2 ${isOn ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'}`;
  const filterCount = filtersOn(filters);
  const countOf = (kind: FindKind) => (kind === 'book' ? pdfMatches.length : kind === 'passmed' ? search.extraCount : (search.counts.get(kind) ?? 0));
  const iconButton = 'grid size-9 shrink-0 touch-manipulation place-items-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] disabled:opacity-35';
  const more = (left: number, onClick: () => void) => left > 0 && (
    <button type="button" data-search-more onClick={onClick} className="min-h-10 w-full rounded-lg text-xs font-semibold text-[var(--accent)] hover:bg-[var(--bg-subtle)]">Show more ({left})</button>
  );
  const heading = (title: string, count: React.ReactNode) => (
    <div className="flex items-center justify-between px-1 pt-1 text-[11px] font-semibold text-[var(--text-secondary)]"><span>{title}</span><span>{count}</span></div>
  );

  return (
    <section
      id="unified-search-panel"
      aria-label="Search the book and what you made in it"
      className={`animate-popup-in absolute top-3 right-3 z-30 flex max-h-[calc(100%-1.5rem)] w-[min(460px,calc(100%-24px))] flex-col overflow-clip rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-xl ${isFull ? 'panel-full' : ''}`}
    >
      <div className="full-fit flex shrink-0 items-center gap-1 py-1 pr-1 pl-3">
        <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
        <input
          ref={inputRef}
          id="unified-search-input"
          type="text"
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIsListOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              onClose();
            } else if (e.key === 'Enter' && total > 0) {
              e.preventDefault();
              search.step(e.shiftKey ? -1 : 1);
            }
          }}
          placeholder="Search the book, chats, notes…"
          className="h-9 min-w-0 flex-1 bg-transparent px-1 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none max-sm:text-base"
        />
        {query && (
          <button type="button" aria-label="Clear the words" className={iconButton}
            onClick={() => {
              setQuery('');
              inputRef.current?.focus();
            }}>
            <X className="h-3.5 w-3.5" />
          </button>
        )}
        {isAsking && (
          <span id="unified-search-count" className="shrink-0 text-xs font-medium text-[var(--text-secondary)]">
            {total === 0 ? (isScanning ? '…' : '0') : `${activeIndex >= 0 ? `${activeIndex + 1} of ` : ''}${total}${isTruncated ? '+' : ''}`}
          </span>
        )}
        <button type="button" id="unified-search-prev-btn" disabled={total === 0} onClick={() => search.step(-1)} title="Previous (Shift+Enter)" aria-label="Previous result" className={iconButton}>
          <ChevronUp className="h-4 w-4" />
        </button>
        <button type="button" id="unified-search-next-btn" disabled={total === 0} onClick={() => search.step(1)} title="Next (Enter)" aria-label="Next result" className={iconButton}>
          <ChevronDown className="h-4 w-4" />
        </button>
        <FullButton panel="search" className="max-sm:hidden" />
        <button type="button" id="unified-search-close-btn" onClick={onClose} title="Close (Esc)" aria-label="Close search" className={`${iconButton} border-l border-[var(--border-subtle)]`}>
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="full-fit flex shrink-0 px-3 pb-2">
      <SideScroll>
        <Chip id="kind-all" isOn={filters.kinds.length === 0} onClick={() => setFilters({ kinds: [] })}>Everything</Chip>
        {FIND_KINDS.filter(([id]) => id !== 'passmed' || search.passmed.isOffered).map(([id, label]) => {
          const count = isAsking ? countOf(id) : 0;
          return (
            <Chip key={id} id={`kind-${id}`} isOn={filters.kinds.includes(id)} onClick={() => setFilters({ kinds: toggled(filters.kinds, id) })}>
              {label}
              {count > 0 && <span className="opacity-75">{count}</span>}
            </Chip>
          );
        })}
      </SideScroll>
      </div>

      <div className="full-fit flex shrink-0 flex-wrap items-center gap-1 border-y border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 text-xs font-medium">
        <button type="button" id="search-filters-btn" aria-expanded={isFiltering} onClick={() => setIsFiltering((v) => !v)}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 ${filterCount > 0 || isFiltering ? 'text-[var(--accent)]' : 'text-[var(--text-secondary)]'}`}>
          <SlidersHorizontal className="h-3.5 w-3.5" />
          Filters{filterCount > 0 && ` (${filterCount})`}
          {isFiltering ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
        </button>
        {(filterCount > 0 || filters.kinds.length > 0) && (
          <button type="button" id="search-filters-clear" onClick={() => setFilters(NO_FILTERS)} className="min-h-9 rounded-lg px-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]">Clear filters</button>
        )}
        {onePage !== null && (
          <button type="button" data-search-only-page aria-pressed onClick={() => setFilters({ from: null, to: null })} title="Search the whole book again" className={pageButton(true)}>
            Only p. {onePage}
            <X className="h-3 w-3" />
          </button>
        )}
        {onePage !== currentPage && (
          <button type="button" data-search-this-page aria-pressed={false} onClick={() => setFilters({ from: currentPage, to: currentPage })} title={`Search only page ${currentPage}`} className={pageButton(false)}>
            This page
          </button>
        )}
        {isAsking && !isFull && (
          <button type="button" onClick={() => setIsListOpen((v) => !v)} className="ml-auto min-h-9 rounded-lg px-2 text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
            {isListOpen ? 'Hide list' : 'Show list'}
          </button>
        )}
      </div>

      {isFiltering && <Filters search={search} currentPage={currentPage} totalPages={totalPages} outline={outline} colorNames={colorNames} />}

      {isScanning && (
        <div className="full-fit shrink-0 px-3 py-1.5 text-[11px] text-[var(--text-secondary)]">
          <span className="inline-flex items-center gap-1.5">
            <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" />
            Searching the book: {search.scannedPages} of {search.pagesToScan} pages
          </span>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-[var(--border-subtle)]">
            <div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${(100 * search.scannedPages) / Math.max(1, search.pagesToScan)}%` }} />
          </div>
        </div>
      )}

      {isListOpen && isAsking && (
        // Once something is opened, the list gives most of the page back
        <div ref={list} data-search-list className={`full-fit min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-2 ${activeId && !isFull ? 'max-h-[34vh]' : ''}`}>
          {total === 0 && (
            <p className="px-3 py-5 text-center text-xs text-[var(--text-secondary)]">
              {isScanning ? 'Searching…' : `Nothing found${filterCount > 0 || filters.kinds.length > 0 ? ' with these filters' : ''}.`}
              {!isScanning && !search.hasWords && filters.kinds.includes('book') && ' Type some words to search the book’s text.'}
            </p>
          )}
          {hits.length > 0 && (
            <>
              {heading(filters.kinds.length === 1 ? FIND_KINDS.find(([id]) => id === filters.kinds[0])![1] : 'Yours and headings', hits.length)}
              {hits.slice(0, shownHits).map((hit) => <HitRow key={hit.id} hit={hit} isActive={hit.id === activeId} onSelect={() => select(hit.id)} />)}
              {more(hits.length - shownHits, () => setMost({ ...limits, hits: shownHits + BATCH }))}
            </>
          )}
          {extras.length > 0 && (
            <>
              {heading('📗 PassMedicine, not in your book', extras.length)}
              {extras.slice(0, shownExtras).map((hit) => <HitRow key={hit.id} hit={hit} isActive={hit.id === activeId} onSelect={() => select(hit.id)} />)}
              {more(extras.length - shownExtras, () => setMost({ ...limits, extras: shownExtras + BATCH }))}
            </>
          )}
          {search.passmed.hasFailed && (filters.kinds.length === 0 || filters.kinds.includes('passmed')) && (
            <p className="px-2 py-1.5 text-[11px] text-[var(--text-secondary)]">PassMedicine could not be searched. It needs a connection.</p>
          )}
          {search.passmed.isOffered && search.hasWords && (filters.kinds.length === 0 || filters.kinds.includes('passmed')) && (
            <button type="button" id="search-all-passmed" onClick={() => onSearchPassmed(query.trim())}
              className="flex min-h-10 w-full touch-manipulation items-center gap-2 rounded-lg px-2.5 text-left text-xs font-semibold text-[var(--accent)] hover:bg-[var(--bg-subtle)]">
              <Search className="h-3.5 w-3.5 shrink-0" />
              Search all of PassMedicine, in its own panel
            </button>
          )}
          {pdfMatches.length > 0 && (
            <>
              {heading('Book text', `${pdfMatches.length}${isTruncated ? '+' : ''}`)}
              {pdfMatches.slice(0, shownPages).map((match) => <PageRow key={match.id} match={match} isActive={match.id === activeId} onSelect={() => select(match.id)} />)}
              {more(pdfMatches.length - shownPages, () => setMost({ ...limits, pages: shownPages + BATCH }))}
            </>
          )}
          {search.isBookLeftOut && search.hasWords && filters.kinds.length === 0 && (
            <p className="px-2 py-1.5 text-[11px] text-[var(--text-muted)]">The book’s own text is left out, because one of these filters only fits things you made.</p>
          )}
        </div>
      )}
      {isListOpen && !isAsking && !isFiltering && (
        <p className="full-fit px-3 py-3 text-xs text-[var(--text-secondary)]">Type some words, or tap a kind above to see all of it.</p>
      )}
    </section>
  );
};
