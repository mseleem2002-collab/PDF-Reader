import React, { useState } from 'react';
import type { NoteSync } from '../lib/bookNoteStore';
import type { SaveProblem } from '../lib/deviceDb';

export const problemText = ({ reason, hasCopy }: SaveProblem) =>
  !hasCopy ? `Not saved (${reason}). Trying again. Copy your note before closing the app.`
  : reason === 'QuotaExceededError' ? 'This device is full. A spare copy of your note is kept. Free some space in Settings, Storage.'
  : `The device could not save yet (${reason}). A spare copy is kept, and the app keeps trying.`;

export const SYNC_TEXT: Record<NoteSync, string> = {
  idle: 'Saves as you write',
  synced: 'Saved, and synced to your other devices',
  signed_out: 'Saved on this device. Sign in to sync it.',
  no_table: 'Saved on this device only, until the notes SQL has been run in Supabase',
  offline: 'Saved on this device. It will sync when you are online.',
  not_saved: 'This device could not read all your saved notes. Trying again…',
};

const WIDTH_KEY = 'marginmd.noteDock.width';

function savedWidth(): number | undefined {
  try {
    return Number(localStorage.getItem(WIDTH_KEY)) || undefined;
  } catch {
    return undefined;
  }
}

/** The column beside the page that notes and whiteboards share, and the edge it is pulled by */
export function useDockWidth(panel: React.RefObject<HTMLElement | null>, side: 'left' | 'right') {
  const [width, setWidth] = useState(savedWidth);
  const style = width ? ({ '--image-dock-width': `${width}px` } as React.CSSProperties) : undefined;
  const edge = (
    <div
      className="image-dock-resize"
      title="Drag to resize"
      aria-hidden="true"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const box = panel.current!.getBoundingClientRect();
        setWidth(Math.round(side === 'left' ? e.clientX - box.left : box.right - e.clientX));
      }}
      onPointerUp={() => {
        // What was really shown, so dragging past a limit leaves no dead zone
        const shown = Math.round(panel.current!.getBoundingClientRect().width);
        setWidth(shown);
        try {
          localStorage.setItem(WIDTH_KEY, String(shown));
        } catch {
          // Lasts until the app closes
        }
      }}
    >
      <span className="h-10 w-1 rounded-full bg-[var(--border-strong)]" />
    </div>
  );
  return { style, edge };
}
