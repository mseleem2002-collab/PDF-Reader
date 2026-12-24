import React, { useMemo } from 'react';
import { PenLine } from 'lucide-react';
import { boardLook, boardSize, drawnBox, paperStyle, typedOn } from '../lib/boards';
import { useBookNote } from '../lib/bookNoteStore';
import { boardPictures } from '../lib/boardPictures';
import { INK_UNITS } from '../lib/ink';
import { useNoteDrawing } from '../lib/inkStore';
import { usePaperInPreview } from '../lib/noteLook';
import { StillPictures } from './BoardPictures';
import { StillInk } from './StillInk';

/** What was drawn on a whiteboard, without the empty board around it, fitted into this size */
export const BoardPreview: React.FC<{ id: string; width: number; height: number }> = ({ id, width, height }) => {
  const strokes = useNoteDrawing(id);
  const note = useBookNote(id);
  const board = note?.board;
  const pictures = boardPictures(note);
  const byDefault = usePaperInPreview();
  const box = useMemo(() => (strokes && (strokes.length > 0 || pictures.length > 0) ? drawnBox(strokes, pictures.map((p) => p.box)) : null), [strokes, pictures]);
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
  const size = boardSize(board ?? { w: INK_UNITS, h: INK_UNITS }, strokes, pictures.map((p) => p.box));
  return (
    <span data-board-preview={id} role="img" aria-label={`Whiteboard. ${typedOn(strokes)}`.trim()}
      className="relative isolate block overflow-hidden bg-[var(--bg-surface)] text-left" style={{ width, height, ...paperStyle(paper, look, px, x, y) }}>
      <span className="absolute block" style={{ left: x, top: y, width: size.w * px, height: size.h * px }}>
        <StillPictures pictures={pictures} px={px} />
        <StillInk strokes={strokes} width={INK_UNITS * px} least={1} inverted={look?.isDark} overPictures={pictures.length > 0} />
      </span>
    </span>
  );
};
