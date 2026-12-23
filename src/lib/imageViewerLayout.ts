import { createContext, useState } from 'react';
import type { ImageSearchSettings } from '../types';

// Kept outside message props so changing this setting does not regenerate every answer or diagram.
export const ImageViewerLayout = createContext<ImageSearchSettings['viewerLayout']>('fullscreen');

/**
 * Opens a window the way it was last left on this device. The saved choice is tied to the setting
 * it was made under, so changing Settings always takes effect.
 */
export function useFloatingChoice(kind: 'search' | 'viewer', setting: boolean) {
  const key = 'marginmd.imageWindow.' + kind + '.floating';
  const [floating, setFloating] = useState(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (saved?.setting === setting && typeof saved.floating === 'boolean') return saved.floating as boolean;
    } catch { /* Storage can be unavailable on Safari. */ }
    return setting;
  });
  function choose(next: boolean) {
    setFloating(next);
    try { localStorage.setItem(key, JSON.stringify({ setting, floating: next })); } catch { /* Best effort. */ }
  }
  return [floating, choose] as const;
}
