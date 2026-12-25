/**
 * Bookmarked pages, for each book. They travel with the settings, but are merged one by one, so a bookmark made on the
 * iPad is not lost when a setting was changed later on the PC. A removed one stays as a marker, with `on` false.
 */
export type Bookmarks = Record<string, Record<string, { on: boolean; at: number }>>;

export function readBookmarks(raw: unknown): Bookmarks {
  const out: Bookmarks = {};
  if (typeof raw !== 'object' || raw === null) return out;
  for (const [book, pages] of Object.entries(raw)) {
    if (typeof pages !== 'object' || pages === null) continue;
    const kept = Object.entries(pages as Record<string, { on?: unknown; at?: unknown } | null>).flatMap(([page, mark]) =>
      Number(page) >= 1 && typeof mark?.at === 'number' ? [[page, { on: mark.on === true, at: mark.at }] as const] : []);
    if (kept.length > 0) out[book] = Object.fromEntries(kept);
  }
  return out;
}

export function mergeBookmarks(mine: Bookmarks, theirs: Bookmarks): Bookmarks {
  const out: Bookmarks = { ...theirs };
  for (const [book, pages] of Object.entries(mine)) {
    const merged = { ...theirs[book] };
    for (const [page, mark] of Object.entries(pages)) if (!merged[page] || merged[page].at < mark.at) merged[page] = mark;
    out[book] = merged;
  }
  return out;
}

export const bookmarkedPages = (bookmarks: Bookmarks, book: string): number[] =>
  Object.entries(bookmarks[book] ?? {}).flatMap(([page, { on }]) => (on ? [Number(page)] : [])).sort((a, b) => a - b);

export function withBookmark(bookmarks: Bookmarks, book: string, page: number, on: boolean): Bookmarks {
  return { ...bookmarks, [book]: { ...bookmarks[book], [page]: { on, at: Date.now() } } };
}
