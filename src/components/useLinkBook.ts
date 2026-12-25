import { useCallback, useMemo, useState } from 'react';
import { noteText, type BookNote, type NotePicture } from '../lib/bookNotes';
import { closeNote, deleteBookNote, linksBetween, noteBundle, openThreadNote } from '../lib/bookNoteStore';
import type { LinkEnd } from '../lib/links';
import { noteLibrary, noteSearchWords } from '../lib/noteImages';
import { liveNotes } from '../lib/notes';
import { getEffectiveSideQuestionExcerpt } from '../lib/pdfTextOrganizer';
import { stripMarkdownForSearch } from '../lib/pdfSearch';
import { putInBin } from '../lib/recycleBin';
import { threadTitle } from '../lib/pageChats';
import { cleanPdfExcerptPreview } from '../lib/textCleanup';
import type { ChatMessage, HighlightThread, SideQuestionThread } from '../types';
import type { LinkContext, LinkItem } from './linkContext';

interface Book {
  name?: string;
  threads: readonly HighlightThread[];
  sides: readonly SideQuestionThread[];
  notes: readonly BookNote[];
  boards: readonly BookNote[];
  openThread: (thread: HighlightThread, target?: { messageId?: string }) => void;
  openSide: (question: SideQuestionThread, messageId?: string) => void;
  openNote: (note: BookNote) => void;
}

const threadItem = (t: HighlightThread): LinkItem => ({
  end: { kind: 'thread', id: t.id },
  page: t.pageNumber,
  kind: t.plain ? 'Highlight' : 'AI chat',
  title: threadTitle(t, t.type === 'box' ? 'Picture from the page' : 'Highlight'),
  words: t.selectedText,
  color: t.plain?.color,
});

const sideItem = (sq: SideQuestionThread): LinkItem => {
  const words = getEffectiveSideQuestionExcerpt(sq);
  return { end: { kind: 'side', id: sq.id }, page: sq.pageNumber, kind: 'Chat in an answer', title: cleanPdfExcerptPreview(words) || 'Side question', words };
};

const messageItem = (kind: 'thread' | 'side', chat: HighlightThread | SideQuestionThread, msg: ChatMessage): LinkItem => ({
  end: { kind, id: chat.id, message: msg.id },
  page: chat.pageNumber,
  kind: msg.role === 'user' ? 'Question' : 'Answer',
  title: stripMarkdownForSearch(msg.text.slice(0, 400)).replace(/\s+/g, ' ').trim().slice(0, 160) || (msg.role === 'user' ? 'My question' : 'Answer'),
  words: msg.text,
  about: 'quotedText' in chat ? cleanPdfExcerptPreview(getEffectiveSideQuestionExcerpt(chat)) : threadTitle(chat, ''),
});

const noteItem = (note: BookNote): LinkItem => ({
  end: { kind: note.board ? 'board' : 'note', id: note.id },
  page: note.page,
  kind: note.board ? 'Whiteboard' : 'Note',
  title: note.board ? note.title || 'Whiteboard' : '',
  words: `${noteText(note)}\n${noteSearchWords(note)}`,
  note,
});

const pictureItem = (picture: NotePicture, id: string, page: number): LinkItem => ({
  end: { kind: 'image', id, url: picture.imageUrl },
  page,
  kind: 'Picture',
  title: picture.title || 'Picture',
  words: `${picture.title} ${picture.domain ?? ''}`,
  picture,
});

/** Finds and opens the things that links join, in the open book. `book` must keep its identity between renders. */
export function useLinkBook(book: Book) {
  /** What the reader is choosing links for */
  const [choosing, setChoosing] = useState<LinkEnd | null>(null);
  /** A linked picture, shown on its own */
  const [picture, setPicture] = useState<LinkItem | null>(null);

  const { find, all } = useMemo(() => {
    const threads = new Map(book.threads.map((t) => [t.id, t]));
    const sides = new Map(book.sides.map((sq) => [sq.id, sq]));
    const notes = new Map([...book.notes, ...book.boards].map((n) => [n.id, n]));
    let small: Map<string, LinkItem> | undefined;
    /** Notes that were never opened large live only on their highlight */
    const smallNotes = () => (small ??= new Map(book.threads.flatMap((t) => liveNotes(t).filter((n) => !notes.has(n.id)).map((n): [string, LinkItem] => [
      n.id, { end: { kind: 'note', id: n.id }, page: t.pageNumber, kind: 'Note', title: n.text.trim() || 'Note', words: n.text },
    ]))));
    const pictures = (id: string): LinkItem[] => {
      const chat = threads.get(id) ?? sides.get(id);
      const note = notes.get(id);
      const page = chat?.pageNumber ?? note?.page ?? 1;
      const kept = chat ? (chat.imageLibrary?.attachments ?? []) : note ? noteLibrary(note).attachments : [];
      return kept.map((p) => pictureItem(p, id, page));
    };
    const messages = (kind: 'thread' | 'side') =>
      (kind === 'thread' ? book.threads : book.sides).flatMap((chat) => chat.messages.map((msg) => messageItem(kind, chat, msg)));
    const findNow = ({ kind, id, url, message }: LinkEnd): LinkItem | null => {
      if (kind === 'image') return pictures(id).find((p) => p.end.url === url) ?? null;
      if (message && (kind === 'thread' || kind === 'side')) {
        const chat = (kind === 'thread' ? threads : sides).get(id);
        const msg = chat?.messages.find((m) => m.id === message);
        return chat && msg ? messageItem(kind, chat, msg) : null;
      }
      if (kind === 'thread') return threads.has(id) ? threadItem(threads.get(id)!) : null;
      if (kind === 'side') return sides.has(id) ? sideItem(sides.get(id)!) : null;
      return notes.has(id) ? noteItem(notes.get(id)!) : (smallNotes().get(id) ?? null);
    };
    return {
      find: findNow,
      all: () => [
        ...book.threads.map(threadItem),
        ...book.sides.map(sideItem),
        ...[...notes.values()].map(noteItem),
        ...smallNotes().values(),
        ...[...threads.keys(), ...sides.keys(), ...notes.keys()].flatMap(pictures),
        // Last, because there are so many
        ...messages('thread'),
        ...messages('side'),
      ],
    };
  }, [book]);

  const open = useCallback((end: LinkEnd) => {
    setChoosing(null);
    if (end.kind === 'image') {
      setPicture(find(end));
      return;
    }
    setPicture(null);
    const thread = book.threads.find((t) => t.id === end.id);
    const side = book.sides.find((sq) => sq.id === end.id);
    const note = [...book.notes, ...book.boards].find((n) => n.id === end.id);
    if (end.kind === 'thread' && thread) {
      // It may be the chat that already waits behind the note
      if (window.innerWidth < 1600) closeNote();
      book.openThread(thread, end.message ? { messageId: end.message } : undefined);
    } else if (end.kind === 'side' && side) {
      if (window.innerWidth < 1600) closeNote();
      book.openSide(side, end.message);
    } else if (note) book.openNote(note);
    else {
      const holder = book.threads.find((t) => liveNotes(t).some((n) => n.id === end.id));
      const small = holder && liveNotes(holder).find((n) => n.id === end.id);
      if (holder && small) openThreadNote(holder, small);
    }
  }, [book, find]);

  const unlink = useCallback((a: LinkEnd, b: LinkEnd) => {
    const name = (end: LinkEnd) => {
      const item = find(end);
      return item ? item.title.slice(0, 60) || item.note?.title || item.kind : 'something deleted';
    };
    linksBetween(a, b).forEach((id, i) => {
      const bundle = i === 0 ? noteBundle(id) : null;
      if (bundle) void putInBin({ id: `link:${id}`, kind: 'link', title: `${name(a)} ↔ ${name(b)}`, book: book.name, page: bundle.notes[0].page, notes: bundle.notes });
      deleteBookNote(id);
    });
  }, [book, find]);

  const links = useMemo((): LinkContext => ({ find, all, open, unlink, choose: setChoosing }), [find, all, open, unlink]);
  return { links, choosing, picture, setPicture, stopChoosing: () => setChoosing(null) };
}
