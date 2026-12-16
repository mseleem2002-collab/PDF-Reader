import { useEffect, useState } from 'react';
import type { HighlightThread } from '../types';
import { resolveThreadCropDisplayUrl } from './storageManager';

/** Resolves a displayable Box-crop URL (IndexedDB Blob, cloud URL, or legacy data URL). */
export function useThreadCropUrl(
  thread: Pick<HighlightThread, 'id' | 'cropDataUrl' | 'cropImageId' | 'cropImageUrl'>
): string | null {
  const { cropDataUrl, cropImageId, cropImageUrl } = thread;
  const [url, setUrl] = useState<string | null>(cropDataUrl ?? null);
  useEffect(() => {
    let cancelled = false;
    void resolveThreadCropDisplayUrl({ cropDataUrl, cropImageId, cropImageUrl }).then((u) => {
      if (!cancelled) setUrl(u);
    });
    return () => {
      cancelled = true;
    };
  }, [cropDataUrl, cropImageId, cropImageUrl]);
  return url;
}
