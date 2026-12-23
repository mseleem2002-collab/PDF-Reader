import type { HighlightThread, ThreadNote } from '../types';

/** The notes the reader can see, oldest first. Deleted ones stay stored, empty, so other devices delete them too. */
export function liveNotes(thread: Pick<HighlightThread, 'notes'>): ThreadNote[] {
  return (thread.notes ?? []).filter((n) => !n.deleted).sort((a, b) => a.createdAt - b.createdAt);
}

/** Saves a new note, or a new version of one that exists. */
export function putNote(notes: readonly ThreadNote[] | undefined, note: ThreadNote): ThreadNote[] {
  return [...(notes ?? []).filter((n) => n.id !== note.id), note];
}

/** Merges two devices' notes one by one, so neither device's writing is lost. The newest version of a note wins. */
export function mergeNotes(mine?: readonly ThreadNote[], theirs?: readonly ThreadNote[]): ThreadNote[] | undefined {
  if (!Array.isArray(mine) && !Array.isArray(theirs)) return undefined;
  const byId = new Map<string, ThreadNote>();
  for (const note of [...(mine ?? []), ...(theirs ?? [])]) {
    if (!note || typeof note.id !== 'string' || typeof note.text !== 'string') continue;
    const prev = byId.get(note.id);
    if (!prev || note.updatedAt > prev.updatedAt) byId.set(note.id, note);
  }
  return [...byId.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

export function sameNotes(a?: readonly ThreadNote[], b?: readonly ThreadNote[]): boolean {
  const key = (notes?: readonly ThreadNote[]) => (notes ?? []).map((n) => `${n.id}:${n.updatedAt}`).sort().join();
  return key(a) === key(b);
}

const draftKey = (threadId: string) => `marginmd_note_draft_${threadId}`;

/** An unfinished note is kept on this device, so closing the thread does not lose it. */
export function readNoteDraft(threadId: string): string {
  try {
    return localStorage.getItem(draftKey(threadId)) ?? '';
  } catch {
    return '';
  }
}

export function writeNoteDraft(threadId: string, text: string): void {
  try {
    if (text.trim()) localStorage.setItem(draftKey(threadId), text);
    else localStorage.removeItem(draftKey(threadId));
  } catch {
    // Storage full or blocked: the note still saves normally
  }
}
