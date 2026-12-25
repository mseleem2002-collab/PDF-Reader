import React, { useRef, useState } from 'react';
import { GripHorizontal, GripVertical, RotateCw } from 'lucide-react';
import type { Dock, FloatPlace, ZoneId } from '../lib/layout';
import { useBarPops } from './useBarPops';

/** A bar outside the top one: a second row, one down a side, or one along the bottom. */
export const BarZone: React.FC<{ zone: Extract<ZoneId, 'row' | 'left' | 'right' | 'bottom'>; children: React.ReactNode }> = ({ zone, children }) => {
  const ref = useBarPops<HTMLDivElement>(zone === 'row' ? 'top' : zone);
  return (
    <div ref={ref} data-bar={zone} role="toolbar" aria-label={{ row: 'Second bar', left: 'Left bar', right: 'Right bar', bottom: 'Bottom bar' }[zone]}
      className={`bar-zone ${zone === 'left' || zone === 'right' ? 'bar-vertical' : 'bar-flat'} ${zone === 'row' ? 'phone-tools-row' : ''}`}>
      <div className="bar-items">{children}</div>
    </div>
  );
};

/** How near an edge a drawing bar must be let go to stick to it */
const EDGE = 44;

function edgeAt(room: DOMRect, x: number, y: number): Dock | null {
  const far = [
    ['left', x - room.left],
    ['right', room.right - x],
    ['top', y - room.top],
    ['bottom', room.bottom - y],
  ] as const;
  const [dock, distance] = far.reduce((a, b) => (b[1] < a[1] ? b : a));
  return distance < EDGE ? dock : null;
}

/** The part of the screen that floating bars move in: the page, with what lies beside it. */
const roomOf = () => document.getElementById('bar-room')?.getBoundingClientRect() ?? null;

/**
 * The handle that moves a bar. The bar follows the finger, and is put down on letting go: at an
 * edge when `onDock` is given, or else where it is.
 */
export const BarGrip: React.FC<{
  vertical: boolean;
  onPlace: (x: number, y: number) => void;
  onDock?: (dock: Dock) => void;
}> = ({ vertical, onPlace, onDock }) => {
  const [edge, setEdge] = useState<Dock | null>(null);
  const start = useRef<{ x: number; y: number; bar: HTMLElement } | null>(null);
  const Icon = vertical ? GripHorizontal : GripVertical;

  const finish = (e: React.PointerEvent, keep: boolean) => {
    const from = start.current;
    start.current = null;
    setEdge(null);
    if (!from) return;
    const box = from.bar.getBoundingClientRect();
    from.bar.style.translate = '';
    from.bar.style.opacity = '';
    const room = roomOf();
    if (!keep || !room || Math.hypot(e.clientX - from.x, e.clientY - from.y) < 6) return;
    const dock = onDock && edgeAt(room, e.clientX, e.clientY);
    if (dock) onDock(dock);
    else {
      const along = (at: number, space: number) => (space > 0 ? Math.min(1, Math.max(0, at / space)) : 0.5);
      onPlace(along(box.left - room.left - 8, room.width - 16 - box.width), along(box.top - room.top - 8, room.height - 16 - box.height));
    }
  };

  return (
    <>
      <button type="button" data-bar-grip aria-label="Move this bar" title={onDock ? 'Drag to move. Let go at an edge to fix it there' : 'Drag to move'}
        className="bar-grip"
        onPointerDown={(e) => {
          const bar = e.currentTarget.closest<HTMLElement>('[data-moves]');
          if (!bar) return;
          e.preventDefault();
          e.currentTarget.setPointerCapture(e.pointerId);
          start.current = { x: e.clientX, y: e.clientY, bar };
        }}
        onPointerMove={(e) => {
          const from = start.current;
          if (!from) return;
          from.bar.style.translate = `${e.clientX - from.x}px ${e.clientY - from.y}px`;
          from.bar.style.opacity = '0.85';
          const room = roomOf();
          if (onDock && room) setEdge(edgeAt(room, e.clientX, e.clientY));
        }}
        onPointerUp={(e) => finish(e, true)}
        onPointerCancel={(e) => finish(e, false)}>
        <Icon className="h-4 w-4" />
      </button>
      {edge && <span className="bar-edge" data-edge={edge} />}
    </>
  );
};

export const TurnBar: React.FC<{ onTurn: () => void }> = ({ onTurn }) => (
  <button type="button" aria-label="Turn this bar" title="Lay it flat or stand it up" onClick={onTurn} className="bar-grip cursor-pointer">
    <RotateCw className="h-3.5 w-3.5" />
  </button>
);

/** Lets a bar lie anywhere in the room without measuring it, so it fits every screen. */
export const FloatRoom: React.FC<{ place: FloatPlace; children: React.ReactNode }> = ({ place, children }) => (
  <div className="float-room" style={{
    gridTemplateColumns: `minmax(0, ${place.x}fr) fit-content(100%) minmax(0, ${1 - place.x}fr)`,
    gridTemplateRows: `minmax(0, ${place.y}fr) fit-content(100%) minmax(0, ${1 - place.y}fr)`,
  }}>
    {children}
  </div>
);

/** The reader's own floating bar. */
export const FloatBar: React.FC<{ place: FloatPlace; onChange: (place: FloatPlace) => void; children: React.ReactNode }> = ({ place, onChange, children }) => {
  const ref = useBarPops<HTMLDivElement>(place.vertical ? (place.x > 0.5 ? 'right' : 'left') : 'float');
  return (
    <FloatRoom place={place}>
      <div ref={ref} data-bar="float" data-moves role="toolbar" aria-label="Floating bar"
        className={`bar-zone ${place.vertical ? 'bar-vertical' : 'bar-flat'}`}>
        <div className="bar-ends">
          <BarGrip vertical={place.vertical} onPlace={(x, y) => onChange({ ...place, x, y })} />
          <TurnBar onTurn={() => onChange({ ...place, vertical: !place.vertical })} />
        </div>
        <div className="bar-items">{children}</div>
      </div>
    </FloatRoom>
  );
};

/** What a narrow window has no room for in the top bar, always in view at the foot of the page. */
export const PageCorner: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const ref = useBarPops<HTMLDivElement>('bottom');
  return <div ref={ref} data-bar="corner" className="zoom-float absolute bottom-3 left-3 z-20 rounded-lg shadow-md">{children}</div>;
};
