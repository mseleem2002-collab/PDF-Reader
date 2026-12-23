import { useContext, useLayoutEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Minus, Plus, RotateCcw } from 'lucide-react';
import { ImageViewerLayout } from '../lib/imageViewerLayout';
import { ImageWindow } from './ImageWindow';
import { useFloatingChoice } from '../lib/imageViewerLayout';

type Point = { x: number; y: number };
type View = Point & { zoom: number };
const center = { x: 0, y: 0 };
const reset = { ...center, zoom: 1 };
const control = 'inline-flex min-h-10 min-w-10 shrink-0 touch-manipulation items-center justify-center gap-1 rounded-lg hover:bg-[var(--accent-soft)] disabled:opacity-35';
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function bounded(frame: HTMLElement, view: View): View {
  const media = frame.querySelector('img, svg');
  const ratio = media instanceof HTMLImageElement
    ? media.naturalWidth / media.naturalHeight
    : media instanceof SVGSVGElement ? media.viewBox.baseVal.width / media.viewBox.baseVal.height : 0;
  const w = frame.clientWidth, h = frame.clientHeight;
  const width = ratio ? Math.min(w, h * ratio) : w;
  const height = ratio ? Math.min(h, w / ratio) : h;
  const limit = (offset: number, overflow: number) => Math.sign(offset) * Math.min(Math.abs(offset), Math.max(0, overflow / 2));
  return { zoom: view.zoom, x: limit(view.x, width * view.zoom - w), y: limit(view.y, height * view.zoom - h) };
}

interface Props {
  title: string;
  close: () => void;
  children: ReactNode;
  actions?: ReactNode;
  singleTapZoom?: boolean;
  footer?: ReactNode;
  gallery?: { index: number; count: number; select: (index: number) => void };
}

export function ImageViewer({ title, close, children, actions, singleTapZoom, footer, gallery }: Props) {
  const layout = useContext(ImageViewerLayout);
  const [floating, setFloating] = useFloatingChoice('viewer', layout === 'floating');
  const [view, setView] = useState(reset);
  const frame = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, Point>());
  const tap = useRef<Point | null>(null);
  const lastTap = useRef<(Point & { time: number }) | null>(null);

  // Keep the point under the cursor or pinch midpoint stationary as scale changes.
  function transform(factor: number, from = center, to = from) {
    const element = frame.current!;
    setView(prev => {
      const zoom = Math.max(0.5, Math.min(8, prev.zoom * factor));
      if (zoom <= 1) return { ...center, zoom };
      return bounded(element, {
        zoom,
        x: to.x - (from.x - prev.x) * zoom / prev.zoom,
        y: to.y - (from.y - prev.y) * zoom / prev.zoom,
      });
    });
  }

  function relative(point: Point) {
    const rect = frame.current!.getBoundingClientRect();
    return { x: point.x - rect.left - rect.width / 2, y: point.y - rect.top - rect.height / 2 };
  }

  function navigate(offset: number) {
    if (!gallery) return;
    setView(reset);
    gallery.select(gallery.index + offset);
  }

  useLayoutEffect(() => {
    const element = frame.current!;
    const active = pointers.current;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode ? 16 : 1);
      transform(Math.exp(-delta * (event.ctrlKey ? 0.01 : 0.002)), relative({ x: event.clientX, y: event.clientY }));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    const observer = new ResizeObserver(() => setView(prev => bounded(element, prev)));
    observer.observe(element);
    return () => {
      element.removeEventListener('wheel', wheel);
      observer.disconnect();
      active.clear();
      tap.current = lastTap.current = null;
    };
  }, [floating, gallery?.index]);

  function down(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = { x: event.clientX, y: event.clientY };
    pointers.current.set(event.pointerId, point);
    tap.current = pointers.current.size === 1 ? point : null;
    if (!tap.current) lastTap.current = null;
  }

  function move(event: PointerEvent<HTMLDivElement>) {
    const points = pointers.current;
    const prev = points.get(event.pointerId);
    if (!prev) return;
    const next = { x: event.clientX, y: event.clientY };
    if (tap.current && distance(tap.current, next) > 6) tap.current = null;
    points.set(event.pointerId, next);
    const other = [...points.values()].find(p => p !== next);
    if (other) {
      const midpoint = (p: Point) => relative({ x: (p.x + other.x) / 2, y: (p.y + other.y) / 2 });
      transform(distance(next, other) / Math.max(1, distance(prev, other)), midpoint(prev), midpoint(next));
    } else if (view.zoom > 1) {
      transform(1, center, { x: next.x - prev.x, y: next.y - prev.y });
    }
  }

  function up(event: PointerEvent<HTMLDivElement>) {
    if (!pointers.current.delete(event.pointerId)) return;
    const point = tap.current;
    tap.current = null;
    if (!point || event.type !== 'pointerup') return;
    const last = lastTap.current;
    const doubleTap = last && event.timeStamp - last.time < 330 && distance(last, point) < 30;
    lastTap.current = doubleTap ? null : { ...point, time: event.timeStamp };
    // Inline illustrations also support the original one-tap zoom. Ignore the
    // second tap in that mode so a double tap still changes scale only once.
    if (singleTapZoom ? !doubleTap : doubleTap) {
      if (view.zoom !== 1) setView(reset);
      else transform(2, relative(point));
    }
  }

  return (
    <ImageWindow kind="viewer" title={title} floating={floating} toggle={() => setFloating(!floating)} close={close}>
      <div className="flex shrink-0 items-center justify-center gap-1 border-b border-[var(--border-subtle)] px-1 py-0.5 text-xs">
        {gallery && <>
          <button type="button" aria-label="Previous image" className={control} disabled={!gallery.index}
            onClick={() => navigate(-1)}><ChevronLeft size={18} /></button>
          <span className="tabular-nums">{gallery.index + 1} / {gallery.count}</span>
          <button type="button" aria-label="Next image" className={control} disabled={gallery.index === gallery.count - 1}
            onClick={() => navigate(1)}><ChevronRight size={18} /></button>
          <span className="mx-1 h-5 border-l border-[var(--border-strong)]" />
        </>}
        <button type="button" className={control} aria-label="Zoom out" disabled={view.zoom <= 0.5}
          onClick={() => transform(0.8)}><Minus size={17} /></button>
        <button type="button" className={control} aria-label="Reset zoom" title="Reset zoom" onClick={() => setView(reset)}>
          <RotateCcw size={14} /><span className="w-10 tabular-nums">{Math.round(view.zoom * 100)}%</span>
        </button>
        <button type="button" className={control} aria-label="Zoom in" disabled={view.zoom >= 8}
          onClick={() => transform(1.25)}><Plus size={17} /></button>
        {actions}
      </div>
      <div ref={frame} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onLostPointerCapture={up} onDoubleClick={event => event.preventDefault()}
        className={`relative min-h-0 flex-1 touch-none overflow-hidden bg-[var(--bg-subtle)] select-none ${view.zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-zoom-in'}`}>
        <div className="pointer-events-none flex h-full w-full items-center justify-center [&_img]:size-full [&_img]:object-contain [&_svg]:size-full [&_svg]:max-w-none!"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
          {children}
        </div>
      </div>
      {footer && <div className="max-h-[40%] shrink-0 overflow-y-auto overscroll-contain border-t border-[var(--border-subtle)] pr-10">{footer}</div>}
    </ImageWindow>
  );
}
