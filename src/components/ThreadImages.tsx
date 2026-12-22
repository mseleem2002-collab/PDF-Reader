import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ImageWindow } from './ImageWindow';
import { ImageViewer } from './ImageViewer';
import { Download, ExternalLink, Images, Loader2, Pin, RefreshCw, Search } from 'lucide-react';
import type { ImageGrid, ImageLibrary, ImageProvider, PreferencesConfig, RelayPresenceStatus, SearchImage } from '../types';
import { uploadSearchImage } from '../lib/cloudSync';
import { blurActiveInput } from '../lib/device';
import {
  cacheGrid, compressSearchImage, effectiveCount, gridKey, providerName, proxyUrl, recentGrids, rememberGrid,
  searchImages, secureUrl, type UpdateImages,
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

const empty: ImageLibrary = { attachments: [], grids: [] };
const chip = 'inline-flex min-h-8 touch-manipulation shrink-0 items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-medium hover:border-[var(--accent)] disabled:opacity-60';
const action = 'inline-flex items-center justify-center gap-1 rounded-lg bg-[#0f766e] px-3 py-2 font-semibold text-white hover:bg-[#115e59] disabled:opacity-60';

function PreviewImage({ image, full }: { image: Attachment; full?: boolean }) {
  const [index, setIndex] = useState(0);
  const { copyUrl, imageUrl, thumbnailUrl } = image;
  const sources = [...new Set([
    copyUrl, full ? imageUrl : thumbnailUrl, imageUrl,
    secureUrl(imageUrl) ? proxyUrl(imageUrl) : undefined, thumbnailUrl,
  ].filter((url): url is string => Boolean(url?.startsWith('/api/image-resolve?')) || secureUrl(url)))];
  if (!sources[index]) return <span className="p-2 text-xs text-[var(--text-muted)]">Image unavailable · Try the source</span>;
  return <img src={sources[index]} alt={image.title} loading={full ? 'eager' : 'lazy'}
    referrerPolicy="no-referrer" className="h-full w-full object-contain" onError={() => setIndex(i => i + 1)} />;
}

function alertMessage(message: string) {
  return message && <p role="alert" className="mx-3 mt-2 rounded-lg bg-red-500/10 p-2 text-xs text-red-600 dark:text-red-300">{message}</p>;
}

export function ThreadImages(props: Props) {
  const { id, side = false, onUpdate } = props;
  const { grids, attachments } = props.library ?? empty;
  const [open, setOpen] = useState<{ grid?: ImageGrid }>();
  const [preview, setPreview] = useState<{ images: Attachment[]; index: number; session: number }>();
  const [saving, setSaving] = useState('');
  const [saveError, setSaveError] = useState('');
  const image = preview?.images[preview.index];
  const activeImage = image && (attachments.find(a => a.imageUrl === image.imageUrl) ?? image);

  function show(images: Attachment[], index: number) {
    setSaveError('');
    setPreview(prev => ({ images, index, session: (prev?.session ?? 0) + 1 }));
  }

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

  function attach(image: SearchImage, copy: boolean) {
    void save(image.imageUrl, async () => {
      const copyUrl = copy ? await uploadSearchImage(await compressSearchImage(image.imageUrl)) : undefined;
      await onUpdate(id, side, current => {
        const rest = current.attachments.filter(a => a.imageUrl !== image.imageUrl);
        return { ...current, attachments: [{ ...image, copyUrl }, ...rest] };
      });
    });
  }

  function details(image: SearchImage) {
    const attached = attachments.find(a => a.imageUrl === image.imageUrl);
    return (
      <div className="flex flex-auto flex-col gap-1 p-2 text-xs sm:p-2.5">
        <p className="line-clamp-2 font-semibold" title={image.title}>{image.title}</p>
        <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-[var(--text-muted)]">
          {secureUrl(image.link) && <a className="inline-flex min-w-0 min-h-7 items-center gap-1 text-[var(--accent)] hover:underline"
            href={image.link} target="_blank" rel="noopener noreferrer">
            <span className="truncate">{image.domain}</span><ExternalLink size={11} className="shrink-0" />
          </a>}
          {image.width > 0 && image.height > 0 && <span>{image.width} × {image.height}</span>}
        </div>
        <div className="mt-auto flex flex-wrap items-center gap-1 text-[11px] [&_button]:min-h-8">
          <button type="button" className={chip} disabled={!!saving || !!attached} onClick={() => attach(image, false)}>
            {attached ? 'Linked' : '+ Link'}
          </button>
          <button type="button" className={chip} disabled={!!saving || !!attached?.copyUrl} onClick={() => attach(image, true)}>
            {saving === image.imageUrl ? <Loader2 className="animate-spin" size={12} /> : <Download size={12} />}
            {attached?.copyUrl ? 'Saved' : 'Save copy'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-w-0 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] px-3 py-1 text-[11px] text-[var(--text-secondary)]">
      <button className={chip} type="button" title="Search Google Images" aria-label="Search Google Images" onClick={() => setOpen(current => current ?? {})}>
        <Images size={13} className="text-[var(--accent)]" /> Images
      </button>
      {grids.map(grid => (
        <button key={gridKey(grid)} type="button" className={chip} onClick={() => setOpen({ grid })} title={grid.query}>
          <Pin size={11} /><span className="max-w-32 truncate">{grid.query}</span> · {providerName[grid.provider]} {grid.num}
        </button>
      ))}
      {attachments.map(image => (
        <button type="button" key={image.imageUrl} title={image.title} className={chip} onClick={() => show([image], 0)}>
          <span className="flex h-6 w-7 items-center overflow-hidden rounded"><PreviewImage key={image.copyUrl ?? image.imageUrl} image={image} /></span>
          <span className="max-w-28 truncate">{image.title}</span>
          {image.copyUrl && <Download size={11} />}
        </button>
      ))}
      {open && <ImageBrowser {...props} key={open.grid ? gridKey(open.grid) : 'search'}
        initial={open} close={() => { setOpen(undefined); setSaveError(''); }}
        saving={saving} save={save} saveError={saveError} details={details} show={show} />}
      {preview && activeImage && (
        <ImageViewer key={preview.session} title={activeImage.title || 'Image preview'}
          close={() => { setPreview(undefined); setSaveError(''); }}
          gallery={preview.images.length > 1 ? {
            index: preview.index, count: preview.images.length,
            select: index => setPreview({ ...preview, index }),
          } : undefined}
          footer={<>{alertMessage(saveError)}{details(activeImage)}</>}>
          <PreviewImage key={activeImage.copyUrl ?? activeImage.imageUrl} full image={activeImage} />
        </ImageViewer>
      )}
    </div>
  );
}

interface BrowserProps extends Props {
  initial: { grid?: ImageGrid };
  close: () => void;
  saving: string;
  save: (key: string, task: () => Promise<void>) => Promise<void>;
  saveError: string;
  details: (image: SearchImage) => ReactNode;
  show: (images: Attachment[], index: number) => void;
}

function ImageBrowser({ id, side = false, excerpt, library = empty, preferences, presence, onUpdate,
  initial, close, saving, save, saveError, details, show }: BrowserProps) {
  const controller = useRef<AbortController | null>(null);
  const cacheKey = (side ? 'side:' : 'main:') + id;
  const [loadingCache, setLoadingCache] = useState(true);
  const [recent, setRecent] = useState<ImageGrid[]>([]);
  const [result, setResult] = useState(initial.grid);
  const [manualProvider, setManualProvider] = useState(initial.grid?.provider);
  const [query, setQuery] = useState(initial.grid?.query ?? excerpt.replace(/\s+/g, ' ').trim().slice(0, 160));
  const [floating, setFloating] = useState(preferences.imageSearch.searchLayout === 'floating');
  const [searching, setSearching] = useState<ImageProvider>();
  const [error, setError] = useState('');
  const [cached, setCached] = useState(true);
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
    setManualProvider(next.provider);
    setResult(next);
    setCached(true);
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
      setCached(hit);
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

  function switchProvider(provider: ImageProvider) {
    setManualProvider(provider);
    setResult(undefined);
    setCached(true);
    setError('');
    void search({ provider });
  }

  function togglePin(target: ImageGrid) {
    void save('pin', () => onUpdate(id, side, current => {
      const rest = current.grids.filter(g => gridKey(g) !== gridKey(target));
      return { ...current, grids: pinned ? rest : [target, ...rest] };
    }));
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
    <ImageWindow kind="search" title="Google Image Search" floating={floating} toggle={toggle} close={close}>
      {alertMessage(error || saveError)}
      <form className="flex shrink-0 flex-wrap items-center gap-2 px-3 pt-3"
        onSubmit={event => { event.preventDefault(); void search(); }}>
        <div className="flex min-w-0 flex-[1_1_20rem] gap-2">
          <input type="search" aria-label="Image search query" value={query} maxLength={240} disabled={!!searching}
            placeholder="Search a medical concept" onChange={e => {
              setQuery(e.target.value);
              setResult(undefined);
              setCached(true);
              setError('');
            }}
            className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-3 py-2 text-base outline-[var(--accent)]" />
          <button type="submit" className={action} disabled={busy || !query.trim()}>
            <Search size={16} /> Search
          </button>
        </div>
        <div className="flex grow items-center justify-between gap-2 text-xs sm:grow-0">
          <div role="group" aria-label="Image search provider"
            className="flex rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-0.5">
            {(['pc_relay', 'serper'] as const).map(provider => (
              <button type="button" key={provider} aria-pressed={activeProvider === provider}
                onClick={() => switchProvider(provider)} disabled={busy}
                className="min-h-10 touch-manipulation rounded-lg px-3 font-semibold text-[var(--text-secondary)] aria-pressed:bg-[#0f766e] aria-pressed:text-white disabled:opacity-70">
                {providerName[provider]}
              </button>
            ))}
          </div>
          <button type="button" className={`${chip} min-h-10 touch-manipulation`}
            disabled={busy || !query.trim()} title={`Fetch fresh results from ${providerName[activeProvider]}`}
            onClick={() => void search({ provider: activeProvider, forceRefresh: true })}>
            {searching ? <Loader2 className="animate-spin" size={14} /> : <RefreshCw size={14} />} Refresh
          </button>
        </div>
      </form>
      {available.size > (grid ? 1 : 0) && <div className="flex shrink-0 gap-1.5 overflow-x-auto px-4 pt-2 text-xs">
        {[...available].map(([key, g]) => (
          <button type="button" className={chip} key={key} disabled={busy} onClick={() => selectGrid(g)}>
            {saved.has(key) && <Pin size={12} />}<span className="max-w-40 truncate">{g.query}</span>
            · {providerName[g.provider]} {g.num}
          </button>
        ))}
      </div>}
      <div className="flex shrink-0 items-center gap-2 px-4 py-2 text-xs text-[var(--text-muted)]" role="status">
        {searching ? `Searching with ${providerName[searching]}…` : grid ? (
          <>
            <span className="min-w-0 flex-1 truncate" title={grid.query}>
              {providerName[grid.provider]}{cached && ' · Cached'} · {grid.images.length} for “{grid.query}”
            </span>
            <button type="button" className={chip} disabled={!!saving} onClick={() => togglePin(grid)}>
              <Pin size={12} />{pinned ? 'Unpin' : 'Pin grid'}
            </button>
          </>
        ) : `${providerName[activeProvider]} · Up to ${effectiveCount(activeProvider, num)} images. Edit your query before searching.`}
      </div>
      {grid && !searching && (
        <div ref={scroller} key={gridKey(grid)} className="relative grid min-h-0 auto-rows-max grid-cols-[repeat(auto-fill,minmax(min(100%,max(145px,23%)),1fr))] gap-2 overflow-y-auto overscroll-contain px-3 pb-11">
          {grid.images.map((image, index) => (
            <article key={image.imageUrl} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)]">
              <button type="button" className="flex h-32 w-full shrink-0 cursor-zoom-in items-center justify-center bg-[var(--bg-subtle)]"
                onClick={() => show(grid.images, index)} aria-label={`Preview ${image.title}`}>
                <PreviewImage image={image} />
              </button>
              {details(image)}
            </article>
          ))}
        </div>
      )}
    </ImageWindow>
  );
}
