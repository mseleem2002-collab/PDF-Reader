import React from 'react';
import { setSwitch, useSwitches, type DeviceSwitch } from '../lib/deviceSwitches';

const TEXTS: Record<DeviceSwitch, readonly [name: string, help: string]> = {
  backgroundPdf: ['Read the book in the background', 'Keeps the app smooth while a book opens or is searched. Turn it off only if a book will not open. Works from the next time the app starts.'],
  pageOverview: ['Page overview', 'Small pictures of all pages, the contents and your bookmarks, on the full screen.'],
  pageTurn: ['Turn pages on their side', 'For tables and figures printed sideways. The button is Turn page, in the More menu (the three dots).'],
  fullScreen: ['Full screen button', 'On chats, notes, pictures, the threads list and PassMedicine Compare. Whiteboards always have it.'],
  halfScreen: ['Half and half button', 'On chats. Gives the chat and the book the same width. You can still drag the edge between them.'],
  openFrame: ['Frame', 'A magenta frame round the highlight you have open.'],
  openGlow: ['Glow', 'The highlight you have open slowly glows and fades. It stays still if your device is set to reduce motion.'],
  tidyReworks: ['Keep Elaborate, Simpler and Brief in their buttons', 'The button turns green and shows its answer in place of the first one. Turn this off to see them as messages in the chat. The AI gets them either way.'],
  zoomTables: ['Zoom out wide tables', 'Every wide table is made smaller as a whole until it fits. You can also choose this above each wide table.'],
  fitTables: ['Fit the columns of wide tables', 'Every wide table gets narrower columns, so the letters stay larger. Turning this on turns off zooming out.'],
  passmedSearch: ['PassMedicine in the main search', 'Also finds what PassMedicine has and your book does not. All of PassMedicine is searched in its own panel.'],
  checkUp: ['Remind me to have the answers checked', 'After about 150 new answers, or every four weeks. It asks you to save a backup, which you then send to Claude.'],
  pencil: ['Pencil', 'A grey pencil with grain. Press for a darker line, or hold it at a slant to shade.'],
  stamps: ['Stamps', 'Tap to place a star, a tick, “Must know” or your own words.'],
  penHelpers: ['Straight lines and My pens', 'Both are under More in the drawing bar. My pens keeps your favourites one tap away.'],
  moveInk: ['Move ink to another page', 'Cut and copy for ink picked with the lasso, then tap where it should go.'],
  pageChats: ['Page chats', 'Ask the AI about any part of a page, or all of it, without highlighting. Turning this off only hides the button.'],
  links: ['Links', 'The Link button on chats, highlights, notes, pictures and whiteboards. Turning this off only hides your links.'],
  noteTables: ['Tables in notes', 'Under More formatting (the three dots) in a note. Turning this off never removes a table.'],
};

/** Extras that can be switched off, for this device only */
export const DeviceSwitches: React.FC<{ title: string; ids: readonly DeviceSwitch[] }> = ({ title, ids }) => {
  const switches = useSwitches();
  return (
    <div className="space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-subtle)] p-3 text-xs">
      <p className="font-semibold text-[var(--text-primary)]">{title}</p>
      <p className="text-[11px] text-[var(--text-muted)]">For this device only.</p>
      {ids.map((id) => (
        <label key={id} className="flex min-h-11 cursor-pointer items-center justify-between gap-3">
          <span>
            <span className="block font-medium text-[var(--text-primary)]">{TEXTS[id][0]}</span>
            <span className="block text-[11px] text-[var(--text-muted)]">{TEXTS[id][1]}</span>
          </span>
          <input type="checkbox" role="switch" data-device-switch={id} checked={switches[id]} onChange={(e) => setSwitch(id, e.target.checked)}
            className="h-5 w-5 shrink-0 accent-[var(--accent)]" />
        </label>
      ))}
    </div>
  );
};
