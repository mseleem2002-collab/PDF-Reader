import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Download, ExternalLink, Images, Loader2, Pin, RefreshCw, Search, X } from 'lucide-react';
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
const chip = 'inline-flex shrink-0 items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-medium hover:border-[var(--accent)] disabled:opacity-60';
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

export function ThreadImages(props: Props) {
  const { grids, attachments } = props.library ?? empty;
  const [open, setOpen] = useState<{ image?: Attachment; grid?: ImageGrid }>();
  function show(view: NonNullable<typeof open>) {
    blurActiveInput();
    setOpen(view);
  }
  return (
    <div className="flex min-w-0 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] px-3 py-1 text-[11px] text-[var(--text-secondary)]">
      <button className={chip} type="button" title="Search Google Images" aria-label="Search Google Images" onClick={() => show({})}>
        <Images size={13} className="text-[var(--accent)]" /> Images
      </button>
      {grids.map(grid => (
        <button key={gridKey(grid)} type="button" className={chip} onClick={() => show({ grid })} title={grid.query}>
          <Pin size={11} /><span className="max-w-32 truncate">{grid.query}</span> · {providerName[grid.provider]} {grid.num}
        </button>
      ))}
      {attachments.map(image => (
        <button type="button" key={image.imageUrl} title={image.title} className={chip} onClick={() => show({ image })}>
          <span className="flex h-6 w-7 items-center overflow-hidden rounded"><PreviewImage key={image.copyUrl ?? image.imageUrl} image={image} /></span>
          <span className="max-w-28 truncate">{image.title}</span>
          {image.copyUrl && <Download size={11} />}
        </button>
      ))}
      {open && createPortal(<ImageBrowser {...props} initial={open} close={() => setOpen(undefined)} />, document.body)}
    </div>
  );
}

function ImageBrowser({ id, side = false, excerpt, library = empty, preferences, presence, onUpdate, initial, close }: Props & {
  initial: { image?: Attachment; grid?: ImageGrid }; close: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const cacheKey = (side ? 'side:' : 'main:') + id;
  const [loadingCache, setLoadingCache] = useState(true);
  const [recent, setRecent] = useState<ImageGrid[]>([]);
  const [result, setResult] = useState(initial.grid);
  const [manualProvider, setManualProvider] = useState(initial.grid?.provider);
  const [query, setQuery] = useState(initial.grid?.query ?? excerpt.replace(/\s+/g, ' ').trim().slice(0, 160));
  const [preview, setPreview] = useState(initial.image);
  const [searching, setSearching] = useState<ImageProvider>();
  const [saving, setSaving] = useState('');
  const [error, setError] = useState('');
  const [cached, setCached] = useState(true);
  const { primary, num } = preferences.imageSearch;
  const { grids, attachments } = library;
  const activeImage = preview && (attachments.find(a => a.imageUrl === preview.imageUrl) ?? preview);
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
    const modal = dialog.current!;
    modal.showModal();
    let live = true;
    void recentGrids(cacheKey).then(list => {
      if (!live || controller.current) return;
      setRecent(list);
    }).catch(() => {}).finally(() => { if (live) setLoadingCache(false); });
    return () => {
      live = false;
      controller.current?.abort();
      modal.close();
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

  async function save(key: string, task: () => Promise<void>) {
    if (saving) return;
    setError('');
    setSaving(key);
    try {
      await task();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setSaving('');
    }
  }

  function togglePin(target: ImageGrid) {
    void save('pin', () => onUpdate(id, side, current => {
      const rest = current.grids.filter(g => gridKey(g) !== gridKey(target));
      return { ...current, grids: pinned ? rest : [target, ...rest] };
    }));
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
          {secureUrl(image.link) && <a className="inline-flex min-w-0 items-center gap-1 text-[var(--accent)] hover:underline"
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
    <dialog ref={dialog} aria-label="Google Image Search" onCancel={event => {
      event.preventDefault();
      if (preview) setPreview(undefined);
      else close();
    }} onClick={event => { if (event.target === event.currentTarget) close(); }}
      className="fixed inset-0 m-auto w-[min(960px,96vw)] max-w-none overflow-hidden rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-2xl backdrop:bg-black/60">
      <div className="flex max-h-[88dvh] flex-col text-sm">
        <header className="flex shrink-0 items-center gap-2 px-4 pt-3 pb-2">
          {preview ? <button type="button" className={chip} onClick={() => setPreview(undefined)}><ArrowLeft size={14} /> Back</button>
            : <Images className="text-[var(--accent)]" size={18} />}
          <h2 className="flex-1 font-semibold">{preview ? 'Image preview' : 'Google Image Search'}</h2>
          <button type="button" className="rounded-lg p-2 hover:bg-[var(--bg-subtle)]" aria-label="Close image search" onClick={close}><X size={18} /></button>
        </header>
        {error && <p role="alert" className="mx-4 mb-2 rounded-lg bg-red-500/10 p-2 text-xs text-red-600 dark:text-red-300">{error}</p>}
        {activeImage ? (
          <div className="overflow-y-auto px-4 pb-2">
            <div className="flex h-[57dvh] items-center justify-center rounded-xl bg-[var(--bg-subtle)]">
              <PreviewImage key={activeImage.copyUrl ?? activeImage.imageUrl} full image={activeImage} />
            </div>
            {details(activeImage)}
          </div>
        ) : (
          <>
            <form className="flex shrink-0 flex-wrap items-center gap-2 px-4"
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
            <div className="flex shrink-0 items-center gap-2 px-4 py-3 text-xs text-[var(--text-muted)]" role="status">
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
              <div key={gridKey(grid)} className="grid min-h-0 auto-rows-max grid-cols-2 gap-2 overflow-y-auto overscroll-contain px-3 pb-4 sm:grid-cols-3 lg:grid-cols-4">
                {grid.images.map(image => (
                  <article key={image.imageUrl} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)]">
                    <button type="button" className="flex h-32 w-full shrink-0 cursor-zoom-in items-center justify-center bg-[var(--bg-subtle)] sm:h-40"
                      onClick={() => setPreview(image)} aria-label={`Preview ${image.title}`}>
                      <PreviewImage image={image} />
                    </button>
                    {details(image)}
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </dialog>
  );
}
