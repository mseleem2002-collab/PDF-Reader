import { useSyncExternalStore } from 'react';

/** Extras the reader can switch on and off. Kept on each device, because they depend on its Pencil, speed and screen. */
const DEFAULTS = {
  /** Reads the PDF on a thread of its own */
  backgroundPdf: true,
  pencil: true,
  stamps: true,
  /** Straight lines and the row of saved pens */
  penHelpers: true,
  /** Cut, copy and paste for ink */
  moveInk: true,
  noteTables: true,
  /** The button that starts a chat anywhere on a page */
  pageChats: true,
  /** Links between highlights, notes, pictures and whiteboards */
  links: true,
  pageOverview: true,
  pageTurn: true,
  /** The full-screen button on what stands beside the book */
  fullScreen: true,
  /** The button that gives the chat and the book the same width */
  halfScreen: true,
  /** How the highlight that is open now stands out: a frame round it, a glow that comes and goes, or both */
  openFrame: true,
  openGlow: true,
  /** Elaborate, Simpler and Brief turn green instead of adding messages to the chat */
  tidyReworks: true,
  /** Wide tables in answers are zoomed out as a whole, or get narrower columns, instead of scrolling. One at most is on. Each table also has its own buttons. */
  zoomTables: false,
  fitTables: false,
  /** What only PassMedicine has, in the main search */
  passmedSearch: true,
  /** Reminds the reader now and then to save a backup, so that the prompts can be checked */
  checkUp: true,
} as const satisfies Record<string, boolean>;

export type DeviceSwitch = keyof typeof DEFAULTS;
type Switches = Record<DeviceSwitch, boolean>;

const KEY = 'marginmd_device_switches_v1';

function read(): Switches {
  const next: Switches = { ...DEFAULTS };
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown> | null;
    for (const id of Object.keys(DEFAULTS) as DeviceSwitch[]) if (typeof raw?.[id] === 'boolean') next[id] = raw[id];
  } catch {
    // Unreadable: the defaults hold
  }
  return next;
}

let switches = read();
const listeners = new Set<() => void>();

export const isOn = (id: DeviceSwitch) => switches[id];

export function setSwitch(id: DeviceSwitch, on: boolean): void {
  switches = { ...switches, [id]: on };
  if (on && id === 'zoomTables') switches.fitTables = false;
  if (on && id === 'fitTables') switches.zoomTables = false;
  try {
    localStorage.setItem(KEY, JSON.stringify(switches));
  } catch {
    // It still holds until the app is closed
  }
  listeners.forEach((listener) => listener());
}

export const useSwitches = () =>
  useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => switches);
