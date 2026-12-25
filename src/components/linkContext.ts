import { createContext, useContext } from 'react';
import type { BookNote, NotePicture } from '../lib/bookNotes';
import { useLinked } from '../lib/bookNoteStore';
import { useSwitches } from '../lib/deviceSwitches';
import { endKey, type LinkEnd } from '../lib/links';

/** Something in the open book that can be linked, ready to be shown in a list */
export interface LinkItem {
  end: LinkEnd;
  page: number;
  /** What it is, in plain words */
  kind: string;
  /** Empty for a large note, whose words are shown by `NoteWords`, because some may be covered with tape */
  title: string;
  /** For finding it in the list */
  words: string;
  /** For a message: the passage its chat is about */
  about?: string;
  color?: string;
  note?: BookNote;
  picture?: NotePicture;
}

export interface LinkContext {
  /** Null when it was deleted, or has not arrived from the other device yet */
  find: (end: LinkEnd) => LinkItem | null;
  /** Everything in the book that can be linked */
  all: () => LinkItem[];
  open: (end: LinkEnd) => void;
  /** Removes the link, which goes to the recycle bin */
  unlink: (a: LinkEnd, b: LinkEnd) => void;
  /** Shows the list to choose from */
  choose: (end: LinkEnd) => void;
}

export const Links = createContext<LinkContext>({
  find: () => null,
  all: () => [],
  open: () => {},
  unlink: () => {},
  choose: () => {},
});

export const useLinks = () => useContext(Links);

/** What this is linked to, without what was deleted since. `withMessages` adds the links of a chat's messages. */
export function useLinkedItems(end: LinkEnd, withMessages = false): LinkItem[] {
  const { links: isOn } = useSwitches();
  const linked = useLinked();
  const { find } = useLinks();
  if (!isOn) return [];
  const key = endKey(end);
  const others = new Map((linked.get(key) ?? []).map((other) => [endKey(other.end), other.end]));
  if (withMessages) {
    for (const [from, more] of linked) {
      if (from.startsWith(`${key}#`)) more.forEach((other) => others.set(endKey(other.end), other.end));
    }
  }
  return [...others.values()].flatMap((other) => find(other) ?? []);
}
