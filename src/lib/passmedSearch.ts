import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { FindItem } from './findAll';
import { COMBINED, cardKey, extrasOnly, readBookPage, toBookPage, VOLUME_PAGES, type LessonSummary } from './passmed';
import { stripMarkdownForSearch } from './pdfSearch';
import { bestPlace, findTerms, fold, snippetAt, type SearchWords, type Snippet } from './searchWords';
import type { PassmedBookConfig } from '../types';

/** A place in PassMedicine to open in its panel */
export interface LessonPlace {
  lessonId: number;
  /** As in `LessonAnchor`: 'note', 'source' or `card:<cardKey>` */
  part: string;
}

/** What the panel should show, asked for by a search */
export interface LessonFind {
  /** Missing: search all of PassMedicine for `query` in the panel */
  place?: LessonPlace;
  query: string;
  words: SearchWords | null;
  /** The text from the found words on, by which the place is found again on the screen */
  from: string;
  /** Take the book to the lesson's page as well */
  movesBook?: boolean;
  nonce: number;
}

const NOTHING_ELSE: FindItem['has'] = new Set();
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Each fact in the extras of a finished comparison, with the lines that belong to it */
function extraLines(markdown: string): string[] {
  const lines: string[] = [];
  for (const line of extrasOnly(markdown).split('\n')) {
    if (!line.trim() || /^#{1,6}\s/.test(line)) continue;
    if (/^\S/.test(line) || lines.length === 0) lines.push(line);
    else lines[lines.length - 1] += `\n${line}`;
  }
  return lines.map((line) => oneLine(stripMarkdownForSearch(line).replace(/[📗📘]|⚠️?/gu, ' ').replace(/^\s*(?:[-*]\s*)?Extra:\s*/i, ''))).filter(Boolean);
}

/** What PassMedicine has and the book does not: extras of finished comparisons, and topics with no lesson of their own */
export function buildExtraItems(lessons: readonly LessonSummary[], notes: ReadonlyMap<number, string>): FindItem[] {
  const items: FindItem[] = [];
  const cards = new Set<string>();
  for (const lesson of lessons) {
    const base = { kind: 'passmed' as const, page: lesson.page, about: lesson.title, has: NOTHING_ELSE };
    const markdown = notes.get(lesson.id);
    if (markdown) {
      extraLines(markdown).forEach((text, i) => items.push({ ...base, id: `extra-${lesson.id}-${i}`, text, lesson: { lessonId: lesson.id, part: 'note' } }));
    }
    for (const card of lesson.nearby_passmedicine) {
      const key = cardKey(card);
      if (cards.has(key)) continue;
      cards.add(key);
      items.push({ ...base, id: `card-${key}`, text: `${card.title}: ${oneLine(card.text)}`, lesson: { lessonId: lesson.id, part: `card:${key}` } });
    }
  }
  return items;
}

/** One section of PassMedicine */
export interface PassmedSection {
  id: string;
  title: string;
  text: string;
  folded: string;
  lesson: LessonSummary;
  part: string;
}

/** All of PassMedicine. A section that is compared with several lessons is listed once. */
export function buildSections(lessons: readonly LessonSummary[], sources: ReadonlyMap<number, string>): PassmedSection[] {
  const sections: PassmedSection[] = [];
  const seen = new Set<string>();
  const add = (title: string, body: string, lesson: LessonSummary, part: string) => {
    const text = oneLine(`${title} ${body}`);
    if (!text || seen.has(text)) return;
    seen.add(text);
    sections.push({ id: `${lesson.id}-${sections.length}`, title: title || lesson.title, text, folded: fold(text), lesson, part });
  };
  for (const lesson of lessons) {
    for (const piece of (sources.get(lesson.id) ?? '').split(/^(?=## )/m)) {
      const heading = /^## (.*)/.exec(piece);
      add(heading?.[1].trim() ?? '', heading ? piece.slice(heading[0].length) : piece, lesson, 'source');
    }
    for (const card of lesson.nearby_passmedicine) add(`${card.title} (p. ${card.pages})`, card.text, lesson, `card:${cardKey(card)}`);
  }
  return sections;
}

export interface SectionHit {
  section: PassmedSection;
  snippet: Snippet;
  /** Where the found words begin in its text */
  at: number;
  count: number;
}

/** Sections that hold every word. Those in which the words stand together as typed come first. */
export function searchSections(sections: readonly PassmedSection[], words: SearchWords): SectionHit[] {
  const phrase = words.terms.join(' ');
  const together: SectionHit[] = [];
  const apart: SectionHit[] = [];
  for (const section of sections) {
    const found = findTerms(section.folded, words);
    const best = bestPlace(section.folded, found, words);
    if (best === -1) continue;
    const typed = section.folded.indexOf(phrase);
    const at = typed === -1 ? found[best][0] : typed;
    const hit = { section, at, snippet: snippetAt(section.text, section.folded, at, words), count: words.terms.length === 1 ? found.length : 1 };
    (typed === -1 ? apart : together).push(hit);
  }
  return [...together, ...apart];
}

/** Page of the PDF on which a printed page number stands. In a combined PDF it is looked for from a guess. */
export async function findPdfPage(doc: PDFDocumentProxy, config: PassmedBookConfig, printed: number, lessons: readonly LessonSummary[]): Promise<number | null> {
  const isThere = (page: number) => page >= 1 && page <= doc.numPages;
  if (config.volume !== COMBINED) return isThere(printed + config.offset) ? printed + config.offset : null;
  const tried = new Set<number>();
  let page = Math.min(printed, doc.numPages);
  while (isThere(page) && tried.size < 14) {
    // Been here before: look a little further on
    if (tried.has(page)) {
      page++;
      continue;
    }
    tried.add(page);
    const value = await readBookPage(doc, page, lessons);
    if (value === printed) return page;
    page = value === null ? page + 1 : Math.max(1, Math.min(doc.numPages, page + printed - value));
  }
  return null;
}

/** Printed page numbers of a range of PDF pages, or null when they cannot be read */
export async function printedRange(doc: PDFDocumentProxy, config: PassmedBookConfig, from: number, to: number, lessons: readonly LessonSummary[]): Promise<readonly [number, number] | null> {
  if (config.volume !== COMBINED) return [toBookPage(config, from), toBookPage(config, to)];
  const read = async (start: number, step: 1 | -1) => {
    for (let i = 0, page = start; i < 4 && page >= from && page <= to; i++, page += step) {
      const value = await readBookPage(doc, page, lessons);
      if (value !== null) return value;
    }
    return null;
  };
  // The very first and last pages, such as covers, often have no number
  const [first, last] = await Promise.all([from <= 1 ? 1 : read(from, 1), to >= doc.numPages ? VOLUME_PAGES[4][1] : read(to, -1)]);
  return first !== null && last !== null && first <= last ? [first, last] : null;
}

// --- Showing the found words in the panel ---

const MARK = 'passmed-found';
const isWordLetter = /[\p{L}\p{N}]/u;
let lastShown = 0;

/** Marks the words in `root` without changing its text, and scrolls to the place, once for each search. */
export function showFound(root: HTMLElement, find: LessonFind): () => void {
  const nodes: { node: Text; start: number }[] = [];
  let text = '';
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    nodes.push({ node, start: text.length });
    text += node.data;
  }
  if (!text) return () => {};
  // Line breaks count as spaces, as in the text that was searched
  const folded = fold(text).replace(/\s/g, ' ');
  const spot = (at: number): [Text, number] => {
    let i = nodes.length - 1;
    while (i > 0 && nodes[i].start > at) i--;
    return [nodes[i].node, Math.min(at - nodes[i].start, nodes[i].node.data.length)];
  };
  const rangeOf = (at: number, length: number) => {
    const range = document.createRange();
    range.setStart(...spot(at));
    const [node, offset] = spot(at + length - 1);
    range.setEnd(node, offset + 1);
    return range;
  };

  // Spaces and signs can differ on the screen, so the place is found by its letters alone
  let letters = '';
  const places: number[] = [];
  for (let i = 0; i < folded.length; i++) {
    if (!isWordLetter.test(folded[i])) continue;
    letters += folded[i];
    places.push(i);
  }
  const wanted = [...fold(find.from)].filter((c) => isWordLetter.test(c)).join('').slice(0, 60);
  const start = wanted ? letters.indexOf(wanted) : -1;
  const at = start === -1 ? -1 : places[start];

  const ranges = find.words ? findTerms(folded, find.words).map(([place, length]) => rangeOf(place, length)) : [];
  const highlights = 'highlights' in CSS && typeof Highlight === 'function' ? CSS.highlights : null;
  if (ranges.length > 0) highlights?.set(MARK, new Highlight(...ranges));

  if (find.nonce !== lastShown) {
    lastShown = find.nonce;
    const target = at !== -1 ? rangeOf(at, 1) : (ranges[0] ?? rangeOf(0, 1));
    for (let box = root as HTMLElement | null; box && box.id !== 'passmed-panel'; box = box.parentElement) {
      if (box.scrollHeight <= box.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(box).overflowY)) continue;
      box.scrollTop += target.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight / 3;
    }
  }
  return () => void highlights?.delete(MARK);
}
