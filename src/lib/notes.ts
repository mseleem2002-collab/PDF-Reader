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

const DRAFT = 'marginmd_note_draft_';

/**
 * Notes that were begun and not finished in the small box of an older version. New notes open large and save as they
 * are written, so these are handed over once, to become normal notes.
 */
export function takeNoteDrafts(threadIds: ReadonlySet<string>): { threadId: string; text: string }[] {
  try {
    return Object.keys(localStorage).flatMap((key) => {
      const threadId = key.startsWith(DRAFT) ? key.slice(DRAFT.length) : '';
      if (!threadIds.has(threadId)) return [];
      const text = localStorage.getItem(key)?.trim();
      localStorage.removeItem(key);
      return text ? [{ threadId, text }] : [];
    });
  } catch {
    return [];
  }
}
