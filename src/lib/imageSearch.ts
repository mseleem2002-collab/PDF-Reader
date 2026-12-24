import { openDB } from 'idb';
import type { ImageGrid, ImageLibrary, ImageProvider, PreferencesConfig, RelayPresenceStatus, SearchImage } from '../types';
import { executePcRelayJob } from './pcRelay';
import { getSignInHeader } from './supabase';

export type UpdateImages = (
  id: string, side: boolean, edit: (current: ImageLibrary) => ImageLibrary,
  /** The search an added picture was found with */
  from?: ImageGrid
) => Promise<void>;

export const providerName = { serper: 'Serper', pc_relay: 'PC Relay' };
export function effectiveCount(provider: ImageProvider, num: ImageGrid['num']) {
  return provider === 'serper' ? 10 : num;
}

// New grids record the effective request size, even if fewer results were available.
// Keep old pinned grids (including 8 and 12) readable under their original counts.
export function gridKey({ provider, num, query }: Omit<ImageGrid, 'images'>) {
  return `${provider}:${num}:${query.trim().replace(/\s+/g, ' ').toLowerCase()}`;
}

export function rememberGrid(recent: ImageGrid[], grid: ImageGrid) {
  const key = gridKey(grid);
  return [grid, ...recent.filter(item => gridKey(item) !== key)].slice(0, 12);
}

export const proxyUrl = (url: string) => '/api/image-resolve?url=' + encodeURIComponent(url);

// Some sites report no size. Extreme shapes are limited so that every picture stays tappable.
export function shape({ width, height }: SearchImage) {
  return width > 0 && height > 0 ? Math.min(3.2, Math.max(0.65, width / height)) : 4 / 3;
}

// Recent searches are local and disposable. Pinning stores the same URL-only grid in the thread.
async function cache() {
  return openDB('marginmd-image-search', 1, {
    upgrade(db) { db.createObjectStore('recent'); },
  });
}

export async function recentGrids(key: string): Promise<ImageGrid[]> {
  const db = await cache();
  try {
    return (await db.get('recent', key)) ?? [];
  } finally {
    db.close();
  }
}

export async function cacheGrid(key: string, grid: ImageGrid) {
  const db = await cache();
  try {
    const tx = db.transaction('recent', 'readwrite');
    const old: ImageGrid[] = (await tx.store.get(key)) ?? [];
    await tx.store.put(rememberGrid(old, grid), key);
    await tx.done;
  } finally {
    db.close();
  }
}

/** Forgets one recent search of this thread, or all of them when no search is given. */
export async function forgetGrids(key: string, grid?: ImageGrid) {
  const db = await cache();
  try {
    const tx = db.transaction('recent', 'readwrite');
    const old: ImageGrid[] = (await tx.store.get(key)) ?? [];
    const kept = grid ? old.filter(item => gridKey(item) !== gridKey(grid)) : [];
    if (kept.length) await tx.store.put(kept, key);
    else await tx.store.delete(key);
    await tx.done;
  } finally {
    db.close();
  }
}

async function serper(query: string, num: number, signal: AbortSignal) {
  const signIn = await getSignInHeader();
  if (!signIn) throw new Error('Sign in to MarginMD to search with Serper.');
  const response = await fetch('/api/image-search', {
    method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', ...signIn },
    body: JSON.stringify({ query, num }), signal,
  });
  const data = await response.json().catch(() => null);
  if (data?.code === 'MISSING_KEY') throw new Error('The Serper proxy is not configured.');
  if (data?.code === 'SIGN_IN_REQUIRED') throw new Error('Your sign-in has expired. Sign in to MarginMD again to search with Serper.');
  if (data?.code === 'QUOTA_EXCEEDED') throw new Error('Serper credits or rate limit exceeded.');
  if (!response.ok || !data) throw new Error('The Serper proxy is unavailable.');
  return data;
}

export function secureUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 4096) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && !u.username && !u.password;
  } catch {
    return false;
  }
}

export async function searchImages(
  query: string, prefs: PreferencesConfig, presence: RelayPresenceStatus, signal: AbortSignal,
  onProvider: (provider: ImageProvider) => void,
  options: {
    provider?: ImageProvider;
    forceRefresh?: boolean;
    grids?: ReadonlyMap<string, ImageGrid>;
  } = {}
): Promise<ImageGrid> {
  const { primary, autoFallback } = prefs.imageSearch;
  const providers = [options.provider ?? primary];
  // An explicit provider selection or refresh must never spend credits on another provider.
  if (!options.provider && !options.forceRefresh && autoFallback) {
    providers.push(primary === 'serper' ? 'pc_relay' : 'serper');
  }
  const errors: string[] = [];
  for (const provider of providers) {
    signal.throwIfAborted();
    const num = effectiveCount(provider, prefs.imageSearch.num);
    if (!options.forceRefresh) {
      const key = gridKey({ provider, query, num });
      const cached = options.grids?.get(key);
      if (cached) return cached;
    }
    onProvider(provider);
    try {
      let data;
      if (provider === 'serper') {
        data = await serper(query, num, AbortSignal.any([signal, AbortSignal.timeout(16000)]));
      } else {
        if (!prefs.pcRelay.enabled) throw new Error('Enable PC Relay in Settings to search on your PC.');
        if (presence === 'offline') throw new Error('PC Relay is offline. Check the extension on your PC.');
        const result = await executePcRelayJob({
          prompt: query, imageSearch: { num }, relaySettings: prefs.pcRelay, presenceStatus: presence,
          signal: AbortSignal.any([signal, AbortSignal.timeout(35000)]),
        });
        data = JSON.parse(result.text);
      }
      const images = Array.isArray(data?.images) && data.images.filter((img: SearchImage) =>
        secureUrl(img?.imageUrl) && secureUrl(img.thumbnailUrl) && secureUrl(img.link) &&
        typeof img.title === 'string' && typeof img.domain === 'string').slice(0, num);
      if (!images?.length) throw new Error('No images found. Try a shorter query.');
      return { query, num, provider, images };
    } catch (err) {
      signal.throwIfAborted();
      const detail = err instanceof Error ? err.message : 'Search unavailable.';
      const name = providerName[provider];
      errors.push(detail.includes(name) ? detail : `${name} · ${detail}`);
    }
  }
  throw new Error(errors.join(' '));
}

async function loadImage(url: string) {
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(16000),
  });
  if (!response.ok || !response.headers.get('content-type')?.startsWith('image/') ||
      Number(response.headers.get('content-length')) > 10 * 1024 * 1024) throw new Error();
  const blob = await response.blob();
  if (blob.size > 10 * 1024 * 1024) throw new Error();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = objectUrl;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function compressSearchImage(url: string): Promise<Blob> {
  if (!secureUrl(url)) throw new Error('Invalid image URL.');
  const image = await loadImage(url).catch(() => loadImage(proxyUrl(url))).catch(() => {
    throw new Error('The website did not allow the full picture to be downloaded.');
  });
  const canvas = document.createElement('canvas');
  // Safari cannot encode WebP and silently returns PNG, so it gets JPEG instead.
  let type = 'image/webp';
  const edge = Math.max(image.naturalWidth, image.naturalHeight);
  for (const max of [1200, 960, 740, 540, 360]) {
    const scale = Math.min(1, max / edge);
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    // JPEG has no transparency, which would otherwise turn black.
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.72, 0.58]) {
      const encode = () => new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, quality));
      let blob = await encode();
      if (blob && blob.type !== type) {
        type = 'image/jpeg';
        blob = await encode();
      }
      if (!blob || blob.type !== type) throw new Error('This browser could not prepare the copy.');
      if (blob.size <= 100 * 1024) return blob;
    }
  }
  throw new Error('The picture could not be made small enough to save.');
}
