import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { ImageWindow } from './ImageWindow';
import { ImageViewer } from './ImageViewer';
import { Check, Download, Ellipsis, ExternalLink, Images, Loader2, Pin, Plus, Search, X } from 'lucide-react';
import type { ImageGrid, ImageLibrary, ImageProvider, PreferencesConfig, RelayPresenceStatus, SearchImage } from '../types';
import { FullButton } from './FullButton';
import { LinkButton, LinkedRow } from './LinkedThings';
import { SideScroll } from './SideScroll';
import { uploadSearchImage } from '../lib/cloudSync';
import { blurActiveInput } from '../lib/device';
import { useFloatingChoice } from '../lib/imageViewerLayout';
import {
  cacheGrid, compressSearchImage, effectiveCount, forgetGrids, gridKey, providerName, proxyUrl, recentGrids, rememberGrid,
  searchImages, secureUrl, shape, type UpdateImages,
} from '../lib/imageSearch';

type Attachment = ImageLibrary['attachments'][number];
interface Props {
  id: string;
  side?: boolean;
  excerpt: string;
  library?: ImageLibrary;
  preferences: PreferencesConfig;
  presence: RelayPresenceStatus;
  onUpdate: UpdateImages;
}

/** What opens the windows of `ImageTools` */
export interface ImageToolsHandle {
  search: (grid?: ImageGrid) => void;
  show: (images: Attachment[], index: number, from?: ImageGrid) => void;
}

interface ToolsProps extends Props {
  ref: Ref<ImageToolsHandle>;
  /** Where added pictures go, as the reader reads it */
  place?: 'thread' | 'note' | 'whiteboard';
  onSearchClosed?: () => void;
  /** What the viewer shows in place of the plain picture, such as one with ink on it */
  large?: (image: Attachment) => ReactNode;
}

const empty: ImageLibrary = { attachments: [], grids: [] };
const chip = 'inline-flex min-h-8 touch-manipulation shrink-0 items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-medium hover:border-[var(--accent)] disabled:opacity-60';
const iconButton = 'grid size-11 shrink-0 touch-manipulation place-items-center rounded-xl text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]';
const menuItem = 'flex min-h-11 w-full touch-manipulation items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-sm hover:bg-[var(--accent-soft)] disabled:opacity-50';

/** Names a search by its words, adding where it came from only when the same words were searched twice. */
function gridName(grid: ImageGrid, all: Iterable<ImageGrid>) {
  const words = (g: ImageGrid) => g.query.trim().toLowerCase();
  const twins = [...all].filter(g => words(g) === words(grid)).length > 1;
  return twins ? `${grid.query} · ${providerName[grid.provider]}` : grid.query;
}

/** Shows the small preview at once, then the sharp original over it if its website allows that. */
function GridPicture({ image }: { image: SearchImage }) {
  const [sharp, setSharp] = useState<'loading' | 'ready' | 'failed'>('loading');
  const useOriginal = sharp !== 'failed' && secureUrl(image.imageUrl) && image.width <= 2400 && image.height <= 2400;
  return <>
    <PreviewImage image={image} />
    {useOriginal && <img src={image.imageUrl} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
      onLoad={() => setSharp('ready')} onError={() => setSharp('failed')}
      className={`absolute inset-0 h-full w-full bg-white object-contain ${sharp === 'ready' ? '' : 'opacity-0'}`} />}
  </>;
}

export function PreviewImage({ image, full, fallback }: { image: Attachment; full?: boolean; fallback?: ReactNode }) {
  const [index, setIndex] = useState(0);
  const { copyUrl, imageUrl, thumbnailUrl } = image;
  const sources = [...new Set([
    copyUrl, full ? imageUrl : thumbnailUrl, imageUrl,
    secureUrl(imageUrl) ? proxyUrl(imageUrl) : undefined, thumbnailUrl,
  ].filter((url): url is string => Boolean(url?.startsWith('/api/image-resolve?')) || secureUrl(url)))];
  if (!sources[index]) return fallback ?? <span className="p-2 text-xs text-[var(--text-muted)]">Image unavailable · Try the source</span>;
  return <img src={sources[index]} alt={image.title} loading={full ? 'eager' : 'lazy'}
    referrerPolicy="no-referrer" className="h-full w-full object-contain" onError={() => setIndex(i => i + 1)} />;
}

function alertMessage(message: string) {
  return message && <p role="alert" className="mx-3 mt-2 rounded-lg bg-red-500/10 p-2 text-xs text-red-600 dark:text-red-300">{message}</p>;
}

/** A button that starts something new in a chat. Its name gives way once there is something to show beside it. */
export const toolButton = 'inline-flex min-h-9 min-w-9 shrink-0 touch-manipulation items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 font-medium hover:border-[var(--accent)]';
export const toolName = 'group-data-compact/tools:sr-only';

/**
 * One line above the messages. The buttons (`tools`) stay in place on the left, and everything the chat holds scrolls
 * beside them: `children` first, then the pictures and kept searches, and `last`.
 */
export function ThreadImages({ tools: buttons, children, last, holdsMore = false, ...props }: Props & {
  tools?: ReactNode;
  children?: ReactNode;
  last?: ReactNode;
  /** `children` or `last` has something to show */
  holdsMore?: boolean;
}) {
  const { grids, attachments } = props.library ?? empty;
  const tools = useRef<ImageToolsHandle>(null);
  const holds = holdsMore || attachments.length + grids.length > 0;
  return (
    <div data-thread-tools className="flex min-w-0 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)]">
      <div data-compact={holds || undefined} className="group/tools flex shrink-0 items-center gap-1">
        <button className={toolButton} type="button" title="Search Google Images" onClick={() => tools.current?.search()}>
          <Images size={14} className="shrink-0 text-[var(--accent)]" /> <span className={toolName}>Images</span>
        </button>
        {buttons}
      </div>
      {holds && (
        <SideScroll>
          {children}
          {attachments.map((image, index) => (
            <button type="button" key={image.imageUrl} title={image.title} aria-label={`Open ${image.title || 'picture'}`} onClick={() => tools.current?.show(attachments, index)}
              style={{ width: Math.round(Math.max(40, Math.min(84, 46 * shape(image)))) }}
              className="h-[46px] shrink-0 touch-manipulation overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white hover:border-[var(--accent)]">
              <PreviewImage key={image.copyUrl ?? image.imageUrl} image={image} />
            </button>
          ))}
          {grids.map(grid => (
            <button key={gridKey(grid)} type="button" className={`${chip} min-h-9`} onClick={() => tools.current?.search(grid)} title={grid.query}>
              <Pin size={11} /><span className="max-w-36 truncate">{gridName(grid, grids)}</span>
            </button>
          ))}
          {last}
        </SideScroll>
      )}
      <ImageTools {...props} ref={tools} />
    </div>
  );
}

/** The image search and the picture viewer, for a thread or a note */
export function ImageTools({ ref, onSearchClosed, large, ...props }: ToolsProps) {
  const { id, side = false, place = 'thread', onUpdate } = props;
  const { attachments } = props.library ?? empty;
  const [open, setOpen] = useState<{ grid?: ImageGrid }>();
  const [preview, setPreview] = useState<{ images: Attachment[]; index: number; session: number; from?: ImageGrid }>();
  const [saving, setSaving] = useState('');
  const [copying, setCopying] = useState<string[]>([]);
  const [saveError, setSaveError] = useState('');
  const image = preview?.images[preview.index];
  const activeImage = image && (attachments.find(a => a.imageUrl === image.imageUrl) ?? image);

  function show(images: Attachment[], index: number, from?: ImageGrid) {
    setSaveError('');
    setPreview(prev => ({ images, index, from, session: (prev?.session ?? 0) + 1 }));
  }

  useImperativeHandle(ref, () => ({
    // A search that is already open stays as it is, unless a saved one was asked for
    search: grid => setOpen(current => grid ? { grid } : current ?? {}),
    show,
  }), []);

  async function save(key: string, task: () => Promise<void>) {
    if (saving) return;
    setSaveError('');
    setSaving(key);
    try {
      await task();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSaving('');
    }
  }

  // Edits run one at a time, so adding two pictures quickly cannot lose the first.
  const queue = useRef(Promise.resolve());
  function edit(change: (list: Attachment[]) => Attachment[], from?: ImageGrid) {
    const task = queue.current.then(() =>
      onUpdate(id, side, current => ({ ...current, attachments: change(current.attachments) }), from));
    queue.current = task.catch(() => {});
    return task;
  }

  // The link is kept straight away. The copy follows, because it can take a while or be refused.
  async function add(image: Attachment, from?: ImageGrid) {
    const { imageUrl } = image;
    setSaveError('');
    setCopying(list => [...list, imageUrl]);
    try {
      await edit(list => [image, ...list.filter(a => a.imageUrl !== imageUrl)], from);
      if (image.copyUrl) return;
      try {
        const copyUrl = await uploadSearchImage(await compressSearchImage(imageUrl));
        await edit(list => list.map(a => a.imageUrl === imageUrl ? { ...a, copyUrl } : a));
      } catch (err) {
        setSaveError(`Added as a link only, so it may stop working if the website removes it. ${err instanceof Error ? err.message : ''}`);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to add this picture.');
    } finally {
      setCopying(list => list.filter(url => url !== imageUrl));
    }
  }

  function remove(image: Attachment) {
    setSaveError('');
    edit(list => list.filter(a => a.imageUrl !== image.imageUrl))
      .catch(err => setSaveError(err instanceof Error ? err.message : 'Unable to remove this picture.'));
  }

  function details(image: Attachment) {
    const attached = attachments.find(a => a.imageUrl === image.imageUrl);
    const busy = copying.includes(image.imageUrl);
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2.5">
        <div className="min-w-0 flex-[1_1_14rem]">
          <p className="line-clamp-1 text-sm font-semibold" title={image.title}>{image.title}</p>
          {secureUrl(image.link) && <a className="inline-flex min-h-9 max-w-full items-center gap-1 text-[13px] text-[var(--accent)] hover:underline"
            href={image.link} target="_blank" rel="noopener noreferrer">
            <span className="truncate">{image.domain || 'Open the website'}</span><ExternalLink size={12} className="shrink-0" />
          </a>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {attached ? <>
            <span role="status" className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[var(--accent-soft)] px-3 font-semibold text-[var(--accent)]">
              {busy ? <Loader2 className="animate-spin" size={16} /> : <Check size={16} />}
              {busy ? 'Saving a copy…' : `In this ${place}${attached.copyUrl ? '' : ' (link)'}`}
            </span>
            {!busy && !attached.copyUrl && <button type="button" className={`${chip} min-h-11 px-3`} onClick={() => void add(attached)}>
              <Download size={14} /> Save a copy
            </button>}
            {!busy && <LinkButton end={{ kind: 'image', id, url: attached.imageUrl }} className={`${chip} min-h-11 px-3`} />}
            {!busy && <button type="button" className={`${chip} min-h-11 px-3`} onClick={() => remove(attached)}>Remove</button>}
          </> : (
            <button type="button" disabled={busy} onClick={() => void add(image, preview?.from)}
              className="inline-flex min-h-11 touch-manipulation items-center gap-1.5 rounded-xl bg-[#0f766e] px-4 font-semibold text-white hover:bg-[#115e59] disabled:opacity-60">
              <Plus size={16} /> Add to {place}
            </button>
          )}
        </div>
        {/* The viewer would cover what is opened from here */}
        {attached && <LinkedRow end={{ kind: 'image', id, url: attached.imageUrl }} className="w-full" onOpen={() => setPreview(undefined)} />}
      </div>
    );
  }

  return (
    <>
      {open && <ImageBrowser {...props} key={open.grid ? gridKey(open.grid) : 'search'}
        initial={open} close={() => { setOpen(undefined); setSaveError(''); onSearchClosed?.(); }}
        saving={saving} save={save} saveError={saveError} show={show} />}
      {preview && activeImage && (
        <ImageViewer key={preview.session} title={activeImage.title || 'Image preview'}
          close={() => { setPreview(undefined); setSaveError(''); }}
          gallery={preview.images.length > 1 ? {
            index: preview.index, count: preview.images.length,
            select: index => setPreview({ ...preview, index }),
          } : undefined}
          footer={<>{alertMessage(saveError)}{details(activeImage)}</>}>
          {large?.(activeImage) ?? <PreviewImage key={activeImage.copyUrl ?? activeImage.imageUrl} full image={activeImage} />}
        </ImageViewer>
      )}
    </>
  );
}

interface BrowserProps extends Props {
  place?: 'thread' | 'note' | 'whiteboard';
  initial: { grid?: ImageGrid };
  close: () => void;
  saving: string;
  save: (key: string, task: () => Promise<void>) => Promise<void>;
  saveError: string;
  show: ImageToolsHandle['show'];
}

function ImageBrowser({ id, side = false, place = 'thread', excerpt, library = empty, preferences, presence, onUpdate,
  initial, close, saving, save, saveError, show }: BrowserProps) {
  const controller = useRef<AbortController | null>(null);
  const cacheKey = (side ? 'side:' : 'main:') + id;
  const [loadingCache, setLoadingCache] = useState(true);
  const [recent, setRecent] = useState<ImageGrid[]>([]);
  const [result, setResult] = useState(initial.grid);
  const [manualProvider, setManualProvider] = useState<ImageProvider>();
  const [menu, setMenu] = useState(false);
  const [query, setQuery] = useState(initial.grid?.query ?? excerpt.replace(/\s+/g, ' ').trim().slice(0, 160));
  const [floating, setFloating] = useFloatingChoice('search', preferences.imageSearch.searchLayout === 'floating');
  const [searching, setSearching] = useState<ImageProvider>();
  const [error, setError] = useState('');
  const { primary, num } = preferences.imageSearch;
  const { grids } = library;
  const saved = new Map(grids.map(item => [gridKey(item), item]));
  // A synced pin may have been refreshed more recently on another device.
  const available = new Map(saved);
  for (const item of recent) {
    const key = gridKey(item);
    if (!saved.has(key)) available.set(key, item);
  }
  const selected = manualProvider ?? primary;
  const grid = result ?? available.get(gridKey({ query, provider: selected, num: effectiveCount(selected, num) }));
  const activeProvider = searching ?? grid?.provider ?? selected;
  const pinned = grid && saved.has(gridKey(grid));
  const busy = loadingCache || !!searching || !!saving;

  useEffect(() => {
    let live = true;
    void recentGrids(cacheKey).then(list => {
      if (!live || controller.current) return;
      setRecent(list);
    }).catch(() => {}).finally(() => { if (live) setLoadingCache(false); });
    return () => {
      live = false;
      controller.current?.abort();
    };
  }, [cacheKey]);

  function selectGrid(next: ImageGrid) {
    blurActiveInput();
    setQuery(next.query);
    setResult(next);
    setError('');
  }

  async function search({ provider = manualProvider, forceRefresh = false }: {
    provider?: ImageProvider; forceRefresh?: boolean;
  } = {}) {
    blurActiveInput();
    const q = query.trim();
    if (!q || busy || controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setError('');
    try {
      const next = await searchImages(q, preferences, presence, request.signal, setSearching, {
        provider, forceRefresh, grids: available,
      });
      if (request.signal.aborted) return;
      const key = gridKey(next);
      const hit = available.get(key) === next;
      setResult(next);
      if (!hit) {
        setRecent(old => rememberGrid(old, next));
        void cacheGrid(cacheKey, next).catch(() => {});
        if (saved.has(key)) {
          await onUpdate(id, side, current => ({
            ...current, grids: current.grids.map(item => gridKey(item) === key ? next : item),
          }));
        }
      }
    } catch (err) {
      if (!request.signal.aborted) setError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      controller.current = null;
      setSearching(undefined);
    }
  }

  // Only chooses. Nothing is sent, and no credit is spent, until the reader searches.
  function chooseProvider(provider?: ImageProvider) {
    setMenu(false);
    setManualProvider(provider);
    setResult(undefined);
    setError('');
  }

  function togglePin(target: ImageGrid) {
    void save('pin', () => onUpdate(id, side, current => {
      const rest = current.grids.filter(g => gridKey(g) !== gridKey(target));
      return { ...current, grids: pinned ? rest : [target, ...rest] };
    }));
  }

  // Pictures already added to the thread are kept: only the list of results goes.
  function deleteSearch(target: ImageGrid) {
    const key = gridKey(target);
    const isPinned = saved.has(key);
    if (isPinned && !window.confirm(`Delete the search "${target.query}"? It is kept in this ${place}, so it goes from all your devices.`)) return;
    setError('');
    void save('delete', async () => {
      await forgetGrids(cacheKey, target);
      if (isPinned) {
        await onUpdate(id, side, current => ({ ...current, grids: current.grids.filter(g => gridKey(g) !== key) }));
      }
      setRecent(list => list.filter(g => gridKey(g) !== key));
      if (grid && gridKey(grid) === key) setResult(undefined);
    });
  }

  function clearRecent() {
    setMenu(false);
    if (!window.confirm(`Delete the recent image searches of this ${place}? Searches kept in the ${place} and added pictures stay.`)) return;
    setError('');
    void save('delete', async () => {
      await forgetGrids(cacheKey);
      setRecent([]);
      if (grid && !saved.has(gridKey(grid))) setResult(undefined);
    });
  }

  // Keep the same card in view when the panel changes column count.
  const scroller = useRef<HTMLDivElement>(null);
  const anchor = useRef<{ card: HTMLElement; offset: number } | null>(null);
  function toggle() {
    const list = scroller.current;
    const card = list && Array.from(list.children).find(el => el.getBoundingClientRect().bottom > list.getBoundingClientRect().top);
    if (list && card instanceof HTMLElement) anchor.current = { card, offset: card.offsetTop - list.scrollTop };
    setFloating(!floating);
  }
  useLayoutEffect(() => {
    if (scroller.current && anchor.current) {
      scroller.current.scrollTop = anchor.current.card.offsetTop - anchor.current.offset;
    }
    anchor.current = null;
  }, [floating]);

  return (
    <ImageWindow kind="search" owner={place === 'thread' ? 'thread' : 'note'} title="Image search" floating={floating} toggle={toggle}
      close={menu ? () => setMenu(false) : close}>
        <form className="flex shrink-0 items-center gap-1 pt-2.5 pr-1.5 pb-2 pl-3"
          onSubmit={event => { event.preventDefault(); void search(); }}>
          <div className="flex min-w-0 flex-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] focus-within:border-[var(--accent)]">
            <input type="search" aria-label="Image search query" value={query} maxLength={240} disabled={!!searching}
              placeholder="Search for a picture" enterKeyHint="search" onChange={e => {
                setQuery(e.target.value);
                setResult(undefined);
                setError('');
              }}
              className="h-11 min-w-0 flex-1 bg-transparent pl-3.5 text-base outline-none" />
            <button type="submit" aria-label="Search" disabled={busy || !query.trim()}
              className="grid size-11 shrink-0 touch-manipulation place-items-center rounded-xl text-[var(--accent)] disabled:opacity-50">
              {searching ? <Loader2 className="animate-spin" size={19} /> : <Search size={19} />}
            </button>
          </div>
          <button type="button" className={iconButton} aria-label="More options" aria-expanded={menu}
            onClick={() => setMenu(!menu)}><Ellipsis size={20} /></button>
          {!floating && <FullButton panel="images" className="max-[699px]:hidden" />}
          <button type="button" className={iconButton} aria-label="Close image search" onClick={close}><X size={20} /></button>
        </form>
        <div className="relative flex min-h-0 flex-1 flex-col">
          {menu && <>
            <div className="absolute inset-0 z-20" aria-hidden="true" onClick={() => setMenu(false)} />
            <div role="group" aria-label="Image search options"
              className="absolute top-0 right-2 z-30 max-h-full w-72 max-w-[calc(100%-1rem)] overflow-y-auto rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-1.5 shadow-[var(--shadow-popup)]">
              <p className="px-3 pt-1.5 pb-0.5 text-xs text-[var(--text-muted)]">Search with</p>
              {([undefined, 'serper', 'pc_relay'] as const).map(provider => (
                <button key={provider ?? 'auto'} type="button" className={menuItem} disabled={busy}
                  aria-pressed={manualProvider === provider} onClick={() => chooseProvider(provider)}>
                  <span>{provider ? providerName[provider] : 'Automatic'}
                    <small className="block text-xs text-[var(--text-muted)]">
                      {provider === 'serper' ? 'Uses 1 credit per search' : provider ? 'Free, needs your PC on'
                        : `${providerName[primary]} first, as chosen in Settings`}
                    </small>
                  </span>
                  {manualProvider === provider && <Check size={17} className="shrink-0 text-[var(--accent)]" />}
                </button>
              ))}
              <hr className="my-1 border-[var(--border-subtle)]" />
              <button type="button" className={menuItem} disabled={busy || !query.trim()}
                onClick={() => { setMenu(false); void search({ provider: activeProvider, forceRefresh: true }); }}>
                <span>Get fresh results
                  <small className="block text-xs text-[var(--text-muted)]">
                    {activeProvider === 'serper' ? 'Uses 1 Serper credit' : 'Free, uses PC Relay'}
                  </small>
                </span>
              </button>
              {grid && place === 'thread' && <button type="button" className={menuItem} disabled={!!saving} aria-pressed={!!pinned}
                onClick={() => { setMenu(false); togglePin(grid); }}>
                Keep this search in the thread
                {pinned && <Check size={17} className="shrink-0 text-[var(--accent)]" />}
              </button>}
              {recent.some(g => !saved.has(gridKey(g))) && (
                <button type="button" className={menuItem} disabled={busy} onClick={clearRecent}>
                  <span>Delete recent searches
                    <small className="block text-xs text-[var(--text-muted)]">Kept searches and added pictures stay</small>
                  </span>
                </button>
              )}
              <button type="button" className={menuItem} onClick={() => { setMenu(false); toggle(); }}>
                {floating ? 'Put beside the page' : 'Make a movable window'}
              </button>
            </div>
          </>}
          {available.size > 0 && <div className="scrollbar-none flex shrink-0 gap-1.5 overflow-x-auto px-3 pb-2">
            {[...available].map(([key, g]) => (
              <div key={key} className={`flex shrink-0 rounded-full text-[13px] ${grid && gridKey(grid) === key
                ? 'bg-[var(--accent-soft)] font-semibold text-[var(--accent)]' : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)]'}`}>
                <button type="button" disabled={busy} onClick={() => selectGrid(g)} title={g.query}
                  aria-pressed={!!grid && gridKey(grid) === key}
                  className="inline-flex min-h-9 touch-manipulation items-center gap-1 rounded-l-full pl-3">
                  {saved.has(key) && <Pin size={12} />}
                  <span className="max-w-52 truncate">{gridName(g, available.values())}</span>
                </button>
                <button type="button" disabled={busy} onClick={() => deleteSearch(g)} title="Delete this search"
                  aria-label={`Delete the search ${gridName(g, available.values())}`}
                  className="grid size-9 touch-manipulation place-items-center rounded-r-full opacity-70 hover:opacity-100">
                  <X size={14} />
                </button>
              </div>
            ))}
          </div>}
          {alertMessage(error || saveError)}
          {(searching || !grid) && !error && (
            <p role="status" className="px-6 py-10 text-center text-sm text-[var(--text-muted)]">
              {searching ? 'Searching…' : loadingCache ? '' : 'Check the words above, then tap search.'}
            </p>
          )}
          {grid && !searching && (
            <div ref={scroller} key={gridKey(grid)} className="relative flex min-h-0 flex-1 flex-wrap content-start gap-x-2 gap-y-2.5 overflow-y-auto overscroll-contain px-3 pb-11 after:flex-[99_1_0] after:content-['']">
              {grid.images.map((image, index) => {
                const ratio = shape(image);
                return (
                  <button type="button" key={image.imageUrl} onClick={() => show(grid.images, index, grid)} aria-label={`Open ${image.title}`}
                    style={{ flex: `${ratio} 1 ${ratio * 150}px`, maxWidth: ratio * 290 }}
                    className="min-w-0 cursor-zoom-in touch-manipulation rounded-lg text-left">
                    <span style={{ aspectRatio: ratio }}
                      className="relative flex items-center justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-white">
                      <GridPicture image={image} />
                      {library.attachments.some(a => a.imageUrl === image.imageUrl) && (
                        <span className="absolute top-1.5 right-1.5 inline-flex items-center gap-1 rounded-full bg-[#0f766e] px-2 py-0.5 text-xs font-semibold text-white"><Check size={12} /> Added</span>
                      )}
                    </span>
                    <span className="block truncate px-0.5 pt-1 text-xs text-[var(--text-secondary)]">{image.domain}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
    </ImageWindow>
  );
}
