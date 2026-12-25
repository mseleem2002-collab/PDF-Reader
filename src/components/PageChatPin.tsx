import React from 'react';
import { Loader2, MessageCircle } from 'lucide-react';
import { PAGE_CHAT, threadTitle, type Spot } from '../lib/pageChats';
import type { HighlightThread } from '../types';
import type { AnchorBox } from './PdfPage';
import { PagePin } from './PagePin';

/** A page chat on its page: teal, with the number of messages */
export const PageChatPin: React.FC<{
  thread: HighlightThread;
  isOpen: boolean;
  isPending: boolean;
  isUnread: boolean;
  isPulsing: boolean;
  idle: boolean;
  onOpen: (thread: HighlightThread, anchor: AnchorBox) => void;
  onMove: (spot: Spot) => void;
}> = ({ thread, isOpen, isPending, isUnread, isPulsing, idle, onOpen, onMove }) => {
  const title = threadTitle(thread);
  const count = thread.messages.length;
  return (
    <PagePin
      id={thread.id}
      spot={thread.spot!}
      label={title === PAGE_CHAT ? PAGE_CHAT : `${PAGE_CHAT}: ${title.slice(0, 120)}`}
      idle={idle}
      data={{ 'data-page-chat': thread.id }}
      onOpen={(pin) => {
        const { left, top, right, bottom, width, height } = pin.getBoundingClientRect();
        onOpen(thread, { left, top, right, bottom, width, height });
      }}
      onMove={onMove}
    >
      {(isMoving) => (
        <span
          className={`relative inline-flex h-6 min-w-6 items-center justify-center gap-1 rounded-full bg-[#0f766e] text-[11px] leading-none font-semibold text-white shadow-md ring-2 transition-transform ${
            count > 0 && !isPending ? 'px-2' : ''
          } ${isOpen ? 'ring-amber-400' : 'ring-white'} ${isMoving || isPulsing ? 'scale-125' : ''}`}
        >
          {isPending ? <Loader2 className="size-3.5 animate-spin" /> : <MessageCircle className="size-3.5 shrink-0" />}
          {count > 0 && !isPending && count}
          {isUnread && !isPending && (
            <span aria-label="Unread reply" className="absolute -top-1 -right-1 size-2.5 rounded-full bg-amber-400 ring-2 ring-white" />
          )}
        </span>
      )}
    </PagePin>
  );
};
