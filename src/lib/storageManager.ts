import type { HighlightExtraArea, HighlightThread, StoredImageRecord } from '../types';
import {
  getCloudStorageEstimate,
  pushThreadToCloud,
  uploadBoxCropToCloud,
} from './cloudSync';
import {
  clearAllStoredImages,
  deleteStoredImage,
  getAllStoredImages,
  getAllThreads,
  getStoredImage,
  listSavedPdfs,
  saveAllThreads,
  saveStoredImage,
} from './db';
import {
  clearCompletedBridgeJobs,
  getBridgeJobsStorageStats,
} from './pcRelay';
import { blobToDataUrl, dataUrlToBlob } from './pdf';
import {
  getActiveMessageVersion,
  getMessageVersions,
  materializeMessageActiveVersion,
} from './smartRouter';

const objectUrlCache = new Map<string, string>();

export function revokeCachedImageObjectUrls(): void {
  for (const url of objectUrlCache.values()) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }
  objectUrlCache.clear();
}

/**
 * Persists a compressed Box crop (`<= 1024px` longest edge, WebP/JPEG 0.78) as a binary `Blob`
 * inside IndexedDB `images` store and best-effort uploads it to Supabase Storage, returning
 * lightweight references so base64 never bloats database JSON rows.
 */
export async function offloadBoxCropImage(params: {
  threadId: string;
  areaId?: string;
  pdfFingerprint: string;
  cropDataUrl: string;
}): Promise<{
  cropImageId: string | null;
  cropImageUrl: string | null;
  fallbackInlineDataUrl: string | null;
}> {
  const converted = dataUrlToBlob(params.cropDataUrl);
  if (!converted) {
    return {
      cropImageId: null,
      cropImageUrl: null,
      fallbackInlineDataUrl: params.cropDataUrl,
    };
  }

  const now = Date.now();
  const storageId = params.areaId ? `${params.threadId}_${params.areaId}` : params.threadId;
  const imageId = `crop_${storageId}`;
  const record: StoredImageRecord = {
    id: imageId,
    pdfFingerprint: params.pdfFingerprint,
    threadId: params.threadId,
    mimeType: converted.mimeType,
    sizeBytes: converted.blob.size,
    blob: converted.blob,
    remoteUrl: null,
    storagePath: null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await saveStoredImage(record);
    // Warm in-memory object URL cache for immediate zero-flicker display
    const prevObj = objectUrlCache.get(imageId);
    if (prevObj) URL.revokeObjectURL(prevObj);
    objectUrlCache.set(imageId, URL.createObjectURL(converted.blob));
  } catch {
    return {
      cropImageId: null,
      cropImageUrl: null,
      fallbackInlineDataUrl: params.cropDataUrl,
    };
  }

  // Best-effort cloud offload to Supabase Storage
  let remoteUrl: string | null = null;
  try {
    const uploaded = await uploadBoxCropToCloud({
      threadId: params.threadId,
      storageId,
      blob: converted.blob,
      mimeType: converted.mimeType,
    });
    if (uploaded) {
      remoteUrl = uploaded.publicUrl;
      await saveStoredImage({
        ...record,
        remoteUrl: uploaded.publicUrl,
        storagePath: uploaded.storagePath,
        updatedAt: Date.now(),
      });
    }
  } catch {
    // Offline or not signed in: local binary Blob remains authoritative
  }

  return {
    cropImageId: imageId,
    cropImageUrl: remoteUrl,
    fallbackInlineDataUrl: null,
  };
}

/**
 * Resolves a displayable URL (`blob:`, `https://`, or legacy `data:`) for a Box thread's crop image.
 */
export async function resolveThreadCropDisplayUrl(
  thread: Pick<HighlightThread, 'cropDataUrl' | 'cropImageId' | 'cropImageUrl'>
): Promise<string | null> {
  if (thread.cropImageId) {
    const cached = objectUrlCache.get(thread.cropImageId);
    if (cached) return cached;
    const rec = await getStoredImage(thread.cropImageId);
    if (rec?.blob) {
      const objUrl = URL.createObjectURL(rec.blob);
      objectUrlCache.set(thread.cropImageId, objUrl);
      return objUrl;
    }
  }
  if (thread.cropImageUrl) {
    return thread.cropImageUrl;
  }
  if (thread.cropDataUrl) {
    return thread.cropDataUrl;
  }
  return null;
}

/**
 * Resolves a displayable URL for an appended box area crop.
 */
export async function resolveExtraAreaCropDisplayUrl(
  area: Pick<HighlightExtraArea, 'cropImageId' | 'cropImageUrl' | 'imageDataUrl'>
): Promise<string | null> {
  return resolveThreadCropDisplayUrl({
    cropImageId: area.cropImageId ?? null,
    cropImageUrl: area.cropImageUrl ?? null,
    cropDataUrl: area.imageDataUrl ?? null,
  });
}

export async function removeLocalStoredCropImage(cropImageId?: string | null): Promise<void> {
  if (!cropImageId) return;
  const cached = objectUrlCache.get(cropImageId);
  if (cached) {
    try {
      URL.revokeObjectURL(cached);
    } catch {
      // ignore
    }
    objectUrlCache.delete(cropImageId);
  }
  try {
    await deleteStoredImage(cropImageId);
  } catch {
    // ignore
  }
}

/**
 * Resolves a transient `data:` URL ONLY at Direct API / Vision OCR inference time
 * without persisting base64 strings inside thread JSON rows.
 */
export async function resolveThreadCropDataUrlForApi(
  thread: Pick<HighlightThread, 'cropDataUrl' | 'cropImageId' | 'cropImageUrl'>
): Promise<string | null> {
  if (thread.cropDataUrl && thread.cropDataUrl.startsWith('data:')) {
    return thread.cropDataUrl;
  }
  if (thread.cropImageId) {
    const rec = await getStoredImage(thread.cropImageId);
    if (rec?.blob) {
      try {
        return await blobToDataUrl(rec.blob);
      } catch {
        // fall through to remote URL
      }
    }
  }
  if (thread.cropImageUrl) {
    try {
      const res = await fetch(thread.cropImageUrl);
      if (res.ok) {
        const blob = await res.blob();
        return await blobToDataUrl(blob);
      }
    } catch {
      // ignore network error
    }
  }
  return null;
}

/**
 * Resolves transient `data:` URLs for any appended `box` areas on a thread at Direct API inference time.
 */
export async function resolveExtraAreaCropDataUrlsForApi(
  thread: Pick<HighlightThread, 'extraAreas'>
): Promise<Array<{ label: string; dataUrl: string }>> {
  const areas = Array.isArray(thread.extraAreas) ? thread.extraAreas : [];
  const boxAreas = areas.filter(
    (a) => a.kind === 'box' && Boolean(a.cropImageId || a.cropImageUrl || a.imageDataUrl)
  );
  if (boxAreas.length === 0) return [];
  const resolved = await Promise.all(
    boxAreas.map(async (area, idx) => {
      const dataUrl = await resolveThreadCropDataUrlForApi({
        cropImageId: area.cropImageId ?? null,
        cropImageUrl: area.cropImageUrl ?? null,
        cropDataUrl: area.imageDataUrl ?? null,
      });
      if (!dataUrl || !dataUrl.startsWith('data:')) return null;
      return {
        label: `Image — Appended boxed area ${idx + 1} (Page ${area.page}):`,
        dataUrl,
      };
    })
  );
  return resolved.filter((item): item is { label: string; dataUrl: string } => Boolean(item));
}

export function threadHasBoxCropImage(
  thread: Pick<HighlightThread, 'cropDataUrl' | 'cropImageId' | 'cropImageUrl'>
): boolean {
  return Boolean(thread.cropImageId || thread.cropImageUrl || thread.cropDataUrl);
}

export function threadHasAnyBoxCropImage(
  thread: Pick<HighlightThread, 'cropDataUrl' | 'cropImageId' | 'cropImageUrl' | 'extraAreas'>
): boolean {
  if (threadHasBoxCropImage(thread)) return true;
  if (!Array.isArray(thread.extraAreas)) return false;
  return thread.extraAreas.some(
    (a) => a.kind === 'box' && Boolean(a.cropImageId || a.cropImageUrl || a.imageDataUrl)
  );
}

export interface StorageBreakdown {
  browserUsageBytes: number | null;
  browserQuotaBytes: number | null;
  pdfs: {
    count: number;
    bytes: number;
  };
  images: {
    localBlobCount: number;
    localBlobBytes: number;
    legacyInlineCount: number;
    legacyInlineBytes: number;
    cloudUrlCount: number;
    totalLocalBytes: number;
  };
  messages: {
    threadCount: number;
    messageCount: number;
    estimatedBytes: number;
  };
  extraVersions: {
    count: number;
    affectedMessages: number;
    estimatedBytes: number;
  };
  relayJobs: {
    available: boolean;
    totalRows: number;
    completedRows: number;
    estimatedBytes: number;
  };
  cloud: {
    signedIn: boolean;
    threadRows: number;
    pdfRows: number;
    pdfBytes: number;
    cropImageCount: number;
  };
}

function estimateUtf8Bytes(val: unknown): number {
  try {
    return new Blob([JSON.stringify(val)]).size;
  } catch {
    return 0;
  }
}

export function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '—';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Computes live local storage estimate (`navigator.storage.estimate()`) plus detailed breakdown
 * across PDFs, Images, Messages, Extra Saved Versions, Relay Jobs, and Supabase cloud estimates.
 */
export async function computeStorageBreakdown(pairingToken: string): Promise<StorageBreakdown> {
  let browserUsageBytes: number | null = null;
  let browserQuotaBytes: number | null = null;
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      const est = await navigator.storage.estimate();
      browserUsageBytes = typeof est.usage === 'number' ? est.usage : null;
      browserQuotaBytes = typeof est.quota === 'number' ? est.quota : null;
    }
  } catch {
    // ignore unsupported environments
  }

  const [pdfs, threads, localImages, relayJobs, cloud] = await Promise.all([
    listSavedPdfs(),
    getAllThreads(),
    getAllStoredImages(),
    getBridgeJobsStorageStats(pairingToken),
    getCloudStorageEstimate(),
  ]);

  const pdfBytes = pdfs.reduce((sum, p) => sum + Math.max(0, p.size || 0), 0);
  const localBlobBytes = localImages.reduce(
    (sum, img) => sum + (img.sizeBytes || img.blob?.size || 0),
    0
  );

  let legacyInlineCount = 0;
  let legacyInlineBytes = 0;
  let cloudUrlCount = 0;
  let messageCount = 0;
  let messagesBytes = 0;
  let extraVersionCount = 0;
  let extraVersionAffectedMsgs = 0;
  let extraVersionBytes = 0;

  for (const t of threads) {
    if (t.cropImageUrl) cloudUrlCount++;
    if (t.cropDataUrl && t.cropDataUrl.startsWith('data:')) {
      legacyInlineCount++;
      legacyInlineBytes += t.cropDataUrl.length;
    }
    for (const m of t.messages) {
      messageCount++;
      messagesBytes += estimateUtf8Bytes(m);
      if (m.role === 'model' && Array.isArray(m.versions) && m.versions.length > 1) {
        const active = getActiveMessageVersion(m);
        const nonActive = m.versions.filter((v) => v.id !== active.id);
        if (nonActive.length > 0) {
          extraVersionAffectedMsgs++;
          extraVersionCount += nonActive.length;
          extraVersionBytes += estimateUtf8Bytes(nonActive);
        }
      }
    }
  }

  return {
    browserUsageBytes,
    browserQuotaBytes,
    pdfs: {
      count: pdfs.length,
      bytes: pdfBytes,
    },
    images: {
      localBlobCount: localImages.length,
      localBlobBytes,
      legacyInlineCount,
      legacyInlineBytes,
      cloudUrlCount,
      totalLocalBytes: localBlobBytes + legacyInlineBytes,
    },
    messages: {
      threadCount: threads.length,
      messageCount,
      estimatedBytes: Math.max(0, messagesBytes - extraVersionBytes),
    },
    extraVersions: {
      count: extraVersionCount,
      affectedMessages: extraVersionAffectedMsgs,
      estimatedBytes: extraVersionBytes,
    },
    relayJobs,
    cloud,
  };
}

/**
 * Prunes all non-active versions across every assistant message in IndexedDB,
 * keeping ONLY the active version on each message, and syncs updated threads to cloud.
 */
export async function pruneAllNonActiveMessageVersions(): Promise<{
  prunedVersions: number;
  affectedMessages: number;
  updatedThreads: HighlightThread[];
}> {
  const threads = await getAllThreads();
  const modified: HighlightThread[] = [];
  let prunedVersions = 0;
  let affectedMessages = 0;

  for (const t of threads) {
    let threadChanged = false;
    const nextMessages = t.messages.map((m) => {
      if (m.role !== 'model') return m;
      const versions = getMessageVersions(m);
      if (versions.length <= 1) return m;
      const active = getActiveMessageVersion(m);
      prunedVersions += versions.length - 1;
      affectedMessages++;
      threadChanged = true;
      return materializeMessageActiveVersion(m, [active], 0);
    });
    if (threadChanged) {
      modified.push({
        ...t,
        updatedAt: Date.now(),
        messages: nextMessages,
      });
    }
  }

  if (modified.length > 0) {
    await saveAllThreads(modified);
    for (const t of modified) {
      void pushThreadToCloud(t);
    }
  }

  return { prunedVersions, affectedMessages, updatedThreads: modified };
}

/**
 * Clears local cached image Blobs from IndexedDB while keeping every cloud `cropImageUrl` intact.
 * For any thread that has a cloud URL and a legacy inline `cropDataUrl`, also strips the redundant inline copy.
 */
export async function clearLocalCachedImages(options?: {
  onlyCloudBacked?: boolean;
}): Promise<{ removedBlobs: number; bytesFreed: number; preservedLocalOnly: number }> {
  const [images, threads] = await Promise.all([getAllStoredImages(), getAllThreads()]);
  const cloudBackedThreadIds = new Set(
    threads.filter((t) => Boolean(t.cropImageUrl)).map((t) => t.id)
  );

  let removedBlobs = 0;
  let bytesFreed = 0;
  let preservedLocalOnly = 0;

  if (options?.onlyCloudBacked) {
    for (const img of images) {
      if (img.remoteUrl || cloudBackedThreadIds.has(img.threadId)) {
        await deleteStoredImage(img.id);
        const cached = objectUrlCache.get(img.id);
        if (cached) {
          URL.revokeObjectURL(cached);
          objectUrlCache.delete(img.id);
        }
        removedBlobs++;
        bytesFreed += img.sizeBytes || img.blob?.size || 0;
      } else {
        preservedLocalOnly++;
      }
    }
  } else {
    for (const img of images) {
      bytesFreed += img.sizeBytes || img.blob?.size || 0;
      removedBlobs++;
    }
    revokeCachedImageObjectUrls();
    await clearAllStoredImages();
  }

  // Strip redundant legacy inline `cropDataUrl` on threads that already have a cloud URL
  const updatedThreads: HighlightThread[] = [];
  for (const t of threads) {
    if (t.cropImageUrl && t.cropDataUrl) {
      bytesFreed += t.cropDataUrl.length;
      updatedThreads.push({ ...t, cropDataUrl: null, updatedAt: Date.now() });
    }
  }
  if (updatedThreads.length > 0) {
    await saveAllThreads(updatedThreads);
  }

  return { removedBlobs, bytesFreed, preservedLocalOnly };
}

export async function clearCompletedRelayJobsAction(pairingToken: string): Promise<number> {
  return clearCompletedBridgeJobs(pairingToken);
}
