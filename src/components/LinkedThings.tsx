import React from 'react';
import { Highlighter, Image as ImageIcon, Link2, MessageSquare, MessageSquareText, NotebookPen, SquarePen, type LucideIcon } from 'lucide-react';
import { useSwitches } from '../lib/deviceSwitches';
import { endKey, type LinkEnd } from '../lib/links';
import { BoardPreview } from './BoardPreview';
import { useLinkedItems, useLinks, type LinkItem } from './linkContext';
import { NoteWords } from './NoteWords';
import { SideScroll } from './SideScroll';
import { PreviewImage } from './ThreadImages';

const ICONS: Record<LinkEnd['kind'], LucideIcon> = {
  thread: MessageSquare, side: MessageSquare, note: NotebookPen, board: SquarePen, image: ImageIcon,
};

export const LinkIcon: React.FC<{ item: LinkItem; className?: string }> = ({ item, className = 'h-3.5 w-3.5' }) => {
  const Icon = item.color ? Highlighter : item.end.message ? MessageSquareText : ICONS[item.end.kind];
  return <Icon className={`${className} shrink-0 ${item.end.kind === 'note' ? 'text-amber-700 dark:text-amber-300' : 'text-[var(--accent)]'}`} />;
};

export const LinkName: React.FC<{ item: LinkItem }> = ({ item }) => (item.note && !item.note.board ? <NoteWords note={item.note} /> : <>{item.title}</>);

/** Opens the list to choose what this is linked to */
export const LinkButton: React.FC<{ end: LinkEnd; className: string; labelClass?: string }> = ({ end, className, labelClass }) => {
  const { links: isOn } = useSwitches();
  const { choose } = useLinks();
  if (!isOn) return null;
  return (
    <button type="button" data-link-button={end.kind} title="Link this to a highlight, note, picture or whiteboard" onClick={() => choose(end)} className={className}>
      <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" />
      <span className={labelClass}>Link</span>
    </button>
  );
};

/** On every question and answer, only the icon, so the chat stays calm */
export const LinkMessageButton: React.FC<{ end: LinkEnd }> = ({ end }) => (
  <LinkButton end={end} labelClass="sr-only" className="inline-flex size-9 shrink-0 touch-manipulation items-center justify-center rounded-lg opacity-80 hover:bg-[var(--accent-soft)] hover:opacity-100" />
);

/** One small button for each linked thing. The chain tells it from what lies here itself. */
export const LinkedChips: React.FC<{ end: LinkEnd; onOpen?: () => void }> = ({ end, onOpen }) => {
  const { open } = useLinks();
  return useLinkedItems(end).map((item) => {
    const isPicture = Boolean(item.picture || item.note?.board);
    return (
      <button
        key={endKey(item.end)}
        type="button"
        data-linked={item.end.kind}
        title={`${item.kind}, page ${item.page}`}
        aria-label={isPicture ? `Open linked ${item.kind.toLowerCase()}: ${item.title}` : undefined}
        onClick={() => {
          onOpen?.();
          open(item.end);
        }}
        className={`relative shrink-0 touch-manipulation overflow-hidden rounded-lg border border-dashed border-[var(--accent)]/70 text-[11px] font-medium text-[var(--text-primary)] hover:border-solid ${
          isPicture ? 'h-11 w-16 bg-white' : 'inline-flex h-9 max-w-44 items-center gap-1.5 bg-[var(--bg-surface)] px-2'
        }`}
      >
        {item.picture ? <PreviewImage image={item.picture} />
          : item.note?.board ? <BoardPreview id={item.note.id} width={62} height={42} />
          : (
            <>
              {item.color ? <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: item.color }} /> : <LinkIcon item={item} />}
              <span className="truncate"><LinkName item={item} /></span>
            </>
          )}
        {isPicture && (
          <span className="absolute right-0 bottom-0 grid size-4 place-items-center rounded-tl-md bg-[#0f766e] text-white"><Link2 className="h-2.5 w-2.5" /></span>
        )}
      </button>
    );
  });
};

/** The linked things in a row of their own, or nothing */
export const LinkedRow: React.FC<{ end: LinkEnd; className?: string; onOpen?: () => void }> = ({ end, className = '', onOpen }) => {
  if (useLinkedItems(end).length === 0) return null;
  return (
    <div data-linked-row className={`flex min-w-0 items-center gap-1.5 ${className}`}>
      <Link2 className="h-3.5 w-3.5 shrink-0 text-[var(--accent)]" aria-label="Linked to" />
      <SideScroll><LinkedChips end={end} onOpen={onOpen} /></SideScroll>
    </div>
  );
};

/** On the cards of the threads list */
export const LinkCount: React.FC<{ end: LinkEnd }> = ({ end }) => {
  const { length } = useLinkedItems(end, true);
  if (length === 0) return null;
  return (
    <span data-link-count title={`Linked to ${length} other ${length === 1 ? 'thing' : 'things'}`} className="inline-flex shrink-0 items-center gap-0.5 text-[10px] font-semibold text-[var(--accent)]">
      <Link2 className="h-3 w-3" />
      {length}
    </span>
  );
};
