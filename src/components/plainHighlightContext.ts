import { createContext, useContext } from 'react';
import type { ReplyPassage } from '../lib/plainHighlights';
import type { HighlightThread } from '../types';

export interface PlainHighlightContext {
  /** Plain highlights made inside answers and notes, not on the page */
  marks: readonly HighlightThread[];
  create: (passage: ReplyPassage) => void;
  open: (id: string) => void;
}

export const PlainHighlights = createContext<PlainHighlightContext>({
  marks: [],
  create: () => {},
  open: () => {},
});

export const usePlainHighlights = () => useContext(PlainHighlights);
