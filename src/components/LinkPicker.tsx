import React, { useDeferredValue, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, Search, X } from 'lucide-react';
import { linkTogether, useLinked } from '../lib/bookNoteStore';
import { endKey, type LinkEnd } from '../lib/links';
import { BoardPreview } from './BoardPreview';
import { LinkedRow, LinkButton, LinkIcon, LinkName } from './LinkedThings';
import { useLinks, type LinkItem } from './linkContext';
import { ImageViewer } from './ImageViewer';
import { PreviewImage } from './ThreadImages';

type Kind = 'all' | 'highlights' | 'messages' | 'notes' | 'boards' | 'pictures';
const KINDS: ReadonlyArray<{ id: Kind; label: string; ends: readonly LinkEnd['kind'][] }> = [
  { id: 'all', label: 'All', ends: ['thread', 'side', 'note', 'board', 'image'] },
  { id: 'highlights', label: 'Highlights', ends: ['thread', 'side'] },
  { id: 'messages', label: 'Messages', ends: ['thread', 'side'] },
  { id: 'notes', label: 'Notes', ends: ['note'] },
  { id: 'pictures', label: 'Pictures', ends: ['image'] },
  { id: 'boards', label: 'Whiteboards', ends: ['board'] },
];
const BATCH = 40;

const Thumb: React.FC<{ item: LinkItem }> = ({ item }) => (
  <span className="grid h-11 w-14 shrink-0 place-items-center overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)]">
    {item.picture ? <span className="h-full w-full bg-white"><PreviewImage image={item.picture} /></span>
      : item.note?.board ? <BoardPreview id={item.note.id} width={54} height={42} />
      : item.color ? <span className="h-5 w-5 rounded-full" style={{ backgroundColor: item.color }} />
      : <LinkIcon item={item} className="h-4.5 w-4.5" />}
  </span>
);

/** Everything in the book, to choose what `end` is linked to. What is linked already comes first, then what is near. */
export const LinkPicker: React.FC<{ end: LinkEnd; onClose: () => void }> = ({ end, onClose }) => {
  const { find, all, unlink } = useLinks();
  const linked = useLinked();
  const dialog = useRef<HTMLDialogElement>(null);
  const [kind, setKind] = useState<Kind>('all');
  const [query, setQuery] = useState('');
  const [most, setMost] = useState(BATCH);
  const me = find(end);
  const page = me?.page ?? 1;
  const now = new Set((linked.get(endKey(end)) ?? []).map((other) => endKey(other.end)));
  // Kept from the start, so a line does not jump away when it is tapped
  const [first] = useState(now);

  useLayoutEffect(() => {
    const el = dialog.current!;
    (document.activeElement as HTMLElement | null)?.blur();
    el.showModal();
    return () => el.close();
  }, []);

  const wanted = useDeferredValue(query).trim().toLowerCase();
  const items = useMemo(() => {
    const words = wanted.split(/\s+/).filter(Boolean);
    const ends = KINDS.find((k) => k.id === kind)!.ends;
    const mine = endKey(end);
    const rank = (item: LinkItem) => (first.has(endKey(item.end)) ? -1 : Math.abs(item.page - page));
    return all()
      .filter((item) => ends.includes(item.end.kind) && (kind === 'all' || Boolean(item.end.message) === (kind === 'messages')))
      // Neither itself, nor the chat this message is in
      .filter((item) => endKey(item.end) !== mine && endKey(item.end) !== endKey({ ...end, message: undefined }))
      .filter((item) => {
        const text = `${item.title} ${item.words}`.toLowerCase();
        return words.every((word) => text.includes(word));
      })
      .sort((a, b) => rank(a) - rank(b) || a.page - b.page);
  }, [all, end, first, kind, page, wanted]);

  return (
    <dialog
      ref={dialog}
      data-link-picker
      data-app-modal="true"
      aria-label="Link"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
      className="fixed inset-0 m-auto h-[min(86dvh,44rem)] max-h-none w-[min(94vw,34rem)] max-w-none rounded-2xl bg-transparent p-0 backdrop:bg-black/50"
    >
      <div className="flex h-full flex-col overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] text-sm text-[var(--text-primary)]">
        <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] py-1.5 pr-1.5 pl-4">
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">Link to…</h2>
            {me && <p className="truncate text-xs text-[var(--text-secondary)]">{me.kind}: <LinkName item={me} /></p>}
          </div>
          <button type="button" data-link-done onClick={onClose} className="min-h-10 rounded-lg bg-[#0f766e] px-4 text-xs font-semibold text-white hover:bg-[#115e59]">Done</button>
        </header>
        <div className="shrink-0 space-y-2 border-b border-[var(--border-subtle)] px-3 py-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input type="text" aria-label="Find something to link" value={query} placeholder="Find by its words"
              onChange={(e) => {
                setQuery(e.target.value);
                setMost(BATCH);
              }}
              className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-subtle)] pr-10 pl-9 text-[16px] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none" />
            {query && (
              <button type="button" aria-label="Clear" onClick={() => setQuery('')} className="absolute top-0 right-0 grid size-10 place-items-center text-[var(--text-secondary)]"><X className="h-4 w-4" /></button>
            )}
          </div>
          <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
            {KINDS.map(({ id, label }) => (
              <button key={id} type="button" data-link-kind={id} aria-pressed={kind === id}
                onClick={() => {
                  setKind(id);
                  setMost(BATCH);
                }}
                className={`min-h-9 rounded-lg border px-2.5 text-xs font-medium ${kind === id ? 'border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent)]' : 'border-[var(--border-subtle)] text-[var(--text-secondary)]'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2">
          {items.length === 0 && <p className="px-4 py-10 text-center text-xs text-[var(--text-secondary)]">{wanted ? 'Nothing found' : 'Nothing here to link yet'}</p>}
          {items.slice(0, most).map((item) => {
            const key = endKey(item.end);
            const isOn = now.has(key);
            return (
              <button key={key} type="button" data-link-choice={item.end.kind} aria-pressed={isOn}
                onClick={() => (isOn ? unlink(end, item.end) : linkTogether(end, item.end, page))}
                className={`mb-1 flex min-h-14 w-full touch-manipulation items-center gap-3 rounded-xl border px-2 py-1.5 text-left ${isOn ? 'border-[var(--accent)] bg-[var(--accent-soft)]' : 'border-transparent hover:bg-[var(--bg-subtle)]'}`}>
                <Thumb item={item} />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[13px] leading-snug break-words"><LinkName item={item} /></span>
                  <span className="block truncate text-[11px] text-[var(--text-secondary)]">{item.kind} · p. {item.page}{item.about && ` · on “${item.about}”`}</span>
                </span>
                <span className={`grid size-6 shrink-0 place-items-center rounded-full border ${isOn ? 'border-[#0f766e] bg-[#0f766e] text-white' : 'border-[var(--border-strong)]'}`}>
                  {isOn && <Check className="h-4 w-4" />}
                </span>
              </button>
            );
          })}
          {items.length > most && (
            <button type="button" onClick={() => setMost((n) => n + BATCH)} className="min-h-11 w-full rounded-lg text-xs font-semibold text-[var(--accent)] hover:bg-[var(--bg-subtle)]">
              Show more ({items.length - most})
            </button>
          )}
        </div>
      </div>
    </dialog>
  );
};

const HOLDERS = ['thread', 'side', 'note', 'board'] as const;

/** A linked picture on its own, with the way back to where it is kept */
export const LinkedPicture: React.FC<{ item: LinkItem; onClose: () => void }> = ({ item, onClose }) => {
  const { find, open } = useLinks();
  const holder = HOLDERS.map((kind) => find({ kind, id: item.end.id })).find(Boolean);
  if (!item.picture) return null;
  return (
    <ImageViewer key={endKey(item.end)} title={item.title} close={onClose}
      footer={
        <div className="space-y-2 px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            {holder && (
              <button type="button" data-linked-holder
                onClick={() => {
                  onClose();
                  open(holder.end);
                }}
                className="inline-flex min-h-10 min-w-0 max-w-full items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 text-xs font-medium">
                <LinkIcon item={holder} />
                <span className="truncate">Kept in: <LinkName item={holder} /></span>
              </button>
            )}
            <LinkButton end={item.end} className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 text-xs font-medium" />
          </div>
          <LinkedRow end={item.end} onOpen={onClose} />
        </div>
      }>
      <PreviewImage full image={item.picture} />
    </ImageViewer>
  );
};
