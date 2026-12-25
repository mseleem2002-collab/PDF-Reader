import { useSyncExternalStore } from 'react';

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

export function isIPhone(): boolean {
  return typeof navigator !== 'undefined' && /iPhone|iPod/i.test(navigator.userAgent);
}

/** Set on <html> while the on-screen keyboard is open. */
const KEYBOARD_ATTR = 'data-keyboard-open';

/**
 * Publishes the part of the screen the on-screen keyboard leaves visible as `--visible-top` and
 * `--visible-height`. iOS keeps `100dvh` and `inset: 0` at full height behind the keyboard, which
 * would hide the message box.
 */
export function trackVisibleViewport(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const update = () => {
    // While pinch-zoomed the visual viewport is a magnified part of the page, not a keyboard.
    const zoomed = viewport.scale > 1.01;
    const keyboardOpen = !zoomed && window.innerHeight - viewport.height > 120;
    root.toggleAttribute(KEYBOARD_ATTR, keyboardOpen);
    if (keyboardOpen) {
      root.style.setProperty('--visible-top', `${viewport.offsetTop}px`);
      root.style.setProperty('--visible-height', `${viewport.height}px`);
    } else {
      root.style.removeProperty('--visible-top');
      root.style.removeProperty('--visible-height');
    }
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  update();
}

export function blurActiveInput(): void {
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) active.blur();
}

const phoneWidth = typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 699.98px)') : null;

export const useIsPhoneWidth = () =>
  useSyncExternalStore(
    (listener) => {
      phoneWidth?.addEventListener('change', listener);
      return () => phoneWidth?.removeEventListener('change', listener);
    },
    () => phoneWidth?.matches ?? false
  );

/** The chat then slides over the page instead of standing beside it */
export function isNarrowOrPortraitViewport(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.innerWidth < 768) return true;
  // A phone held sideways: too short for a floating window.
  if (window.innerHeight < 500 && detectTouchDevice()) return true;
  return window.innerWidth < 900 && window.innerHeight > window.innerWidth;
}
