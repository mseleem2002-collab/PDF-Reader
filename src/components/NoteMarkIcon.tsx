import React from 'react';
import { Brain, CircleQuestionMark, NotebookPen, RotateCcw, Star } from 'lucide-react';
import type { NoteMark } from '../lib/bookNotes';

const ICONS = { important: Star, mnemonic: Brain, ask: CircleQuestionMark, revise: RotateCcw };

export const NoteMarkIcon: React.FC<{ mark?: NoteMark; className?: string }> = ({ mark, className }) => {
  const Icon = (mark && ICONS[mark]) || NotebookPen;
  return <Icon className={className} aria-hidden="true" />;
};
