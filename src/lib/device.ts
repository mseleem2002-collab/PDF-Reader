/**
 * Reliably detects touch / iPadOS / iOS devices where native browser selection callouts
 * ("Copy | Look Up | Translate") appear above selected text and would cover floating popovers.
 */
export function detectTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  const coarsePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  const iosUa = /iPad|iPhone|iPod/i.test(ua);
  const ipadDesktopUa =
    typeof navigator !== 'undefined' &&
    navigator.platform === 'MacIntel' &&
    navigator.maxTouchPoints > 1;
  return 'ontouchstart' in window || navigator.maxTouchPoints > 0 || coarsePointer || iosUa || ipadDesktopUa;
}

export function blurActiveInput(): void {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) active.blur();
}
