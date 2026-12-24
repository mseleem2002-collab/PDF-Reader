import React from 'react';
import { SquarePen } from 'lucide-react';
import { newBoardInfo } from '../lib/boards';
import { createBoard, openNote, useBoards } from '../lib/bookNoteStore';
import { BoardPreview } from './BoardPreview';

/** The whiteboards of a chat, beside its pictures */
export const ThreadBoards: React.FC<{ threadId: string; page: number; start: 'last' | 'blank' }> = ({ threadId, page, start }) => {
  const boards = useBoards().filter((b) => b.board?.threadId === threadId);
  return (
    <>
      <button type="button" data-thread-board-new title="Draw on a new whiteboard"
        onClick={() => {
          const made = createBoard(page, { ...newBoardInfo(start), threadId });
          if (made) openNote(made.id);
        }}
        className="inline-flex min-h-8 shrink-0 touch-manipulation items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 font-medium hover:border-[var(--accent)]">
        <SquarePen size={13} className="text-[var(--accent)]" /> Whiteboard
      </button>
      {boards.map((b) => (
        <button key={b.id} type="button" data-thread-board={b.id} title={b.title || 'Whiteboard'} aria-label={`Open ${b.title || 'whiteboard'}`} onClick={() => openNote(b.id)}
          className="shrink-0 touch-manipulation overflow-hidden rounded-lg border border-[var(--accent)]/50 hover:border-[var(--accent)]">
          <BoardPreview id={b.id} width={72} height={42} />
        </button>
      ))}
    </>
  );
};
