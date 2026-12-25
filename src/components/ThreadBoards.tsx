import React from 'react';
import { SquarePen } from 'lucide-react';
import { newBoardInfo } from '../lib/boards';
import type { BookNote } from '../lib/bookNotes';
import { createBoard, openNote } from '../lib/bookNoteStore';
import { BoardPreview } from './BoardPreview';
import { toolButton, toolName } from './ThreadImages';

export const NewBoardButton: React.FC<{ threadId: string; page: number; start: 'last' | 'blank' }> = ({ threadId, page, start }) => (
  <button type="button" data-thread-board-new title="Draw on a new whiteboard" className={toolButton}
    onClick={() => {
      const made = createBoard(page, { ...newBoardInfo(start), threadId });
      if (made) openNote(made.id);
    }}>
    <SquarePen size={14} className="shrink-0 text-[var(--accent)]" /> <span className={toolName}>Whiteboard</span>
  </button>
);

/** The whiteboards of a chat, beside its pictures */
export const ThreadBoards: React.FC<{ boards: readonly BookNote[] }> = ({ boards }) =>
  boards.map((b) => (
    <button key={b.id} type="button" data-thread-board={b.id} title={b.title || 'Whiteboard'} aria-label={`Open ${b.title || 'whiteboard'}`} onClick={() => openNote(b.id)}
      className="shrink-0 touch-manipulation overflow-hidden rounded-lg border border-[var(--accent)]/50 hover:border-[var(--accent)]">
      <BoardPreview id={b.id} width={74} height={44} />
    </button>
  ));
