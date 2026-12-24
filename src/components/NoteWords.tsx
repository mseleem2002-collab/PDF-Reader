import React from 'react';
import { noteText, type BookNote } from '../lib/bookNotes';
import { useNoteLook } from '../lib/noteLook';

/** A note's words in a list. Words under tape are not given away: then only the title shows. */
export const NoteWords: React.FC<{ note: BookNote }> = ({ note }) => {
  const { strokes, isCovered } = useNoteLook(note);
  if (!strokes) return <>{note.title}</>;
  if (isCovered) return <>{note.title || 'Some words are covered with tape'}</>;
  return <>{noteText(note) || 'New note'}</>;
};
