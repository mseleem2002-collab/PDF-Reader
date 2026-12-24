import React, { useMemo } from 'react';
import { PenLine } from 'lucide-react';
import { boardLook, boardSize, drawnBox, paperStyle, typedOn } from '../lib/boards';
import { useBookNote } from '../lib/bookNoteStore';
import { INK_UNITS } from '../lib/ink';
import { useNoteDrawing } from '../lib/inkStore';
import { usePaperInPreview } from '../lib/noteLook';
import { StillInk } from './StillInk';

/** What was drawn on a whiteboard, without the empty board around it, fitted into this size */
export const BoardPreview: React.FC<{ id: string; width: number; height: number }> = ({ id, width, height }) => {
  const strokes = useNoteDrawing(id);
  const board = useBookNote(id)?.board;
  const byDefault = usePaperInPreview();
  const box = useMemo(() => (strokes?.length ? drawnBox(strokes) : null), [strokes]);
  if (!strokes || !box) {
    return (
      <span className="grid place-items-center text-[var(--text-muted)]" style={{ width, height }}>
        {strokes && <PenLine className="h-5 w-5" />}
      </span>
    );
  }
  const look = boardLook(board);
  const px = Math.min(width / (box.right - box.left), height / (box.bottom - box.top));
  const x = width / 2 - ((box.left + box.right) / 2) * px;
  const y = height / 2 - ((box.top + box.bottom) / 2) * px;
  const paper = board && (board.paperInPreview ?? byDefault) ? board.paper : 'plain';
  const size = boardSize(board ?? { w: INK_UNITS, h: INK_UNITS }, strokes);
  return (
    <span data-board-preview={id} role="img" aria-label={`Whiteboard. ${typedOn(strokes)}`.trim()}
      className="relative isolate block overflow-hidden bg-[var(--bg-surface)] text-left" style={{ width, height, ...paperStyle(paper, look, px, x, y) }}>
      <span className="absolute block" style={{ left: x, top: y, width: size.w * px, height: size.h * px }}>
        <StillInk strokes={strokes} width={INK_UNITS * px} least={1} inverted={look?.isDark} />
      </span>
    </span>
  );
};
