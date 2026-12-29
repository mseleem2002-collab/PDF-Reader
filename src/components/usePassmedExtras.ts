import { useEffect, useMemo, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { FindItem } from '../lib/findAll';
import { loadAllNotes, loadVolumeLessons, type LessonSummary } from '../lib/passmed';
import { buildExtraItems, printedRange } from '../lib/passmedSearch';
import type { PassmedBookConfig } from '../types';

const NONE: FindItem[] = [];

/** What PassMedicine has and the book does not, for the main search. Loaded when the search opens. */
export function usePassmedExtras(isOpen: boolean, doc: PDFDocumentProxy | undefined, config: PassmedBookConfig | null, from: number | null, to: number | null) {
  const [loaded, setLoaded] = useState<{ volume: number; lessons: LessonSummary[]; items: FindItem[] } | null>(null);
  const [hasFailed, setHasFailed] = useState(false);
  const volume = config?.volume;

  useEffect(() => {
    if (!isOpen || volume === undefined) return;
    let live = true;
    Promise.all([loadVolumeLessons(volume), loadAllNotes()]).then(
      ([lessons, notes]) => {
        if (!live) return;
        setLoaded({ volume, lessons, items: buildExtraItems(lessons, notes) });
        setHasFailed(false);
      },
      () => live && setHasFailed(true)
    );
    return () => {
      live = false;
    };
  }, [isOpen, volume]);

  const now = loaded && loaded.volume === volume ? loaded : null;
  const lessons = now?.lessons;

  // The filter counts pages of the PDF, the lessons have the numbers printed in the book
  const asked = useMemo(() => (from === null && to === null ? null : { from: from ?? 1, to }), [from, to]);
  const [range, setRange] = useState<{ asked: object; pages: readonly [number, number] | null } | null>(null);
  useEffect(() => {
    if (!isOpen || !asked || !doc || !config || !lessons) return;
    let live = true;
    printedRange(doc, config, asked.from, asked.to ?? doc.numPages, lessons)
      .catch(() => null)
      .then((pages) => live && setRange({ asked, pages }));
    return () => {
      live = false;
    };
  }, [isOpen, asked, doc, config, lessons]);

  const pages = asked && range?.asked === asked ? range.pages : null;
  const items = !isOpen || !now || (asked && !pages) ? NONE : now.items;
  return { items, from: pages?.[0] ?? null, to: pages?.[1] ?? null, hasFailed: hasFailed && !now, isOffered: config !== null };
}
