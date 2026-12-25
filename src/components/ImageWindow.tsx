import { useScreenSign } from '../lib/screenSigns';
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { GripHorizontal, Maximize2, PictureInPicture2, X } from 'lucide-react';
import { blurActiveInput } from '../lib/device';
import { fullPanel, setFullPanel, useFullPanel, useTakesOverFull } from '../lib/fullPanel';

type Kind = 'search' | 'viewer';
type Rect = { x: number; y: number; width: number; height: number };
type Drag = { id: number; x: number; y: number; rect: Rect; latest: Rect; resize: boolean; bounds: ReturnType<typeof viewport> };
const DOCK_KEY = 'marginmd.imageDock.width';
const storageKey = (kind: Kind) => 'marginmd.imageWindow.' + kind;
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function viewport() {
  const vv = window.visualViewport;
  const width = vv?.width ?? window.innerWidth;
  const height = vv?.height ?? window.innerHeight;
  const x = vv?.offsetLeft ?? 0, y = vv?.offsetTop ?? 0;
  const styles = getComputedStyle(document.documentElement);
  const gap = (edge: string) => Math.max(8, parseFloat(styles.getPropertyValue('--safe-' + edge)) || 0);
  return {
    x: x + gap('left'), y: y + gap('top'),
    right: x + width - gap('right'), bottom: y + height - gap('bottom'),
  };
}

function fit(rect: Rect, v = viewport(), resize = false): Rect {
  const width = clamp(rect.width, 328, v.right - (resize ? rect.x : v.x));
  const height = clamp(rect.height, 360, v.bottom - (resize ? rect.y : v.y));
  return { width, height, x: clamp(rect.x, v.x, v.right - width), y: clamp(rect.y, v.y, v.bottom - height) };
}

function savedDockWidth() {
  try {
    return Number(localStorage.getItem(DOCK_KEY)) || undefined;
  } catch {
    return undefined;
  }
}

function initialRect(kind: Kind) {
  try {
    const r = JSON.parse(localStorage.getItem(storageKey(kind)) || 'null');
    if (r && [r.x, r.y, r.width, r.height].every(Number.isFinite)) return fit(r);
  } catch { /* Storage can be unavailable on Safari. */ }
  const v = viewport();
  const width = clamp((v.right - v.x - 12) / 2, 344, 600);
  const height = Math.min(660, (v.bottom - v.y) * 0.82);
  return fit({ width, height, x: kind === 'search' ? v.x : v.right - width, y: (v.y + v.bottom - height) / 2 }, v);
}

const FLOATING_Z_INACTIVE = 41;
const FLOATING_Z_ACTIVE = 42;

function raise(panel: HTMLElement) {
  const windows = Array.from(document.querySelectorAll<HTMLElement>('[data-image-window]'));
  for (const win of windows) {
    win.style.zIndex = win === panel ? String(FLOATING_Z_ACTIVE) : String(FLOATING_Z_INACTIVE);
  }
  panel.style.zIndex = String(FLOATING_Z_ACTIVE);
}

interface Props {
  kind: Kind;
  /** Whose search it is. A note's own search takes the note's column. */
  owner?: 'thread' | 'note';
  title: string;
  floating: boolean;
  toggle: () => void;
  close: () => void;
  children: ReactNode;
}

// Search takes its own column beside the page (the whole screen on a phone) or floats, and keeps
// the same DOM when switching so its scroll position survives.
// Only a fullscreen viewer enters the browser's modal top layer.
export function ImageWindow({ kind, owner, title, floating, toggle, close, children }: Props) {
  const [rect, setRect] = useState(() => initialRect(kind));
  const [dockWidth, setDockWidth] = useState(savedDockWidth);
  const preferred = useRef(rect);
  const panel = useRef<HTMLElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const drag = useRef<Drag | null>(null);
  useTakesOverFull('images', kind === 'search' && !floating);
  const isFull = useFullPanel() === 'images' && kind === 'search' && !floating;
  const fullscreen = kind === 'viewer' && !floating;
  useScreenSign('floating-images', floating);
  useScreenSign('dock', !floating && !fullscreen);
  useScreenSign('note-search', owner === 'note' && kind === 'search' && !floating);

  useLayoutEffect(() => {
    blurActiveInput();
    const dialog = modal.current;
    if (dialog) {
      dialog.showModal();
      return () => dialog.close();
    }
    if (floating) raise(panel.current!);
    else panel.current!.style.zIndex = '';
    // Also while docked, so the window fits the screen if it is floated after rotating.
    const reclamp = () => {
      drag.current = null;
      const bounds = viewport();
      // A temporary on-screen keyboard should not permanently shrink the window.
      setRect(fit(preferred.current, bounds));
    };
    window.addEventListener('resize', reclamp);
    window.addEventListener('orientationchange', reclamp);
    window.visualViewport?.addEventListener('resize', reclamp);
    window.visualViewport?.addEventListener('scroll', reclamp);
    return () => {
      drag.current = null;
      window.removeEventListener('resize', reclamp);
      window.removeEventListener('orientationchange', reclamp);
      window.visualViewport?.removeEventListener('resize', reclamp);
      window.visualViewport?.removeEventListener('scroll', reclamp);
    };
  }, [kind, floating]);

  useLayoutEffect(() => {
    if (fullscreen) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog:modal, [data-app-modal]')) return;
      const windows = Array.from(document.querySelectorAll<HTMLElement>('[data-image-window]'));
      if (windows.some(w => Number(w.style.zIndex) > Number(panel.current?.style.zIndex))) return;
      if (floating && event.target instanceof HTMLElement && event.target.matches('input, textarea, [contenteditable]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (kind === 'search' && !floating && fullPanel() === 'images') setFullPanel(null);
      else close();
    };
    window.addEventListener('keydown', dismiss, true);
    return () => window.removeEventListener('keydown', dismiss, true);
  }, [close, floating, fullscreen, kind]);

  function start(event: PointerEvent<HTMLElement>, resize: boolean) {
    if (!floating || drag.current || event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, rect, latest: rect, resize, bounds: viewport() };
  }

  function move(event: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    const dx = event.clientX - d.x, dy = event.clientY - d.y;
    const r = d.rect;
    d.latest = d.resize ? fit({ ...r, width: r.width + dx, height: r.height + dy }, d.bounds, true)
      : fit({ ...r, x: r.x + dx, y: r.y + dy }, d.bounds);
    setRect(d.latest);
  }

  function finish(event: PointerEvent<HTMLElement>) {
    if (drag.current?.id !== event.pointerId) return;
    const finalRect = drag.current.latest;
    preferred.current = finalRect;
    drag.current = null;
    try { localStorage.setItem(storageKey(kind), JSON.stringify(finalRect)); } catch { /* Best effort. */ }
  }

  function resizeDock(event: PointerEvent<HTMLElement>) {
    const box = panel.current!.getBoundingClientRect();
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    const onLeft = panel.current!.parentElement?.dataset.side === 'left';
    setDockWidth(Math.round(onLeft ? event.clientX - box.left : box.right - event.clientX));
  }

  function finishDock() {
    // Keep what was actually shown, so dragging past a limit does not leave a dead zone.
    const width = Math.round(panel.current!.getBoundingClientRect().width);
    setDockWidth(width);
    try { localStorage.setItem(DOCK_KEY, String(width)); } catch { /* Best effort. */ }
  }

  const mode = floating ? 'Full screen' : 'Pop out';
  const Icon = floating ? Maximize2 : PictureInPicture2;
  const frame = 'flex min-h-0 flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] shadow-[var(--shadow-popup)]';
  const content = kind === 'search' ? <>
    {floating && <div onPointerDown={event => start(event, false)}
      className="flex h-9 shrink-0 touch-none cursor-grab items-center justify-center gap-1.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-xs text-[var(--text-muted)] select-none active:cursor-grabbing">
      <GripHorizontal size={16} /> Drag to move
    </div>}
    {children}
  </> : <>
    <header className="flex shrink-0 items-center gap-1 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2">
      <div onPointerDown={event => start(event, false)}
        className={`flex h-12 min-w-0 flex-1 items-center gap-1.5 px-1 ${floating ? 'touch-none cursor-grab active:cursor-grabbing' : ''}`}>
        {floating && <GripHorizontal className="shrink-0 text-[var(--text-muted)]" size={16} />}
        <h2 className="truncate text-sm font-semibold" title={title}>{title}</h2>
      </div>
      <button type="button" className="flex min-h-10 touch-manipulation items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent-soft)]"
        onClick={toggle}><Icon size={16} />{mode}</button>
      <button type="button" className="grid size-10 touch-manipulation place-items-center rounded-lg hover:bg-[var(--bg-subtle)]"
        aria-label="Close image preview" onClick={close}><X size={19} /></button>
    </header>
    {children}
  </>;

  if (fullscreen) return createPortal(
    <dialog ref={modal} aria-label={title} data-app-modal="true"
      className="fixed inset-0 z-[60] m-auto h-[94dvh] max-h-none w-[96vw] max-w-none rounded-2xl bg-transparent p-0 backdrop:bg-black/80"
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={event => { event.stopPropagation(); if (event.target === event.currentTarget) close(); }}>
      <div className={`${frame} h-full`}>{content}</div>
    </dialog>, document.body);

  return createPortal(
    <section ref={panel} role="dialog" aria-label={title} data-image-window={kind} data-owner={owner} data-floating={floating}
      className={floating ? `${frame} fixed z-[41]` : `image-dock flex min-h-0 flex-col overflow-hidden bg-[var(--bg-surface)] text-sm text-[var(--text-primary)] ${isFull ? 'panel-full' : ''}`}
      style={floating ? { left: rect.x, top: rect.y, width: rect.width, height: rect.height }
        : dockWidth ? { '--image-dock-width': `${dockWidth}px` } as CSSProperties : undefined}
      onPointerDownCapture={event => { if (floating) raise(event.currentTarget); }}
      onFocusCapture={event => { if (floating) raise(event.currentTarget); }}
      onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onClick={event => event.stopPropagation()}>
      {content}
      {!floating && !isFull && <div className="image-dock-resize" title="Drag to resize" aria-hidden="true"
        onPointerDown={event => { event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); }}
        onPointerMove={resizeDock} onPointerUp={finishDock} onPointerCancel={finishDock}>
        <span className="h-10 w-1 rounded-full bg-[var(--border-strong)]" />
      </div>}
      {floating && <div aria-label="Resize window" title="Drag to resize" onPointerDown={event => start(event, true)}
        className="absolute right-0 bottom-0 flex size-11 touch-none cursor-nwse-resize items-end justify-end p-2 text-[var(--text-muted)] select-none">
        <svg width="16" height="16" viewBox="0 0 16 16" className="pointer-events-none">
          <path d="M2 14L14 2M8 14L14 8" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
      </div>}
    </section>, (kind === 'search' && document.getElementById('image-search-host')) || document.body);
}
