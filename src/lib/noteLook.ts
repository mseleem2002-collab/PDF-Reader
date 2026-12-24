import { createContext, useContext, useMemo } from 'react';
import { inkBlock, type BookNote } from './bookNotes';
import type { InkStroke } from './ink';
import { useNoteDrawing } from './inkStore';

/** Pictures in notes may lie on each other, instead of making room */
export const PictureOverlap = createContext(false);

/** Previews of whiteboards show their dots, lines or squares, unless a board says otherwise */
export const PaperInPreview = createContext(false);
export const usePaperInPreview = () => useContext(PaperInPreview);

export interface NoteLook {
  /** The drawing. `undefined` while it is being read from the device. */
  strokes: readonly InkStroke[] | undefined;
  /** Some of it is under tape, so its words and pictures may only be shown with the tape over them */
  isCovered: boolean;
}

export function useNoteLook(note: BookNote | null | undefined): NoteLook {
  const strokes = useNoteDrawing(note && inkBlock(note) ? note.id : null);
  return useMemo(() => ({ strokes, isCovered: strokes ? strokes.some((s) => s.nib === 'tape') : true }), [strokes]);
}
